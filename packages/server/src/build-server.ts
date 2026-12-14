import cookie from '@fastify/cookie';
import websocket from '@fastify/websocket';
import swagger from '@fastify/swagger';
import {
  NIL_UUID,
  createRateLimiter,
  createRealtime,
  createWsHub,
  withActor,
  type Actor,
  type MountedRoute,
  type PluginHost,
  type RateLimiter,
  type Realtime,
} from '@manythreads/kernel';
import {
  type ActorId,
  type WorkspaceId,
  HealthResponse,
  ErrorEnvelope,
  ReadyResponse,
  REPO_APP_PATH_RE,
  embeddedAppHeaders,
  healthRoute,
  readyRoute,
  WsEnvelope,
  addressKey,
} from '@manythreads/shared';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { HttpError, requestOriginOf, type HttpRequest, type PluginSocket } from '@manythreads/sdk';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import type pg from 'pg';
import { z } from 'zod';
import { type ActDoor } from './act-door.ts';
import { createAppTokens, type AppTokensOptions } from './app-token.ts';
import { withRedactedLogs } from './log-redact.ts';
import { authenticateAppToken, isAppRoute, isCanonicalAppRequest, mountAppTokenRoute } from './app-token-route.ts';
import { DEV_ACTOR_HEADER, devAuthEnabled, parseDevActor } from './dev-actor.ts';
import { envelope, errorHandler, notFoundHandler } from './errors.ts';
import { registerHttpTracing } from './http-trace.ts';
import { createViewReads } from './views.ts';
import {
  authenticateCookie,
  clearSessionCookies,
  csrfAllows,
  mfaSetupRefusal,
  mustChangeRefusal,
  finishSessionCookies,
  mountTestAuth,
  setSessionCookies,
  type SessionService,
} from './session/index.ts';
import './types.ts';

export interface BuildServerOptions {
  /** Loaded plugins: their http routes are mounted and their names listed in /healthz. */
  host?: PluginHost;
  /** The in-process door (act-door.ts): lets a request made by the server itself, with a one-time secret, be a named person's. Bound to this app here. */
  door?: ActDoor;
  /**
   * Per-open tokens of embedded apps (a sandboxed frame has no cookie): secret (default derived from `MANYTHREADS_KMS_KEY`, else random per
   * process), lifetime (default 5 minutes) and clock. See app-token.ts.
   */
  appTokens?: AppTokensOptions;
  /** manythreads_app pool used by health checks and plugin routes (default: the shared app pool). */
  pool?: pg.Pool;
  /**
   * manythreads_system pool, used for a system actor and by the session lookup (a cookie resolves to a person before
   * any person transaction exists). Request handlers never run on it unless a route asks for the system actor.
   */
  systemPool?: pg.Pool;
  /** Cookie sessions. Without it only the test-only dev header can authenticate (unit tests of the host). */
  sessions?: SessionService;
  /**
   * TEST ONLY: mounts `POST /api/test/session` guarded by `x-test-auth: <this value>` (needs `sessions` and
   * `systemPool`). Leave unset anywhere real people sign in.
   */
  testAuthToken?: string | null;
  /**
   * Honour the x-manythreads-dev-actor header. It can only ever be on when NODE_ENV=test: this option cannot turn it
   * on elsewhere, only off. Real requests authenticate with a session cookie.
   */
  devAuth?: boolean;
  /** Fastify logger setting (default false). */
  logger?: boolean | object;
  /**
   * Believe `x-forwarded-for` (the server sits behind a reverse proxy or ingress that appends to it). Off by default:
   * with it on and no proxy, anybody could claim any client address and sidestep the sign-in lockout. `true` means ONE
   * proxy hop (the client address is the entry the nearest proxy appended, never what the client wrote at the front of
   * the header); a number is that many hops; a string or list is the proxy addresses / CIDRs to trust.
   */
  trustProxy?: boolean | number | string | string[];
  /**
   * A request header that carries the real client address, written by an edge the operator trusts (Cloudflare: `cf-connecting-ip`). It wins over
   * `x-forwarded-for` when it holds a valid address. For a cluster whose ingress cannot see the visitor (the load balancer rewrites the source
   * address, so the forwarded chain only names the cluster's own hops), where every visitor would otherwise share one rate-limit counter and one
   * lockout. Only set it when the origin accepts requests from that edge alone: anyone who can reach the server directly can write the header.
   */
  clientAddressHeader?: string;
  /**
   * Live pushes (`ctx.realtime`, read-state changes): sockets of signed-in people register here. The caller starts it
   * (`realtime.start(pool)`) so pushes from every replica arrive; default: a registry nobody feeds.
   */
  realtime?: Realtime;
  /**
   * How often the sockets of cookie sessions are re-checked (default 15 s): a socket whose session was signed out, revoked, expired, went
   * idle, or whose person was suspended is closed (1008) within one interval. 0 turns the check off.
   */
  wsRevalidateMs?: number;
  /** Replace the in-memory limiter (tests). Each server builds its own by default: limits are per replica. */
  limiter?: RateLimiter;
  /** Migration files the kernel and loaded plugins ship; /readyz fails while fewer are applied. */
  expectedMigrations?: number;
  /** Register more routes (they get the same validator, error handler and hooks). */
  routes?: (app: FastifyInstance) => void | Promise<void>;
}

