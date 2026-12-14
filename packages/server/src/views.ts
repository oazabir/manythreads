import { randomBytes } from 'node:crypto';
import { PassThrough } from 'node:stream';
import {
  OnboardingStateResponse,
  SETUP_MAX_TEAMS,
  SetupViewQuery,
  channelViewPaths,
  channelViewRoute,
  getOnboardingRoute,
  getWorkspaceRoute,
  listBotRunnersRoute,
  listBotServersRoute,
  listBotsRoute,
  listLlmAliasTestsRoute,
  listLlmAliasesRoute,
  listLlmProvidersRoute,
  listOidcProvidersRoute,
  listProjectsRoute,
  listRunnersRoute,
  listTasksRoute,
  listTeamsRoute,
  listTemplatesRoute,
  listThreadRunsRoute,
  setupViewRoute,
  type SetupViewPart,
} from '@manythreads/shared';
import type { Actor } from '@manythreads/kernel';
import { HttpError } from '@manythreads/sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { RequestSession } from './session/authenticate.ts';

/*
 * Views (P51): one request that brings back several reads. Each read is run through the app itself (`inject`, no network), carrying the caller of the
 * view, so it passes the same refusals, rate limit, guard and row-level security as when the browser asks for it alone. A view therefore adds no access
 * rule of its own and cannot show more than the single reads do.
 */

/** Carries a one-time secret that never leaves this process: it tells the request hook that this read is made for the caller of a view. */
const VIEW_READ_HEADER = 'x-manythreads-view-read';
/** Reads of one view that run at the same moment: the app's database pool is small and the other requests need it too. */
const AT_ONCE = 4;
/** Not passed on to a read: they describe the view's own request and answer. */
const NOT_PASSED_ON = new Set(['accept', 'accept-encoding', 'connection', 'content-length', 'content-type', 'if-modified-since', 'if-none-match', 'range', 'transfer-encoding', 'upgrade']);

interface Caller {
  actor: Actor;
  authSession: RequestSession | null;
  url: string;
}

/** A read's answer: the status and its body as JSON text (`null` when it answered nothing, or something that is not JSON). */
interface Answer {
  status: number;
  json: string;
}

export interface ViewReads {
  /** For the server's `onRequest` hook. `null`: not a view's read. `'refused'`: the secret is unknown, used, or for another address. */
  accept(req: FastifyRequest): Caller | 'refused' | null;
  /** Mounts the view routes. */
  mount(app: FastifyInstance): void;
}

/** Runs `work` over `items`, a few at a time, in order of starting. */
async function eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) await work(items[next++] as T);
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
}

const parsed = (json: string): unknown => {
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return null;
  }
};

/** A route's path with its `:name` parts filled in. */
const filled = (path: string, params: Record<string, string>): string => path.replace(/:([A-Za-z]+)/g, (_m, name: string) => encodeURIComponent(params[name] as string));

const TeamSlugs = z.object({ teams: z.array(z.object({ slug: z.string() })) });

