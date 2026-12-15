import { MaintenanceSettingsResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRepoWorld, personas, type RepoWorld } from '../../repo-git/test/world.ts';
import { STEP_QUEUE, TICK_QUEUE } from '../src/run.ts';

// Weekly maintenance through the real server: who may read and change it, what a preview counts, what a real run removes and what it leaves, a task
// switched off, the weekly timer, and the deployment's switch.

const { omar, nadia } = personas;
vi.setConfig({ testTimeout: 180_000 });
const URL = '/api/workspace/maintenance';

let w: RepoWorld;

beforeAll(async () => {
  w = await createRepoWorld();
}, 240_000);
afterAll(async () => {
  delete process.env['MANYTHREADS_MAINTENANCE'];
  await w?.close();
});

const settings = async () => MaintenanceSettingsResponse.parse((await w.call(omar, 'GET', URL)).body).settings;
const until = async (fn: () => Promise<boolean>, what: string, ms = 90_000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${w.server.logs.filter((l) => /maintenance|"level":(40|50)/.test(l)).slice(-8).join('\n')}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};
const num = async (sql: string, values: unknown[] = []): Promise<number> => w.system(async (tx) => Number((await tx.query<{ n: string }>(sql, values)).rows[0]!.n));
const audit = (type: string) => num('SELECT count(*) AS n FROM app.events WHERE type = $1', [type]);

/** Starts a run through the API and waits for it to finish (a different run id in `lastRun`, or in `lastPreview` for a preview). */
async function runNow(dryRun: boolean) {
  const key = dryRun ? 'lastPreview' : 'lastRun';
  const before = (await settings())[key]?.runId ?? null;
  const res = await w.call(omar, 'POST', `${URL}/run`, { dryRun });
  expect(res.status).toBe(202);
  await until(async () => {
    const s = await settings();
    return s[key] !== null && s[key]!.runId !== before && !s.running;
  }, dryRun ? 'the preview' : 'the run');
  return (await settings())[key]!;
}

