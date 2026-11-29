import { randomUUID } from 'node:crypto';
import { createTestDatabase, dropTestDatabase, type TestDatabase, testPool } from '@manythreads/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSystemPool, withSystem } from '../../src/db/index.ts';
import { claimOutbox, processedOnce, startConsumer } from '../../src/outbox/index.ts';

let db: TestDatabase;
let pool: pg.Pool;
let owner: pg.Pool;
const workspaceId = randomUUID();
const actorId = randomUUID();

/** Seeds `n` events with one outbox row for `subscriber` each, as owner (bulk). */
async function seed(subscriber: string, n: number): Promise<void> {
  await owner.query(
    `WITH ev AS (
       INSERT INTO app.events (workspace_id, actor_id, type, schema_version, payload)
       SELECT $1, $2, 'kernel.test.pinged', 1, jsonb_build_object('note', 'n' || g)
       FROM generate_series(1, $4::int) g RETURNING id)
     INSERT INTO app.outbox (event_id, subscriber) SELECT id, $3 FROM ev`,
    [workspaceId, actorId, subscriber, n],
  );
}

beforeAll(async () => {
  db = await createTestDatabase();
  pool = createSystemPool(db.systemUrl, 12);
  owner = testPool({ connectionString: db.ownerUrl, max: 2 });
}, 60_000);

afterAll(async () => {
  await pool?.end();
  await owner?.end();
  if (db) await dropTestDatabase(db);
}, 60_000);

const waitFor = async (cond: () => Promise<boolean> | boolean, ms = 40_000): Promise<void> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('timeout waiting for condition');
};

const pending = async (subscriber: string): Promise<number> =>
  Number(
    (
      await owner.query<{ n: string }>(
        'SELECT count(*) AS n FROM app.outbox WHERE subscriber = $1 AND done_at IS NULL AND dead_at IS NULL',
        [subscriber],
      )
    ).rows[0]?.n,
  );

