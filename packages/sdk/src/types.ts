import type { ErrorCode, ExtensionPoint, PluginManifest, Recipe, SetupProfile, TeamTemplate } from '@manythreads/shared';
import type { ZodType } from 'zod';
import type { PluginAccess, PluginLinks, PluginReadState, PluginRealtime } from './cohesion.ts';
import type { EgressDecision, EgressHook, EgressInput } from './egress.ts';
import type { PluginToolSources } from './tool-sources.ts';

/** What a plugin sees of a database transaction: queries inside one actor transaction, nothing else. */
export interface PluginTx {
  readonly actor: { readonly kind: 'person' | 'bot' | 'system'; readonly id: string; readonly workspaceId: string };
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: R[] }>;
}

/** An event as stored: the registry-validated envelope plus its payload fields. */
export interface PluginEvent {
  type: string;
  schemaVersion: number;
  [field: string]: unknown;
}

/**
 * What the event log knows about a delivered event beyond its fields: the event row's id, when it was written, which actor wrote it and for which
 * team. Passed to a subscriber as a third argument (a subscriber that does not need it ignores it).
 */
export interface EventMeta {
  eventId: string;
  occurredAt: Date;
  actorId: string;
  teamId: string | null;
}

export type EventHandler = (event: PluginEvent, tx: PluginTx, meta?: EventMeta) => void | Promise<void>;

/** The kernel's `emit(tx, event)`, as plugins see it. Validation against the event registry happens there. */
export type EmitEvent = (tx: PluginTx, event: PluginEvent) => Promise<unknown>;

/** `EmitEvent` for many events at once: one validation pass and a fixed number of statements, whatever the count. */
export type EmitManyEvents = (tx: PluginTx, events: readonly PluginEvent[]) => Promise<unknown>;

export interface HookInput {
  /** The event type being persisted. (`pre_egress` hooks take an `EgressInput`, see ./egress.ts.) */
  subject: string;
  payload: Record<string, unknown>;
}
/** Return a replacement input to rewrite, nothing to pass through, or throw to block. */
export type Hook = (input: HookInput, tx: PluginTx) => HookInput | void | Promise<HookInput | void>;

export const PROVIDER_KINDS = [
  'identity',
  'memory',
  'bot_runtime',
  'storage',
  'llm',
  'knowledge',
  'viewer',
  /** The team repo's one writer (repo-git): `RepoProvider` in ./repo.ts. */
  'repo',
  /** The one handler for `needsApproval` (approvals plugin): `ApprovalProvider` in ./approvals.ts. */
  'approvals',
  /** The one path a channel message is written on (channels plugin): `MessageProvider` in ./messages.ts. */
  'messages',
  /** The connected runners of a team, and the one way to send a job to one (runners plugin): `RunnerDoor` in ./runner.ts. */
  'runner',
  /** The managed Hermes pod's profile specs (runtime-hermes): `HermesProfilesProvider` in ./hermes-profiles.ts. */
  'hermes.profiles',
  /** Where a project's GitHub push token lives (hermes-pods): `ProjectCredentialsProvider` in ./project-credentials.ts. */
  'project.credentials',
  /** A team's role tags as mention groups (teams plugin): `RoleGroupProvider` in ./role-groups.ts. */
  'role.groups',
  /** What a bot's MCP tool list is right now, as a digest (gateway-mcp): `McpToolsProvider` in ./mcp-tools.ts. */
  'mcp.tools',
  /** When a person was last seen (presence): `PresenceProvider` in ./presence.ts. */
  'presence',
  /** Where a bot's run goes, by runner name (bot-runners): `BotRunnersProvider` in ./bot-runners.ts. */
  'bot.runners',
  /** The cluster's machines and where the team Hermes pods stand on them (hermes-pods): `RunnerNodesProvider` in ./runner-nodes.ts. */
  'runner.nodes',
  /** Where the Claude Code runners' pods stand, and the admin's confirmation of a move (claude-pods): `ClaudePodsProvider` in ./claude-pods.ts. */
  'claude.pods',
  /** The team's deployer kubeconfig: which Secret holds it, and its text for a machine that cannot mount it (hermes-pods): `DeployKubeconfigProvider` in ./deploy-kubeconfig.ts. */
  'deploy.kubeconfig',
  /** Turns one inbox item's text into proposed memory concepts (the Archivist, P8-18): `InboxDistiller` in ./inbox.ts. */
  'inbox.distiller',
  /** Checks a received bundle and files it under memory/shared/ (memory-share, P8-25): `InboxImporter` in ./inbox.ts. */
  'inbox.importer',
  /** One step of the bot page's Deploy action (P8-34), registered by the plugin that owns it: `DeployStep` in ./deploy.ts. */
  'deploy.step',
  /** The media server that carries a voice room's audio (media-livekit): `MediaProvider` in ./media.ts. */
  'media',
  /** A person's own text files (files plugin): `PersonalFilesProvider` in ./personal-files.ts. */
  'personal.files',
  /** Runs a bot for a meeting: the Scribe's or the note-taker's notes, and the note-taker's answers (runtime-hermes): `MeetingRunsProvider` in ./meeting-runs.ts. */
  'meeting.runs',
  /** Files one markdown item into a team's memory inbox on the platform's behalf, as a voice room's notes (memory-inbox): `InboxDropper` in ./inbox.ts. */
  'inbox.dropper',
  /** The threads a person bookmarked (bookmarks, P36-08): `BookmarksProvider` in ./bookmarks.ts. */
  'bookmarks',
  /** A person's calendar at Google or Microsoft: events, free/busy (connections, Bundle D): `CalendarConnector` in ./connectors.ts. */
  'connector.calendar',
  /** A person's documents at Notion, Confluence, Drive, SharePoint, OneDrive, Dropbox or Box, read only (connections, Bundle D): `DocumentsConnector` in ./connectors.ts. */
  'connector.documents',
] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export interface ProviderImpl {
  id: string;
  [member: string]: unknown;
}

