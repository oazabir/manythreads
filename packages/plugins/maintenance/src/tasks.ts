import { MaintenanceReport, type MaintenanceTaskId } from '@manythreads/shared';
import type { PluginTx } from '@manythreads/sdk';

// The four weekly tasks. Each does at most one batch per call, in the transaction it is given, so a backlog of a million rows is many short
// transactions and never one long lock. A dry run counts and changes nothing. None of them names `events`, `approvals`, `llm_spend` or any content table.

export interface Batch {
  /** Rows removed (in a dry run, rows that would be) by this call; for `statistics`, tables refreshed (or that would be). */
  count: number;
  /** The batch was full, so there may be more: call again. */
  more: boolean;
}

const count = async (tx: PluginTx, sql: string, values: readonly unknown[]): Promise<number> => Number((await tx.query<{ n: number }>(sql, values)).rows[0]?.n ?? 0);

/** Delivered outbox rows and the "already handled" marks whose outbox row is gone or delivered, older than the cutoff. A dead-lettered row and its marks stay. */
export async function outboxBatch(tx: PluginTx, cutoff: Date, limit: number, dryRun: boolean): Promise<Batch> {
  if (dryRun) {
    const rows = await count(tx, 'SELECT count(*)::int AS n FROM app.outbox WHERE done_at IS NOT NULL AND done_at < $1', [cutoff]);
    const marks = await count(tx, MARKS_COUNT, [cutoff]);
    return { count: rows + marks, more: false };
  }
  const rows = await count(
    tx,
    `WITH gone AS (
       DELETE FROM app.outbox WHERE id IN (
         SELECT id FROM app.outbox WHERE done_at IS NOT NULL AND done_at < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING 1)
     SELECT count(*)::int AS n FROM gone`,
    [cutoff, limit],
  );
  const marks = await count(
    tx,
    `WITH gone AS (
       DELETE FROM app.outbox_processed p WHERE (p.subscriber, p.event_id) IN (
         SELECT m.subscriber, m.event_id FROM app.outbox_processed m WHERE ${MARKS_ELIGIBLE} LIMIT $2)
       RETURNING 1)
     SELECT count(*)::int AS n FROM gone`,
    [cutoff, limit],
  );
  return { count: rows + marks, more: rows === limit || marks === limit };
}

// A mark is only needed while its outbox row can still be delivered; a row that is neither done nor dead-lettered is still waiting.
const MARKS_ELIGIBLE = `m.processed_at < $1
  AND NOT EXISTS (SELECT 1 FROM app.outbox o WHERE o.event_id = m.event_id AND o.subscriber = m.subscriber AND o.done_at IS NULL)`;
const MARKS_COUNT = `SELECT count(*)::int AS n FROM app.outbox_processed m WHERE ${MARKS_ELIGIBLE}`;

/** Finished and failed (dead) background jobs older than the cutoff. Ready, running and retrying jobs are never touched. */
export async function jobsBatch(tx: PluginTx, cutoff: Date, limit: number, dryRun: boolean): Promise<Batch> {
  if (dryRun) return { count: await count(tx, "SELECT count(*)::int AS n FROM app.jobs WHERE state IN ('done', 'dead') AND finished_at < $1", [cutoff]), more: false };
  const removed = await count(
    tx,
    `WITH gone AS (
       DELETE FROM app.jobs WHERE id IN (
         SELECT id FROM app.jobs WHERE state IN ('done', 'dead') AND finished_at < $1 LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING 1)
     SELECT count(*)::int AS n FROM gone`,
    [cutoff, limit],
  );
  return { count: removed, more: removed === limit };
}

/** Password-reset and email links already used, or expired, more than `graceDays` ago. A link still valid is never removed. */
export const LINK_GRACE_DAYS = 7;
export async function linksBatch(tx: PluginTx, now: Date, limit: number, dryRun: boolean): Promise<Batch> {
  const cutoff = new Date(now.getTime() - LINK_GRACE_DAYS * 24 * 60 * 60_000);
  const where = '(used_at IS NOT NULL AND used_at < $1) OR (used_at IS NULL AND expires_at < $1)';
  if (dryRun) return { count: await count(tx, `SELECT count(*)::int AS n FROM app.email_verifications WHERE ${where}`, [cutoff]), more: false };
  const removed = await count(
    tx,
    `WITH gone AS (
       DELETE FROM app.email_verifications WHERE id IN (SELECT id FROM app.email_verifications WHERE ${where} LIMIT $2 FOR UPDATE SKIP LOCKED)
       RETURNING 1)
     SELECT count(*)::int AS n FROM gone`,
    [cutoff, limit],
  );
  return { count: removed, more: removed === limit };
}

/** The most tables one statistics task refreshes (the rest wait for next week). */
export const ANALYZE_LIMIT = 100;
const BEHIND_MIN_DEAD = 10_000;

interface TableRow extends Record<string, unknown> {
  name: string;
  bytes: string | number;
  live: string | number;
  dead: string | number;
}

/** Refreshes the statistics of tables that changed a lot, and reads the table health report (read-only, so a preview writes it too). */
export async function statisticsBatch(tx: PluginTx, dryRun: boolean): Promise<{ batch: Batch; report: MaintenanceReport }> {
  const done = (await tx.query<{ candidates: number; refreshed: number }>('SELECT candidates, refreshed FROM app.maintenance_analyze($1, $2)', [ANALYZE_LIMIT, dryRun])).rows[0];
  const tables = (
    await tx.query<TableRow>(
      // The row count is the larger of the live counter and the planner's own estimate: the counter restarts from zero after a database restart.
      `SELECT s.relname AS name, pg_total_relation_size(s.relid) AS bytes, greatest(s.n_live_tup, c.reltuples::bigint, 0) AS live, s.n_dead_tup AS dead
         FROM pg_stat_user_tables s JOIN pg_class c ON c.oid = s.relid WHERE s.schemaname = 'app'`,
    )
  ).rows.map((r) => ({ name: r.name, bytes: Number(r.bytes), liveRows: Number(r.live), deadRows: Number(r.dead) }));
  const size = Number((await tx.query<{ bytes: string | number }>('SELECT pg_database_size(current_database()) AS bytes')).rows[0]?.bytes ?? 0);
  const report = MaintenanceReport.parse({
    databaseBytes: size,
    tablesChecked: tables.length,
    largest: [...tables].sort((a, b) => b.bytes - a.bytes).slice(0, 5),
    behind: tables
      .filter((t) => t.deadRows >= BEHIND_MIN_DEAD && t.deadRows >= (t.liveRows + t.deadRows) / 5)
      .sort((a, b) => b.deadRows - a.deadRows)
      .slice(0, 10),
  });
  return { batch: { count: dryRun ? (done?.candidates ?? 0) : (done?.refreshed ?? 0), more: false }, report };
}

export type { MaintenanceTaskId };