// Seeds. `old` things are past every window, `new` ones inside it; the ones that must stay carry the reason in their name.
const TAG = 'maint.seed';
async function seed(): Promise<void> {
  await w.system(async (tx) => {
    // one event is enough: a row and a mark are told apart by their subscriber
    const event = (await tx.query<{ id: string }>('SELECT id FROM app.events ORDER BY id LIMIT 1')).rows[0]!.id;
    const events = [event, event, event, event, event];
    const outbox = (sub: string, event: string, doneDaysAgo: number | null, dead = false) =>
      tx.query('INSERT INTO app.outbox (event_id, subscriber, done_at, dead_at) VALUES ($1, $2, CASE WHEN $3::int IS NULL THEN NULL ELSE now() - $3 * interval \'1 day\' END, CASE WHEN $4 THEN now() - interval \'60 days\' END)', [event, `${TAG}.${sub}`, doneDaysAgo, dead]);
    await outbox('old-done', events[0]!, 40);
    await outbox('new-done', events[1]!, 2);
    await outbox('old-waiting', events[2]!, null);
    await outbox('old-dead', events[3]!, null, true);
    const mark = (sub: string, event: string, daysAgo: number) =>
      tx.query('INSERT INTO app.outbox_processed (subscriber, event_id, processed_at) VALUES ($1, $2, now() - $3 * interval \'1 day\')', [`${TAG}.${sub}`, event, daysAgo]);
    await mark('old-done', events[0]!, 40); // its row is done and old: both go
    await mark('new-done', events[1]!, 2); // inside the window
    await mark('old-waiting', events[2]!, 40); // its row is still waiting: the mark stays
    await mark('old-dead', events[3]!, 40); // dead-lettered: the mark stays
    await mark('orphan', events[4]!, 40); // no row at all: goes
    const job = (queue: string, state: string, daysAgo: number | null) =>
      tx.query('INSERT INTO app.jobs (queue, state, payload, finished_at) VALUES ($1, $2, \'{"seeded":true}\'::jsonb, CASE WHEN $3::int IS NULL THEN NULL ELSE now() - $3 * interval \'1 day\' END)', [queue, state, daysAgo]);
    await job(`${TAG}.old-done`, 'done', 60);
    await job(`${TAG}.old-dead`, 'dead', 60);
    await job(`${TAG}.new-done`, 'done', 3);
    await job(`${TAG}.new-dead`, 'dead', 3);
    await job(`${TAG}.old-ready`, 'ready', null);
    await job(`${TAG}.old-running`, 'running', null);
    const person = (await tx.query<{ workspace_id: string; id: string }>('SELECT workspace_id, id FROM app.people ORDER BY id LIMIT 1')).rows[0]!;
    const link = (n: number, used: number | null, expiresIn: number) =>
      tx.query(
        'INSERT INTO app.email_verifications (workspace_id, person_id, purpose, token_hash, expires_at, used_at) VALUES ($1, $2, \'reset_password\', $3, now() + $4 * interval \'1 day\', CASE WHEN $5::int IS NULL THEN NULL ELSE now() - $5 * interval \'1 day\' END)',
        [person.workspace_id, person.id, Buffer.from(`${TAG}-${n}`), expiresIn, used],
      );
    await link(1, 9, -20); // used nine days ago: goes
    await link(2, 1, -20); // used yesterday: stays
    await link(3, null, -9); // expired nine days ago: goes
    await link(4, null, -2); // expired two days ago: stays
    await link(5, null, 1); // still valid: stays
  });
}
const left = {
  outbox: (sub: string) => num('SELECT count(*) AS n FROM app.outbox WHERE subscriber = $1', [`${TAG}.${sub}`]),
  marks: (sub: string) => num('SELECT count(*) AS n FROM app.outbox_processed WHERE subscriber = $1', [`${TAG}.${sub}`]),
  jobs: (name: string) => num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1', [`${TAG}.${name}`]),
  links: () => num('SELECT count(*) AS n FROM app.email_verifications WHERE convert_from(token_hash, \'UTF8\') LIKE $1', [`${TAG}-%`]),
};