export interface CommandDefinition {
  /** Slash-command name without the slash. */
  name: string;
  description?: string;
  run(args: string, tx: PluginTx): void | Promise<void>;
}

export interface TriggerDefinition {
  /** Trigger type a bot can bind to (spec §7.2). */
  name: string;
  description?: string;
}

export interface ComponentDefinition {
  name: string;
  description?: string;
  /** JSON Schema of the component's props (declarative, never code). */
  schema: Record<string, unknown>;
}

/** Declarative surface: client plugins describe screens, they do not ship run-time JS. */
export interface SurfaceDefinition {
  id: string;
  title: string;
  /** Sidebar order for nav items (Files 10, Boards 20, ...). */
  order?: number;
  route?: string;
  schema?: Record<string, unknown>;
}

export interface SettingsPageDefinition {
  id: string;
  title: string;
  schema: Record<string, unknown>;
}

export interface ComposerActionDefinition {
  id: string;
  label: string;
  /** Command name or capability the action invokes. */
  invokes: string;
}

/** Who is calling a route: set when the request carries a valid session cookie (or, in tests, a dev actor). */
export interface HttpCaller {
  /** The `actors` row id (what `tx.actor.id` is for a route that runs as the caller). */
  actorId: string;
  kind: 'person' | 'bot';
  workspaceId: string;
  /** The person behind the actor; null for a bot or a dev-header actor. */
  personId: string | null;
  /** The session the request arrived on; null when the request is not cookie-authenticated. */
  sessionId: string | null;
}
export interface HttpRequest {
  params: Record<string, string>;
  query: Record<string, string | undefined>;
  body: unknown;
  /** Lower-cased header names; repeated headers are joined by the server. */
  headers: Record<string, string | undefined>;
  /** Client address as the server sees it (honours the server's trustProxy setting). */
  ip: string;
  /**
   * The origin the request came in on (`https://site.example`, `http://10.0.0.5:3000`), from the scheme and host the server believes (they follow the
   * `x-forwarded-*` headers only from the proxies `MANYTHREADS_TRUST_PROXY` names). Absent when that is not a plain `http(s)://host[:port]`.
   */
  origin?: string;
  /** The authenticated caller, or null on a public route reached anonymously. */
  caller: HttpCaller | null;
  /**
   * The request body as an unparsed byte stream. Only on a route declared with `rawBody` (uploads); `body` is then undefined. It is the
   * socket itself: read it once, and stop reading to refuse (the server still answers). Any content type is accepted on such a route.
   */
  stream?: AsyncIterable<Uint8Array>;
}
/**
 * One live socket as a plugin sees it: a WebSocket upgrade on a route declared with `ws`. The server has already authenticated the request (the
 * same rules and hooks as an HTTP route) and hands over the bytes untouched, so a plugin speaks its own protocol (pages speak Yjs) without the
 * platform choosing one. `send` takes a string or bytes; `close` is idempotent.
 */
export interface PluginSocket {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  /** `message` carries a string for a text frame, bytes for a binary one. */
  on(event: 'message', listener: (data: string | Uint8Array) => void): void;
  on(event: 'close', listener: () => void): void;
  on(event: 'error', listener: (err: Error) => void): void;
  /** The platform is closing this socket because the sign-in behind it ended (sign-out, revoke, suspension, expiry). Runs just before the close, so a plugin can record the real reason. */
  on(event: 'sessionEnded', listener: () => void): void;
}

/** A route that upgrades instead of answering: `GET` only, no schema (`body` and `query` are the plugin's to validate). */
export type PluginSocketHandler = (socket: PluginSocket, request: HttpRequest) => void | Promise<void>;

export interface HttpResponse {
  status?: number;
  body?: unknown;
  /** Extra response headers (e.g. `retry-after`). */
  headers?: Record<string, string>;
  /** Start a session: the server sets the session and CSRF cookies from an `identity.sessions.issue` result. */
  setSession?: IssuedSession;
  /** End the browser's session: the server clears both cookies. */
  clearSession?: boolean;
}

/**
 * Thrown from a route handler to answer with a status and the standard error envelope. Throwing rolls the route's
 * transaction back; to keep writes (audit events) while failing, return `{ status, body }` instead.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly headers: Record<string, string>;
  constructor(status: number, code: ErrorCode, message: string, headers: Record<string, string> = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}
export interface HttpRouteDefinition {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** Absolute API path, mounted as declared (e.g. `/api/channels/:channelId/messages`). Duplicate method+path across plugins fails at load. */
  path: string;
  /** Zod schemas the server validates with; a failure is a 400 `validation_failed` with the field path. Use `z.strictObject` for bodies. */
  schema?: {
    body?: ZodType;
    query?: ZodType;
    /** Shape of a 200 response; a handler that returns something else is a 500 (a bug), never sent to the client. */
    response?: ZodType;
  };
  /** Per-key limit for this route, counted in the server process (per replica). Keyed by actor, else client IP (see `rateLimitBy`). */
  rateLimit?: { limit: number; windowMs: number };
  /**
   * What `rateLimit` counts per. Default: the signed-in actor, else the client address. `'address'` always counts per client address, even
   * when the request carries a valid session cookie: a route that grants or recovers a credential for someone who is not signed in (sign-in,
   * reset, invitation, OIDC) must not let an attacker who holds one real session get a second bucket (PLAN D5).
   */
  rateLimitBy?: 'address';
  /**
   * The route can only read: its whole transaction is opened `READ ONLY`, so a query of the handler (its own, a helper's or a bug's) that writes a row fails with the
   * database's own refusal; the SDK's statement filter refuses `SET`, `set_config` and the statements that end or restart a transaction (a stopgap, not a sandbox).
   * For a route whose promise is "this changes nothing" (the Workshop's replay of past decisions).
   */
  readOnly?: boolean;
  /**
   * Reachable without an actor (sign-in, health-like or test routes). Default false: the route answers 401 unless the
   * request carries a valid session cookie (or, only under NODE_ENV=test, a dev-header actor).
   */
  public?: boolean;
  /**
   * Skip the double-submit CSRF check that unsafe methods otherwise get on cookie-authenticated requests. Only for
   * routes that must work with a stale or missing token (none of the built-in ones need it).
   */
  csrfExempt?: boolean;
  /**
   * The body is not parsed: the handler reads `request.stream` (uploads of any content type). No `schema.body` on such a route. A
   * `body` that is a Node `Readable` in the response is piped to the client unserialised (downloads; give no `schema.response`).
   */
  rawBody?: boolean;
  /**
   * The route upgrades to a WebSocket instead of answering (`GET` only; `handler` is then absent). Authentication, CSRF and the session's live
   * re-check run exactly as for an HTTP route, so a socket is never anonymous on a private route. A socket has no transaction: the plugin opens
   * its own (`ctx.db`) when it needs the database.
   */
  ws?: PluginSocketHandler;
  /**
   * `ws` routes only: the largest message this socket accepts, in bytes. The server's own limit for every socket is 64 KiB (frames are small envelopes); a plugin whose protocol carries
   * bigger frames names its own number here, and only its route gets it. Above the limit the socket is closed with 1009.
   */
  wsMaxPayload?: number;
  /**
   * Runs in a transaction as the caller BEFORE the route is answered, and before a socket is upgraded: throw `HttpError` (for instance `forbidden()`) to refuse with that status. On a
   * `ws` route this is what makes a refusal a real HTTP 403 on the upgrade request instead of a socket that opens and closes. The caller is never null on a private route.
   */
  guard?(request: HttpRequest, tx: PluginTx): void | Promise<void>;
  handler?(request: HttpRequest, tx: PluginTx): HttpResponse | Promise<HttpResponse>;
}

