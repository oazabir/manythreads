import { traceHeaders, traceSpan, type BotRuntimeEvent, type BotRuntimeHandle, type BotRuntimeInput, type BotRuntimeScope } from '@manythreads/sdk';
import { AGENT_BRIDGE_RUN_KEY, modelAliasesOfDefinition, type AgentBridgeRunExtension, type HermesConnectionAgent } from '@manythreads/shared';
import { agentFromFrame, approvalExtras, bridgeFailureOf, endOfTurn, noticeFromFrame, planFromFrame, stepFromFrame, thinkingFromFrame, toolFromFrame, toolResultFromFrame } from './activity.ts';
import { guardedFetch } from './outbound.ts';
import { withOutputStyle } from './output-style.ts';
import { refusedRun, runnerRefusedRun } from './refused.ts';

// The gateway transport: a bot's run as one request to a Hermes gateway (`api_server`, v0.21.5), instead of a process this server starts.
//
// The wire (docs/plugins/runtime-hermes.md, "The gateway wire"): the profile is chosen by the URL prefix `/p/<profile>/v1/...`; the profile's
// own API key goes in `Authorization: Bearer`; `POST /v1/runs` with an `Idempotency-Key` answers 202 `{run_id}`; `GET /v1/runs/<id>/events` is a
// stream of server-sent events (`tool.started`, `tool.completed`, `message.delta`, ..., then `run.completed | run.failed | run.cancelled`);
// `POST /v1/runs/<id>/stop` stops the run. A gateway over its live-run cap answers 429 with `Retry-After`.
//
// What makes it safe to repeat: the idempotency key is OUR run id, so a retried start returns the run that already exists (never a second
// one); and one Hermes *session* is one thread (`session_id = <bot id>:<thread root id>`), so the bot remembers the thread's earlier turns on
// its own side without this server resending them.
//
// The model, tools and the MCP connection back to this server live in the PROFILE, which is not ours in mode A and is rendered by us in mode B
// (`gateway-profile.ts`). Nothing about them travels in the request, except the prompt.

/** Where a gateway is and the key that opens it. */
export interface GatewayTarget {
  baseUrl: string;
  apiKey: string;
  /** True for an address a team lead typed: every request then goes through the outbound guard (`outbound.ts`). False for the platform's own pod. */
  guarded?: boolean;
  /** `managed` is the team's own pod, `external` a gateway the customer runs. Both get the definition's body as `instructions` on every run. */
  kind: 'managed' | 'external';
  /** What answers behind the address. `claude-code` and `codex` are the agent bridge, which gets a token for the run; `hermes` never does. */
  agent: HermesConnectionAgent;
  /** How a profile is named on a Hermes gateway runner (`{bot}` stands for the bot's slug). Set only for a placement on a runner; a connection's profile is named in the BOT.md. */
  profileRule?: string;
  /** The name of the runner of the catalog this target came from (a pod runner), when it came from one. Used to name the runner in the unmetered-run event. */
  runner?: string;
  /** Set when the target is a shared Claude Code or Codex runner (P19-07, P19-13): the run's result then carries `viaClaude` so the run job can count it and pause the runner. */
  claudeRunner?: string;
  /**
   * Set for an agent on an enrolled server: a `fetch` that sends each request through the server's open connection to its bridge (the base address is a placeholder; only the path and query
   * travel). Used when the caller gave none. Never a reason to skip the checks on what comes back: the bridge is trusted no further than any other gateway.
   */
  fetch?: typeof fetch;
  /** An agent on an enrolled server: the admin's switch for Claude Code or Codex full access on that runner, sent in the run as `manythreads.fullAccess`. The bridge honours it only when its own config allows it. */
  fullAccess?: boolean;
}

/**
 * Thrown by `resolve` when a runner will not take the bot; the message is one plain sentence a person may read (the runner's own refusal). `runner` and `reason` are set
 * when the refusal came from the runner catalog: they let the run job say it once in the thread and write the `bot_runner.run.refused` event (names and words, no address).
 */
export class GatewayRefused extends Error {
  constructor(
    message: string,
    readonly refusal?: { runner: string; reason: string; wait?: true },
  ) {
    super(message);
    this.name = 'GatewayRefused';
  }
}

/** The largest single event the stream may carry, and the largest document a gateway may answer a request with. A gateway is not trusted to be polite. */
export const MAX_FRAME_BYTES = 1024 * 1024;
export const MAX_BODY_BYTES = 2 * 1024 * 1024;

export class GatewayResponseTooLarge extends Error {
  constructor(what: string) {
    super(`the Hermes gateway sent ${what} that is too large`);
    this.name = 'GatewayResponseTooLarge';
  }
}

