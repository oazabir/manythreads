import { AgentUpdatesResponse, AgentUpdaterKeyResponse, ClaimAgentUpdatesResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRepoWorld, personas, type RepoWorld } from '../../repo-git/test/world.ts';
import { TICK_QUEUE } from '../src/tick.ts';

// Overnight agent updates through the real server: who may read and change the schedule, what a change writes and audits, the timer that queues a slot once, the updater's
// key and its two calls, and the runs nobody finished.

const { omar, nadia } = personas;
vi.setConfig({ testTimeout: 180_000 });
const URL = '/api/workspace/agent-updates';
const VERSIONS = {
  pods: { claude: '2.1.323', codex: '0.166.0', hermes: 'v0.22.6' },
  host: { claude: '2.1.334', codex: '0.166.0', hermes: null },
};

let w: RepoWorld;
beforeAll(async () => {
  w = await createRepoWorld();
}, 240_000);
afterAll(async () => {
  await w?.close();
});

const state = async () => AgentUpdatesResponse.parse((await w.call(omar, 'GET', URL)).body).state;
const num = async (sql: string, values: unknown[] = []): Promise<number> => w.system(async (tx) => Number((await tx.query<{ n: string }>(sql, values)).rows[0]!.n));
const until = async (fn: () => Promise<boolean>, what: string, ms = 60_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const tick = async () => {
  const before = await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done']);
  await w.system(async (tx) => {
    await tx.query("SELECT app.enqueue_job($1, '{}'::jsonb, NULL, NULL)", [TICK_QUEUE]);
  });
  await until(async () => (await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done'])) > before, 'the timer');
};
const updater = (path: string, key: string, body: unknown) =>
  fetch(`${w.server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
const audit = (type: string) => num('SELECT count(*) AS n FROM app.events WHERE type = $1', [type]);
const clearRuns = () => w.system((tx) => tx.query('DELETE FROM app.agent_update_runs'));

describe('the schedule', () => {
  it('starts with three agents switched off, on Sundays at 04:00 UTC', async () => {
    const s = await state();
    expect(s.settings.map((x) => [x.agent, x.enabled, x.weekdays, x.hour, x.nextRunAt])).toEqual([
      ['claude', false, [0], 4, null],
      ['codex', false, [0], 4, null],
      ['hermes', false, [0], 4, null],
    ]);
    expect(s.updater).toEqual({ keySet: false, keyCreatedAt: null, connected: false, lastSeenAt: null });
    expect(s.runs).toEqual([]);
  });

  it('is for workspace admins only', async () => {
    expect((await w.call(nadia, 'GET', URL)).status).toBe(403);
    expect((await w.call(nadia, 'PUT', URL, { agents: [{ agent: 'claude', enabled: true }] })).status).toBe(403);
    expect((await w.call(nadia, 'POST', `${URL}/run`, { agents: ['claude'], checkOnly: true })).status).toBe(403);
    expect((await w.call(nadia, 'POST', `${URL}/updater-key`)).status).toBe(403);
    expect((await w.call(null, 'GET', URL)).status).toBe(401);
  });

  it('saves days and hour per agent, shows the next slot, and audits what changed', async () => {
    const before = await audit('agent_updates.settings.changed');
    const res = await w.call(omar, 'PUT', URL, { agents: [{ agent: 'claude', enabled: true, weekdays: [3, 1], hour: 2 }, { agent: 'hermes', enabled: true }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const s = AgentUpdatesResponse.parse(res.body).state;
    const claude = s.settings.find((x) => x.agent === 'claude')!;
    expect(claude).toMatchObject({ enabled: true, weekdays: [1, 3], hour: 2 });
    expect(claude.nextRunAt).not.toBeNull();
    expect(new Date(claude.nextRunAt!).getUTCHours()).toBe(2);
    expect([1, 3]).toContain(new Date(claude.nextRunAt!).getUTCDay());
    expect(s.settings.find((x) => x.agent === 'codex')!.enabled).toBe(false);
    expect(await audit('agent_updates.settings.changed')).toBe(before + 1);
  });

  it('writes nothing when told what is already so, and refuses what is out of bounds', async () => {
    const before = await audit('agent_updates.settings.changed');
    expect((await w.call(omar, 'PUT', URL, { agents: [{ agent: 'claude', enabled: true, weekdays: [1, 3], hour: 2 }] })).status).toBe(200);
    expect(await audit('agent_updates.settings.changed')).toBe(before);
    for (const bad of [{ hour: 24 }, { hour: -1 }, { weekdays: [] }, { weekdays: [7] }, { weekdays: [1, 1] }, { nope: 1 }]) {
      expect((await w.call(omar, 'PUT', URL, { agents: [{ agent: 'claude', ...bad }] })).status).toBe(400);
    }
    expect((await w.call(omar, 'PUT', URL, { agents: [{ agent: 'claude' }, { agent: 'claude' }] })).status).toBe(400);
    expect((await w.call(omar, 'PUT', URL, { agents: [{ agent: 'gemini' }] })).status).toBe(400);
  });
});

describe('the timer', () => {
  it('queues the run of a slot that has passed, once, and not for a schedule only just set or switched off', async () => {
    await clearRuns();
    // a schedule for every day at the current hour, set long ago, is due now
    const hour = new Date().getUTCHours();
    await w.call(omar, 'PUT', URL, { agents: [{ agent: 'codex', enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour }] });
    await tick();
    expect((await state()).runs.filter((r) => r.agent === 'codex')).toEqual([]); // only just set: waits for its next slot
    await w.system((tx) => tx.query(`UPDATE app.agent_update_settings SET baseline_at = now() - interval '30 days' WHERE agent = 'codex'`));
    await tick();
    await tick();
    const runs = (await state()).runs.filter((r) => r.agent === 'codex');
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ trigger: 'scheduled', checkOnly: false, state: 'queued', result: null });
    await w.system((tx) => tx.query(`UPDATE app.agent_update_settings SET enabled = false WHERE agent = 'codex'`));
    await w.system((tx) => tx.query(`UPDATE app.agent_update_runs SET state = 'done', result = 'current', finished_at = now()`));
    await w.system((tx) => tx.query(`DELETE FROM app.agent_update_runs WHERE slot_at IS NOT NULL AND false`));
    await tick();
    expect((await state()).runs).toHaveLength(1);
  });

  it('closes a run nobody asked for and a run the updater never finished, and says so', async () => {
    await clearRuns();
    await w.system(async (tx) => {
      await tx.query(`INSERT INTO app.agent_update_runs (workspace_id, agent, trigger, queued_at) SELECT id, 'claude', 'manual', now() - interval '13 hours' FROM app.workspaces LIMIT 1`);
      await tx.query(
        `INSERT INTO app.agent_update_runs (workspace_id, agent, trigger, state, queued_at, started_at) SELECT id, 'hermes', 'manual', 'running', now() - interval '6 hours', now() - interval '5 hours' FROM app.workspaces LIMIT 1`,
      );
    });
    const before = await audit('agent_updates.run.finished');
    await tick();
    const s = await state();
    expect(s.runs.find((r) => r.agent === 'claude')).toMatchObject({ state: 'done', result: 'held' });
    expect(s.runs.find((r) => r.agent === 'hermes')).toMatchObject({ state: 'done', result: 'failed' });
    expect(await audit('agent_updates.run.finished')).toBe(before + 2);
  });
});

describe('the updater', () => {
  let key = '';

  it('gets a key once, only its hash is kept, and a new key replaces the old', async () => {
    const res = await w.call(omar, 'POST', `${URL}/updater-key`);
    expect(res.status, JSON.stringify(res.body) + w.server.logs.filter((l) => /denied|"level":50/.test(l)).slice(-3).join('\n')).toBe(200);
    key = AgentUpdaterKeyResponse.parse(res.body).key;
    expect(await num('SELECT count(*) AS n FROM app.agent_updater WHERE key_hash = $1', [key])).toBe(0);
    expect((await state()).updater.keySet).toBe(true);
    expect((await state()).updater.keyCreatedAt).toEqual(expect.any(String));
    const second = AgentUpdaterKeyResponse.parse((await w.call(omar, 'POST', `${URL}/updater-key`)).body).key;
    expect(second).not.toBe(key);
    expect((await updater('/api/agent-updater/claim', key, { versions: VERSIONS })).status).toBe(401);
    key = second;
  });

  it('refuses a call with no key, a wrong key or a key of the wrong shape', async () => {
    expect((await fetch(`${w.server.url}/api/agent-updater/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ versions: VERSIONS }) })).status).toBe(401);
    expect((await updater('/api/agent-updater/claim', `mtu_${'0'.repeat(64)}`, { versions: VERSIONS })).status).toBe(401);
    expect((await updater('/api/agent-updater/claim', 'not-a-key', { versions: VERSIONS })).status).toBe(401);
  });

  it('is handed a queued run once, records what it saw, and reports a result that is audited', async () => {
    await clearRuns();
    expect((await w.call(omar, 'POST', `${URL}/run`, { agents: ['claude', 'codex'], checkOnly: false })).status).toBe(202);
    expect((await w.call(omar, 'POST', `${URL}/run`, { agents: ['claude'], checkOnly: true })).status).toBe(409); // one open run per agent
    const claim = await updater('/api/agent-updater/claim', key, { versions: VERSIONS });
    expect(claim.status).toBe(200);
    const runs = ClaimAgentUpdatesResponse.parse(await claim.json()).runs;
    expect(runs.map((r) => r.agent).sort()).toEqual(['claude', 'codex']);
    expect(ClaimAgentUpdatesResponse.parse(await (await updater('/api/agent-updater/claim', key, { versions: VERSIONS })).json()).runs).toEqual([]);

    let s = await state();
    expect(s.updater.connected).toBe(true);
    expect(s.versions.find((v) => v.agent === 'claude')).toMatchObject({ pods: '2.1.323', host: '2.1.334', newest: null });
    expect(s.runs.every((r) => r.state === 'running')).toBe(true);

    const before = await audit('agent_updates.run.finished');
    const claude = runs.find((r) => r.agent === 'claude')!;
    const done = await updater('/api/agent-updater/report', key, { runId: claude.runId, state: 'done', result: 'updated', fromVersion: '2.1.323', toVersion: '2.1.340', newest: '2.1.340', message: 'Pods now run 2.1.340.' });
    expect(done.status).toBe(200);
    // a repeated report changes nothing
    expect((await updater('/api/agent-updater/report', key, { runId: claude.runId, state: 'done', result: 'failed', message: 'again' })).status).toBe(200);
    s = await state();
    expect(s.runs.find((r) => r.id === claude.runId)).toMatchObject({ state: 'done', result: 'updated', fromVersion: '2.1.323', toVersion: '2.1.340', message: 'Pods now run 2.1.340.' });
    expect(s.versions.find((v) => v.agent === 'claude')).toMatchObject({ newest: '2.1.340' });
    expect(await audit('agent_updates.run.finished')).toBe(before + 1);
  });

  it('refuses a report for a run it does not know, or that is malformed', async () => {
    expect((await updater('/api/agent-updater/report', key, { runId: '00000000-0000-7000-8000-000000000001', state: 'running' })).status).toBe(404);
    expect((await updater('/api/agent-updater/report', key, { runId: '00000000-0000-7000-8000-000000000001', state: 'done' })).status).toBe(400);
  });

  it('locks an address after ten refused keys', async () => {
    const send = () => fetch(`${w.server.url}/api/agent-updater/claim`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.77' }, body: JSON.stringify({ versions: VERSIONS }) });
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await send()).status);
    expect(statuses.slice(0, 10).every((s) => s === 401 || s === 429)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});