/** What the broker needs beyond the actor: repo-relative paths for `files.*` mutations, the trigger of the run, request constraints. */
export interface CapabilityAuthorizeContext {
  path?: string;
  paths?: readonly string[];
  trigger?: string;
  constraints?: Record<string, unknown>;
}

/** The broker's answer. `needsApproval` comes from the bot's grant: the call waits in the Approvals inbox. */
export interface CapabilityDecision {
  allowed: boolean;
  reason: string;
  needsApproval: boolean;
}

export type CapabilityHandler = (input: Record<string, unknown>, tx: PluginTx) => unknown | Promise<unknown>;

export type ScopeType = 'workspace' | 'team' | 'person';
export interface StorageScope {
  type: ScopeType;
  id: string;
}
/** Scoped key-value storage (one namespace per plugin). */
export interface ScopedKv {
  get(scope: StorageScope, key: string): Promise<unknown>;
  set(scope: StorageScope, key: string, value: unknown): Promise<void>;
  delete(scope: StorageScope, key: string): Promise<boolean>;
}

/**
 * Thrown by the run service's doors (`asBot`, `asReader`, `asApproved`) for a run that has ended: its tokens are revoked and a worker that still
 * holds the handle may no longer act for it. `authorize` and `may` answer a denial instead. A caller that can say something to its client maps it
 * (the MCP gateway answers `run_ended`; `requestToolApproval` answers `{ refused }`).
 */
export class RunEndedError extends Error {
  readonly runId: string;
  constructor(runId: string) {
    super(`run ${runId} has ended`);
    this.name = 'RunEndedError';
    this.runId = runId;
  }
}

/**
 * Thrown when the broker refuses a call a runtime makes for a run (`BotRuntimeScope.invoke`): the bot's allowlist has no grant, or a path or scope
 * rule says no. It carries the capability so a caller can tell "the reply was refused" from any other failure without reading the message.
 */
export class CapabilityRefusedError extends Error {
  readonly capability: string;
  readonly reason: string;
  constructor(capability: string, reason: string) {
    super(`the run may not call "${capability}": ${reason}`);
    this.name = 'CapabilityRefusedError';
    this.capability = capability;
    this.reason = reason;
  }
}

/**
 * One bot run, as the MCP gateway works with it (SPEC §6.2, PLAN P5-09, decision in `docs/spikes/per-run-scoping.md`):
 * a row in `bot_runs` plus the bot actor the broker checks, and the person who asked when there is one.
 */
export interface BotRunHandle {
  runId: string;
  botId: string;
  /** The bot's `actors` row id: what the broker looks the allowlist up against. */
  botActorId: string;
  teamId: string;
  workspaceId: string;
  /** The BOT.md trigger that fired the run; `person:*` is offered only to conversation and mention runs. */
  trigger: string;
  /** The asking person's actor id; null for scheduled, inbound and channel runs. */
  askerActorId: string | null;
  /** When the run's endpoint stops working (ISO 8601). */
  expiresAt: string;
  /**
   * A rehearsal (the bot page's Test action): the run reads for real but every write is held back by the gateway and listed as "not done".
   * Read from the run's row on every resolve, never from a caller; absent means a normal run.
   */
  rehearsal?: boolean;
}

/** What `ctx.runs.open` needs: the bot (resolved from its pairing token by the caller) and why the run happens. */
export interface OpenRunInput {
  botId: string;
  teamId: string;
  workspaceId: string;
  trigger: string;
  askerActorId?: string | null;
  threadId?: string | null;
  /** Where the run answers (the channel and the thread root, or the message that opens one): an approval raised by the run puts its card there. */
  channelId?: string | null;
  replyRootId?: string | null;
  /**
   * How many bot-authored mentions deep this run sits (0 = a person asked). The router caps the chain per thread, so two
   * bots naming each other cannot trade model calls forever.
   */
  delegationDepth?: number | null;
  /** The queue job that opens this run (`JobInfo.jobId`): recorded on the run, so a retried job can tell its own earlier run from another job's. */
  jobId?: string | null;
  /** The card this run works on (a `task_assigned` run): recorded on the run, and a `bots.run.opened` event is written so a board can show the bot at work. */
  taskId?: string | null;
  /** The run is a rehearsal (see `BotRunHandle.rehearsal`). Only the runtime router sets it, from a question the Test route recorded. */
  rehearsal?: boolean;
  /** How long the run's endpoint stays usable (seconds); the service's default applies when omitted. */
  ttlSeconds?: number;
}

