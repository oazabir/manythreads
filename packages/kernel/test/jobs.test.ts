import { randomUUID } from 'node:crypto';
import { createTestDatabase, dropTestDatabase, type TestDatabase, testPool } from '@manythreads/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSystemPool, withSystem } from '../src/db/index.ts';
import { cronMatches, enqueue, latestSlot, parseCron, reapJobs, retireSchedules, schedule, startWorker, tickSchedules } from '../src/jobs/index.ts';

let db: TestDatabase;
let pool: pg.Pool;
let owner: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase();
  pool = createSystemPool(db.systemUrl, 24);
  owner = testPool({ connectionString: db.ownerUrl, max: 2 });
  await owner.query(`CREATE TABLE public.job_effects (job_id uuid PRIMARY KEY, n int NOT NULL DEFAULT 1, worker text)`);
  await owner.query(`GRANT ALL ON public.job_effects TO manythreads_app, manythreads_system`);
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await owner?.end();
  if (db) await dropTestDatabase(db);
}, 60_000);

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const waitFor = async (cond: () => Promise<boolean> | boolean, ms = 40_000): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await sleep(25);
  }
  throw new Error('timeout waiting for condition');
};
const states = async (queue: string): Promise<Record<string, number>> => {
  const r = await owner.query<{ state: string; n: string }>(
    'SELECT state, count(*) AS n FROM app.jobs WHERE queue = $1 GROUP BY state',
    [queue],
  );
  return Object.fromEntries(r.rows.map((x) => [x.state, Number(x.n)]));
};
const enqueueMany = (queue: string, n: number): Promise<void> =>
  withSystem(
    async (tx) => {
      for (let i = 0; i < n; i++) await enqueue(tx, queue, { i });
    },
    { pool },
  );

/** Idempotent effect: first run per job id inserts, repeats are no-ops (exactly once in effect). */
const applyEffect = (jobId: string, worker: string): Promise<unknown> =>
  withSystem((tx) => tx.query('INSERT INTO public.job_effects (job_id, worker) VALUES ($1, $2) ON CONFLICT DO NOTHING', [jobId, worker]), {
    pool,
  });

describe('cron parser', () => {
  it('parses fields and finds the latest slot', () => {
    expect(cronMatches(parseCron('*/15 9-10 * * 1,3'), new Date('2026-10-05T10:45:00Z'))).toBe(true); // Monday
    expect(cronMatches(parseCron('*/15 9-10 * * 1,3'), new Date('2026-10-06T10:45:00Z'))).toBe(false); // Tuesday
    expect(latestSlot('0 * * * *', new Date('2026-10-05T10:45:30Z'), new Date('2026-10-05T08:00:00Z'))?.toISOString()).toBe(
      '2026-10-05T10:00:00.000Z',
    );
    expect(latestSlot('0 12 * * *', new Date('2026-10-05T10:45:30Z'), new Date('2026-10-05T10:00:00Z'))).toBeNull();
    expect(() => parseCron('* * * *')).toThrow(/5 fields/);
    expect(() => parseCron('61 * * * *')).toThrow(/minute/);
  });
});

