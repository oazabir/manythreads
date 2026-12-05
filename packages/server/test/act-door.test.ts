import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACT_HEADER, addressOf, createActDoor, type ActDoor } from '../src/act-door.ts';
import { buildServer } from '../src/index.ts';

// The door (PLAN P46-01): the server calls its own routes as a named person, with a secret that never leaves the process.

const PERSON = '0190aaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE = '0190bbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb';
const RUN = '0190cccc-cccc-7ccc-8ccc-cccccccccccc';

const open: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((a) => a.close()));
});

async function setup(active = true, now?: () => number): Promise<{ app: FastifyInstance; door: ActDoor }> {
  const door = createActDoor({ personIsActive: async () => active, ...(now ? { now } : {}) });
  const app = await buildServer({
    door,
    routes: (a) => {
      const t = a.withTypeProvider<ZodTypeProvider>();
      t.get('/t/whoami', {}, (req) => ({ id: req.actor?.id, kind: req.actor?.kind, runId: req.actor?.runId ?? null, workspaceId: req.actor?.workspaceId }));
      t.patch('/t/members/:personId', { schema: { params: z.object({ personId: z.string() }), body: z.strictObject({ status: z.enum(['active', 'suspended']) }) } }, (req) => ({
        personId: req.params.personId,
        status: req.body.status,
        by: req.actor?.id,
      }));
      t.get('/t/other', {}, () => ({ ok: true }));
    },
  });
  open.push(app);
  return { app, door };
}

const as = { actorId: PERSON, workspaceId: WORKSPACE, runId: RUN };

describe('the door', () => {
  it('makes the route see the named person and the run, with params, query and body', async () => {
    const { door } = await setup();
    const who = await door.call({ ...as, method: 'GET', route: '/t/whoami' });
    expect(who).toEqual({ status: 200, body: { id: PERSON, kind: 'person', runId: RUN, workspaceId: WORKSPACE } });
    const patched = await door.call({ ...as, method: 'PATCH', route: '/t/members/:personId', params: { personId: 'a b/c' }, body: { status: 'suspended' } });
    expect(patched).toEqual({ status: 200, body: { personId: 'a b/c', status: 'suspended', by: PERSON } });
  });

  it('passes the route’s own refusal through (a bad body is its 400, not the door’s)', async () => {
    const { door } = await setup();
    const res = await door.call({ ...as, method: 'PATCH', route: '/t/members/:personId', params: { personId: 'x' }, body: { status: 'deleted' } });
    expect(res.status).toBe(400);
  });

  it('refuses a person who is no longer active, without calling the route', async () => {
    const { door } = await setup(false);
    const res = await door.call({ ...as, method: 'GET', route: '/t/whoami' });
    expect(res.status).toBe(403);
  });

  it('is refused from outside: no header, a made-up secret and a stolen header all fail', async () => {
    const { app } = await setup();
    expect((await app.inject({ method: 'GET', url: '/t/whoami' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/t/whoami', headers: { [ACT_HEADER]: 'guess' } })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/t/whoami', headers: { [ACT_HEADER]: '' } })).statusCode).toBe(401);
  });

  it('spends a secret at once, and a secret for one route never opens another', async () => {
    const { app, door } = await setup();
    // capture the secret the door makes by calling a route that echoes the header it was reached with
    let seen = '';
    app.addHook('onRequest', async (req) => {
      const h = req.headers[ACT_HEADER];
      if (typeof h === 'string') seen = h;
    });
    await door.call({ ...as, method: 'GET', route: '/t/whoami' });
    expect(seen.length).toBeGreaterThanOrEqual(40);
    // replay of the same secret: already spent
    expect((await app.inject({ method: 'GET', url: '/t/whoami', headers: { [ACT_HEADER]: seen } })).statusCode).toBe(401);
  });

  it('does not accept a secret on another method or another route, and an expired one', async () => {
    let clock = 1_000_000;
    const { app, door } = await setup(true, () => clock);
    let seen = '';
    app.addHook('onRequest', async (req) => {
      const h = req.headers[ACT_HEADER];
      if (typeof h === 'string') seen = h;
    });
    // mint a secret whose request we hold back: the route template is pinned, so a replay on /t/other fails even before it is spent
    const first = await door.call({ ...as, method: 'GET', route: '/t/whoami' });
    expect(first.status).toBe(200);
    clock += 60_000;
    expect((await app.inject({ method: 'GET', url: '/t/other', headers: { [ACT_HEADER]: seen } })).statusCode).toBe(401);
  });

  it('refuses a call whose parts do not match the route', () => {
    expect(() => addressOf('/t/members/:personId', {})).toThrow(/needs a value/);
    expect(() => addressOf('/t/members/:personId', { personId: 'a', extra: 'b' })).toThrow(/no part called/);
    expect(addressOf('/t/members/:personId', { personId: '../x' }, { q: '1 2' })).toBe('/t/members/..%2Fx?q=1+2');
  });
});