/** One capability a run could call, as `tools/list` offers it. */
export interface ToolDescriptor {
  name: string;
  destructive: boolean;
}

/**
 * The run/tool door of the MCP gateway (`extends: ['tool.invoke']`). It is the only way a tool call carries
 * `app.run_id` — `run_source_log` accepts a line only from the run it belongs to — and the only way one plugin
 * calls a capability handler another plugin registered. Everything here runs as the platform, not as the caller:
 * read docs/plugins/security.md before using it.
 */
export interface PluginRuns {
  /**
   * Opens a run: one `bot_runs` row and one credential for its endpoint (the token is returned once; the database
   * keeps its sha256). The asker, when given, must be a person of the same workspace who is on the run's team.
   */
  open(input: OpenRunInput): Promise<{ run: BotRunHandle; token: string }>;
  /** The run behind a presented token's sha256, or null when it is unknown, revoked, expired or already ended. */
  resolve(tokenHash: Buffer): Promise<BotRunHandle | null>;
  /**
   * The run a bot is working on right now, for an endpoint that is addressed by the bot and not by the run (a Hermes gateway profile holds one
   * fixed MCP address and token): the newest `running` run of the bot that has a live endpoint and belongs to a queue job, or is a `drop` run (the Archivist's,
   * opened in-process with no job). The runtime serialises runs per bot, so at most one qualifies. Null when the bot has no run open.
   */
  openRunOf(botId: string): Promise<BotRunHandle | null>;
  /** Ends a run and revokes its token. False when it had already ended. */
  close(runId: string, status: 'done' | 'failed' | 'stopped'): Promise<boolean>;
  /**
   * Runs `fn` in one transaction as the run's bot, with `app.run_id` set: what a write tool uses, and the only
   * transaction `logSource` may write from. The broker is not involved — authorize first.
   */
  asBot<T>(run: BotRunHandle, fn: (tx: PluginTx) => Promise<T>): Promise<T>;
  /**
   * `asBot` for the one call a person approved (SPEC §7.3): the broker does not ask for approval again for `capability` inside `fn`, and for no
   * other. Only the approvals plugin should call it, and only after it has claimed an approved row; every other check still applies.
   */
  asApproved<T>(run: BotRunHandle, capability: string, fn: (tx: PluginTx) => Promise<T>): Promise<T>;
  /**
   * The transaction a read tool uses: as the asking person when the run has one (their visibility decides the rows),
   * else as the bot. Capability checks still run against the bot's allowlist through `authorize`.
   */
  asReader<T>(run: BotRunHandle, fn: (tx: PluginTx) => Promise<T>): Promise<T>;
  /** The capability broker, asked about the run's bot rather than the transaction's actor. A denial is audited. */
  authorize(run: BotRunHandle, capability: string, context?: CapabilityAuthorizeContext): Promise<CapabilityDecision>;
  /**
   * The same question without the audit line, for listing what a run may call (`tools/list`). Asking whether a tool
   * is offered is not a request to use it; the call itself must go through `authorize`. A mutation is offered at
   * grant level here — its path is a per-call fact and is judged when the call is authorized.
   */
  may(run: BotRunHandle, capability: string, context?: CapabilityAuthorizeContext, options?: { alreadyLive?: boolean }): Promise<CapabilityDecision>;
  /**
   * `may` for a whole listing: one answer per capability asked, all from one reading of the bot's allowlist. For listing only; a call is judged
   * by `authorize`.
   */
  mayEach(run: BotRunHandle, capabilities: readonly string[], options?: { alreadyLive?: boolean }): Promise<ReadonlyMap<string, CapabilityDecision>>;
  /** Every capability that has an implementation loaded, in registration order. */
  catalog(): readonly ToolDescriptor[];
  /** Calls a registered capability handler in `tx`; throws when nothing implements `capability`. */
  invoke(tx: PluginTx, capability: string, input: Record<string, unknown>): Promise<unknown>;
  /** Records what the run read (`run_source_log`); must be called inside `asBot`/`asReader`. Answers the seq. */
  logSource(tx: PluginTx, source: { sourceType: string; sourceRef: string; scope: 'team' | 'channel' | 'person' }): Promise<number>;
  /**
   * Records one write a rehearsal run tried and the gateway held back (`rehearsal_intercepts`); must be called inside `asBot`. Content-blind: the tool's
   * name and, when the call named one, the path or id it targeted. Refused for a run that is not a rehearsal. Answers the seq.
   */
  logIntercept(tx: PluginTx, intercept: { capability: string; target: string | null; wouldWait: boolean }): Promise<number>;
  /**
   * Records one decision of a run's gate, guard or tool door (`run_decisions`, PLAN P7-07); must be called inside `asBot`. Content-blind: what it was about (a tool name, a
   * model alias, `gate`), the outcome, the place a call aimed at, the id of the message the gate read (never its text) and a few fixed facts. The Workshop's replay asks the
   * current rules the same question later. Answers the seq.
   */
  logDecision(
    tx: PluginTx,
    decision: { kind: 'gate' | 'guard' | 'tool'; subject: string; outcome: string; target: string | null; messageId: string | null; detail: Record<string, unknown> },
  ): Promise<number>;
  /**
   * Gives `run` the source log of `fromRunId` (a run of the same bot and team): every distinct line the stopped run had logged, in one set-based
   * statement, with no cap — a rule that reads a run's history must never see a truncated one. For the re-run of an approved call (a new run with an
   * empty log, SPEC §12.1: no wider than the narrowest source read). Rejects when the two runs are not the same bot's. Answers how many lines were copied.
   */
  inheritSources(run: BotRunHandle, fromRunId: string): Promise<number>;
  /**
   * Keeps a run's endpoint usable for `seconds` more from now (never shorter than it already is, at most an hour): a run that waits for a person's answer
   * (P24) outlives the budget its token was minted for. False when the run has ended or its token was revoked.
   */
  extend(runId: string, seconds: number): Promise<boolean>;
}