describe('job queue', () => {
  it('UNLOGGED: job_leases is relpersistence u', async () => {
    const r = await owner.query(`SELECT relpersistence FROM pg_class WHERE oid = 'app.job_leases'::regclass`);
    expect(r.rows[0].relpersistence).toBe('u');
  });

  it('dedupe returns the existing job while ready/running, a new one after it is done', async () => {
    const q = 'dedupe';
    const [a, b] = await withSystem(
      async (tx) => [await enqueue(tx, q, { a: 1 }, { dedupeKey: 'k' }), await enqueue(tx, q, { a: 2 }, { dedupeKey: 'k' })],
      { pool },
    );
    expect(b.id).toBe(a.id);
    expect(b.payload).toEqual({ a: 1 });
    expect((await states(q))['ready']).toBe(1);
    await owner.query(`UPDATE app.jobs SET state = 'done' WHERE id = $1`, [a.id]);
    const c = await withSystem((tx) => enqueue(tx, q, {}, { dedupeKey: 'k' }), { pool });
    expect(c.id).not.toBe(a.id);
  });

  it('enqueue works from a non-system actor transaction', async () => {
    const { withActor } = await import('../src/db/index.ts');
    const job = await withActor(
      { kind: 'person', id: randomUUID() as never, workspaceId: randomUUID() as never },
      (tx) => enqueue(tx, 'actorq', { x: 1 }),
      { pool },
    );
    expect(job.state).toBe('ready');
  });

  it('50 jobs, 5 workers, one killed mid-job: reaper requeues, all complete, effect exactly once, no double hold', async () => {
    const q = 'work';
    await enqueueMany(q, 50);
    let victimStarted: (() => void) | undefined;
    const started = new Promise<void>((r) => (victimStarted = r));
    const release: { fn: (() => void) | null } = { fn: null };
    const gate = new Promise<void>((r) => (release.fn = r));
    const holders = new Map<string, Set<string>>(); // job -> workers currently inside the handler
    let overlap = false;
    const runs = new Map<string, number>();

    const mk = (workerId: string, victim = false) =>
      startWorker({
        queue: q,
        workerId,
        pool,
        concurrency: 2,
        pollMs: 50,
        leaseMs: 600,
        reaperMs: 150,
        backoffBaseMs: 20,
        handler: async (_payload, ctx) => {
          // The halted victim is a zombie (its lease expired, its outcome is ignored): not a holder.
          const set = holders.get(ctx.jobId) ?? new Set<string>();
          if (!victim) {
            if (set.size > 0) overlap = true;
            set.add(workerId);
            holders.set(ctx.jobId, set);
          }
          runs.set(ctx.jobId, (runs.get(ctx.jobId) ?? 0) + 1);
          try {
            if (victim) {
              victimStarted?.();
              await gate; // hangs until after the worker is halted
              return;
            }
            await sleep(5);
            await applyEffect(ctx.jobId, workerId);
          } finally {
            if (!victim) set.delete(workerId);
          }
        },
      });

    const victim = mk('w-victim', true);
    await started;
    victim.halt(); // crash: no completion, leases left to expire
    const workers = ['w1', 'w2', 'w3', 'w4', 'w5'].map((w) => mk(w));
    await waitFor(async () => (await states(q))['done'] === 50);
    release.fn?.(); // the zombie handler finishes late; its outcome must be ignored
    await sleep(100);
    await Promise.all([victim.stop(), ...workers.map((w) => w.stop())]); // the zombie's connection is released before the pool ends

    expect(await states(q)).toEqual({ done: 50 });
    expect(overlap).toBe(false);
    const eff = await owner.query(`SELECT count(*) AS n, count(DISTINCT job_id) AS d FROM public.job_effects`);
    expect(Number(eff.rows[0].n)).toBe(Number(eff.rows[0].d));
    const effects = await owner.query(`SELECT count(*) AS n FROM public.job_effects WHERE job_id IN (SELECT id FROM app.jobs WHERE queue = $1)`, [q]);
    expect(Number(effects.rows[0].n)).toBe(50);
    const requeued = await owner.query(`SELECT count(*) AS n FROM app.jobs WHERE queue = $1 AND attempts > 1`, [q]);
    expect(Number(requeued.rows[0].n)).toBeGreaterThanOrEqual(1); // the victim's job was reaped and rerun
  }, 60_000);

  // A job whose worker died: running, with the attempts it has used, and no lease.
  const stuck = async (queue: string, attempts: number): Promise<string> =>
    (await owner.query<{ id: string }>(`INSERT INTO app.jobs (queue, state, attempts) VALUES ($1, 'running', $2) RETURNING id`, [queue, attempts])).rows[0]!.id;
  const jobRow = async (id: string): Promise<{ state: string; attempts: number; last_error: string | null }> =>
    (await owner.query<{ state: string; attempts: number; last_error: string | null }>('SELECT state, attempts, last_error FROM app.jobs WHERE id = $1', [id])).rows[0]!;

  it('reaper: each stuck job is judged by its own queue\'s attempt limit', async () => {
    const [five, fiveUsedUp, once, unknown, unknownUsedUp] = await Promise.all([
      stuck('lim.five', 1),
      stuck('lim.five', 5),
      stuck('lim.once', 1),
      stuck('lim.unknown', 4),
      stuck('lim.unknown', 5),
    ]);
    expect(await reapJobs({ pool, limits: new Map([['lim.five', 5], ['lim.once', 1]]) })).toBe(5);
    expect((await jobRow(five)).state).toBe('ready'); // not given up because another queue allows one attempt
    expect((await jobRow(fiveUsedUp)).state).toBe('dead');
    expect(await jobRow(once)).toMatchObject({ state: 'dead', attempts: 1, last_error: 'lease lost' }); // never rerun
    expect((await jobRow(unknown)).state).toBe('ready'); // a queue nobody here knows has the default of 5
    expect((await jobRow(unknownUsedUp)).state).toBe('dead');
    await owner.query(`DELETE FROM app.jobs WHERE queue LIKE 'lim.%'`);
  });

  it('reaper: workers with different limits in one process do not decide for each other', async () => {
    const calls = { five: 0, once: 0 };
    const mk = (name: keyof typeof calls, maxAttempts: number, reaperMs: number) =>
      startWorker({ queue: `shared.${name}`, workerId: `w-${name}`, pool, pollMs: 40, reaperMs, maxAttempts, handler: () => void calls[name]++ });
    // The one-attempt worker looks most often: before there was one reaper, it gave up the other queue's job.
    const workers = [mk('once', 1, 50), mk('five', 5, 5000)];
    const five = await stuck('shared.five', 1);
    const once = await stuck('shared.once', 1);
    await waitFor(async () => (await jobRow(five)).state === 'done' && (await jobRow(once)).state === 'dead');
    await sleep(200);
    await Promise.all(workers.map((w) => w.stop()));
    expect(await jobRow(five)).toMatchObject({ state: 'done', attempts: 2 });
    expect(await jobRow(once)).toMatchObject({ state: 'dead', attempts: 1 });
    expect(calls).toEqual({ five: 1, once: 0 });
  }, 60_000);

  it('idle workers make no claim queries: one poll finds the queues with due jobs', async () => {
    const counted = createSystemPool(db.systemUrl, 8);
    const seen: string[] = [];
    counted.on('connect', (client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      client.query = ((...args: unknown[]) => {
        if (typeof args[0] === 'string') seen.push(args[0]);
        return query(...args);
      }) as typeof client.query;
    });
    const claims = (): number => seen.filter((q) => q.includes("state = 'running', attempts")).length;
    const polls = (): number => seen.filter((q) => q.includes('SELECT DISTINCT queue FROM app.jobs')).length;
    const ran: string[] = [];
    const workers = Array.from({ length: 20 }, (_, i) =>
      startWorker({ queue: `idle.${i}`, workerId: `w-idle-${i}`, pool: counted, pollMs: 100, handler: () => void ran.push(`idle.${i}`) }),
    );
    try {
      await waitFor(() => claims() >= 20); // each looks once as it starts
      await sleep(200);
      seen.length = 0;
      await sleep(1000);
      expect(claims()).toBe(0);
      expect(polls()).toBeGreaterThanOrEqual(3);
      expect(polls()).toBeLessThanOrEqual(12); // one poll for all twenty, not one each

      // a job that becomes due later is announced only when it is added; the poll finds it when its time comes, and only its worker looks
      await withSystem((tx) => enqueue(tx, 'idle.7', {}, { runAt: new Date(Date.now() + 500) }), { pool: counted });
      await waitFor(async () => (await states('idle.7'))['done'] === 1);
      expect(ran).toEqual(['idle.7']);
      expect(claims()).toBeLessThanOrEqual(4);
    } finally {
      await Promise.all(workers.map((w) => w.stop()));
      await counted.end();
    }
  }, 60_000);

  it('a new job starts at once, and a worker at its limit takes the next as soon as it has room', async () => {
    const q = 'prompt';
    const started: number[] = [];
    // a poll far away: only the announcement and the finished job can start these
    const w = startWorker({ queue: q, workerId: 'w-prompt', pool, pollMs: 600_000, handler: async () => (started.push(Date.now()), sleep(100)) });
    await sleep(300);
    await enqueueMany(q, 3);
    await waitFor(async () => (await states(q))['done'] === 3, 10_000);
    await w.stop();
    expect(started).toHaveLength(3);
  }, 30_000);

  it('failing jobs back off then go dead', async () => {
    const q = 'failing';
    await enqueueMany(q, 1);
    let calls = 0;
    const w = startWorker({
      queue: q,
      workerId: 'wf',
      pool,
      pollMs: 30,
      maxAttempts: 3,
      backoffBaseMs: 20,
      leaseMs: 5000,
      handler: () => {
        calls++;
        throw new Error('bad');
      },
    });
    await waitFor(async () => (await states(q))['dead'] === 1);
    await w.stop();
    expect(calls).toBe(3);
  }, 20_000);

  it('UNLOGGED crash: truncating job_leases while jobs run -> reaper re-acquires, every job completes once in effect', async () => {
    const q = 'crash';
    await enqueueMany(q, 20);
    const first = new Set<string>();
    const w = startWorker({
      queue: q,
      workerId: 'wc',
      pool,
      concurrency: 5,
      pollMs: 40,
      leaseMs: 5000,
      reaperMs: 100,
      backoffBaseMs: 20,
      handler: async (_p, ctx) => {
        first.add(ctx.jobId);
        await sleep(300);
        await applyEffect(ctx.jobId, 'wc');
      },
    });
    await waitFor(async () => Number((await owner.query(`SELECT count(*) AS n FROM app.job_leases`)).rows[0].n) >= 5);
    await owner.query('TRUNCATE app.job_leases'); // what a crash restart leaves behind
    await waitFor(async () => (await states(q))['done'] === 20);
    await w.stop();
    expect(await states(q)).toEqual({ done: 20 });
    const effects = await owner.query(`SELECT count(*) AS n FROM public.job_effects WHERE job_id IN (SELECT id FROM app.jobs WHERE queue = $1)`, [q]);
    expect(Number(effects.rows[0].n)).toBe(20);
    expect(await reapJobs({ pool })).toBe(0);
  }, 60_000);
});