/** The nil person: no workspace, no memberships. */
const ANONYMOUS: Actor = { kind: 'person', id: NIL_UUID as ActorId, workspaceId: NIL_UUID as WorkspaceId };

/**
 * Fastify's own `true` takes the LEFTMOST x-forwarded-for entry (client-written), and its numeric form does not count
 * hops the way proxy-addr does, so hop counts become an explicit function: trust the first N addresses starting at the
 * socket peer, and the client is the first address that is not trusted (what the Nth proxy appended).
 */
function trustProxySetting(value: BuildServerOptions['trustProxy']): boolean | string | string[] | ((address: string, hop: number) => boolean) {
  if (value === undefined || value === false || value === 0) return false;
  const hops = value === true ? 1 : value;
  return typeof hops === 'number' ? (_address: string, hop: number): boolean => hop < hops : hops;
}

const clientKey = (req: FastifyRequest): string =>
  req.actor && req.routeOptions.config.rateLimitBy !== 'address' ? `actor:${req.actor.id}` : `ip:${addressKey(req.ip)}`;

/** The address in a header value, or null when it is not exactly one IP address (a made-up value never becomes a counter key). */
export function addressFromHeader(value: string | string[] | undefined): string | null {
  const one = (Array.isArray(value) ? value[0] : value)?.trim();
  if (!one || one.includes(',') || isIP(one) === 0) return null;
  return one;
}

/**
 * Fastify host: Zod validator and serializer on every route, one error envelope, in-memory rate limits per replica,
 * OpenAPI generated from the same schemas, health endpoints, plugin routes and the WebSocket hub.
 */