describe('outbox consumers', () => {
  it('hands the handler the event row\'s own time, actor and team, never a lookalike from the payload', async () => {
    const team = randomUUID();
    const ev = await owner.query<{ id: string; occurred_at: Date }>(
      `INSERT INTO app.events (workspace_id, actor_id, team_id, type, schema_version, payload, occurred_at)
       VALUES ($1, $2, $3, 'kernel.test.pinged', 1, jsonb_build_object('note', 'meta', 'actorId', $4::text, 'teamId', $4::text, 'occurredAt', '1999-01-01T00:00:00Z'), '2026-01-02T03:04:05.678Z')
       RETURNING id, occurred_at`,
      [workspaceId, actorId, team, randomUUID()],
    );
    await owner.query('INSERT INTO app.outbox (event_id, subscriber) VALUES ($1, $2)', [ev.rows[0]!.id, 'meta']);
    await owner.query(
      `INSERT INTO app.events (workspace_id, actor_id, type, schema_version, payload) VALUES ($1, $2, 'kernel.test.pinged', 1, '{"note":"unrelated"}')`,
      [workspaceId, actorId],
    );
    const got: Array<{ id: string; actorId: string; teamId: string | null; at: string; attempts: number }> = [];
    const c = startConsumer({
      subscriber: 'meta',
      pool,
      pollMs: 30,
      handler: (_e, meta) => void got.push({ id: meta.eventId, actorId: meta.actorId, teamId: meta.teamId, at: meta.occurredAt.toISOString(), attempts: meta.attempts }),
    });
    await waitFor(() => got.length >= 1);
    await c.stop();
    expect(got).toEqual([{ id: ev.rows[0]!.id, actorId, teamId: team, at: '2026-01-02T03:04:05.678Z', attempts: 1 }]);
  });

  it('10,000 rows, 4 concurrent consumers: every row delivered at least once, none lost', async () => {
    await seed('bulk', 10_000);
    const seen = new Map<string, number>();
    const consumers = Array.from({ length: 4 }, () =>
      startConsumer({
        subscriber: 'bulk',
        pool,
        batch: 200,
        pollMs: 100,
        handler: (_event, meta) => {
          seen.set(meta.eventId, (seen.get(meta.eventId) ?? 0) + 1);
        },
      }),
    );
    await waitFor(async () => (await pending('bulk')) === 0);
    await Promise.all(consumers.map((c) => c.stop()));
    expect(seen.size).toBe(10_000);
    const done = await owner.query(`SELECT count(*) AS n FROM app.outbox WHERE subscriber = 'bulk' AND done_at IS NOT NULL`);
    expect(Number(done.rows[0].n)).toBe(10_000);
  }, 60_000);

  it('a crashed consumer (claim then abandon) loses nothing: rows are redelivered after the lease expires', async () => {
    await seed('crashy', 30);
    const abandoned = await claimOutbox('crashy', { batch: 20, leaseMs: 600, pool });
    expect(abandoned).toHaveLength(20);
    const seen = new Set<string>();
    const c = startConsumer({
      subscriber: 'crashy',
      pool,
      pollMs: 50,
      leaseMs: 600,
      handler: (_e, meta) => void seen.add(meta.eventId),
    });
    await waitFor(() => seen.size >= 10);
    await new Promise((r) => setTimeout(r, 150));
    expect(seen.size).toBeLessThan(30); // the abandoned 20 are still leased
    await waitFor(async () => (await pending('crashy')) === 0);
    await c.stop();
    expect(seen.size).toBe(30);
    const redelivered = await owner.query(
      `SELECT count(*) AS n FROM app.outbox WHERE subscriber = 'crashy' AND attempts = 2`,
    );
    expect(Number(redelivered.rows[0].n)).toBe(20);
  }, 30_000);

  it('takes an event that arrives while it is busy at once, not at the next poll', async () => {
    const got: string[] = [];
    let release = (): void => undefined;
    const busy = new Promise<void>((resolve) => (release = resolve));
    const add = async (): Promise<void> => {
      await seed('busy', 1);
      await owner.query("SELECT pg_notify('manythreads_outbox', 'busy')");
    };
    // a poll far beyond the test's patience: only a notification can bring the second event
    const c = startConsumer({
      subscriber: 'busy',
      pool,
      pollMs: 120_000,
      handler: async (_event, meta) => {
        got.push(meta.eventId);
        if (got.length === 1) await busy;
      },
    });
    try {
      await new Promise((r) => setTimeout(r, 500)); // listening, and asleep after a first empty round
      await add();
      await waitFor(() => got.length === 1, 10_000);
      await add();
      await new Promise((r) => setTimeout(r, 300)); // the notification has arrived while the first event is still being handled
      release();
      await waitFor(() => got.length === 2, 10_000);
    } finally {
      release();
      await c.stop();
    }
  });

  it('failures back off, then dead-letter after maxAttempts', async () => {
    await seed('poison', 1);
    let calls = 0;
    const c = startConsumer({
      subscriber: 'poison',
      pool,
      pollMs: 30,
      maxAttempts: 3,
      backoffBaseMs: 20,
      handler: () => {
        calls += 1;
        throw new Error('nope');
      },
    });
    await waitFor(async () => {
      const r = await owner.query(`SELECT dead_at FROM app.outbox WHERE subscriber = 'poison'`);
      return r.rows[0]?.dead_at != null;
    });
    await c.stop();
    expect(calls).toBe(3);
    const row = await owner.query(`SELECT done_at, last_error FROM app.outbox WHERE subscriber = 'poison'`);
    expect(row.rows[0].done_at).toBeNull();
    expect(row.rows[0].last_error).toBe('nope');
  }, 20_000);

  it('processedOnce gives exactly-once effects across redelivery', async () => {
    await seed('once', 1);
    const eventId = (await owner.query(`SELECT event_id FROM app.outbox WHERE subscriber = 'once'`)).rows[0].event_id;
    const firsts = await Promise.all(
      Array.from({ length: 5 }, () => withSystem((tx) => processedOnce(tx, 'once', eventId), { pool })),
    );
    expect(firsts.filter(Boolean)).toHaveLength(1);
  });
});
