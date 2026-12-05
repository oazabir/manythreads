import type { PluginContext } from '@manythreads/sdk';
import { SETTING_COLUMNS, type SettingRow } from './rows.ts';
import { dueSlot } from './schedule.ts';

export const TICK_QUEUE = 'backups.tick';

/** A run the job was handed and did not report: a backup takes minutes, and the job is stopped after an hour, so after this the job is taken to have died. */
export const RUNNING_LIMIT_MS = 3 * 60 * 60_000;
/** A run nobody picked up: the job asks every five minutes, so after this no job is connected. */
export const QUEUED_LIMIT_MS = 30 * 60_000;
const KEEP_DAYS = 180;

export function registerTick(ctx: PluginContext): void {
  // Every minute: queue the run of each workspace whose slot has come, and close the runs nobody finished. A slot starts one run (the table's unique index), so a tick that
  // runs twice, or a server that was down through the slot, queues it once. A workspace that never saved the page has the default schedule (nightly 02:15 UTC) once the
  // backup job has been seen for it: an install without the job is not asked to back up.
  ctx.jobs.register(
    TICK_QUEUE,
    async (_payload, tx, job) => {
      const at = ctx.runtime.now();
      const rows = (
        await tx.query<SettingRow & { workspace_id: string }>(`SELECT workspace_id, ${SETTING_COLUMNS} FROM app.backup_settings WHERE enabled`)
      ).rows;
      const defaults = (
        await tx.query<{ workspace_id: string; created_at: Date }>(
          `SELECT w.id AS workspace_id, j.last_seen_at AS created_at FROM app.workspaces w JOIN app.backup_job j ON j.workspace_id = w.id
            WHERE NOT EXISTS (SELECT 1 FROM app.backup_settings s WHERE s.workspace_id = w.id)`,
        )
      ).rows;
      let queued = 0;
      const queue = async (workspaceId: string, slot: Date): Promise<void> => {
        const made = await tx.query(`INSERT INTO app.backup_runs (workspace_id, trigger, slot_at) VALUES ($1::uuid, 'scheduled', $2) ON CONFLICT DO NOTHING RETURNING id`, [workspaceId, slot]);
        queued += made.rows.length;
      };
      for (const row of rows) {
        const slot = dueSlot(at, { enabled: row.enabled, weekdays: row.weekdays, hour: row.hour, minute: row.minute, baselineAt: row.baseline_at });
        if (slot) await queue(row.workspace_id, slot);
      }
      for (const d of defaults) {
        const slot = dueSlot(at, { enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour: 2, minute: 15, baselineAt: new Date(0) });
        if (slot) await queue(d.workspace_id, slot);
      }
      const stale = await tx.query<{ id: string; workspace_id: string; trigger: 'scheduled' | 'manual'; destination: 'pvc' | 's3' | null }>(
        `UPDATE app.backup_runs
            SET state = 'done', finished_at = $1, result = 'failed',
                message = CASE WHEN state = 'queued' THEN 'No backup job picked this up, so nothing was backed up. Is the backup job switched on in the chart (backup.enabled)?'
                               ELSE 'The backup job started this run and did not report back, so it is treated as failed.' END
          WHERE (state = 'queued' AND queued_at < $1::timestamptz - make_interval(secs => $2))
             OR (state = 'running' AND coalesce(started_at, queued_at) < $1::timestamptz - make_interval(secs => $3))
        RETURNING id, workspace_id, trigger, destination`,
        [at, QUEUED_LIMIT_MS / 1000, RUNNING_LIMIT_MS / 1000],
      );
      for (const r of stale.rows) {
        await ctx.audit.emit(tx, {
          type: 'backups.run.finished', workspaceId: r.workspace_id, runId: r.id, trigger: r.trigger, result: 'failed', destination: r.destination, setName: null, bytes: null, finishedAt: at.toISOString(),
        });
      }
      await tx.query(`DELETE FROM app.backup_runs WHERE state = 'done' AND finished_at < $1::timestamptz - make_interval(days => $2)`, [at, KEEP_DAYS]);
      if (queued > 0) job.log.info(`backups: ${queued} scheduled run(s) queued`);
    },
    { cron: '* * * * *', maxAttempts: 1, concurrency: 1 },
  );
}
