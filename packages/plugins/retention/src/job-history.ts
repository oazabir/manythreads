import { forbidden, json, route, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  JOB_HISTORY_DAYS,
  JobHistoryCleanup,
  JobHistorySettings,
  JobHistorySettingsResponse,
  SetJobHistorySettingsRequest,
  getJobHistorySettingsRoute,
  setJobHistorySettingsRoute,
} from '@manythreads/shared';
import { z } from 'zod';
import { retentionMode } from './config.ts';

// Finished timer jobs (PLAN P39-03; docs/plugins/retention.md): the platform's repeating work leaves one row in app.jobs per run, tens of
// thousands a day, and nothing reads a finished one. An hourly job removes those older than the workspace's number of days, a batch per
// transaction. It is queue bookkeeping, not a record of who did what, so it runs in the default `dry-run` mode too; `off` stops it.
// Only finished jobs of queues in app.job_schedules are removed: failed ones are kept for whoever looks into them, and jobs of other queues
// are read after they finish (a bot's run, a mail claim).

export const JOB_HISTORY_QUEUE = 'retention.job-history';
export const JOB_HISTORY_BATCH = 5_000;
const DAY_MS = 24 * 3_600_000;

/** The cron enqueues `{}`; a follow-up step carries what the steps before it removed. */
export const JobHistoryState = z.object({ removed: z.number().int().nonnegative().default(0), step: z.number().int().nonnegative().default(0) });

interface SettingsRow extends Record<string, unknown> {
  keep_days: number;
  last_cleanup: unknown;
  updated_at: Date | null;
}

interface SizeRow extends Record<string, unknown> {
  bytes: string | number | null;
  rows: string | number | null;
}

/** The one mapper of `app.job_history_settings`: a row, or none for a workspace that never changed anything and had no cleanup. */
export function toJobHistorySettings(row: SettingsRow | undefined, cleanupOn: boolean, size: SizeRow | undefined = undefined): JobHistorySettings {
  const last = JobHistoryCleanup.safeParse(row?.last_cleanup);
  return JobHistorySettings.parse({
    keepDays: row?.keep_days ?? JOB_HISTORY_DAYS.default,
    cleanupOn,
    lastCleanup: last.success ? last.data : null,
    updatedAt: row?.updated_at?.toISOString() ?? null,
    jobsTable: size && size.bytes !== null && size.rows !== null ? { bytes: Number(size.bytes), rows: Math.max(0, Number(size.rows)) } : null,
  });
}

async function loadSettings(tx: PluginTx, workspaceId: string): Promise<JobHistorySettings> {
  const row = (await tx.query<SettingsRow>('SELECT keep_days, last_cleanup, updated_at FROM app.job_history_settings WHERE workspace_id = $1::uuid', [workspaceId])).rows[0];
  // The database's own count, no scan. The row figure is worked out exactly as the Maintenance table health report works it out (the larger of the live-row
  // counter and the planner's estimate, `maintenance/src/tasks.ts`), so the two pages never show different numbers for the same table; only the moment differs.
  const size = (
    await tx.query<SizeRow>(
      `SELECT pg_total_relation_size(c.oid) AS bytes, greatest(s.n_live_tup, c.reltuples::bigint, 0) AS rows
         FROM pg_class c JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE c.oid = 'app.jobs'::regclass`,
    )
  ).rows[0];
  return toJobHistorySettings(row, retentionMode() !== 'off', size);
}

async function requireWorkspaceAdmin(tx: PluginTx): Promise<void> {
  const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
  if (role !== 'owner' && role !== 'admin') throw forbidden('Only workspace admins can manage job history.');
}

/** Jobs belong to the whole installation, not to one workspace: the longest time any workspace asks for is the one kept. */
async function keepDaysOfInstallation(tx: PluginTx): Promise<number> {
  const row = (
    await tx.query<{ days: number | null }>(
      'SELECT max(coalesce(s.keep_days, $1))::int AS days FROM app.workspaces w LEFT JOIN app.job_history_settings s ON s.workspace_id = w.id',
      [JOB_HISTORY_DAYS.default],
    )
  ).rows[0];
  return Math.max(JOB_HISTORY_DAYS.min, row?.days ?? JOB_HISTORY_DAYS.default);
}