export async function buildServer(options: BuildServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: withRedactedLogs(options.logger), trustProxy: trustProxySetting(options.trustProxy) });
  // Tracing hooks go first of all so the whole request, hooks included, sits inside the request's span (a no-op while tracing is off).
  registerHttpTracing(app);
  const addressHeader = options.clientAddressHeader?.trim().toLowerCase();
  if (addressHeader) {
    // First hook of all, so every later hook, route and log line sees the same `req.ip`.
    app.addHook('onRequest', async (req) => {
      const address = addressFromHeader(req.headers[addressHeader]);
      if (address) Object.defineProperty(req, 'ip', { value: address, configurable: true, enumerable: true });
    });
  }
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  const limiter = options.limiter ?? createRateLimiter();
  const hub = createWsHub();
  app.decorate('rateLimiter', limiter);
  app.decorate('wsHub', hub);
  const realtime = options.realtime ?? createRealtime();
  app.decorate('realtime', realtime);
  options.door?.bind(app);
  const views = createViewReads();
  app.decorateRequest('actor', null);
  app.decorateRequest('authSession', null);
  app.decorateRequest('staleSessionCookie', false);

  const appTokens = createAppTokens(options.appTokens);
  const devAuth = options.devAuth !== false && devAuthEnabled();
  const sessions = options.sessions;
  const poolOpt = options.pool ? { pool: options.pool } : {};

  await app.register(swagger, {
    openapi: { info: { title: 'manythreads', version: '0.0.0' } },
    transform: jsonSchemaTransform,
  });
  // Frames are small envelopes (ping): `ws` would otherwise take 100 MiB per frame, from anybody (the route is public: it only answers pings).
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  await app.register(cookie);

  app.addHook('onRequest', async (req, reply) => {
    if (req.is404) return;
    // The router decodes the path before it matches: the app route has one canonical spelling, any other (`%61pp`) is a plain 404.
    if (isAppRoute(req) && !isCanonicalAppRequest(req)) return reply.status(404).send(envelope('not_found', 'Not found'));
    // One read of a view (views.ts): made by this process for the view's caller, so it is that caller, with the same session and the same refusals below.
    const viewed = views.accept(req);
    if (viewed === 'refused') return reply.status(401).send(envelope('unauthenticated', 'Sign in required'));
    // The server's own call as a person (act-door.ts): a one-time secret that never left this process. A secret that does not fit is refused like no sign-in.
    const acted = viewed ? null : (options.door?.accept(req) ?? null);
    if (acted === 'refused') return reply.status(401).send(envelope('unauthenticated', 'Sign in required'));
    if (viewed) {
      req.actor = viewed.actor;
      req.authSession = viewed.authSession;
    } else if (acted) {
      req.actor = acted;
      req.authSession = null;
    } else {
      if (devAuth) req.actor = parseDevActor(req.headers[DEV_ACTOR_HEADER]);
      if (!req.actor && sessions) await authenticateCookie(req, reply, sessions);
    }
    // Embedded apps: a sandboxed frame sends no cookie, so a signed token in the path of the content route stands in for it (GET and HEAD only).
    const refused = authenticateAppToken(req, reply, appTokens);
    if (refused) return refused;
    if (!csrfAllows(req)) {
      return reply.status(403).send(envelope('forbidden', 'CSRF token missing or invalid'));
    }
    const config = req.routeOptions.config;
    if (config.public !== true && !req.actor) {
      return reply.status(401).send(envelope('unauthenticated', 'Sign in required'));
    }
    if (mustChangeRefusal(req)) {
      return reply.status(403).send(envelope('password_change_required', 'Change your password first. It was made up for you and has not been replaced yet.'));
    }
    if (mfaSetupRefusal(req)) {
      return reply.status(403).send(envelope('mfa_setup_required', 'Your workspace requires a second sign-in step. Set one up first (an authenticator app or a passkey).'));
    }
    const rule = config.rateLimit;
    if (rule) {
      const res = limiter.hit(clientKey(req), `${req.method} ${req.routeOptions.url ?? req.url}`, rule);
      void reply.header('x-ratelimit-limit', String(res.limit)).header('x-ratelimit-remaining', String(res.remaining));
      if (!res.allowed) {
        void reply.header('retry-after', String(Math.ceil(res.retryAfterMs / 1000)));
        return reply
          .status(429)
          .send(envelope('rate_limited', `Too many requests. Try again in ${Math.max(1, Math.ceil(res.retryAfterMs / 1000))} seconds.`));
      }
    }
    return undefined;
  });

  // Embedded apps (SPEC 5.2, PLAN P4-10): whatever answers under the app content route, the strict CSP rides on it (an app cannot call /api,
  // load another origin or be framed by another site). Set here, not in the route, so a 401 or a 404 from that path carries it too.
  app.addHook('onSend', (req, reply, payload, done) => {
    // Keyed on the MATCHED route (the router decodes `%61pp` before it matches), with the raw spelling as a second net. The route's own handler sets them too.
    if (isAppRoute(req) || REPO_APP_PATH_RE.test(req.url)) for (const [name, value] of Object.entries(embeddedAppHeaders())) void reply.header(name, value);
    done(null, payload);
  });

  if (sessions) {
    app.addHook('onSend', (req, reply, payload, done) => {
      finishSessionCookies(req, reply, sessions);
      done(null, payload);
    });
  }

  const typed = app.withTypeProvider<ZodTypeProvider>();

  // schema_migrations has no RLS, so an anonymous app-role transaction can count it.
  const appliedMigrations = (): Promise<number> =>
    withActor(ANONYMOUS, async (tx) => {
      const res = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.schema_migrations');
      return res.rows[0]?.n ?? 0;
    }, poolOpt);

  typed.get(
    healthRoute.path,
    {
      config: { public: true },
      schema: { response: { 200: HealthResponse, 503: ErrorEnvelope } },
    },
    async (_req, reply) => {
      let migrations = 0;
      try {
        migrations = await appliedMigrations();
      } catch {
        return reply.status(503).send(envelope('internal', 'Database unreachable'));
      }
      return { status: 'ok' as const, migrations, plugins: (options.host?.plugins ?? []).map((p) => p.manifest.name) };
    },
  );

  typed.get(
    readyRoute.path,
    { config: { public: true }, schema: { response: { 200: ReadyResponse, 503: ErrorEnvelope } } },
    async (_req, reply) => {
      try {
        const migrations = await appliedMigrations();
        const expected = options.expectedMigrations ?? 1;
        if (migrations < expected) {
          return reply.status(503).send(envelope('internal', `Migrations pending: ${migrations} of ${expected} applied`));
        }
        return { status: 'ready' as const, migrations };
      } catch {
        return reply.status(503).send(envelope('internal', 'Database unreachable'));
      }
    },
  );

  typed.get(
    '/openapi.json',
    { config: { public: true }, schema: { hide: true } },
    () => app.swagger(),
  );

  // Sockets that rode in on a cookie session, by session id. One timer re-checks all of them with ONE read-only query per interval,
  // so a sign-out, 'sign out everywhere', an admin revoke or a suspension ends the live stream instead of leaving it open.
  const sessionSockets = new Map<string, Set<() => void>>();
  const revalidateMs = options.wsRevalidateMs ?? 15_000;
  let revalidateTimer: ReturnType<typeof setInterval> | undefined;
  let revalidating = false;
  const revalidateSockets = async (): Promise<void> => {
    if (revalidating || !sessions || sessionSockets.size === 0) return;
    revalidating = true;
    try {
      const ids = [...sessionSockets.keys()];
      const live = await sessions.live(ids);
      for (const id of ids) {
        if (live.has(id)) continue;
        for (const end of [...(sessionSockets.get(id) ?? [])]) end();
      }
    } catch {
      // The database was unreachable for this round: keep the sockets, check again at the next one (a failed check is not a revoke).
    } finally {
      revalidating = false;
    }
  };
  const trackSocket = (sessionId: string, end: () => void): (() => void) => {
    let set = sessionSockets.get(sessionId);
    if (!set) sessionSockets.set(sessionId, (set = new Set()));
    set.add(end);
    if (!revalidateTimer && revalidateMs > 0) {
      revalidateTimer = setInterval(() => void revalidateSockets(), revalidateMs);
      revalidateTimer.unref();
    }
    return () => {
      const current = sessionSockets.get(sessionId);
      current?.delete(end);
      if (current && current.size === 0) sessionSockets.delete(sessionId);
      if (sessionSockets.size === 0 && revalidateTimer) {
        clearInterval(revalidateTimer);
        revalidateTimer = undefined;
      }
    };
  };
  app.addHook('onClose', () => {
    if (revalidateTimer) clearInterval(revalidateTimer);
    revalidateTimer = undefined;
  });

  // WebSocket: every frame is a validated { type, id, payload } envelope, in both directions.
  hub.on('ping', (msg) => WsEnvelope.parse({ type: 'pong', id: msg.id, payload: msg.payload }));
  typed.get('/ws', { websocket: true, config: { public: true } }, (socket, req) => {
    const peer = { send: (d: string) => socket.send(d) };
    // A browser always sends Origin on an upgrade. The session cookie is SameSite=Lax (a cross-site page cannot send it); this also
    // refuses a same-site page of another origin (a sibling subdomain): its socket would carry the cookie and read the person's pushes.
    const origin = req.headers.origin;
    if (origin !== undefined && !sameHost(origin, req.host)) {
      socket.close(1008, 'origin not allowed');
      return;
    }
    // A signed-in person's sockets receive live pushes (read state, notifications). The upgrade request carried the cookie.
    let detach: (() => void) | undefined;
    let untrack: (() => void) | undefined;
    let closed = false;
    // Ending a socket for a dead session stops its pushes at once (it does not wait for the peer to finish the close handshake).
    const endForSession = (): void => {
      closed = true;
      detach?.();
      untrack?.();
      try {
        socket.close(1008, 'session ended');
      } catch {
        /* already closing */
      }
    };
    if (req.authSession && sessions) untrack = trackSocket(req.authSession.sessionId, endForSession);
    if (req.actor && req.actor.kind === 'person') {
      const actor = req.actor;
      const known = req.authSession?.personId ?? null;
      const person = known
        ? Promise.resolve(known)
        : withActor(actor, async (tx) => (await tx.query<{ id: string | null }>('SELECT app.person_id() AS id')).rows[0]?.id ?? null, poolOpt).catch(() => null);
      void person.then((personId) => {
        if (personId && !closed) detach = realtime.attach(personId, peer);
      });
    }
    socket.on('close', () => {
      closed = true;
      detach?.();
      untrack?.();
    });
    socket.on('message', (data: Buffer) => {
      void hub.receive(peer, data.toString());
    });
  });

  if (options.testAuthToken && sessions && options.systemPool) {
    mountTestAuth(app, { token: options.testAuthToken, sessions, pool: options.systemPool });
  }
  mountAppTokenRoute(app, { tokens: appTokens, ...(options.pool ? { pool: options.pool } : {}) });
  await mountPluginRoutes(app, options.host, poolOpt, options.systemPool, sessions, trackSocket);
  views.mount(app);
  await options.routes?.(app);
  return app;
}