/** Read a response body as text, refusing more than `MAX_BODY_BYTES`. */
export async function readLimitedText(res: Response, max = MAX_BODY_BYTES): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) throw new GatewayResponseTooLarge('a response');
      out += decoder.decode(value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return out + decoder.decode();
}

export async function readLimitedJson(res: Response, max = MAX_BODY_BYTES): Promise<unknown> {
  try {
    return JSON.parse(await readLimitedText(res, max));
  } catch (err) {
    if (err instanceof GatewayResponseTooLarge) throw err;
    return null;
  }
}

export interface GatewayRuntimeOptions {
  /** The connection a bot is placed on, resolved per run (a team can change its connections at any time). Null when there is none by that name. */
  resolve(query: { teamId: string; botId: string; botSlug: string; connection: string }): Promise<GatewayTarget | null>;
  /** Injectable for tests; the global `fetch`. */
  fetch?: typeof fetch;
  /** Between asking a run to stop and giving up on its stream. */
  killGraceSeconds: number;
  /** Test knobs: the pause unit of the 429 backoff (default 1000 ms) and how long one request may take (default 30 s). */
  retryUnitMs?: number;
  requestTimeoutMs?: number;
  /** How long a run waits for a runner that is only getting ready (default 3 minutes, P42-06), and how often it looks again (default 5 s). */
  holdMs?: number;
  holdPollMs?: number;
}

export interface GatewayPlacement {
  connection: string;
  profile?: string | undefined;
}

/** The profile a bot runs as: `mt-<slug>` on the team's own pod, the name the customer gave on their own gateway. */
export const managedProfileName = (botSlug: string): string => `mt-${botSlug}`;
export const profileFor = (botSlug: string, placement: GatewayPlacement): string =>
  placement.connection === 'managed' || placement.profile === undefined ? managedProfileName(botSlug) : placement.profile;

/** One Hermes session per thread: the bot id keeps two bots' sessions apart, though each lives in its own profile already. */
export const sessionIdFor = (botId: string, threadRootId: string | null, runId: string): string => `${botId}:${threadRootId ?? runId}`;

const DEFAULT_BUDGET_SECONDS = 600;
const MAX_START_WAIT_SECONDS = 120;
const MAX_STREAM_REOPENS = 5;
const POLL_MS = 2000;

type Terminal = { event: string; fields: Record<string, unknown> };

