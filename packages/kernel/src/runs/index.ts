import { createHash, randomBytes } from 'node:crypto';
import type { CapabilityDecision, CapabilityHandler, PluginRuns, PluginTx, ToolDescriptor, ToolSource } from '@manythreads/sdk';
import { RunEndedError, guardPluginTx } from '@manythreads/sdk';

export { RunEndedError };
import type { ActorId, RunId, WorkspaceId } from '@manythreads/shared';
import type pg from 'pg';
import type { AuthorizeContext, CapabilityBroker } from '../capabilities/broker.ts';
import type { CapabilityRegistry } from '../capabilities/registry.ts';
import type { ExtensionRegistry } from '../plugins/registries.ts';
import { withActor, withSystem } from '../db/with-actor.ts';
import { emit } from '../events/index.ts';
import type { Actor } from '../db/with-actor.ts';
import type { BotRunHandle, OpenRunInput } from '@manythreads/sdk';

// The MCP gateway's door (PLAN P5-09, decision in docs/spikes/per-run-scoping.md): one run, one endpoint URL and
// one credential — so a tool call can always be resolved back to the run, the bot and the person who asked.
//
// Who runs where:
//   * `open`, `resolve` and `close` are the system actor: `mcp_run_tokens` is a credential table (RLS: system,
//     no grant to manythreads_app) and the run row must be writable before any actor exists.
//   * `asBot` is one transaction as the run's bot with `app.run_id` set — the RLS policies and the
//     `run_source_log` insert (`run_id = app.run_id()`) both key on it.
//   * `asReader` is the same transaction as the *asking person* when the run has one, because a read must see
//     what the asker sees, never more; the capability check still goes through the bot's allowlist.
//
// Nothing here trusts the caller's word: the bot, its actor row and the team are read from the database, and the
// asker must be a person actor of the same workspace who is on the run's team.

/** The default lifetime of a run's endpoint, when the caller does not say (matches `MCP_RUN_TTL_SECONDS`). */
export const DEFAULT_RUN_TTL_SECONDS = 900;
export const MAX_RUN_TTL_SECONDS = 3600;
/** The most JSON bytes a decision line's detail may hold (the table's CHECK is 2000 bytes of the stored form; this leaves room for it). */
export const DECISION_DETAIL_MAX_BYTES = 1500;

export interface RunServiceOptions {
  /** manythreads_app pool: the transactions tool calls run in. */
  pool: pg.Pool;
  /** manythreads_system pool: opening, resolving and ending a run. */
  systemPool: pg.Pool;
  registry: CapabilityRegistry;
  broker: CapabilityBroker;
  /** Capability implementations by name (`ctx.capabilities.register`), read at call time. */
  handlers: ReadonlyMap<string, { plugin: string; handler: CapabilityHandler }>;
  /** Sources of tools other than handlers (`ctx.toolSources.register`), read at call time. A tool a source offers is a capability of the registry like any other. */
  toolSources?: Pick<ExtensionRegistry<ToolSource>, 'values'>;
}

interface RunRow {
  run_id: string;
  bot_id: string;
  bot_actor_id: string;
  team_id: string;
  workspace_id: string;
  trigger_type: string;
  asker_id: string | null;
  expires_at: Date;
  rehearsal: boolean;
  [key: string]: unknown;
}

const sha256 = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

/** 256 random bits, base64url: shown once to the runtime, stored as its sha256 and nothing else. */
export const newRunToken = (): string => randomBytes(32).toString('base64url');

/** The sha256 a run token is compared by; exported for the gateway's own tests and docs. */
export const hashRunToken = sha256;

const botActor = (run: BotRunHandle): Actor => ({
  kind: 'bot',
  id: run.botActorId as ActorId,
  workspaceId: run.workspaceId as WorkspaceId,
  runId: run.runId as RunId,
  trigger: run.trigger,
});

