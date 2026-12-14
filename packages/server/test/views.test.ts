import { channelViewPaths, getOnboardingRoute } from '@manythreads/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { DEV_ACTOR_HEADER } from '../src/dev-actor.ts';
import { buildServer } from '../src/index.ts';

// Views (PLAN P51-02): one request that brings back several reads, each run through its own route as the caller.

const PERSON = '0190aaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';
const WORKSPACE = '0190bbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb';
const CHANNEL = '0190cccc-cccc-7ccc-8ccc-cccccccccccc';
const as = (kind: 'person' | 'bot') => ({ [DEV_ACTOR_HEADER]: JSON.stringify({ kind, id: PERSON, workspaceId: WORKSPACE }) });

const open: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((a) => a.close()));
});

async function setup(routes: (app: FastifyInstance) => void): Promise<FastifyInstance> {
  const app = await buildServer({ routes });
  open.push(app);
  return app;
}

const linesOf = (body: string) => body.trim().split('\n').map((l) => JSON.parse(l) as { path: string; status: number; body: unknown });

describe('the channel view', () => {
  it('answers one line per read, each read as the caller of the view, and passes a refusal through as that read’s own', async () => {
    const app = await setup((a) => {
      a.get('/api/channels/:channelId', (req) => ({ who: req.actor?.id, channel: (req.params as { channelId: string }).channelId }));
      a.get('/api/channels/:channelId/members', (_req, reply) => reply.status(403).send({ error: { code: 'forbidden', message: 'Not your channel' } }));
    });
    const res = await app.inject({ method: 'GET', url: `/api/views/channel/${CHANNEL}`, headers: as('person') });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    expect(res.headers['x-accel-buffering']).toBe('no');
    const lines = linesOf(res.body);
    expect(lines.map((l) => l.path).sort()).toEqual(channelViewPaths(CHANNEL).sort());
    const channel = lines.find((l) => l.path === `/api/channels/${CHANNEL}`);
    expect(channel).toMatchObject({ status: 200, body: { who: PERSON, channel: CHANNEL } });
    expect(lines.find((l) => l.path.endsWith('/members'))).toMatchObject({ status: 403, body: { error: { code: 'forbidden' } } });
    // a read this server has no route for is that read's 404, and the others still answer
    expect(lines.find((l) => l.path.endsWith('/drafts'))?.status).toBe(404);
  });

  it('does not let a slow read hold the others back', async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    const app = await setup((a) => {
      a.get('/api/channels/:channelId', async () => {
        await slow;
        return { slow: true };
      });
      a.get('/api/channels/:channelId/members', () => ({ members: [] }));
    });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/api/views/channel/${CHANNEL}`, { headers: as('person') });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    let seen = '';
    while (!seen.includes('/members"')) seen += new TextDecoder().decode((await reader.read()).value);
    expect(seen).not.toContain('"slow":true');
    release();
    for (let part = await reader.read(); !part.done; part = await reader.read()) seen += new TextDecoder().decode(part.value);
    expect(seen).toContain('"slow":true');
  });

  it('is for a signed-in person: nobody and a bot are refused', async () => {
    const app = await setup(() => undefined);
    expect((await app.inject({ method: 'GET', url: `/api/views/channel/${CHANNEL}` })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: `/api/views/channel/${CHANNEL}`, headers: as('bot') })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/views/channel/not-an-id', headers: as('person') })).statusCode).toBe(400);
  });

  it('refuses the inner header from outside', async () => {
    const app = await setup((a) => {
      a.get('/api/channels/:channelId', () => ({ ok: true }));
    });
    const res = await app.inject({ method: 'GET', url: `/api/channels/${CHANNEL}`, headers: { 'x-manythreads-view-read': 'made-up' } });
    expect(res.statusCode).toBe(401);
  });
});

describe('the setup view', () => {
  const state = (dismissedAt: string | null) => ({ state: { marks: [], launch: null, dismissedAt, dismissedBy: null } });

  it('stops at the checklist’s own state once the card was put away; the setup page still reads everything', async () => {
    const asked: string[] = [];
    const app = await setup((a) => {
      a.get(getOnboardingRoute.path, () => state('2026-12-01T00:00:00.000Z'));
      a.get('/api/teams', () => {
        asked.push('teams');
        return { teams: [{ slug: 'engineering' }] };
      });
      a.get('/api/teams/:slug/bots', (req) => {
        asked.push(`bots:${(req.params as { slug: string }).slug}`);
        return { bots: [] };
      });
    });
    const card = await app.inject({ method: 'GET', url: '/api/views/setup?mode=card', headers: as('person') });
    expect((card.json() as { parts: Array<{ key: string }> }).parts.map((p) => p.key)).toEqual(['state']);
    expect(asked).toEqual([]);
    const wizard = await app.inject({ method: 'GET', url: '/api/views/setup?mode=wizard', headers: as('person') });
    const keys = (wizard.json() as { parts: Array<{ key: string }> }).parts.map((p) => p.key);
    expect(keys).toEqual(expect.arrayContaining(['state', 'teams', 'workspace', 'bots:engineering', 'projects:engineering', 'runners:engineering']));
    expect(asked).toEqual(['teams', 'bots:engineering']);
  });
});