/** Split a stream of bytes into the JSON objects of its `data:` lines. Comment frames (`: keepalive`) and anything that is not JSON are skipped. */
export async function* sseFrames(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > MAX_FRAME_BYTES && buffer.indexOf('\n\n') === -1) throw new GatewayResponseTooLarge('an event');
      for (let cut = buffer.indexOf('\n\n'); cut !== -1; cut = buffer.indexOf('\n\n')) {
        const frame = buffer.slice(0, cut);
        if (frame.length > MAX_FRAME_BYTES) throw new GatewayResponseTooLarge('an event');
        buffer = buffer.slice(cut + 2);
        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (data === '') continue;
        try {
          const parsed: unknown = JSON.parse(data);
          if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) yield parsed as Record<string, unknown>;
        } catch {
          /* a frame that is not JSON carries nothing we read */
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

const tokensOf = (usage: unknown): { input: number; output: number; total: number } | null => {
  if (usage === null || typeof usage !== 'object') return null;
  const u = usage as Record<string, unknown>;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const input = n(u['input_tokens']);
  const output = n(u['output_tokens']);
  return { input, output, total: n(u['total_tokens']) || input + output };
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The most frames the job's read-ahead queue holds before the words of the answer are joined (a frame is small; the answer's words are most of the traffic). */
const EAGER_QUEUE_MAX = 2000;

/** How long the run is given to end once a stop request did not take (more of it is the kill grace). */
const STOP_RETRY_MS = 20_000;

export async function runOnGateway(
  options: GatewayRuntimeOptions,
  input: BotRuntimeInput,
  scope: BotRuntimeScope,
  placement: GatewayPlacement,
): Promise<BotRuntimeHandle> {
  const runId = input.endpoint?.runId ?? '?';
  const requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  const retryUnitMs = options.retryUnitMs ?? 1000;

  let target: GatewayTarget | null;
  // A runner that is only getting ready (starting, being moved, waiting for its machine) holds the run instead of failing it: the run card says "Getting ready" and the run goes on when the runner is
  // ready. After the time limit it fails with the reason and the time it waited (P42-06).
  const holdMs = options.holdMs ?? 180_000;
  const holdPollMs = options.holdPollMs ?? 5000;
  const heldSince = Date.now();
  for (;;) {
    try {
      target = await options.resolve({ teamId: input.bot.teamId, botId: input.bot.id, botSlug: input.bot.slug, connection: placement.connection });
      break;
    } catch (err) {
      if (err instanceof GatewayRefused && err.refusal?.wait === true) {
        if (Date.now() - heldSince < holdMs) {
          await new Promise((r) => setTimeout(r, holdPollMs));
          continue;
        }
        return runnerRefusedRun(`${err.message} It did not get ready in ${holdMs >= 120_000 ? `${Math.round(holdMs / 60_000)} minutes` : holdMs >= 60_000 ? 'a minute' : 'time'}.`, err.refusal);
      }
      return refuseStart(err);
    }
  }
  function refuseStart(err: unknown): BotRuntimeHandle {
    // A runner that refuses the bot (switched off, not shared with the team) says why in one plain sentence; nothing else is let through.
    if (err instanceof GatewayRefused) return err.refusal ? runnerRefusedRun(err.message, err.refusal) : refusedRun(err.message);
    scope.log(`runtime-hermes: run ${runId}: the connection "${placement.connection}" could not be read: ${err instanceof Error ? err.message : String(err)}`);
    return refusedRun(`the Hermes connection "${placement.connection}" could not be read`);
  }
  if (!target) {
    return refusedRun(`bot ${input.bot.slug} is placed on the Hermes connection "${placement.connection}", which this team does not have`);
  }
  // The profile a bot runs as: the one its BOT.md names (mode A), else on a runner the runner's naming rule (`{bot}` by default), else `mt-<slug>` on the team's own pod.
  const profile = placement.profile ?? (target.profileRule !== undefined ? target.profileRule.split('{bot}').join(input.bot.slug) : profileFor(input.bot.slug, placement));
  const doFetch = options.fetch ?? target.fetch ?? (target.guarded === true ? guardedFetch : fetch);
  const base = `${target.baseUrl.replace(/\/+$/, '')}/p/${encodeURIComponent(profile)}/v1`;
  const headers = { authorization: `Bearer ${target.apiKey}` };
  // The trace parent goes only to the platform's own gateways (a managed pod, a Claude or Codex runner). An address a team lead typed (`guarded`) is a third party's: no trace id leaves the install.
  const ownTrace = (): Record<string, string> => (target.guarded === true ? {} : traceHeaders());

  /** A request with its own deadline; a network failure and a timeout both throw. */
  const call = async (path: string, init: RequestInit = {}, timeoutMs = requestTimeoutMs): Promise<Response> => {
    const signal = AbortSignal.timeout(timeoutMs);
    return doFetch(`${base}${path}`, { ...init, redirect: 'error', headers: { ...headers, ...ownTrace(), ...(init.headers as Record<string, string> | undefined) }, signal });
  };

  const claudeRunner = target.claudeRunner;
  const targetAgent = target.agent;
  const budgetMs = (input.limits.runBudgetSeconds ?? DEFAULT_BUDGET_SECONDS) * 1000;
  const startedAt = Date.now();
  const unreachable = (what: string): BotRuntimeHandle => {
    scope.log(`runtime-hermes: run ${runId}: the Hermes gateway of connection "${placement.connection}" is unreachable (${what})`);
    return refusedRun(`the bot's Hermes is unreachable (connection "${placement.connection}")`, 'hermes_unreachable');
  };

  // Start: the same request is safe to repeat, because the key is the run's id.
  const runBody: Record<string, unknown> = {
    input: input.prompt,
    session_id: sessionIdFor(input.bot.id, input.thread?.threadRootId ?? null, runId),
  };
  // The definition's body (what the bot is and how it behaves) goes with every run, on every connection, as `instructions`, which Hermes adds to its system
  // prompt on each model call, also in a thread that already exists. It is never read from the profile's `SOUL.md`: Hermes freezes that file per thread
  // (PLAN P14-22), so a body edit would reach only new threads, and the team's pod would also wait for its Secret to refresh.
  // The runtime's one output style follows the body for every bot (output-style.ts), so the instructions are never empty.
  runBody['instructions'] = withOutputStyle(input.definition.body);
  // The agent bridge starts a fresh process per run and has no bot credential of its own, so what that process needs travels in the request,
  // including the token of this one run. A Hermes agent never gets the token: it reaches the platform with its profile's own credential.
  if (target.agent !== 'hermes') {
    if (input.endpoint === null) return refusedRun(`bot ${input.bot.slug} has no tools endpoint for this run, which the ${target.agent} agent on "${placement.connection}" needs`);
    const alias = modelAliasesOfDefinition(input.definition.frontmatter)[0];
    const effort = input.definition.frontmatter.model?.effort;
    const extension: AgentBridgeRunExtension = {
      bot: input.bot.slug,
      runId,
      mcp: { url: input.endpoint.url, token: input.endpoint.token },
      tools: input.definition.frontmatter.capabilities?.runtime ?? [],
      ...(alias !== undefined || effort !== undefined ? { model: { ...(alias !== undefined ? { alias } : {}), ...(effort !== undefined ? { effort } : {}) } } : {}),
      budgetSeconds: input.limits.runBudgetSeconds,
      maxTurns: input.limits.maxTurns,
      ...(target.fullAccess !== undefined ? { fullAccess: target.fullAccess } : {}),
    };
    runBody[AGENT_BRIDGE_RUN_KEY] = extension;
  }
  const startRemote = async (requestBody: string, key: string): Promise<{ id: string } | { handle: BotRuntimeHandle }> => {
    let hermesRunId: string | null = null;
    for (let attempt = 0; hermesRunId === null; attempt += 1) {
      let res: Response;
      try {
        res = await call('/runs', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: requestBody });
      } catch (err) {
        return { handle: unreachable(err instanceof Error ? err.name : 'error') };
      }
      if (res.status === 429) {
        await res.body?.cancel().catch(() => undefined);
        const asked = Number(res.headers.get('retry-after'));
        const pause = Math.min(30, Math.max(Number.isFinite(asked) && asked > 0 ? asked : 1, 2 ** Math.min(attempt, 5)));
        if ((Date.now() - startedAt) / 1000 + pause > MAX_START_WAIT_SECONDS) return { handle: refusedRun(target.claudeRunner !== undefined ? `This ${targetAgent === 'codex' ? 'Codex' : 'Claude'} runner is busy: it is at its limit of runs at once. Try again in a few minutes.` : "the bot's Hermes is busy: it is at its limit of runs at once") };
        scope.log(`runtime-hermes: run ${runId}: the gateway is at its run limit; retrying in ${pause}s`);
        await sleep(pause * retryUnitMs);
        continue;
      }
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        await res.body?.cancel().catch(() => undefined);
        return { handle: unreachable('the gateway answered that it is not available') };
      }
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel().catch(() => undefined);
        return { handle: refusedRun(`the Hermes gateway of connection "${placement.connection}" refused this bot's API key; check the connection's key`) };
      }
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined);
        return { handle: refusedRun(`the Hermes gateway of connection "${placement.connection}" has no profile "${profile}"`) };
      }
      if (!res.ok) {
        // The status only: what a gateway (or whatever sits at a typed address) says in its body is not repeated into messages or logs.
        await res.body?.cancel().catch(() => undefined);
        return { handle: refusedRun(`the Hermes gateway did not accept the run (status ${res.status})`) };
      }
      const parsed = (await readLimitedJson(res).catch(() => null)) as { run_id?: unknown } | null;
      if (typeof parsed?.run_id !== 'string' || parsed.run_id === '') return { handle: refusedRun('the Hermes gateway answered a run without an id') };
      hermesRunId = parsed.run_id;
    }
    return { id: hermesRunId };
  };
  const first = await traceSpan('hermes.run.start', { 'mt.hermes.agent': target.agent, 'mt.run_id': runId, 'mt.bot_id': input.bot.id }, () => startRemote(JSON.stringify(runBody), runId));
  if ('handle' in first) return first.handle;
  let remoteId = first.id;

  let stopping: Promise<void> | undefined;
  let finished = false;
  /**
   * Asks the gateway to stop the run. One request at a time, and one that took (the gateway answered ok) is not asked again. A request that did not take (the gateway did
   * not answer, or refused) is forgotten, so the next call asks again, and the run's clock is shortened: whatever the gateway does, the run does not outlive that.
   */
  const stop = (): Promise<void> => {
    if (finished) return Promise.resolve();
    stopping ??= (async () => {
      let took = false;
      try {
        const r = await call(`/runs/${encodeURIComponent(remoteId)}/stop`, { method: 'POST' }, 10_000);
        took = r.ok;
        void r.body?.cancel().catch(() => undefined);
      } catch {
        took = false;
      }
      if (!took) {
        stopping = undefined;
        if (!finished && !abort.signal.aborted) armCeiling(options.killGraceSeconds * 1000 + STOP_RETRY_MS * (retryUnitMs / 1000));
      }
    })();
    return stopping;
  };

  /**
   * Answers the question the run asked (`POST /runs/<id>/approval`), then passes on what the person wrote so the model reads it (`/steer`, best effort).
   *
   * Two shapes, told apart by the question's frame (measured on Hermes 0.22.6, P26-18; docs/plugins/runtime-hermes.md):
   *  - Hermes' own gateway names the question `prompt_id` and the run's `execution_generation`, and its answer takes exactly `{request_id: <prompt_id>, execution_generation, choice}`;
   *    any other body (the old `{choice}` alone) is `400 invalid_params`, a wrong generation `409 stale_generation`, an answered or unknown question `409 approval_not_pending`.
   *  - The agent bridge (Claude Code, Codex, Hermes over ACP) names it `request_id`, and its answer is `{choice, request_id?}`.
   */
  const answerRemote = async (question: { promptId: string | null; requestId: string | null; generation: number | null }, choice: 'once' | 'session' | 'deny', note?: string, what = 'that command'): Promise<boolean> => {
    try {
      let body: Record<string, unknown>;
      if (question.promptId !== null) {
        let generation = question.generation;
        if (generation === null) {
          // The question's frame did not carry the generation: the run's own status does (`execution_generation`).
          const status = await call(`/runs/${encodeURIComponent(remoteId)}`, {}, 10_000);
          const parsed = status.ok ? ((await readLimitedJson(status).catch(() => null)) as { execution_generation?: unknown } | null) : null;
          if (!status.ok) void status.body?.cancel().catch(() => undefined);
          if (typeof parsed?.execution_generation === 'number') generation = parsed.execution_generation;
        }
        body = { request_id: question.promptId, execution_generation: generation, choice };
      } else {
        body = { choice, ...(question.requestId ? { request_id: question.requestId } : {}) };
      }
      const res = await call(`/runs/${encodeURIComponent(remoteId)}/approval`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }, 15_000);
      if (!res.ok) {
        // Say why in the log, so the next refusal is read, not guessed: Hermes' error body is `{error: {message, code}}` and holds nothing secret.
        const refusal = (await readLimitedJson(res).catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null;
        scope.log(`runtime-hermes: run ${runId}: the program refused the answer (${choice}): status ${res.status}, code ${String(refusal?.error?.code ?? '?').slice(0, 60)}, ${String(refusal?.error?.message ?? '').slice(0, 120)}`);
        return false;
      }
      void res.body?.cancel().catch(() => undefined);
    } catch {
      return false;
    }
    const text = (note ?? '').trim();
    if (text !== '') {
      const line = choice === 'deny' ? `The person declined ${what} and wrote: ${text}` : `The person allowed ${what} and wrote: ${text}`;
      try {
        const res = await call(`/runs/${encodeURIComponent(remoteId)}/steer`, { method: 'POST', body: JSON.stringify({ input: line }), headers: { 'content-type': 'application/json' } }, 15_000);
        void res.body?.cancel().catch(() => undefined);
      } catch {
        /* the answer itself went through; the note is a courtesy */
      }
    }
    return true;
  };

  // The platform's own ceiling: the budget plus the grace. Past it the run is stopped, and the stream given a moment to say so.
  let timedOut = false;
  const abort = new AbortController();
  let ceiling: ReturnType<typeof setTimeout>;
  /** Starts the run's clock again for `ms`: the budget when the run starts, what was left of it when a person has answered a question the run asked. */
  const armCeiling = (ms: number): void => {
    clearTimeout(ceiling);
    ceiling = setTimeout(() => {
      timedOut = true;
      scope.log(`runtime-hermes: run ${runId} exceeded ${Math.round(budgetMs / 1000) + options.killGraceSeconds}s and was stopped`);
      void stop();
      setTimeout(() => abort.abort(), 5000).unref?.();
    }, ms);
    ceiling.unref?.();
  };
  armCeiling(budgetMs + options.killGraceSeconds * 1000);

  /** The events of the run, until a terminal one: the stream, reopened where it dropped; then the status endpoint when the stream will not stay. */
  async function* terminalAware(): AsyncGenerator<{ kind: 'event'; event: Record<string, unknown> } | { kind: 'end'; terminal: Terminal | null }> {
    let lastSeq = -1;
    let delivered = 0; // frames handed on so far: a stream that carries no `seq` is replayed from its start, and these are skipped
    for (let reopen = 0; reopen <= MAX_STREAM_REOPENS && !abort.signal.aborted; reopen += 1) {
      try {
        const res = await doFetch(`${base}/runs/${encodeURIComponent(remoteId)}/events${lastSeq >= 0 ? `?last_seq=${lastSeq}` : ''}`, {
          redirect: 'error',
          headers: { ...headers, ...ownTrace(), accept: 'text/event-stream', ...(lastSeq >= 0 ? { 'last-event-id': String(lastSeq) } : {}) },
          signal: abort.signal,
        });
        if (!res.ok || !res.body) {
          await res.body?.cancel().catch(() => undefined);
          break;
        }
        let skip = lastSeq >= 0 ? 0 : delivered;
        for await (const event of sseFrames(res.body)) {
          if (skip > 0) {
            skip -= 1;
            continue;
          }
          if (typeof event['seq'] === 'number') lastSeq = event['seq'];
          delivered += 1;
          yield { kind: 'event', event };
          const name = String(event['event'] ?? '');
          if (/^run\.(completed|failed|cancelled|interrupted)$/.test(name)) {
            yield { kind: 'end', terminal: { event: name, fields: event } };
            return;
          }
        }
      } catch (err) {
        if (err instanceof GatewayResponseTooLarge) {
          await stop();
          yield { kind: 'end', terminal: { event: 'run.failed', fields: { error: err.message, own: true } } };
          return;
        }
        if (abort.signal.aborted) break;
      }
      await sleep(Math.min(1000, retryUnitMs));
    }
    // The stream would not stay: ask for the run's status until it says how it ended.
    while (!abort.signal.aborted) {
      try {
        const res = await call(`/runs/${encodeURIComponent(remoteId)}`, {}, 10_000);
        if (res.ok) {
          const status = (await readLimitedJson(res).catch(() => null)) as Record<string, unknown> | null;
          const name = typeof status?.['status'] === 'string' ? status['status'] : '';
          if (name === 'completed' || name === 'failed' || name === 'cancelled' || name === 'interrupted') {
            yield { kind: 'end', terminal: { event: `run.${name}`, fields: status ?? {} } };
            return;
          }
        } else {
          await res.body?.cancel().catch(() => undefined);
          if (res.status === 404) break;
        }
      } catch {
        /* the gateway is down for now; the ceiling decides when to stop asking */
      }
      await sleep(POLL_MS * (retryUnitMs / 1000));
    }
    yield { kind: 'end', terminal: null };
  }

  /**
   * Questions the program ended by itself (`approval.expired {request_id, message}`), by request id. A question that has no id is told apart by its place in the stream:
   * each `approval.request` is numbered as it is read, and an `approval.expired` without an id belongs to the newest question read before it, so the end of one question is never
   * taken for the end of the next.
   */
  const expiredQuestions = new Map<string, string>();
  const expiredByNumber = new Map<number, string>();
  const numberOf = new WeakMap<object, number>();
  /**
   * Reads the stream ahead of the run job. The run job stops reading while it waits for a person to answer a question, and the program may end that
   * question on its own meanwhile; reading ahead is how the wait hears of it. What is read is queued, in order, for the job. The queue is bounded: past `EAGER_QUEUE_MAX`
   * the words of the answer (`message.delta`) are joined into the one before them, so a run that talks while the job waits cannot fill the memory; the questions, their ends
   * and the end of the run are never joined or dropped.
   */
  async function* eagerly<T extends { kind: string; event?: Record<string, unknown> }>(source: AsyncGenerator<T>): AsyncGenerator<T> {
    const queue: T[] = [];
    let done = false;
    let closed = false;
    let failure: unknown = null;
    let wake: (() => void) | null = null;
    let questions = 0;
    const poke = (): void => {
      const w = wake;
      wake = null;
      w?.();
    };
    void (async () => {
      try {
        for await (const item of source) {
          if (closed) break;
          const name = item.kind === 'event' && item.event !== undefined ? item.event['event'] : undefined;
          if (item.event !== undefined && name === 'approval.request') {
            questions += 1;
            numberOf.set(item.event, questions);
          } else if (item.event !== undefined && name === 'approval.expired') {
            const note = typeof item.event['message'] === 'string' && item.event['message'].trim() !== '' ? item.event['message'].trim().slice(0, 300) : 'The question ended without an answer, so it was refused.';
            if (typeof item.event['request_id'] === 'string') expiredQuestions.set(item.event['request_id'], note);
            else if (questions > 0) expiredByNumber.set(questions, note);
          }
          const last = queue[queue.length - 1];
          if (
            queue.length >= EAGER_QUEUE_MAX &&
            name === 'message.delta' &&
            typeof item.event?.['delta'] === 'string' &&
            last?.event !== undefined &&
            last.event['event'] === 'message.delta' &&
            typeof last.event['delta'] === 'string'
          ) {
            last.event = { ...last.event, delta: last.event['delta'] + item.event['delta'] };
            poke();
            continue;
          }
          queue.push(item);
          poke();
        }
      } catch (err) {
        failure = err;
      } finally {
        done = true;
        poke();
      }
    })();
    try {
      for (;;) {
        const next = queue.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (done) break;
        await new Promise<void>((resolve) => {
          wake = resolve;
          if (queue.length > 0 || done) poke();
        });
      }
      if (failure !== null) throw failure;
    } finally {
      closed = true;
    }
  }

  /** The words the bridge gives for an account-level failure (`reason`) and when the plan comes back (`resets_at`, ms since the epoch). */
  const accountFailureOf = (f: Record<string, unknown>): { failure: 'plan_limit' | 'needs_sign_in'; resetsAt: string | null } | null => {
    if (f['reason'] !== 'plan_limit' && f['reason'] !== 'needs_sign_in') return null;
    const at = typeof f['resets_at'] === 'number' && Number.isFinite(f['resets_at']) ? new Date(f['resets_at']).toISOString() : null;
    return { failure: f['reason'], resetsAt: f['reason'] === 'plan_limit' ? at : null };
  };
  /** What a result of a shared Claude runner adds for the run job (usage and pause); nothing for any other target. */
  const claudeMark = (f: Record<string, unknown>): { viaClaude?: NonNullable<Extract<BotRuntimeEvent, { type: 'result' }>['viaClaude']> } => {
    if (claudeRunner === undefined) return {};
    const account = accountFailureOf(f);
    const usage = f['usage'];
    const cost = usage !== null && typeof usage === 'object' && typeof (usage as Record<string, unknown>)['cost'] === 'number' ? ((usage as Record<string, number>)['cost'] ?? null) : null;
    return { viaClaude: { runner: claudeRunner, seconds: (Date.now() - startedAt) / 1000, cost, ...(account ? { failure: account.failure, resetsAt: account.resetsAt } : {}) } };
  };

  async function* events(): AsyncGenerator<BotRuntimeEvent> {
    const deltas: string[] = [];
    const tools = new Map<string, number>();
    let terminal: Terminal | null = null;
    let retried = false;
    try {
      for (;;) {
      for await (const item of eagerly(terminalAware())) {
        if (item.kind === 'end') {
          terminal = item.terminal;
          break;
        }
        const event = item.event;
        const name = String(event['event'] ?? '');
        if (name === 'message.delta' && typeof event['delta'] === 'string') {
          deltas.push(event['delta']);
          yield { type: 'text', text: event['delta'] };
        } else if (name === 'tool.started') {
          const started = toolFromFrame(event);
          tools.set(started.name, (tools.get(started.name) ?? 0) + 1);
          yield started;
        } else if (name === 'tool.completed') {
          yield toolResultFromFrame(event);
        } else if (name === 'step.update') {
          const step = stepFromFrame(event);
          if (step !== null) yield step;
        } else if (name === 'agent.update') {
          const agent = agentFromFrame(event);
          if (agent !== null) yield agent;
        } else if (name === 'plan.update') {
          const plan = planFromFrame(event);
          if (plan !== null) yield plan;
        } else if (name === 'thinking') {
          yield thinkingFromFrame(event);
        } else if (name === 'run.notice') {
          const notice = noticeFromFrame(event);
          if (notice !== null) yield notice;
        } else if (name === 'approval.request') {
          // Hermes is waiting inside the run for a person. The run's clock stops while a person decides (the run job re-arms it by answering).
          const pausedAt = Date.now();
          clearTimeout(ceiling);
          const requestId = typeof event['request_id'] === 'string' ? event['request_id'] : null;
          const promptId = typeof event['prompt_id'] === 'string' && event['prompt_id'] !== '' ? event['prompt_id'] : null;
          const generation = typeof event['execution_generation'] === 'number' && Number.isInteger(event['execution_generation']) ? event['execution_generation'] : null;
          const choices = Array.isArray(event['choices']) ? event['choices'].filter((c): c is string => typeof c === 'string') : ['once', 'deny'];
          yield {
            type: 'approval',
            command: typeof event['command'] === 'string' ? event['command'] : '',
            description: typeof event['description'] === 'string' ? event['description'] : '',
            choices,
            ...approvalExtras(event),
            // The program ended the question itself (the bridge cuts a wait at its limit and sends `approval.expired`): the run job stops waiting and refuses.
            expired: () => (requestId !== null ? (expiredQuestions.get(requestId) ?? null) : (expiredByNumber.get(numberOf.get(event) ?? -1) ?? null)),
            answer: async (choice, note) => {
              const sent = await answerRemote({ promptId, requestId, generation }, choice, note, event['kind'] === 'switch_mode' ? 'that plan' : 'that command');
              // What was left of the budget when the run stopped to ask, and the grace again: the answer does not eat the time the work needs.
              const left = Math.max(60_000, budgetMs - (pausedAt - startedAt));
              if (!finished) armCeiling(left + options.killGraceSeconds * 1000);
              return sent;
            },
          };
        }
      }
      // A pod evicted mid-run leaves Hermes' record of that execution as "unknown", and the session of the thread is reused, so every later
      // run of the bot in this thread fails at once with `unknown_execution` (or `revision_conflict`). Before any output, start once more on a
      // fresh session named after this run (a retry of the same platform run reuses it). A request the model gateway's guard blocked ("Content
      // blocked: …", a key-like string the bot printed) is the same case: the string stays in the session's history and is sent again with every
      // later run of the thread, so each one fails in a second until the bot starts over on a session without it. The thread's own session id is not remembered: the next
      // run of the bot in the thread fails once the same way and is retried the same way, one cheap failed start per run, and no storage is added.
      const stale =
        !retried &&
        deltas.length === 0 &&
        tools.size === 0 &&
        terminal !== null &&
        terminal.event === 'run.failed' &&
        typeof terminal.fields['error'] === 'string' &&
        /unknown_execution|revision_conflict|content blocked/i.test(terminal.fields['error']) &&
        !timedOut &&
        !stopping &&
        !abort.signal.aborted;
      if (!stale) break;
      retried = true;
      const next = await startRemote(JSON.stringify({ ...runBody, session_id: `${String(runBody['session_id'])}:r${runId}` }), `${runId}:fresh`);
      if ('handle' in next) break; // the first failure is reported
      scope.log(`runtime-hermes: run ${runId}: the Hermes session of this thread was stale (unknown_execution) or blocked by the guard; started again on a fresh session`);
      remoteId = next.id;
      terminal = null;
      }
    } finally {
      clearTimeout(ceiling);
    }
    const streamed = deltas.join('').trim();
    finished = terminal !== null && terminal.fields['own'] !== true;
    if (terminal === null) {
      yield {
        type: 'result',
        text: streamed,
        ok: false,
        error: timedOut ? 'the run was stopped at its time limit' : "lost touch with the bot's Hermes before the run ended",
        ...(timedOut ? { failure: 'timeout' as const } : { failure: 'hermes_unreachable' as const }),
        tokens: null,
      };
      return;
    }
    const f = terminal.fields;
    if (terminal.event === 'run.completed') {
      const output = typeof f['output'] === 'string' && f['output'].trim() !== '' ? f['output'] : streamed;
      yield { type: 'result', text: output, ok: true, tokens: tokensOf(f['usage']), ...endOfTurn(f), ...claudeMark(f) };
      return;
    }
    const error =
      terminal.event === 'run.cancelled'
        ? timedOut ? 'the run was stopped at its time limit' : 'the run was stopped'
        : terminal.event === 'run.interrupted'
          ? "the bot's Hermes restarted during the run"
          : f['own'] === true && typeof f['error'] === 'string' ? f['error'] : f['error'] === undefined ? "the run failed on the bot's Hermes" : "the run failed on the bot's Hermes (its message is not repeated)";
    // A shared Claude runner that reports a standing account failure: say it in a plain line, once, and let the run job pause the runner.
    const account = claudeRunner !== undefined ? accountFailureOf(f) : null;
    if (account !== null) {
      const who = targetAgent === 'codex' ? { plan: 'ChatGPT', program: 'Codex' } : { plan: 'Claude', program: 'Claude' };
      const line = account.failure === 'plan_limit' ? `The ${who.plan} plan's limit was reached${account.resetsAt ? `; it resets at ${account.resetsAt.slice(11, 16)} UTC` : ''}.` : `${who.program} refused the sign-in of this runner. An admin has to upload a new sign-in file.`;
      yield { type: 'result', text: streamed, ok: false, error: line, failure: 'runner_refused', refusal: { runner: claudeRunner!, reason: account.failure, line }, tokens: null, ...claudeMark(f) };
      return;
    }
    // The agent bridge's own plain sentences (our code, not a remote program) say why in a way the notice can use; its text is shown nowhere.
    const bridgeFailure = claudeRunner !== undefined && terminal.event === 'run.failed' ? bridgeFailureOf(typeof f['error'] === 'string' ? f['error'] : undefined) : null;
    // The bridge marks a run that ended after a refused question `denied` (P26-02); the run job knows who said No and to what, and says it in the thread.
    const denied = terminal.event === 'run.failed' && f['reason'] === 'denied';
    yield {
      type: 'result',
      text: streamed,
      ok: false,
      error,
      ...(timedOut ? { failure: 'timeout' as const } : terminal.event === 'run.interrupted' ? { failure: 'hermes_unreachable' as const } : denied ? { failure: 'denied' as const } : bridgeFailure !== null ? { failure: bridgeFailure } : {}),
      tokens: tokensOf(f['usage']),
      ...claudeMark(f),
    };
  }

  return {
    stop: async () => {
      clearTimeout(ceiling);
      await stop();
    },
    events: markPodResult(events(), target),
  };
}

/** The name a pod's runs are reported under when the pod was reached by a connection and not through a runner of the catalog (the runner an adopted pod connection becomes). */
export const DEFAULT_POD_RUNNER = 'team-pod';

/** A run served by the team's own pod says so on its `result`, so the run job can check that the model gateway counted it (P19-10). A gateway of the customer's own is not marked. */
async function* markPodResult(events: AsyncGenerator<BotRuntimeEvent>, target: GatewayTarget): AsyncGenerator<BotRuntimeEvent> {
  for await (const event of events) {
    yield event.type === 'result' && target.kind === 'managed' ? { ...event, viaPod: { runner: target.runner ?? DEFAULT_POD_RUNNER } } : event;
  }
}