describe('cron ticker', () => {
  it('switches off a schedule no code declares, and a declared one back on', async () => {
    const enabled = async (name: string): Promise<boolean> => (await owner.query<{ enabled: boolean }>('SELECT enabled FROM app.job_schedules WHERE name = $1', [name])).rows[0]!.enabled;
    await withSystem(async (tx) => {
      await schedule(tx, 'retire.kept', '0 0 1 1 *', 'retire.kept');
      await schedule(tx, 'retire.gone', '0 0 1 1 *', 'retire.gone');
    }, { pool });
    const others = (await owner.query<{ name: string }>("SELECT name FROM app.job_schedules WHERE name <> 'retire.gone'")).rows.map((r) => r.name);
    expect(await withSystem((tx) => retireSchedules(tx, others), { pool })).toEqual(['retire.gone']);
    expect(await enabled('retire.kept')).toBe(true);
    expect(await enabled('retire.gone')).toBe(false);
    await withSystem((tx) => schedule(tx, 'retire.gone', '0 0 1 1 *', 'retire.gone'), { pool });
    expect(await enabled('retire.gone')).toBe(true);
    await owner.query("DELETE FROM app.job_schedules WHERE name LIKE 'retire.%'");
  });

  it('enqueues once per slot, even from concurrent tickers', async () => {
    await withSystem((tx) => schedule(tx, 'every-minute', '* * * * *', 'cronq', { tick: true }), { pool });
    const t1 = new Date(Math.floor(Date.now() / 60_000) * 60_000 + 2 * 60_000 + 10_000);
    const counts = await Promise.all([tickSchedules({ now: t1, pool }), tickSchedules({ now: t1, pool }), tickSchedules({ now: t1, pool })]);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await tickSchedules({ now: t1, pool })).toBe(0);
    expect(await tickSchedules({ now: new Date(t1.getTime() + 30_000), pool })).toBe(0); // same minute
    expect(await tickSchedules({ now: new Date(t1.getTime() + 60_000), pool })).toBe(1); // next slot
    const jobs = await owner.query(`SELECT dedupe_key FROM app.jobs WHERE queue = 'cronq' ORDER BY id`);
    expect(jobs.rows).toHaveLength(2);
    expect(jobs.rows[0].dedupe_key).toMatch(/^every-minute@/);
    expect(new Set(jobs.rows.map((r: { dedupe_key: string }) => r.dedupe_key)).size).toBe(2);
  });
});