/**
 * What `register(ctx)` receives. Every method that maps to an extension point throws if the manifest's
 * `extends` does not list it; `events.*` also checks the manifest's `events.emits` / `events.consumes`.
 */
export interface PluginContext {
  readonly manifest: PluginManifest;
  readonly events: {
    subscribe(type: string, handler: EventHandler): void;
    emit(tx: PluginTx, event: PluginEvent): Promise<void>;
  };
  readonly hooks: {
    prePersist(hook: Hook): void;
    /** Add a guard to the `pre_egress` chain (guardrails-dlp, guardrails-egress). Needs `hook.pre_egress` in `extends`. */
    preEgress(hook: EgressHook): void;
    /**
     * Run the chain for something that is about to leave: every registered hook sees it in load order, the strongest outcome wins, a
     * `block` stops the chain, and a hook that throws blocks (fail closed). Needs `hook.pre_egress` in `extends`; the caller obeys the
     * answer (and checks `decision.hooks > 0` when nothing may leave unguarded).
     */
    runPreEgress(tx: PluginTx, input: EgressInput): Promise<EgressDecision>;
  };
  readonly providers: {
    register(kind: ProviderKind, impl: ProviderImpl): void;
    /**
     * The implementation another plugin registered for `kind` (the first one, in load order), or undefined. Look it up when a request
     * arrives, not in `register`: the provider's plugin may load after yours. Needs no `extends` entry (using a provider is not providing one).
     * With an `id`, the provider whose `id` is that one (a `bot_runtime` provider per `bots.runtime` value, for example); no match is
     * undefined, never the first entry — a bot must not run on the wrong runtime because one plugin loaded first.
     */
    get<T extends ProviderImpl = ProviderImpl>(kind: ProviderKind, id?: string): T | undefined;
  };
  readonly commands: { register(definition: CommandDefinition): void };
  readonly triggers: { register(definition: TriggerDefinition): void };
  readonly components: { register(definition: ComponentDefinition): void };
  readonly surfaces: {
    nav(definition: SurfaceDefinition): void;
    screen(definition: SurfaceDefinition): void;
    card(definition: SurfaceDefinition): void;
    panel(definition: SurfaceDefinition): void;
  };
  readonly settings: { page(definition: SettingsPageDefinition): void };
  readonly composer: { action(definition: ComposerActionDefinition): void };
  /** Bound to a declared capability, and ask the broker whether the caller may use one. */
  readonly capabilities: {
    register(name: string, handler: CapabilityHandler): void;
    /**
     * Asks the kernel's capability broker (spec section 3, guide section 7) whether the transaction's actor may use `capability`: the path guard
     * (`bots/`, `TEAM.md`, `skills/`, `routines/` are never bot-writable), the destructive tag, `person:*` scopes and the bot's allowlist. A
     * person is allowed (the owning plugin checks its ACL); a denial is logged as `kernel.capability.denied`. Fails closed: it rejects when the
     * host has no broker wired in.
     */
    authorize(tx: PluginTx, capability: string, context?: CapabilityAuthorizeContext): Promise<CapabilityDecision>;
    /**
     * What the broker would answer for a BOT's actor right now (its allowlist, the path guard, the destructive tag, person scopes), without an audit line and without
     * running anything: the Workshop's replay of an earlier tool decision (PLAN P7-07). Needs the manifest door `capability.call` (it shows what a bot may do, so it is the
     * caller's door, not every plugin's). The bot's actor id is read by the caller through its own access first; the workspace is the transaction's. Fails closed when the host
     * has no broker.
     */
    preview(tx: PluginTx, botActorId: string, capability: string, context?: CapabilityAuthorizeContext): Promise<CapabilityDecision>;
  };
  /**
   * The MCP gateway's run and tool door (PLAN P5-09). Only for plugins whose manifest extends `tool.invoke`;
   * every other plugin throws on access. docs/plugins/security.md explains what the door grants.
   */
  readonly runs: PluginRuns;
  /**
   * Sources of tools other than the platform's own capability handlers (PLAN P8-01): a plugin that extends `tool.source` registers one, the gateway (which extends
   * `tool.invoke`) lists and finds them. Any other use throws.
   */
  readonly toolSources: PluginToolSources;
  /** Routes the server mounts at their declared absolute paths. */
  readonly http: { route(definition: HttpRouteDefinition): void };
  readonly storage: ScopedKv;
  /** Database helpers that keep plugins from re-implementing kernel statements (get-or-create). */
  readonly db: PluginDb;
  /** Audit events: `ctx.events.emit` with the envelope filled in. Needs `event.emit` and the type in `events.emits`. */
  readonly audit: PluginAudit;
  /** The shipped team templates (`templates/` at the repository root, or `MANYTHREADS_TEMPLATES_DIR`). */
  readonly templates: PluginTemplates;
  /** Background jobs. Only for plugins whose manifest extends `job.register`; any other plugin throws on access. */
  readonly jobs: PluginJobs;
  readonly mail: MailService;
  readonly runtime: PluginRuntime;
  /** Unread counters per person per channel and thread (spec §3 cohesion service). */
  readonly readState: PluginReadState;
  /** Links among messages, threads, tasks, pages, bots and files, and the resolvers that summarise them. */
  readonly links: PluginLinks;
  /** Live push to a person's sockets. */
  readonly realtime: PluginRealtime;
  /** The caller's readable team and channel sets (typed wrappers over the visibility functions policies use). */
  readonly access: PluginAccess;
  /** Only for plugins whose manifest extends `provider.identity`; any other plugin throws on access. */
  readonly identity: IdentityServices;
  /** Only for plugins whose manifest extends `api.act`; any other plugin throws on access. */
  readonly api: ApiDoor;
  /**
   * Envelope-encrypted secrets (client secrets of sign-in providers, model provider API keys). Only for plugins that
   * extend `provider.identity` (sign-in) or `provider.llm` (model providers); see docs/plugins/security.md.
   */
  readonly secrets: SecretService;
}