export function registerJobHistory(ctx: PluginContext): void {
  ctx.http.route({
    method: getJobHistorySettingsRoute.method,
    path: getJobHistorySettingsRoute.path,
    schema: { response: JobHistorySettingsResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json({ settings: await loadSettings(tx, tx.actor.workspaceId) });
    }),
  });

  ctx.http.route({
    method: setJobHistorySettingsRoute.method,
    path: setJobHistorySettingsRoute.path,
    schema: { body: SetJobHistorySettingsRequest, response: JobHistorySettingsResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const { keepDays } = SetJobHistorySettingsRequest.parse(req.body);
      const before = (await loadSettings(tx, tx.actor.workspaceId)).keepDays;
      // Saying what is already so writes nothing and leaves no audit line.
      if (keepDays !== before) {
        await tx.query(
          `INSERT INTO app.job_history_settings (workspace_id, keep_days, updated_by, updated_at) VALUES ($1::uuid, $2, $3::uuid, now())
           ON CONFLICT (workspace_id) DO UPDATE SET keep_days = EXCLUDED.keep_days, updated_by = EXCLUDED.updated_by, updated_at = now()`,
          [tx.actor.workspaceId, keepDays, tx.actor.id],
        );
        await ctx.audit.emit(tx, {
          type: 'retention.job_history.changed',
          workspaceId: tx.actor.workspaceId,
          changedBy: tx.actor.id,
          keepDays: { from: before, to: keepDays },
          changedAt: ctx.runtime.now().toISOString(),
        });
      }
      return json({ settings: await loadSettings(tx, tx.actor.workspaceId) });
    }),
  });

  ctx.jobs.register(
    JOB_HISTORY_QUEUE,
    async (payload, tx, job) => {
      if (retentionMode() === 'off') return;
      const parsed = JobHistoryState.safeParse(payload);
      if (!parsed.success) {
        job.log.warn('retention: a job history step with a payload it cannot read was dropped');
        return;
      }
      const now = ctx.runtime.now();
      // Read at every step, so a longer time chosen while a large backlog is being removed holds from the next batch.
      const keepDays = await keepDaysOfInstallation(tx);
      const deleted = await tx.query<{ n: number }>(
        `WITH gone AS (
           DELETE FROM app.jobs WHERE id IN (
             SELECT id FROM app.jobs
              WHERE state = 'done' AND queue IN (SELECT queue FROM app.job_schedules) AND finished_at < $1::timestamptz
              LIMIT $2 FOR UPDATE SKIP LOCKED)
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
        [new Date(now.getTime() - keepDays * DAY_MS).toISOString(), JOB_HISTORY_BATCH],
      );
      const count = deleted.rows[0]?.n ?? 0;
      const removed = parsed.data.removed + count;
      if (count === JOB_HISTORY_BATCH) {
        const step = parsed.data.step + 1;
        await ctx.jobs.enqueue(tx, JOB_HISTORY_QUEUE, { removed, step }, { dedupeKey: `step:${job.jobId}` });
        return;
      }
      const summary = JobHistoryCleanup.parse({ finishedAt: now.toISOString(), removed, keepDays });
      await tx.query(
        `INSERT INTO app.job_history_settings (workspace_id, last_cleanup) SELECT id, $1::jsonb FROM app.workspaces
         ON CONFLICT (workspace_id) DO UPDATE SET last_cleanup = EXCLUDED.last_cleanup`,
        [JSON.stringify(summary)],
      );
      if (removed > 0) job.log.info(`retention: removed ${removed} finished timer job(s) older than ${keepDays} day(s)`);
    },
    { cron: '23 * * * *', concurrency: 1 },
  );
}