describe('serial keys: one job per key at a time, across workers', () => {
  it('never runs two jobs with the same payload key together, while different keys run side by side', async () => {
    const queue = `serial.${randomUUID().slice(0, 8)}`;
    await withSystem(
      async (tx) => {
        for (const key of ['a', 'a', 'a', 'b', 'b', 'c']) await enqueue(tx, queue, { botId: key });
      },
      { pool },
    );
    const live = new Map<string, number>();
    let overall = 0;
    let overallPeak = 0;
    let violated = false;
    let done = 0;
    const handler = async (payload: Record<string, unknown>): Promise<void> => {
      const key = String(payload['botId']);
      live.set(key, (live.get(key) ?? 0) + 1);
      if (live.get(key)! > 1) violated = true;
      overall += 1;
      overallPeak = Math.max(overallPeak, overall);
      await sleep(150);
      overall -= 1;
      live.set(key, live.get(key)! - 1);
      done += 1;
    };
    // two workers on one queue (two server processes), each with room for several jobs
    const workers = ['w1', 'w2'].map((workerId) => startWorker({ queue, workerId, handler, pool, concurrency: 4, serialKey: 'botId', pollMs: 30 }));
    try {
      // the handler returns before its worker marks the job done, so wait for the rows, not only the handlers
      await waitFor(async () => done === 6 && (await states(queue))['done'] === 6);
      expect(violated).toBe(false);
      expect(overallPeak).toBeGreaterThanOrEqual(2);
    } finally {
      await Promise.all(workers.map((w) => w.stop()));
    }
  });
});