/** Input of `ctx.db.getOneOrCreate`: one `INSERT ... ON CONFLICT ... DO SELECT` (Postgres 19). */
export interface GetOneOrCreateInput {
  /** `table` or `schema.table`. Identifiers are validated (lowercase letters, digits, underscore). */
  table: string;
  /** Column to value for the insert; must include every column of the conflict target. */
  values: Readonly<Record<string, unknown>>;
  /** Columns of the unique index the conflict is detected on. */
  conflict: readonly string[];
  /** Predicate of a partial unique index (`kind = 'dm'`), written as trusted SQL, never from user input. */
  conflictWhere?: string;
  /** Columns to return; defaults to all. */
  returning?: readonly string[];
}

export interface PluginDb {
  /**
   * The kernel's one get-or-create: inserts the row or returns the existing one for the conflict target, in a single
   * statement, so concurrent callers converge on one row and a hit writes nothing. To know whether you created it, put a
   * pre-drawn id in `values` (`SELECT uuidv7()`) and compare it with the returned `id`.
   */
  getOneOrCreate<R extends Record<string, unknown> = Record<string, unknown>>(tx: PluginTx, input: GetOneOrCreateInput): Promise<R>;
  /**
   * One transaction as the caller, for work that has no request of its own: a socket frame, a timer, a connection's own bookkeeping. RLS and
   * the plugin's SQL guard apply exactly as in a route. The caller is the authenticated actor the socket was opened with; `null` is the
   * anonymous actor (which sees and writes nothing). Absent only when the host has no database. `readOnly` opens the transaction `READ ONLY` (a write fails);
   * `statementTimeoutMs` makes the database cancel any one statement that runs longer (a bound read that must not hold a connection).
   */
  as<T>(caller: HttpCaller | null, fn: (tx: PluginTx) => Promise<T>, options?: { readOnly?: boolean; statementTimeoutMs?: number }): Promise<T>;
  /**
   * One transaction as the system actor (no RLS): the platform's own bookkeeping — folding a live document into a commit, sweeping what a dead
   * process left behind. A plugin that reaches for this to answer a person's request is wrong; routes and sockets have the actor already.
   */
  system<T>(fn: (tx: PluginTx) => Promise<T>, options?: { workspaceId?: string }): Promise<T>;
}

/** An audit event as a plugin writes it: `schemaVersion` defaults to 1 and `workspaceId` to the transaction's workspace. */
export interface AuditEvent {
  type: string;
  schemaVersion?: number;
  workspaceId?: string;
  [field: string]: unknown;
}

export interface PluginAudit {
  /** Validated against the event registry and written with the outbox rows in `tx`, like `ctx.events.emit`. */
  emit(tx: PluginTx, event: AuditEvent): Promise<void>;
  /** Many events of one transaction in a fixed number of statements (a role-group mention is up to 500 of them); same checks as `emit` for each. */
  emitMany(tx: PluginTx, events: readonly AuditEvent[]): Promise<void>;
}

export interface PluginTemplates {
  /** Every template, sorted by id. Read once and cached; an invalid template file fails here, naming file and field. */
  list(): Promise<readonly TeamTemplate[]>;
  get(id: string): Promise<TeamTemplate | undefined>;
  /** The recipe gallery (`templates/recipes/`, PLAN P18-01): every recipe checked by the shared rules, sorted by id. Read once and cached; a broken recipe fails here, naming file and field. */
  recipes(): Promise<readonly Recipe[]>;
  /** The "Add a bot" helper's profile (`templates/_setup/PROFILE.md`): what it is told and which of its fixed tools it may use. Read once and cached. */
  setupProfile(): Promise<{ profile: SetupProfile; prompt: string }>;
}

/** What a job handler learns about the run it is in. */
export interface JobInfo {
  jobId: string;
  /** 1 on the first run. */
  attempt: number;
  workerId: string;
  /** The server's logger: one line per call, no secrets. Put run metrics here (counts, bytes, milliseconds). */
  log: PluginLogger;
  /** One short transaction as the system actor, scoped to the payload's workspace: for a `detached` job, whose own `tx` is unusable. Commits when `fn` returns. */
  transaction<T>(fn: (tx: PluginTx) => Promise<T>): Promise<T>;
}

/**
 * Runs once per claimed job inside one transaction as the SYSTEM actor (no RLS), scoped to `payload.workspaceId` when it is a
 * string. A throw rolls the transaction back and the job is retried with backoff, then dead-lettered; a return commits it. Check
 * everything the payload says: it is whatever was enqueued, by anyone who could call `ctx.jobs.enqueue`.
 */
export type JobHandler = (payload: Record<string, unknown>, tx: PluginTx, job: JobInfo) => void | Promise<void>;

export interface JobOptions {
  /** Jobs of this queue in flight at once in one server process (default 1). */
  concurrency?: number;
  /**
   * Run the handler OUTSIDE a database transaction. The handler's `tx` then throws when used; it opens short transactions of its own with
   * `job.transaction(fn)` (system actor, scoped to `payload.workspaceId`). For work that waits on something slow, a model turn most of all: a
   * transaction held open for minutes pins a connection and a snapshot. A throw (or a return) still ends the job as usual.
   */
  detached?: boolean;
  /**
   * The name of a payload field. At most one job per distinct value of that field is running at a time in the whole queue, across server
   * processes: the others wait (their order is kept). Jobs whose payload has no such field are not serialised.
   */
  serialKey?: string;
  /** Attempts before the job is dead-lettered (default 5). */
  maxAttempts?: number;
  /** The wait in milliseconds after the first failed attempt; each later one doubles it, up to five minutes (default 1000). For work that a busy upstream answers with "later". */
  backoffBaseMs?: number;
  /**
   * A 5-field cron expression in UTC (`17 3 * * *`): the server stores the schedule under the queue's name when it starts and enqueues the
   * latest due slot with an empty payload (missed slots coalesce into one run; several replicas enqueue once). Only for queues whose
   * handler needs no payload to start; a handler can still enqueue follow-ups with `ctx.jobs.enqueue`.
   */
  cron?: string;
}

