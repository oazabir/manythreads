import { randomBytes } from 'node:crypto';
import { request as httpRequest, type ClientRequest, type IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';
import type { AgentKind } from './harnesses.ts';

// The server half of the outbound tunnel (PLAN P26-12, docs/plans/agents-anywhere.md §5.3). The bridge dials the site, says what the machine is, and then answers the site's HTTP
// requests inside that one socket: each request is handed to the bridge's own request handler (a Unix socket in the state folder, with a key that exists only in this
// process), and the answer goes back as frames. The bridge listens on no port.
//
// The frames are defined once, in `@manythreads/shared` (runner/bridge-tunnel.ts); this file keeps their names as plain strings so the bundled bridge stays small.
// What a frame carries is never logged: a run request holds the run's token, an answer may hold a sign-in code. A log line says a stream id, the method, the path's first
// segment, the status and a size.

export const TUNNEL_CHUNK_BYTES = 64 * 1024;
const MAX_STREAMS = 64;
/** A socket whose unsent frames pass this many bytes makes the answer wait (the site is reading slowly). */
const SEND_BUFFER_LIMIT = 1024 * 1024;
const FORBIDDEN_REQUEST_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'authorization', 'upgrade', 'expect']);
const STREAM_ID = /^[A-Za-z0-9_-]{6,40}$/;

export interface TunnelHello {
  bridgeVersion: string;
  host: { hostname: string; system: string; arch: string };
  agents: Array<{ agent: AgentKind; version: string | null }>;
  allowFullAccess: boolean;
  /** Each team runs as a Unix user of its own on this machine (P26-22): only then may a team sign in on its own (P35-10b). An old bridge leaves it out (the site reads no). */
  teamUsers?: boolean;
  /** Who signs each agent in, as the bridge keeps it (P35-10b). `unreadable`: the kept file could not be read. */
  signInScope?: { claude?: 'shared' | 'per_team' | 'unreadable'; codex?: 'shared' | 'per_team' | 'unreadable' };
  /** Teams whose own sign-in folder may be left behind while the agent has one sign-in. */
  staleSignins?: { claude?: string[]; codex?: string[] };
}

export interface TunnelOptions {
  /** `https://<site>`; `wss` is made from it. `ws` is only allowed with `insecure`. */
  siteUrl: string;
  /** The bridge key now (read again at every connection: a rotation changes it). */
  key: () => string;
  /** The bridge's own request handler, as a Unix socket path, and the key that opens it. */
  socketPath: string;
  internalKey: string;
  hello: () => TunnelHello | Promise<TunnelHello>;
  /** A new key came over the socket: write it where the next start reads it. Resolves once it is safely stored. */
  storeKey: (key: string) => Promise<void>;
  /** Test only: allow `ws://` to a local site. */
  insecure?: boolean;
  log?: (line: string) => void;
  /** Reconnect pauses in ms: the first, and the longest (each pause gets up to a quarter of jitter, never above the longest). Defaults 1000 and 60000. */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** After the site refuses the key (close 1008, or HTTP 401/403 to the upgrade): how long to wait before asking again with whatever key is stored. Default 10 minutes. */
  refusedWaitMs?: number;
  /** How long a socket may stay open without the site's welcome before it is dropped and retried. Default 30 seconds. */
  welcomeWaitMs?: number;
}

export interface TunnelClient {
  /** Resolves when the first welcome arrived. Rejects only when the options are unusable. */
  connected(): Promise<void>;
  /** Connected to the site now? */
  isConnected(): boolean;
  close(): Promise<void>;
}

/** `https://site/` to `wss://site/api/bridge/connect`. Refuses anything but https/wss unless `insecure`. */
export function connectUrl(siteUrl: string, insecure: boolean): string {
  const u = new URL(siteUrl);
  if (u.protocol === 'https:' || u.protocol === 'wss:') u.protocol = 'wss:';
  else if ((u.protocol === 'http:' || u.protocol === 'ws:') && insecure) u.protocol = 'ws:';
  else throw new Error('the site address must be https:// (the tunnel carries a key); ws:// is only for tests');
  u.pathname = `${u.pathname.replace(/\/+$/, '')}/api/bridge/connect`;
  u.search = '';
  u.hash = '';
  return u.toString();
}

