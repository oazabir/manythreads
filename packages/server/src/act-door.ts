import { randomBytes } from 'node:crypto';
import type { Actor } from '@manythreads/kernel';
import type { ActorId, RunId, WorkspaceId } from '@manythreads/shared';
import type { ApiDoor, ApiDoorAnswer, ApiDoorCall } from '@manythreads/sdk';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * The door (PLAN P46-01): the server calls one of its OWN routes in-process, as a named person.
 *
 * It is not a header an outside caller can use. Each call makes a random one-time secret that lives only in this process's memory, valid for a few
 * seconds, for one method and one route template; the server's `onRequest` hook accepts it, once, and only when the router matched exactly that
 * template. The route then sees the person (with the run's id), so its own role check and row-level security decide: the caller never holds more power than
 * that person. A made-up, reused, expired or mismatched secret is refused like no sign-in at all.
 */
export const ACT_HEADER = 'x-manythreads-act';

/** How long a secret is good for. The call is made at once; this is only the margin before an unused secret is forgotten. */
const SECRET_TTL_MS = 15_000;
/** The answer a caller gets is cut here: a route's list can be long, and a model reads it. */
const MAX_ANSWER_CHARS = 200_000;

interface Grant {
  actor: Actor;
  method: string;
  route: string;
  expiresAt: number;
}

export interface ActDoor extends ApiDoor {
  /** Gives the door the app it calls into. Called once, after `buildServer`. */
  bind(app: FastifyInstance): void;
  /**
   * For the server's `onRequest` hook. `null`: the request carries no such secret. `'refused'`: it carries one that is unknown, used, expired, or for another
   * method or route. Otherwise the person the route sees. A secret is spent the moment it is looked at, whether it fits or not.
   */
  accept(req: FastifyRequest): Actor | 'refused' | null;
  /** Whether the person is still an active member of the workspace (the caller supplies the lookup, which runs as the system role). */
}

export interface ActDoorOptions {
  /** Whether this person actor is a live, active person of this workspace. Asked before every call, so a locked person's run stops acting at once. */
  personIsActive(actorId: string, workspaceId: string): Promise<boolean>;
  now?: () => number;
}

const ROUTE_PARAM = /:([A-Za-z0-9_]+)/g;

/** The address a call goes to: the template with each `:name` replaced by the encoded value. Throws when a value is missing or one too many is given. */
export function addressOf(route: string, params: Record<string, string> = {}, query: Record<string, string> = {}): string {
  const names = [...route.matchAll(ROUTE_PARAM)].map((m) => m[1] as string);
  for (const key of Object.keys(params)) if (!names.includes(key)) throw new Error(`the route ${route} has no part called "${key}"`);
  let url = route;
  for (const name of names) {
    const value = params[name];
    if (value === undefined || value === '') throw new Error(`the route ${route} needs a value for "${name}"`);
    url = url.replace(`:${name}`, encodeURIComponent(value));
  }
  const q = new URLSearchParams(query).toString();
  return q === '' ? url : `${url}?${q}`;
}

export function createActDoor(options: ActDoorOptions): ActDoor {
  const now = options.now ?? Date.now;
  const grants = new Map<string, Grant>();
  let app: FastifyInstance | null = null;

  const sweep = (): void => {
    const t = now();
    for (const [secret, g] of grants) if (g.expiresAt <= t) grants.delete(secret);
  };

  return {
    bind(a) {
      app = a;
    },

    accept(req) {
      const header = req.headers[ACT_HEADER];
      if (header === undefined) return null;
      const secret = Array.isArray(header) ? header[0] : header;
      if (typeof secret !== 'string' || secret === '') return 'refused';
      const grant = grants.get(secret);
      // spent whether it fits or not: a guess never gets a second look
      grants.delete(secret);
      if (!grant || grant.expiresAt <= now()) return 'refused';
      if (req.method !== grant.method || req.routeOptions.url !== grant.route) return 'refused';
      return grant.actor;
    },

    async call(input: ApiDoorCall): Promise<ApiDoorAnswer> {
      if (!app) throw new Error('the API door is not bound to a server yet');
      if (!(await options.personIsActive(input.actorId, input.workspaceId))) return { status: 403, body: { error: { code: 'forbidden', message: 'That person is not an active member of this workspace.' } } };
      const url = addressOf(input.route, input.params, input.query);
      sweep();
      const secret = randomBytes(32).toString('base64url');
      const actor: Actor = { kind: 'person', id: input.actorId as ActorId, workspaceId: input.workspaceId as WorkspaceId, runId: input.runId as RunId };
      grants.set(secret, { actor, method: input.method, route: input.route, expiresAt: now() + SECRET_TTL_MS });
      const hasBody = input.body !== undefined && input.method !== 'GET';
      try {
        const res = await app.inject({
          method: input.method,
          url,
          headers: { [ACT_HEADER]: secret, ...(hasBody ? { 'content-type': 'application/json' } : {}) },
          ...(hasBody ? { payload: JSON.stringify(input.body) } : {}),
        });
        const text = res.body.length > MAX_ANSWER_CHARS ? res.body.slice(0, MAX_ANSWER_CHARS) : res.body;
        let body: unknown = text;
        if (text === '') body = undefined;
        else if (res.body.length <= MAX_ANSWER_CHARS) {
          try {
            body = JSON.parse(text) as unknown;
          } catch {
            body = text;
          }
        }
        return { status: res.statusCode, body };
      } finally {
        // never left behind: an unmatched or failed request must not keep a usable secret
        grants.delete(secret);
      }
    },
  };
}