export interface EnqueueJobOptions {
  runAt?: Date;
  /** While a job with this key is ready or running in the queue, enqueue returns it instead of adding another. */
  dedupeKey?: string;
}

export interface PluginJobs {
  /**
   * Handle `queue`. The queue must be named `<plugin>.<name>` (the plugin's own namespace) and may be registered once.
   * The server starts the worker; handlers must be idempotent (a job can run again after a crash or a failed commit).
   */
  register(queue: string, handler: JobHandler, options?: JobOptions): void;
  /** Adds a job in `tx`: it exists, and workers are woken, when `tx` commits. Same queue-name rule. Returns the job id. */
  enqueue(tx: PluginTx, queue: string, payload: Record<string, unknown>, options?: EnqueueJobOptions): Promise<string>;
}

/** One call of the server's own API, made in-process as a person (`ctx.api.call`, extension `api.act`). */
export interface ApiDoorCall {
  /** The person the route will see: an `actors` row of kind `person`. The caller reads it from the run's own row, never from a request. */
  actorId: string;
  workspaceId: string;
  /** The bot run this call belongs to: written to `app.run_id` so audit and events say which run did it. */
  runId: string;
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** The route as it is registered, e.g. `/api/workspace/members/:personId`. The call is refused unless the router matches exactly this template with this method. */
  route: string;
  /** The values of the `:name` parts of `route`; every part needs one and no other is allowed. */
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
}

/** What the route answered: its status and its JSON body (`undefined` for no body, the text when the body is not JSON). */
export interface ApiDoorAnswer {
  status: number;
  body: unknown;
}

/**
 * `ctx.api`: the server's own routes, called in-process as a person. The route runs its usual checks for that person, so the caller never holds more power than the
 * person does. Only for a plugin that extends `api.act`; trusted-code territory like `provider.identity` (docs/plugins/security.md).
 */
export interface ApiDoor {
  call(input: ApiDoorCall): Promise<ApiDoorAnswer>;
}

/** What `identity.sessions.issue` returns: the opaque token and the CSRF token it is bound to. Never log either. */
export interface IssuedSession {
  sessionId: string;
  token: string;
  csrfToken: string;
  /** Absolute expiry, ISO 8601. */
  expiresAt: string;
}