describe('settings', () => {
  it('shows an admin the defaults and refuses a member', async () => {
    const s = await settings();
    expect(s).toMatchObject({ enabled: true, weekday: 0, hour: 3, deploymentOn: true, running: false, lastRun: null, lastPreview: null, updatedAt: null });
    expect(s.tasks.map((t) => t.id)).toEqual(['outbox', 'jobs', 'links', 'statistics']);
    expect(s.nextRunAt).not.toBeNull();
    expect((await w.call(nadia, 'GET', URL)).status).toBe(403);
    expect((await w.call(nadia, 'PUT', URL, { enabled: false })).status).toBe(403);
    expect((await w.call(nadia, 'POST', `${URL}/run`, { dryRun: true })).status).toBe(403);
    expect((await w.call(null, 'GET', URL)).status).toBe(401);
  });

  it('refuses what is out of bounds instead of clamping it', async () => {
    for (const body of [
      { weekday: 7 },
      { weekday: -1 },
      { hour: 24 },
      { tasks: [{ id: 'outbox', days: 6 }] },
      { tasks: [{ id: 'jobs', days: 366 }] },
      { tasks: [{ id: 'links', days: 10 }] },
      { tasks: [{ id: 'statistics', days: 10 }] },
      { tasks: [{ id: 'nonsense', enabled: false }] },
      { surprise: true },
    ]) {
      expect((await w.call(omar, 'PUT', URL, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await settings()).updatedAt).toBeNull();
  });

  it('saves a change, audits it, and writes nothing for a request that says what is already so', async () => {
    const before = await audit('maintenance.settings.changed');
    const res = await w.call(omar, 'PUT', URL, { weekday: 1, hour: 4, tasks: [{ id: 'outbox', days: 20 }, { id: 'links', enabled: false }] });
    expect(res.status).toBe(200);
    const s = MaintenanceSettingsResponse.parse(res.body).settings;
    expect(s).toMatchObject({ weekday: 1, hour: 4 });
    expect(s.tasks.find((t) => t.id === 'outbox')).toEqual({ id: 'outbox', enabled: true, days: 20 });
    expect(s.tasks.find((t) => t.id === 'links')?.enabled).toBe(false);
    expect(s.updatedAt).not.toBeNull();
    expect(await audit('maintenance.settings.changed')).toBe(before + 1);
    const updatedAt = s.updatedAt;
    expect((await w.call(omar, 'PUT', URL, { weekday: 1, hour: 4 })).status).toBe(200);
    expect(await audit('maintenance.settings.changed')).toBe(before + 1);
    expect((await settings()).updatedAt).toBe(updatedAt);
    // back to the defaults for the runs below
    await w.call(omar, 'PUT', URL, { weekday: 0, hour: 3, tasks: [{ id: 'outbox', days: 14 }, { id: 'links', enabled: true }] });
  });
});

describe('a run', () => {
  it('previews what would go and removes nothing', async () => {
    await seed();
    const summary = await runNow(true);
    expect(summary.dryRun).toBe(true);
    const count = (id: string) => summary.tasks.find((t) => t.id === id)?.count ?? -1;
    expect(count('outbox')).toBeGreaterThanOrEqual(3); // the old done row, its mark and the orphan mark
    expect(count('jobs')).toBeGreaterThanOrEqual(2);
    expect(count('links')).toBeGreaterThanOrEqual(2);
    expect(summary.report?.tablesChecked).toBeGreaterThan(0);
    expect(await left.outbox('old-done')).toBe(1);
    expect(await left.jobs('old-done')).toBe(1);
    expect(await left.links()).toBe(5);
    const s = await settings();
    expect(s.lastPreview?.runId).toBe(summary.runId);
    expect(s.lastRun).toBeNull();
  });

  it('removes exactly what is past its time and leaves the rest', async () => {
    const eventsBefore = await num('SELECT count(*) AS n FROM app.events WHERE type <> $1 AND type <> $2', ['maintenance.run.completed', 'maintenance.settings.changed']);
    const audits = await audit('maintenance.run.completed');
    const summary = await runNow(false);
    expect(summary).toMatchObject({ dryRun: false, trigger: 'manual' });
    expect(summary.tasks.map((t) => t.id)).toEqual(['outbox', 'jobs', 'links', 'statistics']);
    expect(summary.report?.databaseBytes).toBeGreaterThan(0);

    expect(await left.outbox('old-done')).toBe(0);
    expect(await left.outbox('new-done')).toBe(1);
    expect(await left.outbox('old-waiting')).toBe(1);
    expect(await left.outbox('old-dead')).toBe(1);
    expect(await left.marks('old-done')).toBe(0);
    expect(await left.marks('new-done')).toBe(1);
    expect(await left.marks('old-waiting')).toBe(1);
    expect(await left.marks('old-dead')).toBe(1);
    expect(await left.marks('orphan')).toBe(0);

    expect(await left.jobs('old-done')).toBe(0);
    expect(await left.jobs('old-dead')).toBe(0);
    expect(await left.jobs('new-done')).toBe(1);
    expect(await left.jobs('new-dead')).toBe(1);
    expect(await left.jobs('old-ready')).toBe(1);
    expect(await left.jobs('old-running')).toBe(1);

    expect(await left.links()).toBe(3);
    // the audit trail itself is untouched: no event was removed, and the run left its own
    expect(await num('SELECT count(*) AS n FROM app.events WHERE type <> $1 AND type <> $2', ['maintenance.run.completed', 'maintenance.settings.changed'])).toBe(eventsBefore);
    expect(await audit('maintenance.run.completed')).toBeGreaterThan(audits);
    const s = await settings();
    expect(s.lastRun?.runId).toBe(summary.runId);
    expect(s.running).toBe(false);
  });

  it('goes through a backlog larger than one batch', async () => {
    process.env['MANYTHREADS_MAINTENANCE_BATCH'] = '100';
    try {
      await w.system((tx) =>
        tx.query(`INSERT INTO app.jobs (queue, state, payload, finished_at) SELECT '${TAG}.backlog', 'done', '{"seeded":true}'::jsonb, now() - interval '90 days' FROM generate_series(1, 450)`),
      );
      const summary = await runNow(false);
      expect(summary.tasks.find((t) => t.id === 'jobs')!.count).toBeGreaterThanOrEqual(450);
      expect(await left.jobs('backlog')).toBe(0);
    } finally {
      delete process.env['MANYTHREADS_MAINTENANCE_BATCH'];
    }
  });

  it('leaves out a task that is switched off', async () => {
    await w.system((tx) => tx.query(`INSERT INTO app.jobs (queue, state, payload, finished_at) VALUES ('${TAG}.off-task', 'done', '{"seeded":true}'::jsonb, now() - interval '90 days')`));
    expect((await w.call(omar, 'PUT', URL, { tasks: [{ id: 'jobs', enabled: false }] })).status).toBe(200);
    const summary = await runNow(false);
    expect(summary.tasks.map((t) => t.id)).toEqual(['outbox', 'links', 'statistics']);
    expect(await left.jobs('off-task')).toBe(1);
    await w.call(omar, 'PUT', URL, { tasks: [{ id: 'jobs', enabled: true }] });
  });

  it('uses the one number of days of the Job history page: 365 days leaves a month-old job alone, 30 removes it', async () => {
    await w.system((tx) => tx.query(`INSERT INTO app.jobs (queue, state, payload, finished_at) VALUES ('${TAG}.month-old', 'done', '{"seeded":true}'::jsonb, now() - interval '45 days')`));
    const HISTORY = '/api/workspace/job-history';
    expect((await w.call(omar, 'PUT', HISTORY, { keepDays: 365 })).status).toBe(200);
    // the Maintenance page reports that same number, read-only
    expect((await settings()).tasks.find((t) => t.id === 'jobs')!.days).toBe(365);
    await runNow(false);
    expect(await left.jobs('month-old')).toBe(1);
    expect((await w.call(omar, 'PUT', HISTORY, { keepDays: 30 })).status).toBe(200);
    await runNow(false);
    expect(await left.jobs('month-old')).toBe(0);
    expect((await w.call(omar, 'PUT', HISTORY, { keepDays: 7 })).status).toBe(200);
  });

  it('refuses a number of days for the jobs task: it has none of its own', async () => {
    const res = await w.call(omar, 'PUT', URL, { tasks: [{ id: 'jobs', days: 30 }] });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('Job history');
  });
});

describe('the weekly timer', () => {
  const tick = async () => {
    const before = await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done']);
    await w.system(async (tx) => {
      await tx.query("SELECT app.enqueue_job($1, '{}'::jsonb, NULL, NULL)", [TICK_QUEUE]);
    });
    await until(async () => (await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND state = $2', [TICK_QUEUE, 'done'])) > before, 'the timer');
  };

  it('starts the run of a slot that has passed, once', async () => {
    await w.system((tx) => tx.query(`UPDATE app.maintenance_settings SET baseline_at = now() - interval '30 days', last_run = NULL`));
    await tick();
    await until(async () => (await settings()).lastRun?.trigger === 'weekly', 'the weekly run');
    const first = (await settings()).lastRun!.runId;
    await tick();
    await tick();
    expect((await settings()).lastRun!.runId).toBe(first);
    expect(await num('SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND dedupe_key LIKE $2', [STEP_QUEUE, 'week:%'])).toBeGreaterThanOrEqual(1);
  });

  it('does not start one for a schedule only just set, nor when it is off', async () => {
    await w.system((tx) => tx.query(`UPDATE app.maintenance_settings SET baseline_at = now(), last_run = NULL`));
    await tick();
    expect((await settings()).lastRun).toBeNull();
    await w.system((tx) => tx.query(`UPDATE app.maintenance_settings SET baseline_at = now() - interval '30 days', enabled = false`));
    await tick();
    expect((await settings()).lastRun).toBeNull();
    await w.system((tx) => tx.query('UPDATE app.maintenance_settings SET enabled = true'));
  });

  it('moving the schedule makes it wait for its next slot', async () => {
    await w.system((tx) => tx.query(`UPDATE app.maintenance_settings SET baseline_at = now() - interval '30 days', last_run = NULL`));
    expect((await w.call(omar, 'PUT', URL, { weekday: 2 })).status).toBe(200);
    await tick();
    expect((await settings()).lastRun).toBeNull();
    await w.call(omar, 'PUT', URL, { weekday: 0 });
  });
});

describe('the deployment’s switch', () => {
  it('refuses a run and starts none while maintenance is off', async () => {
    process.env['MANYTHREADS_MAINTENANCE'] = 'off';
    try {
      expect((await settings()).deploymentOn).toBe(false);
      expect((await settings()).nextRunAt).toBeNull();
      expect((await w.call(omar, 'POST', `${URL}/run`, { dryRun: true })).status).toBe(409);
      expect((await w.call(omar, 'POST', `${URL}/run`, { dryRun: false })).status).toBe(409);
    } finally {
      delete process.env['MANYTHREADS_MAINTENANCE'];
    }
    expect((await settings()).deploymentOn).toBe(true);
  });

  it('refuses a second run while one is going', async () => {
    await w.system((tx) => tx.query(`UPDATE app.maintenance_settings SET running_run_id = gen_random_uuid(), running_since = now()`));
    expect((await settings()).running).toBe(true);
    expect((await w.call(omar, 'POST', `${URL}/run`, { dryRun: false })).status).toBe(409);
    await w.system((tx) => tx.query('UPDATE app.maintenance_settings SET running_run_id = NULL, running_since = NULL'));
  });
});

describe('the statistics door', () => {
  it('is open to the system and shut to everyone else', async () => {
    const r = await w.system(async (tx) => (await tx.query<{ candidates: number; refreshed: number }>('SELECT candidates, refreshed FROM app.maintenance_analyze(5, true)')).rows[0]!);
    expect(r.refreshed).toBe(0);
    await expect(w.as(omar, (tx) => tx.query('SELECT * FROM app.maintenance_analyze(5, true)'))).rejects.toThrow(/permission denied/);
    await expect(w.system((tx) => tx.query('SELECT * FROM app.maintenance_analyze(0, true)'))).rejects.toThrow(/limit must be between/);
  });

  it('refreshes a table that changed a lot', async () => {
    await w.system((tx) => tx.query(`INSERT INTO app.jobs (queue, state, payload, finished_at) SELECT '${TAG}.churn', 'done', '{"seeded":true}'::jsonb, now() FROM generate_series(1, 4000)`));
    // statistics reach the view a moment after the transaction ends
    await until(async () => (await num("SELECT coalesce(n_mod_since_analyze, 0) AS n FROM pg_stat_user_tables WHERE schemaname = 'app' AND relname = 'jobs'")) > 1000, 'the table statistics');
    const r = await w.system(async (tx) => (await tx.query<{ candidates: number; refreshed: number }>('SELECT candidates, refreshed FROM app.maintenance_analyze(50, false)')).rows[0]!);
    expect(r.refreshed).toBeGreaterThanOrEqual(1);
    expect(await num("SELECT count(*) AS n FROM pg_stat_user_tables WHERE schemaname = 'app' AND relname = 'jobs' AND last_analyze IS NOT NULL")).toBe(1);
  });
});