export function createViewReads(): ViewReads {
  const waiting = new Map<string, Caller>();

  async function read(app: FastifyInstance, outer: FastifyRequest, path: string): Promise<Answer> {
    const secret = randomBytes(24).toString('base64url');
    waiting.set(secret, { actor: outer.actor as Actor, authSession: outer.authSession, url: path });
    const headers: Record<string, string | string[]> = {};
    for (const [name, value] of Object.entries(outer.headers)) if (value !== undefined && !NOT_PASSED_ON.has(name)) headers[name] = value;
    try {
      const from = outer.raw.socket.remoteAddress;
      const res = await app.inject({ method: 'GET', url: path, headers: { ...headers, accept: 'application/json', [VIEW_READ_HEADER]: secret }, ...(from ? { remoteAddress: from } : {}) });
      const json = String(res.headers['content-type'] ?? '').includes('application/json') && res.body !== '' ? res.body : 'null';
      return { status: res.statusCode, json };
    } catch (err) {
      outer.log.error({ err, path }, 'a view could not make one of its reads');
      return { status: 500, json: JSON.stringify({ error: { code: 'internal', message: 'This could not be read.' } }) };
    } finally {
      waiting.delete(secret);
    }
  }

  /** A view is for a signed-in person's page. */
  const requirePerson = (req: FastifyRequest): void => {
    if (req.actor?.kind !== 'person') throw new HttpError(403, 'forbidden', 'Views are for a signed-in person.');
  };

  return {
    accept(req) {
      const header = req.headers[VIEW_READ_HEADER];
      if (header === undefined) return null;
      const caller = typeof header === 'string' ? waiting.get(header) : undefined;
      if (typeof header === 'string') waiting.delete(header);
      return caller && req.method === 'GET' && req.url === caller.url ? caller : 'refused';
    },

    mount(app) {
      app.get(channelViewRoute.path, { config: { rateLimit: { limit: 600, windowMs: 60_000 } } }, async (req, reply) => {
        requirePerson(req);
        const { channelId } = req.params as { channelId: string };
        if (!z.uuid().safeParse(channelId).success) throw new HttpError(400, 'validation_failed', 'That is not a channel.');
        const out = new PassThrough();
        // each line leaves as soon as it is written: no proxy on the way may hold it back to fill a buffer or compress it
        void reply.header('content-type', 'application/x-ndjson; charset=utf-8').header('cache-control', 'no-store, no-transform').header('x-accel-buffering', 'no');
        void eachOf(channelViewPaths(channelId), async (path) => {
          const answer = await read(app, req, path);
          if (!out.destroyed) out.write(`{"path":${JSON.stringify(path)},"status":${answer.status},"body":${answer.json}}\n`);
        }).finally(() => out.end());
        return reply.send(out);
      });

      app.get(setupViewRoute.path, { config: { rateLimit: { limit: 120, windowMs: 60_000 } } }, async (req, reply) => {
        requirePerson(req);
        const query = SetupViewQuery.safeParse(req.query);
        if (!query.success) throw new HttpError(400, 'validation_failed', 'mode is card or wizard.');
        const parts: SetupViewPart[] = [];
        const take = async ([key, path]: readonly [string, string]): Promise<unknown> => {
          const answer = await read(app, req, path);
          const body = parsed(answer.json);
          parts.push({ key, status: answer.status, body });
          return answer.status === 200 ? body : null;
        };
        const state = OnboardingStateResponse.safeParse(await take(['state', getOnboardingRoute.path]));
        // the card of a checklist that was put away is not drawn: nothing more is read (most people, most days)
        if (state.success && (query.data.mode === 'wizard' || state.data.state.dismissedAt === null)) {
          const launch = state.data.state.launch?.messageId;
          const first: Array<readonly [string, string]> = [
            ['workspace', getWorkspaceRoute.path],
            ['adminRunners', listBotRunnersRoute.path],
            ['servers', listBotServersRoute.path],
            ['templates', listTemplatesRoute.path],
            ['oidc', listOidcProvidersRoute.path],
            ['providers', listLlmProvidersRoute.path],
            ['aliases', listLlmAliasesRoute.path],
            ['tests', listLlmAliasTestsRoute.path],
            ...(launch ? [['launchRuns', filled(listThreadRunsRoute.path, { rootId: launch })] as const] : []),
          ];
          let slugs: string[] = [];
          await eachOf([['teams', listTeamsRoute.path] as const, ...first], async (item) => {
            const body = await take(item);
            if (item[0] === 'teams') slugs = TeamSlugs.safeParse(body).data?.teams.slice(0, SETUP_MAX_TEAMS).map((t) => t.slug) ?? [];
          });
          const delivery = state.data.state.marks.some((m) => m.step === 'delivery' && m.kind === 'started');
          await eachOf(
            slugs.flatMap((slug) => [
              [`bots:${slug}`, filled(listBotsRoute.path, { slug })] as const,
              [`projects:${slug}`, filled(listProjectsRoute.path, { slug })] as const,
              [`runners:${slug}`, filled(listRunnersRoute.path, { slug })] as const,
              ...(delivery ? [[`tasks:${slug}`, `${filled(listTasksRoute.path, { slug })}?limit=100`] as const] : []),
            ]),
            async (item) => void (await take(item)),
          );
        }
        return reply.header('cache-control', 'no-store').send({ parts });
      });
    },
  };
}