/** A session as listed to its owner; no token, no hash. */
export interface SessionRecord {
  id: string;
  /** Short device label, e.g. `Chrome on macOS`. */
  label: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

/** Session storage for sign-in plugins. Every method takes the system transaction from `identity.runAsSystem`. */
export interface SessionIssuer {
  /** Creates a session (and registers the person's actor) and returns the token to hand back via `HttpResponse.setSession`. */
  issue(tx: PluginTx, input: { workspaceId: string; personId: string; device?: string | null }): Promise<IssuedSession>;
  /** The person's live sessions, newest first. */
  list(tx: PluginTx, personId: string, currentSessionId?: string | null): Promise<SessionRecord[]>;
  /** Ends one session, only if it belongs to `personId`. False when it does not exist, is theirs no more or already ended. */
  revoke(tx: PluginTx, input: { sessionId: string; personId: string }): Promise<boolean>;
  /** Ends every live session of the person (except one) and returns how many ended. */
  revokeAll(tx: PluginTx, input: { personId: string; exceptSessionId?: string | null }): Promise<number>;
}

/**
 * What a sign-in plugin (`extends: ['provider.identity']`) may do beyond an ordinary plugin: work as the system actor
 * (sign-in runs before anyone is known), create and end sessions, hash passwords, and run a task at server start.
 * Everything here is trusted-code territory: read docs/plugins/security.md.
 */
export interface IdentityServices {
  /** Runs `fn` in one transaction as the system actor (no RLS), scoped to `workspaceId` when given. */
  runAsSystem<T>(fn: (tx: PluginTx) => Promise<T>, options?: { workspaceId?: string }): Promise<T>;
  /** Get-or-create the `actors` row of a person; returns its id. */
  ensureActor(tx: PluginTx, input: { workspaceId: string; personId: string }): Promise<string>;
  hashPassword(password: string): Promise<string>;
  /** False for a wrong password or a malformed hash; never throws. */
  verifyPassword(hash: string, password: string): Promise<boolean>;
  sessions: SessionIssuer;
  /** Runs once after the server's plugins are loaded and its migrations applied, as the system actor. */
  onStart(task: (tx: PluginTx, log: PluginLogger) => Promise<void>): void;
}

export interface PluginLogger {
  info(message: string): void;
  warn(message: string): void;
}

/** One unread message in an email digest. `excerpt` is plain text, already cut short; the template escapes it. */
export interface DigestMailItem {
  sender: string;
  excerpt: string;
  /** Opens the message on this site. */
  url: string;
}
/** The unread items of one channel or conversation in an email digest. */
export interface DigestMailGroup {
  /** `#dev`, or "Direct message". */
  title: string;
  items: DigestMailItem[];
}

/** A mail built from a template; the kernel renders plain text and simple HTML. */
export type MailTemplateMessage =
  | {
      template: 'digest';
      to: string;
      name: string;
      groups: DigestMailGroup[];
      /** Items that did not fit ("and N more"). */
      more: number;
      /** Where the person opens their notifications in the app. */
      openUrl: string;
      /** The signed one-click link; the mail carries it in the body and in the `List-Unsubscribe` headers. */
      unsubscribeUrl: string;
      /** The account settings page where the digest is switched back on. */
      settingsUrl: string;
      /** The person's delay in minutes: the footer says there is at most one mail per delay. */
      delayMinutes: number;
    }
  | { template: 'verify'; to: string; name: string; url: string }
  | { template: 'reset'; to: string; name: string; url: string }
  | { template: 'invite'; to: string; inviterName: string; workspaceName: string; teamName: string | null; url: string }
  | { template: 'ops_alert'; to: string; workspaceName: string; state: 'breached' | 'recovered'; title: string; detail: string; url: string };

export interface MailService {
  /** False when the server has no mail server set up, so `send` delivers nothing (it resolves, with a log line). Check it before work that must not be marked as sent. */
  readonly configured: boolean;
  /** Sends one templated mail. Rejects when delivery fails; callers that must not leak that should catch it. */
  send(message: MailTemplateMessage): Promise<void>;
}

/** Facts about the running server a plugin may need. */
export interface PluginRuntime {
  /** Public base URL without a trailing slash (`MANYTHREADS_PUBLIC_URL`), used to build links in mails and logs. */
  publicUrl: string;
  /** The server's clock (injectable in tests); use it instead of `new Date()` for expiry logic. */
  now(): Date;
}

export interface PluginDefinition {
  manifest: PluginManifest;
  register(ctx: PluginContext): void | Promise<void>;
}

export type { ExtensionPoint, PluginManifest };

/**
 * Envelope-encrypted secrets, workspace-owned. A secret is written by a workspace admin's transaction or the system
 * actor and read back only by the system actor (`identity.runAsSystem`); no API route may return one.
 */
export interface SecretService {
  /** Stores `plaintext` and returns the secret id (admin or system transaction; the database refuses anyone else). */
  put(tx: PluginTx, plaintext: string): Promise<string>;
  /** Decrypts a secret. Throws unless `tx` is a system transaction. */
  get(tx: PluginTx, secretId: string): Promise<string>;
  /** Deletes a secret of the caller's workspace. False when it did not exist. */
  delete(tx: PluginTx, secretId: string): Promise<boolean>;
}

/** Result of `BlobStorage.put`: what the `files` table records about the stored bytes. */
export interface BlobPutResult {
  /** Opaque key the provider chose; hand it back to `get`/`head`/`delete`. */
  blobKey: string;
  size: number;
  /** Lower-case hex SHA-256 of the stored bytes. */
  sha256: string;
}

export interface BlobHead {
  size: number;
}

/** One stored blob as `list` reports it. */
export interface BlobListItem {
  blobKey: string;
  size: number;
  /** When the bytes were last written (S3 `LastModified`, file mtime): the blob GC leaves anything newer than its grace period alone. */
  modifiedAt: Date;
}

/** A page of `BlobStorage.list`. */
export interface BlobListPage {
  /** Ascending by `blobKey`, at most `limit`. Blobs being uploaded are not listed until they are complete. */
  items: BlobListItem[];
  /** Pass as `after` for the next page; null on the last one. */
  next: string | null;
}

/** Thrown by `put` when the stream is longer than `maxBytes`; nothing is stored. */
export class BlobTooLargeError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`Blob is larger than the ${maxBytes} byte limit`);
    this.name = 'BlobTooLargeError';
    this.maxBytes = maxBytes;
  }
}

/** Thrown for a key this provider could never have issued (never touches storage). */
export class InvalidBlobKeyError extends Error {
  constructor() {
    super('Invalid blob key');
    this.name = 'InvalidBlobKeyError';
  }
}

/** Thrown by `get` when the key is well formed but nothing is stored under it. */
export class BlobNotFoundError extends Error {
  constructor() {
    super('Blob not found');
    this.name = 'BlobNotFoundError';
  }
}

/**
 * The `provider.storage` contract (spec §5.2): attachment bytes only. Who may read a blob is decided by the caller from
 * the `files` row and the channel ACL before it calls `get` (principle 8); a provider never sees identities.
 * Streams are `AsyncIterable<Uint8Array>` (a Node `Readable` is one), so the SDK stays free of `node:` types.
 */
export interface BlobStorage extends ProviderImpl {
  /**
   * Stores the stream and returns where it went. Rejects with `BlobTooLargeError` as soon as more than `maxBytes` have
   * arrived (the source is destroyed when it supports it, partial data is removed). Any other failure also leaves nothing behind.
   */
  put(stream: AsyncIterable<Uint8Array>, options: { maxBytes: number }): Promise<BlobPutResult>;
  /** The bytes as a stream. Rejects with `BlobNotFoundError` when nothing is stored. */
  get(blobKey: string): Promise<AsyncIterable<Uint8Array>>;
  /** True when something was removed. */
  delete(blobKey: string): Promise<boolean>;
  /** Size of the stored bytes, or null when nothing is stored. */
  head(blobKey: string): Promise<BlobHead | null>;
  /**
   * Every stored blob, ascending by key, `limit` (1 to 1000) at a time: `after` is the exclusive key to continue from (the previous
   * page's `next`). Only the blob GC (`files.blob-gc`) calls it, to find blobs no `files` row references; it must list exactly the keys
   * this provider issued and nothing else in a shared bucket or directory.
   */
  list(options: { after?: string; limit: number }): Promise<BlobListPage>;
  /**
   * The instance marker (M4 of the Phase 4 review): a random id stored in this store (a hidden object beside the blobs, never listed by `list`).
   * The blob GC keeps the same id in its database and deletes only when the two match, so a bucket, prefix or directory shared by two deployments
   * (or a database restored from another deployment) can never have one deployment delete the other's blobs. `get` answers null when there is none.
   * A provider without both marker methods is never garbage-collected.
   */
  getInstanceMarker?(): Promise<string | null>;
  /** Writes the marker only if the store has none (create-if-absent); true when it was written, false when one already exists. */
  putInstanceMarker?(id: string): Promise<boolean>;
}
