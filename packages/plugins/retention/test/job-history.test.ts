import { JobHistorySettingsResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRepoWorld, personas, type RepoWorld } from '../../repo-git/test/world.ts';
import { JOB_HISTORY_BATCH, JOB_HISTORY_QUEUE } from '../src/job-history.ts';

// The history of finished timer jobs through the real server: who may read and change the number of days, what the cleanup removes and what it
// leaves, and a backlog larger than one batch.

const { omar, nadia } = personas;
vi.setConfig({ testTimeout: 180_000 });
const URL = '/api/workspace/job-history';

let w: RepoWorld;

beforeAll(async () => {
  w = await createRepoWorld();
}, 240_000);
afterAll(async () => {
  delete process.env['MANYTHREADS_RETENTION'];
  await w?.close();
});

const until = async (fn: () => Promise<boolean>, what: string, ms = 60_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${w.server.logs.filter((l) => /retention|"level":(40|50)/.test(l)).slice(-8).join('\n')}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const settings = async () => JobHistorySettingsResponse.parse((await w.call(omar, 'GET', URL)).body).settings;
const seed = (queue: string, state: string, daysAgo: number, count = 1) =>
  w.system((tx) =>
    tx.query(
      `INSERT INTO app.jobs (queue, state, finished_at, payload)
       SELECT $1, $2, now() - $3 * interval '1 day', '{"seeded":true}'::jsonb FROM generate_series(1, $4)`,
      [queue, state, daysAgo, count],
    ),
  );
const left = (queue: string, state = 'done') =>
  w.system(async (tx) =>
    Number((await tx.query<{ n: string }>(`SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2 AND payload ? 'seeded'`, [queue, state])).rows[0]!.n),
  );
/** Starts a cleanup now, as the hourly timer would, and waits for its chain to end. */
async function cleanUp(): Promise<void> {
  const before = (await settings()).lastCleanup?.finishedAt;
  await w.system(async (tx) => {
    await tx.query("SELECT app.enqueue_job($1, '{}'::jsonb, NULL, NULL)", [JOB_HISTORY_QUEUE]);
  });
  await until(async () => (await settings()).lastCleanup?.finishedAt !== before, 'the cleanup');
}

// A timer queue of the platform itself, and one that is not on the timer list.
const TIMER = 'retention.sweep';
const OTHER = 'runtime-hermes.run';

describe('job history', () => {
  it('answers 7 days to a workspace admin, and refuses a member', async () => {
    expect(await settings()).toEqual({ keepDays: 7, cleanupOn: true, lastCleanup: null, updatedAt: null, jobsTable: { bytes: expect.any(Number), rows: expect.any(Number) } });
    expect((await w.call(nadia, 'GET', URL)).status).toBe(403);
    expect((await w.call(nadia, 'PUT', URL, { keepDays: 1 })).status).toBe(403);
  });

  it('removes only finished timer jobs older than the number of days, in batches, in the default dry-run mode', async () => {
    await seed(TIMER, 'done', 8, JOB_HISTORY_BATCH + 7);
    await seed(TIMER, 'done', 6, 3);
    await seed(TIMER, 'dead', 30, 2);
    await seed(OTHER, 'done', 30, 4);
    await cleanUp();
    expect(await left(TIMER)).toBe(3);
    expect(await left(TIMER, 'dead')).toBe(2);
    expect(await left(OTHER)).toBe(4);
    expect((await settings()).lastCleanup).toMatchObject({ removed: JOB_HISTORY_BATCH + 7, keepDays: 7 });
  });

  it('keeps what an admin asks for, refuses a value outside the bounds, and audits a change once', async () => {
    for (const bad of [{ keepDays: 0 }, { keepDays: 366 }, { keepDays: 2.5 }, { keepDays: '3' }, {}, { keepDays: 3, other: 1 }]) {
      expect((await w.call(omar, 'PUT', URL, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    const changed = await w.call(omar, 'PUT', URL, { keepDays: 2 });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(JobHistorySettingsResponse.parse(changed.body).settings).toMatchObject({ keepDays: 2, updatedAt: expect.any(String) });
    await w.call(omar, 'PUT', URL, { keepDays: 2 });
    const events = await w.system(async (tx) => (await tx.query<{ payload: Record<string, unknown> }>("SELECT payload FROM app.events WHERE type = 'retention.job_history.changed'")).rows);
    expect(events.map((e) => e.payload['keepDays'])).toEqual([{ from: 7, to: 2 }]);
    await cleanUp();
    expect(await left(TIMER)).toBe(0); // the three finished 6 days ago are older than 2
    expect(await left(OTHER)).toBe(4);
    expect((await settings()).keepDays).toBe(2); // the cleanup's own note leaves the choice alone
  });

  it('is closed at the database to anyone but a workspace admin, and only the system writes the cleanup’s note', async () => {
    expect((await w.as(omar, (tx) => tx.query('SELECT 1 FROM app.job_history_settings'))).rows).toHaveLength(1);
    expect((await w.as(nadia, (tx) => tx.query('SELECT 1 FROM app.job_history_settings'))).rows).toHaveLength(0);
    expect((await w.as(nadia, (tx) => tx.query('UPDATE app.job_history_settings SET keep_days = 1 RETURNING keep_days'))).rows).toHaveLength(0);
    await expect(w.as(omar, (tx) => tx.query("UPDATE app.job_history_settings SET last_cleanup = '{}'::jsonb"))).rejects.toThrow(/permission denied/);
    await expect(w.as(omar, (tx) => tx.query('DELETE FROM app.job_history_settings'))).rejects.toThrow(/permission denied/);
  });

  it('removes nothing when the deployment switched retention off', async () => {
    process.env['MANYTHREADS_RETENTION'] = 'off';
    await seed(TIMER, 'done', 90, 2);
    const id = await w.system(async (tx) => (await tx.query<{ id: string }>("SELECT (app.enqueue_job($1, '{}'::jsonb, NULL, NULL)).id AS id", [JOB_HISTORY_QUEUE])).rows[0]!.id);
    await until(async () => await w.system(async (tx) => (await tx.query("SELECT 1 FROM app.jobs WHERE id = $1 AND state = 'done'", [id])).rows.length === 1), 'the job');
    expect(await left(TIMER)).toBe(2);
    expect((await settings()).cleanupOn).toBe(false);
    delete process.env['MANYTHREADS_RETENTION'];
  });
});