export function createRunService(options: RunServiceOptions): PluginRuns {
  const { pool, systemPool, registry, broker, handlers } = options;
  const sourceOf = (tool: string): ToolSource | undefined => options.toolSources?.values().find((s) => s.tools.some((t) => t.name === tool));
  const system = { pool: systemPool };

  /** True while the run is `running`: one primary-key read as the system role. Every door below asks it first — a run that was closed (by the stale-run
   * reaper, by an approval's re-run waiting for it, by its own client) takes no more actions from a worker that still holds its handle. */
  const live = async (runId: string): Promise<boolean> =>
    withSystem(async (tx) => (await tx.query("SELECT 1 FROM app.bot_runs WHERE id = $1::uuid AND status = 'running' AND ended_at IS NULL", [runId])).rows.length > 0, system);

  /**
   * The live run a transaction acts for, read as the system role: the transaction's actor must BE that run's bot (a write) or the person who asked (a read), so a
   * transaction opened for one run cannot be used to call a source's tool on behalf of another. Fails closed: no run, an ended run or a mismatch throws.
   */
  const runOfTransaction = async (tx: PluginTx): Promise<BotRunHandle> => {
    const actor = tx.actor as Actor;
    if (!actor.runId) throw new Error('a tool of a source can only be called inside a run');
    const row = await withSystem(
      async (sys) =>
        (
          await sys.query<RunRow>(
            `SELECT r.id AS run_id, r.bot_id, t.expires_at, r.team_id, r.workspace_id, r.trigger_type, r.asker_id, r.rehearsal, a.id AS bot_actor_id
               FROM app.bot_runs r
               JOIN app.mcp_run_tokens t ON t.run_id = r.id
               JOIN app.actors a ON a.kind = 'bot' AND a.ref_id = r.bot_id
              WHERE r.id = $1::uuid AND r.status = 'running' AND r.ended_at IS NULL
              ORDER BY t.expires_at DESC LIMIT 1`,
            [actor.runId],
          )
        ).rows[0],
      system,
    );
    if (!row) throw new RunEndedError(actor.runId);
    const acts = (actor.kind === 'bot' && actor.id === row.bot_actor_id) || (actor.kind === 'person' && actor.id === row.asker_id);
    if (!acts || actor.workspaceId !== row.workspace_id) throw new Error('the transaction does not act for that run');
    return {
      runId: row.run_id,
      botId: row.bot_id,
      botActorId: row.bot_actor_id,
      teamId: row.team_id,
      workspaceId: row.workspace_id,
      trigger: row.trigger_type,
      askerActorId: row.asker_id,
      expiresAt: row.expires_at.toISOString(),
      ...(row.rehearsal ? { rehearsal: true } : {}),
    } satisfies BotRunHandle;
  };

  return {
    async open(input: OpenRunInput): Promise<{ run: BotRunHandle; token: string }> {
      const ttl = Math.min(Math.max(input.ttlSeconds ?? DEFAULT_RUN_TTL_SECONDS, 30), MAX_RUN_TTL_SECONDS);
      const token = newRunToken();
      const run = await withSystem(async (tx) => {
        const bot = (
          await tx.query<{ id: string; actor_id: string }>(
            `SELECT b.id, a.id AS actor_id FROM app.bots b
               JOIN app.actors a ON a.kind = 'bot' AND a.ref_id = b.id
              WHERE b.id = $1 AND (b.team_id = $2 OR b.scope = 'workspace') AND b.workspace_id = $3`,
            [input.botId, input.teamId, input.workspaceId],
          )
        ).rows[0];
        // a workspace bot (the one Brain) has no team: it runs in the context team given, which must be a team of the same workspace (the table's trigger checks it again)
        if (!bot) throw new Error('the run has no bot on that team in that workspace');
        if (input.askerActorId !== undefined && input.askerActorId !== null) {
          const asker = (
            await tx.query<{ id: string }>(
              `SELECT a.id FROM app.actors a
                 JOIN app.team_members m ON m.actor_id = a.id AND m.team_id = $3
                WHERE a.id = $1 AND a.kind = 'person' AND a.workspace_id = $2`,
              [input.askerActorId, input.workspaceId, input.teamId],
            )
          ).rows[0];
          if (!asker) throw new Error('the asker is not a person of that team in that workspace');
        }
        const inserted = (
          await tx.query<{ id: string }>(
            `INSERT INTO app.bot_runs (workspace_id, bot_id, team_id, trigger_type, asker_id, thread_id, channel_id, reply_root_id, delegation_depth, job_id, rehearsal, task_id, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'running') RETURNING id`,
            [
              input.workspaceId,
              input.botId,
              input.teamId,
              input.trigger,
              input.askerActorId ?? null,
              input.threadId ?? null,
              input.channelId ?? null,
              input.replyRootId ?? null,
              Math.max(0, Math.floor(input.delegationDepth ?? 0)),
              input.jobId ?? null,
              input.rehearsal === true,
              input.taskId ?? null,
            ],
          )
        ).rows[0];
        if (!inserted) throw new Error('the run insert answered no row');
        // Only a run that works on a card is announced (a board shows the bot at work); the end is `bots.run.closed`.
        if (input.taskId) {
          await emit(tx, {
            type: 'bots.run.opened',
            schemaVersion: 1,
            workspaceId: input.workspaceId,
            teamId: input.teamId,
            botId: input.botId,
            runId: inserted.id,
            trigger: input.trigger,
            taskId: input.taskId,
          });
        }
        const minted = (
          await tx.query<{ expires_at: Date }>(
            `INSERT INTO app.mcp_run_tokens (run_id, bot_id, token_hash, expires_at)
             VALUES ($1, $2, $3, now() + make_interval(secs => $4)) RETURNING expires_at`,
            [inserted.id, input.botId, sha256(token), ttl],
          )
        ).rows[0];
        if (!minted) throw new Error('the run token insert answered no row');
        const handle: BotRunHandle = {
          runId: inserted.id,
          botId: bot.id,
          botActorId: bot.actor_id,
          teamId: input.teamId,
          workspaceId: input.workspaceId,
          trigger: input.trigger,
          askerActorId: input.askerActorId ?? null,
          expiresAt: minted.expires_at.toISOString(),
          ...(input.rehearsal === true ? { rehearsal: true } : {}),
        };
        return handle;
      }, system);
      return { run, token };
    },

    async resolve(tokenHash: Buffer): Promise<BotRunHandle | null> {
      return withSystem(async (tx) => {
        const row = (
          await tx.query<RunRow>(
            `SELECT t.run_id, t.bot_id, t.expires_at, r.team_id, r.workspace_id, r.trigger_type, r.asker_id, r.rehearsal,
                    a.id AS bot_actor_id
               FROM app.mcp_run_tokens t
               JOIN app.bot_runs r ON r.id = t.run_id
               JOIN app.actors a ON a.kind = 'bot' AND a.ref_id = t.bot_id
              WHERE t.token_hash = $1 AND t.revoked_at IS NULL AND t.expires_at > now() AND r.status = 'running'`,
            [tokenHash],
          )
        ).rows[0];
        if (!row) return null;
        return {
          runId: row.run_id,
          botId: row.bot_id,
          botActorId: row.bot_actor_id,
          teamId: row.team_id,
          workspaceId: row.workspace_id,
          trigger: row.trigger_type,
          askerActorId: row.asker_id,
          expiresAt: row.expires_at.toISOString(),
          ...(row.rehearsal ? { rehearsal: true } : {}),
        } satisfies BotRunHandle;
      }, system);
    },

    // The bot's one open run, for a gateway profile that holds only the bot's token. A run of a queue job counts, and so does a `drop` run (the Archivist's, opened in-process with
    // no job: `inbox.read` / `memory.recall` reach it only through this); so do the Scribe's `meeting_ended` run and a note-taker's `meeting_question` run (opened in-process by the meetings
    // provider, no job of their own); the other jobless runs (a failure notice, an approval's re-run, a rehearsal) call with their own token.
    // Leaving `drop` out answered every tool call of an Archivist `no_open_run` (live, p0712).
    async openRunOf(botId: string): Promise<BotRunHandle | null> {
      return withSystem(async (tx) => {
        const rows = (
          await tx.query<RunRow>(
            `SELECT r.id AS run_id, r.bot_id, t.expires_at, r.team_id, r.workspace_id, r.trigger_type, r.asker_id, r.rehearsal, a.id AS bot_actor_id
               FROM app.bot_runs r
               JOIN app.mcp_run_tokens t ON t.run_id = r.id AND t.revoked_at IS NULL AND t.expires_at > now()
               JOIN app.actors a ON a.kind = 'bot' AND a.ref_id = r.bot_id
              WHERE r.bot_id = $1::uuid AND r.status = 'running' AND r.ended_at IS NULL AND (r.job_id IS NOT NULL OR r.trigger_type IN ('drop', 'meeting_ended', 'meeting_question'))
              ORDER BY r.started_at DESC, r.id DESC LIMIT 2`,
            [botId],
          )
        ).rows;
        if (rows.length > 1) {
          const err = new Error(`bot ${botId} has more than one open job run`);
          err.name = 'AmbiguousRunError';
          throw err;
        }
        const row = rows[0];
        if (!row) return null;
        return {
          runId: row.run_id,
          botId: row.bot_id,
          botActorId: row.bot_actor_id,
          teamId: row.team_id,
          workspaceId: row.workspace_id,
          trigger: row.trigger_type,
          askerActorId: row.asker_id,
          expiresAt: row.expires_at.toISOString(),
          ...(row.rehearsal ? { rehearsal: true } : {}),
        } satisfies BotRunHandle;
      }, system);
    },

    async extend(runId: string, seconds: number): Promise<boolean> {
      const ttl = Math.min(Math.max(Math.floor(seconds), 30), MAX_RUN_TTL_SECONDS);
      return withSystem(async (tx) => {
        const res = await tx.query(
          `UPDATE app.mcp_run_tokens t SET expires_at = greatest(t.expires_at, now() + make_interval(secs => $2))
             FROM app.bot_runs r
            WHERE t.run_id = $1::uuid AND t.revoked_at IS NULL AND r.id = t.run_id AND r.status = 'running'`,
          [runId, ttl],
        );
        return (res.rowCount ?? 0) > 0;
      }, system);
    },

    async close(runId: string, status: 'done' | 'failed' | 'stopped'): Promise<boolean> {
      return withSystem(async (tx) => {
        const ended = await tx.query<{ workspace_id: string; team_id: string; bot_id: string; trigger_type: string }>(
          `UPDATE app.bot_runs SET status = $2, ended_at = now() WHERE id = $1 AND status = 'running'
           RETURNING workspace_id, team_id, bot_id, trigger_type`,
          [runId, status],
        );
        await tx.query(`UPDATE app.mcp_run_tokens SET revoked_at = now() WHERE run_id = $1 AND revoked_at IS NULL`, [runId]);
        const row = ended.rows[0];
        // One event per run, from the transition out of `running` (a repeated close finds no row and writes nothing). Ids and the trigger only.
        if (row) {
          await emit(tx, {
            type: 'bots.run.closed',
            schemaVersion: 1,
            workspaceId: row.workspace_id,
            teamId: row.team_id,
            botId: row.bot_id,
            runId,
            trigger: row.trigger_type,
            status,
          });
        }
        return row !== undefined;
      }, system);
    },

    async asBot<T>(run: BotRunHandle, fn: (tx: PluginTx) => Promise<T>): Promise<T> {
      if (!(await live(run.runId))) throw new RunEndedError(run.runId);
      return withActor(botActor(run), (tx) => fn(guardPluginTx(tx as unknown as PluginTx)), { pool });
    },

    async asApproved<T>(run: BotRunHandle, capability: string, fn: (tx: PluginTx) => Promise<T>): Promise<T> {
      if (!(await live(run.runId))) throw new RunEndedError(run.runId);
      return withActor({ ...botActor(run), approvedCapability: capability }, (tx) => fn(guardPluginTx(tx as unknown as PluginTx)), { pool });
    },

    async asReader<T>(run: BotRunHandle, fn: (tx: PluginTx) => Promise<T>): Promise<T> {
      if (!(await live(run.runId))) throw new RunEndedError(run.runId);
      if (run.askerActorId === null) return withActor(botActor(run), (tx) => fn(guardPluginTx(tx as unknown as PluginTx)), { pool });
      const actor: Actor = {
        kind: 'person',
        id: run.askerActorId as ActorId,
        workspaceId: run.workspaceId as WorkspaceId,
        runId: run.runId as RunId,
        trigger: run.trigger,
      };
      return withActor(actor, (tx) => fn(guardPluginTx(tx as unknown as PluginTx)), { pool });
    },

    async authorize(run: BotRunHandle, capability: string, context: AuthorizeContext = {}): Promise<CapabilityDecision> {
      // An ended run is denied, not an exception: the caller gets the answer it already handles (and the denial is not an audit line about a bot)
      if (!(await live(run.runId))) return { allowed: false, reason: 'the run has ended', needsApproval: false };
      return broker.authorize(botActor(run), capability, { ...context, trigger: context.trigger ?? run.trigger });
    },

    async may(run: BotRunHandle, capability: string, context: AuthorizeContext = {}, options: { alreadyLive?: boolean } = {}): Promise<CapabilityDecision> {
      // `alreadyLive`: the caller resolved the run's token in this very request (a listing asks once per capability): no second read per call
      if (options.alreadyLive !== true && !(await live(run.runId))) return { allowed: false, reason: 'the run has ended', needsApproval: false };
      return broker.check(botActor(run), capability, { ...context, trigger: context.trigger ?? run.trigger });
    },

    async mayEach(run: BotRunHandle, capabilities: readonly string[], options: { alreadyLive?: boolean } = {}): Promise<ReadonlyMap<string, CapabilityDecision>> {
      const answers = new Map<string, CapabilityDecision>();
      if (options.alreadyLive !== true && !(await live(run.runId))) {
        for (const capability of capabilities) answers.set(capability, { allowed: false, reason: 'the run has ended', needsApproval: false });
        return answers;
      }
      if (capabilities.length === 0) return answers;
      const check = await broker.checker(botActor(run));
      for (const capability of capabilities) answers.set(capability, await check(capability, { trigger: run.trigger }));
      return answers;
    },

    catalog(): readonly ToolDescriptor[] {
      // a capability has an implementation when a plugin registered a handler for it or a tool source offers it (the two never overlap: the kernel refuses it)
      return registry
        .list()
        .filter((c) => handlers.has(c.name) || sourceOf(c.name) !== undefined)
        .map((c) => ({ name: c.name, destructive: c.destructive }));
    },

    async invoke(tx: PluginTx, capability: string, input: Record<string, unknown>): Promise<unknown> {
      const registered = handlers.get(capability);
      if (registered) return registered.handler(input, tx);
      const source = sourceOf(capability);
      if (!source) throw new Error(`no plugin implements the capability "${capability}"`);
      // A tool of a source acts for a run: which bot, which team and which asker are read from the run's own row (the transaction names the run), never from the caller.
      const run = await runOfTransaction(tx);
      return source.call(tx, run, capability, input);
    },

    async inheritSources(run: BotRunHandle, fromRunId: string): Promise<number> {
      return withSystem(async (tx) => {
        // The source is a run that has ended (its log can no longer grow, so the copy is whole) and the target one that is live (it is the run the
        // lines are for); both are the same bot's, on the same team.
        const same = await tx.query<{ src_ended: boolean; dst_live: boolean }>(
          `SELECT (a.status <> 'running' AND a.ended_at IS NOT NULL) AS src_ended, (b.status = 'running' AND b.ended_at IS NULL) AS dst_live
             FROM app.bot_runs a JOIN app.bot_runs b ON b.bot_id = a.bot_id AND b.team_id = a.team_id AND b.workspace_id = a.workspace_id
            WHERE a.id = $1::uuid AND b.id = $2::uuid AND a.id <> b.id`,
          [fromRunId, run.runId],
        );
        const rel = same.rows[0];
        if (!rel) throw new Error('a run can only inherit the source log of another run of the same bot');
        if (!rel.src_ended) throw new Error('a run can only inherit the source log of a run that has ended');
        if (!rel.dst_live) throw new Error('a run can only inherit a source log while it is itself running');
        // One statement, every distinct line, appended after whatever the run has already logged (an advisory lock per run, as the append door takes).
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1::uuid::text))', [run.runId]);
        const copied = await tx.query(
          `INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope)
           SELECT $2::uuid,
                  (coalesce((SELECT max(x.seq) + 1 FROM app.run_source_log x WHERE x.run_id = $2::uuid), 0)
                   + row_number() OVER (ORDER BY s.first_seq) - 1)::integer,
                  s.source_type, s.source_ref, s.scope
             FROM (SELECT source_type, source_ref, scope, min(seq) AS first_seq
                     FROM app.run_source_log WHERE run_id = $1::uuid GROUP BY source_type, source_ref, scope) s`,
          [fromRunId, run.runId],
        );
        return copied.rowCount ?? 0;
      }, system);
    },

    async logIntercept(tx: PluginTx, intercept: { capability: string; target: string | null; wouldWait: boolean }): Promise<number> {
      // The same shape as `logSource`: one definer statement that takes the run from `app.run_id()` (a caller cannot name another run) and refuses a run
      // that is not a rehearsal, so a normal run can never write a line that says "not done".
      const res = await tx.query<{ seq: number }>('SELECT app.rehearsal_intercept_append($1, $2, $3) AS seq', [
        intercept.capability,
        intercept.target,
        intercept.wouldWait,
      ]);
      const seq = res.rows[0]?.seq;
      if (seq === undefined) throw new Error('the rehearsal intercept append answered no row');
      return seq;
    },

    async logDecision(
      tx: PluginTx,
      decision: { kind: 'gate' | 'guard' | 'tool'; subject: string; outcome: string; target: string | null; messageId: string | null; detail: Record<string, unknown> },
    ): Promise<number> {
      // The same shape as `logIntercept`: one definer statement that takes the run from `app.run_id()`, so a caller cannot write a decision of another run.
      // The table refuses a detail over 2000 bytes (a CHECK), and a refused insert would lose the whole line. So the detail is capped here, well under that: a detail that does not fit
      // is replaced by `{ truncated: true }`, which the replay reads as "not all of this was kept" and never judges.
      let detail = JSON.stringify(decision.detail);
      if (Buffer.byteLength(detail, 'utf8') > DECISION_DETAIL_MAX_BYTES) detail = JSON.stringify({ truncated: true });
      const res = await tx.query<{ seq: number }>('SELECT app.run_decision_append($1, $2, $3, $4, $5::uuid, $6::jsonb) AS seq', [
        decision.kind,
        decision.subject,
        decision.outcome,
        decision.target,
        decision.messageId,
        detail,
      ]);
      const seq = res.rows[0]?.seq;
      if (seq === undefined) throw new Error('the run decision append answered no row');
      return seq;
    },

    async logSource(tx: PluginTx, source: { sourceType: string; sourceRef: string; scope: 'team' | 'channel' | 'person' }): Promise<number> {
      // One statement through the table's append door (`app.run_source_log_append`, bots 0004): the next position is
      // read as the system role inside it, because a bot actor cannot see the lines it just wrote — the plain
      // `INSERT ... RETURNING` fails the SELECT policy on the row it returns, and computing `max(seq)` in the
      // caller's transaction would count every line as the first. The line is written in the run's own transaction,
      // so it commits with the read that produced it.
      const res = await tx.query<{ seq: number }>('SELECT app.run_source_log_append($1, $2, $3) AS seq', [
        source.sourceType,
        source.sourceRef,
        source.scope,
      ]);
      const seq = res.rows[0]?.seq;
      if (seq === undefined) throw new Error('the run source log append answered no row');
      return seq;
    },
  };
}