/** The `host[:port]` of an Origin header equals the host the request was addressed to. */
function sameHost(origin: string, host: string): boolean {
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

/** A response body a handler hands over as bytes (a Node Readable from a blob store): sent as is, never serialised. */
const isByteStream = (body: unknown): body is Readable => body instanceof Readable;

async function mountPluginRoutes(
  app: FastifyInstance,
  host: PluginHost | undefined,
  poolOpt: { pool?: pg.Pool },
  systemPool: pg.Pool | undefined,
  sessions: SessionService | undefined,
  trackSocket: (sessionId: string, end: () => void) => () => void,
): Promise<void> {
  if (!host) return;
  /** The origin the request came in on, from the scheme and host Fastify believes (it follows `x-forwarded-*` only from the proxies `trustProxy` names). */
  const originOf = (req: FastifyRequest): { origin: string } | Record<string, never> => {
    const origin = requestOriginOf(req.protocol, req.host);
    return origin ? { origin } : {};
  };
  /** The same request the HTTP handler sees, built from the Fastify request (a socket upgrade has no body). */
  const requestOf = (req: FastifyRequest, def: MountedRoute): HttpRequest => ({
    params: req.params as Record<string, string>,
    query: req.query as Record<string, string | undefined>,
    body: def.rawBody ? undefined : req.body,
    ...(def.rawBody ? { stream: req.raw } : {}),
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : v])),
    ip: req.ip,
    ...originOf(req),
    caller: req.actor
      ? {
          actorId: req.actor.id,
          kind: req.actor.kind === 'bot' ? 'bot' : 'person',
          workspaceId: req.actor.workspaceId,
          personId: req.authSession?.personId ?? null,
          sessionId: req.authSession?.sessionId ?? null,
        }
      : null,
  });
  const routeConfig = (def: MountedRoute): Record<string, unknown> => ({
    ...(def.rateLimit ? { rateLimit: def.rateLimit } : {}),
    ...(def.rateLimitBy ? { rateLimitBy: def.rateLimitBy } : {}),
    ...(def.public ? { public: true } : {}),
    ...(def.csrfExempt ? { csrfExempt: true } : {}),
  });
  /** Sets the largest message one socket accepts (the server-wide 64 KiB is the default). Answers false when the library gives no way to do it. */
  const raiseSocketLimit = (socket: unknown, bytes: number): boolean => {
    const receiver = (socket as { _receiver?: { _maxPayload?: unknown } })._receiver;
    if (!receiver || typeof receiver._maxPayload !== 'number') return false;
    receiver._maxPayload = bytes;
    return true;
  };
  /** The slice of a `ws` socket the bridge below uses (the package's own types are not a server dependency). */
  interface RawSocket {
    send(data: string | Uint8Array, options: { binary: boolean }): void;
    close(code?: number, reason?: string): void;
    on(event: 'message', cb: (data: Buffer, isBinary: boolean) => void): void;
    on(event: 'close', cb: () => void): void;
    on(event: 'error', cb: (err: Error) => void): void;
  }
  type Listener = (value?: unknown) => void;
  const mount = (target: FastifyInstance, plugin: string, def: MountedRoute): void => {
    if (def.ws) {
      // A plugin's own live protocol: the hooks above have already authenticated the upgrade, and the frame bytes are handed over untouched.
      target.route({
        method: def.method,
        url: def.fullPath,
        websocket: true,
        config: routeConfig(def),
        // Before the upgrade, so a refusal is a real HTTP answer and no socket is ever opened: a page of another origin (its upgrade would carry the cookie), then the route's own
        // `guard` (for instance "workspace admins only") as the caller.
        preHandler: async (req: FastifyRequest) => {
          const origin = req.headers.origin;
          if (origin !== undefined && !sameHost(origin, req.host)) throw new HttpError(403, 'forbidden', 'Origin not allowed');
          if (!def.guard) return undefined;
          const actor = req.actor ?? ANONYMOUS;
          const pool = actor.kind === 'system' ? systemPool : poolOpt.pool;
          await withActor(actor, (tx) => Promise.resolve(def.guard!(requestOf(req, def), tx)), pool ? { pool } : {});
          return undefined;
        },
        handler: (raw: RawSocket, req: FastifyRequest) => {
          const socket = raw;
          if (def.wsMaxPayload !== undefined && !raiseSocketLimit(raw, def.wsMaxPayload)) {
            // `ws` does not expose a per-socket limit: if its internals change, refuse the socket rather than serve it with the wrong limit
            req.log.error({ plugin, path: def.fullPath }, 'the websocket library has no per-socket payload limit');
            raw.close(1011, 'server error');
            return;
          }
          const request = requestOf(req, def);
          const sessionEnded: Listener[] = [];
          const deliver = (event: 'message' | 'close' | 'error' | 'sessionEnded', listener: Listener): void => {
            if (event === 'sessionEnded') {
              sessionEnded.push(listener);
            } else if (event === 'message') {
              socket.on('message', (data, isBinary) => listener(isBinary ? new Uint8Array(data) : data.toString()));
            } else if (event === 'close') {
              socket.on('close', () => listener());
            } else {
              socket.on('error', (err) => listener(err instanceof Error ? err : new Error(String(err))));
            }
          };
          const peer: PluginSocket = {
            send: (data) => {
              try {
                socket.send(data, { binary: typeof data !== 'string' });
              } catch {
                // the peer went away between the read and the send: the close event does the cleaning up
              }
            },
            close: (code, reason) => {
              try {
                socket.close(code, reason);
              } catch {
                /* already closing */
              }
            },
            on: (event, listener) => deliver(event, listener as Listener),
          };
          // A socket that rode in on a cookie session ends with the session (sign-out, revoke, suspension, expiry): the same re-check the platform's own socket gets.
          if (req.authSession && sessions) {
            const untrack = trackSocket(req.authSession.sessionId, () => {
              // tell the plugin first (it can record that the sign-in ended), then close
              for (const listener of sessionEnded) {
                try {
                  listener();
                } catch {
                  // a plugin's listener never stops the close
                }
              }
              peer.close(1008, 'session ended');
            });
            socket.on('close', untrack);
          }
          void Promise.resolve(def.ws!(peer, request)).catch((err: unknown) => {
            req.log.error({ err, plugin }, 'plugin socket failed');
            peer.close(1011, 'server error');
          });
        },
      } as never);
      return;
    }
    const schema: Record<string, unknown> = {};
    if (def.schema?.body) schema['body'] = def.schema.body;
    if (def.schema?.query) schema['querystring'] = def.schema.query;
    if (def.schema?.response) schema['response'] = { 200: def.schema.response };
    target.route({
      method: def.method,
      url: def.fullPath,
      schema: schema as never,
      config: routeConfig(def),
      handler: async (req, reply) => {
        // A public route without a caller runs as the anonymous actor: RLS applies, it sees and writes nothing.
        const actor = req.actor ?? ANONYMOUS;
        const pool = actor.kind === 'system' ? systemPool : poolOpt.pool;
        const request = requestOf(req, def);
        const res = await withActor(actor, (tx) => Promise.resolve(def.handler!(request, tx)), { ...(pool ? { pool } : {}), ...(def.readOnly ? { readOnly: true } : {}) }).catch(
          (err: unknown) => {
            if (err instanceof Error && !(err instanceof z.ZodError) && !(err instanceof HttpError)) {
              req.log.error({ err, plugin }, 'plugin route failed');
            }
            throw err;
          },
        );
        if (res.headers) for (const [k, v] of Object.entries(res.headers)) void reply.header(k, v);
        if (sessions) {
          if (res.setSession) setSessionCookies(reply, res.setSession, sessions.config);
          else if (res.clearSession) clearSessionCookies(reply, sessions.config);
        }
        if (isByteStream(res.body)) return reply.status(res.status ?? 200).send(res.body);
        return reply.status(res.status ?? 200).send(res.body ?? null);
      },
    });
  };
  const routes = host.registries.httpRoutes.list();
  for (const { plugin, value } of routes) if (!value.rawBody) mount(app, plugin, value);
  const raw = routes.filter((r) => r.value.rawBody);
  if (raw.length > 0) {
    // Routes with `rawBody` live in their own encapsulated context so the catch-all body parser (the socket itself, unparsed, any
    // content type) cannot change how every other route treats an unknown content type. Hooks of the root are inherited.
    await app.register((scope, _opts, done) => {
      // Drop the built-in JSON and text parsers too: they would consume the upload before the handler sees it.
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('*', (_req, payload, parsed) => parsed(null, payload));
      for (const { plugin, value } of raw) mount(scope, plugin, value);
      done();
    });
  }
}