/** A fresh random key for the in-process hand-off: nothing outside this process ever holds it. */
export const newInternalKey = (): string => randomBytes(32).toString('hex');

function flatHeaders(res: IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined || k.length > 80) continue;
    const value = Array.isArray(v) ? v.join(', ') : v;
    out[k] = value.slice(0, 2000);
  }
  return out;
}

interface Live {
  req: ClientRequest;
  res: IncomingMessage | null;
  done: boolean;
}

export function startTunnel(options: TunnelOptions): TunnelClient {
  const log = options.log ?? (() => undefined);
  const url = connectUrl(options.siteUrl, options.insecure === true);
  const minBackoff = options.minBackoffMs ?? 1000;
  const maxBackoff = options.maxBackoffMs ?? 60_000;
  const refusedWait = options.refusedWaitMs ?? 10 * 60_000;
  const welcomeWait = options.welcomeWaitMs ?? 30_000;
  let closed = false;
  let current: WebSocket | null = null;
  let welcomed = false;
  let attempt = 0;
  let reconnectTimer: NodeJS.Timeout | null = null;
  let firstWelcome: (() => void) | null = null;
  const firstConnected = new Promise<void>((resolve) => {
    firstWelcome = resolve;
  });

  const connect = (): void => {
    if (closed) return;
    let key: string;
    try {
      key = options.key();
    } catch (err) {
      log(`tunnel: no key to connect with (${err instanceof Error ? err.message : 'error'})`);
      schedule(refusedWait, 'no key');
      return;
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, { headers: { authorization: `Bearer ${key}` }, maxPayload: 4 * 1024 * 1024, handshakeTimeout: 15_000 });
    } catch (err) {
      log(`tunnel: could not start a connection (${err instanceof Error ? err.message.replace(/mtb_[0-9a-f]+/g, 'mtb_…').slice(0, 120) : 'error'})`);
      schedule(nextBackoff(), 'start failed');
      return;
    }
    current = ws;
    const streams = new Map<string, Live>();
    let heartbeat: NodeJS.Timeout | null = null;
    let lastFrameAt = Date.now();
    let beatMs = 20_000;
    let refused = false;
    let rotating = false;
    let down = false;
    let welcomeTimer: NodeJS.Timeout | null = null;

    const send = (frame: Record<string, unknown>): void => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
    };
    const finishStream = (id: string): void => {
      streams.delete(id);
    };
    const failStream = (id: string, message: string): void => {
      const live = streams.get(id);
      if (!live || live.done) return;
      live.done = true;
      send({ type: 'error', id, message });
      live.req.destroy();
      finishStream(id);
    };

    const handleRequest = (frame: { id: string; method: string; path: string; headers: Record<string, string>; body?: string }): void => {
      if (!STREAM_ID.test(frame.id) || streams.has(frame.id)) return;
      if (streams.size >= MAX_STREAMS) {
        send({ type: 'error', id: frame.id, message: 'the bridge has too many requests open' });
        return;
      }
      const body = frame.body === undefined ? undefined : Buffer.from(frame.body, 'utf8');
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(frame.headers)) if (!FORBIDDEN_REQUEST_HEADERS.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
      headers['authorization'] = `Bearer ${options.internalKey}`;
      if (body !== undefined) headers['content-length'] = String(body.length);
      const started = Date.now();
      const req = httpRequest({ socketPath: options.socketPath, method: frame.method, path: frame.path, headers });
      const live: Live = { req, res: null, done: false };
      streams.set(frame.id, live);
      log(`tunnel: ${frame.id} ${frame.method} /${frame.path.split('?')[0]!.split('/').filter(Boolean).slice(0, 3).join('/')}`);
      req.on('response', (res) => {
        live.res = res;
        send({ type: 'head', id: frame.id, status: res.statusCode ?? 502, headers: flatHeaders(res) });
        let total = 0;
        const pump = (chunk: Buffer): void => {
          for (let at = 0; at < chunk.length; at += TUNNEL_CHUNK_BYTES) {
            const piece = chunk.subarray(at, at + TUNNEL_CHUNK_BYTES);
            total += piece.length;
            send({ type: 'data', id: frame.id, data: piece.toString('base64') });
          }
          // a site that reads slowly makes the answer wait here instead of piling up in memory
          if (ws.bufferedAmount > SEND_BUFFER_LIMIT) {
            res.pause();
            const resume = setInterval(() => {
              if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount <= SEND_BUFFER_LIMIT / 4) {
                clearInterval(resume);
                if (!live.done) res.resume();
              }
            }, 25);
          }
        };
        res.on('data', pump);
        res.on('end', () => {
          if (live.done) return;
          live.done = true;
          send({ type: 'end', id: frame.id });
          finishStream(frame.id);
          log(`tunnel: ${frame.id} ${res.statusCode ?? 0} ${total}B ${Date.now() - started}ms`);
        });
        res.on('error', () => failStream(frame.id, 'the bridge could not finish the answer'));
        res.on('close', () => {
          if (!live.done && !res.complete) failStream(frame.id, 'the bridge could not finish the answer');
        });
      });
      req.on('error', () => failStream(frame.id, 'the bridge could not answer'));
      if (body !== undefined) req.end(body);
      else req.end();
    };

    const handleCancel = (id: string): void => {
      const live = streams.get(id);
      if (!live) return;
      live.done = true;
      // as if the client went away: the bridge's own `req.on('close')` drops the run's subscriber
      live.res?.destroy();
      live.req.destroy();
      finishStream(id);
    };

    const handleRotate = async (newKey: string): Promise<void> => {
      if (rotating) return;
      rotating = true;
      try {
        await options.storeKey(newKey);
      } catch {
        log('tunnel: the new key could not be stored; keeping the old one');
        rotating = false;
        return;
      }
      send({ type: 'rotated' });
      log('tunnel: key rotated; reconnecting');
      // the next connection reads the stored key
      setTimeout(() => ws.close(1000, 'rotated'), 200).unref();
    };

    ws.on('open', () => {
      void Promise.resolve(options.hello()).then((h) => {
        send({ type: 'hello', protocol: 1, bridgeVersion: h.bridgeVersion, host: h.host, agents: h.agents, allowFullAccess: h.allowFullAccess, ...(h.teamUsers !== undefined ? { teamUsers: h.teamUsers } : {}), ...(h.signInScope !== undefined ? { signInScope: h.signInScope } : {}), ...(h.staleSignins !== undefined ? { staleSignins: h.staleSignins } : {}) });
      }).catch(() => ws.close(1011, 'no hello'));
    });
    ws.on('message', (raw) => {
      lastFrameAt = Date.now();
      let frame: Record<string, unknown>;
      try {
        frame = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        ws.close(1002, 'bad frame');
        return;
      }
      switch (frame['type']) {
        case 'welcome': {
          welcomed = true;
          attempt = 0;
          if (welcomeTimer) clearTimeout(welcomeTimer);
          welcomeTimer = null;
          const s = Number(frame['heartbeatSeconds']);
          beatMs = Number.isFinite(s) && s >= 5 && s <= 60 ? s * 1000 : 20_000;
          if (heartbeat) clearInterval(heartbeat);
          heartbeat = setInterval(() => {
            if (Date.now() - lastFrameAt > beatMs * 3) {
              log('tunnel: the site has been silent for three beats; reconnecting');
              ws.terminate();
              return;
            }
            send({ type: 'beat' });
          }, beatMs);
          heartbeat.unref();
          log(`tunnel: connected to the site as "${String(frame['name'] ?? '')}"`);
          firstWelcome?.();
          return;
        }
        case 'beat_ack':
          return;
        case 'request':
          return handleRequest(frame as unknown as Parameters<typeof handleRequest>[0]);
        case 'cancel':
          return handleCancel(String(frame['id']));
        case 'rotate':
          if (typeof frame['key'] === 'string' && /^mtb_[0-9a-f]{64}$/.test(frame['key'])) void handleRotate(frame['key']);
          return;
        default:
          return;
      }
    });
    // This connection is over (closed, refused before the upgrade, or never got there): drop its streams and plan the next try. Runs once per connection.
    const onDown = (why: string): void => {
      if (down) return;
      down = true;
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      if (welcomeTimer) clearTimeout(welcomeTimer);
      welcomeTimer = null;
      for (const [id, live] of streams) {
        live.done = true;
        live.res?.destroy();
        live.req.destroy();
        streams.delete(id);
      }
      if (current === ws) current = null;
      if (closed) return;
      welcomed = false;
      if (refused) {
        log('tunnel: the site does not accept this key; waiting before asking again');
        schedule(refusedWait, why);
      } else {
        schedule(nextBackoff(), why);
      }
    };

    ws.on('unexpected-response', (_req, res) => {
      // The site said no before the upgrade (a deploy's 503 from the proxy, a wrong path, a refused key). ws does NOT end the socket when this event has a listener, so it is
      // ended here: without it no 'close' ever came and the loop stopped for good (MISTAKES P26-12). Nothing about the body is logged.
      const status = res.statusCode ?? 0;
      log(`tunnel: the site answered ${status} to the connection`);
      res.resume();
      if (status === 401 || status === 403) refused = true;
      try {
        ws.terminate();
      } catch {
        // already gone
      }
      onDown(`HTTP ${status}`);
    });
    ws.on('error', (err) => {
      log(`tunnel: ${err instanceof Error ? err.message.replace(/mtb_[0-9a-f]+/g, 'mtb_…').slice(0, 120) : 'connection error'}`);
    });
    ws.on('close', (code) => {
      if (code === 1008) refused = true;
      onDown(`closed ${code}`);
    });
    // a site that takes the upgrade and then never says welcome would hold the socket for ever
    ws.on('open', () => {
      welcomeTimer = setTimeout(() => {
        log('tunnel: the site did not welcome the connection in time; reconnecting');
        ws.terminate();
      }, welcomeWait);
      welcomeTimer.unref?.();
    });
  };

  /** 1 s, 2 s, 4 s ... up to the longest, with up to a quarter of jitter added (so many bridges do not return at the same second after a deploy). */
  const nextBackoff = (): number => {
    const base = Math.min(maxBackoff, minBackoff * 2 ** Math.min(attempt++, 16));
    return Math.min(maxBackoff, Math.round(base * (1 + Math.random() * 0.25)));
  };

  const schedule = (ms: number, why: string): void => {
    if (closed) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    log(`tunnel: ${why}; trying again in ${ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(1, Math.round(ms / 1000))} s`}`);
    // nothing thrown in here may end the loop: whatever happens, the next try is planned again
    reconnectTimer = setTimeout(() => {
      try {
        connect();
      } catch (err) {
        log(`tunnel: a connection attempt failed (${err instanceof Error ? err.message.slice(0, 120) : 'error'})`);
        schedule(nextBackoff(), 'attempt failed');
      }
    }, ms);
    // the timer is not unref'd: in server mode the loop is the process's job, and the bridge's own socket keeps it alive anyway; close() clears it
  };

  connect();
  return {
    connected: () => firstConnected,
    isConnected: () => welcomed && current !== null && current.readyState === WebSocket.OPEN,
    close: async () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const ws = current;
      if (ws && ws.readyState !== WebSocket.CLOSED) {
        await new Promise<void>((resolve) => {
          ws.once('close', () => resolve());
          ws.close(1000, 'bridge stopping');
          setTimeout(() => {
            ws.terminate();
            resolve();
          }, 1000).unref();
        });
      }
    },
  };
}
