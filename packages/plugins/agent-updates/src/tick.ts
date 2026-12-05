import type { PluginContext } from '@manythreads/sdk';
import { UPDATE_AGENTS } from '@manythreads/shared';
import { SETTING_COLUMNS, type SettingRow } from './rows.ts';
import { dueSlot } from './schedule.ts';

export const TICK_QUEUE = 'agent-updates.tick';

/** A run the updater was handed and has not reported: a rollout takes under an hour, so after this the updater is taken to have died. */
export const RUNNING_LIMIT_MS = 4 * 60 * 60_000;
/** A run nobody asked for: no updater is connected. */
export const QUEUED_LIMIT_MS = 12 * 60 * 60_000;
const KEEP_DAYS = 180;

export function registerTick(ctx: PluginContext): void {
  // Every five minutes: queue the run of each agent whose slot has come, and close the runs nobody finished. A slot starts one run (the table's unique index), so a tick
  // that runs twice, or a server that was down through the slot, queues it once.
  ctx.jobs.register(
    TICK_QUEUE,
    async (_payload, tx, job) => {
      const at = ctx.runtime.now();
      const rows = (
        await tx.query<SettingRow & { workspace_id: string }>(`SELECT workspace_id, ${SETTING_COLUMNS} FROM app.agent_update_settings WHERE enabled ORDER BY workspace_id, agent`)
      ).rows;
      let queued = 0;
      for (const row of rows) {
        if (!UPDATE_AGENTS.includes(row.agent)) continue;
        const slot = dueSlot(at, { enabled: row.enabled, weekdays: row.weekdays, hour: row.hour, baselineAt: row.baseline_at });
        if (!slot) continue;
        const made = await tx.query(
          `INSERT INTO app.agent_update_runs (workspace_id, agent, trigger, check_only, slot_at) VALUES ($1::uuid, $2, 'scheduled', false, $3)
           ON CONFLICT DO NOTHING RETURNING id`,
          [row.workspace_id, row.agent, slot],
        );
        queued += made.rows.length;
      }
      const stale = await tx.query<{ id: string; workspace_id: string; agent: string; trigger: 'scheduled' | 'manual'; check_only: boolean; state: string; from_version: string | null; to_version: string | null }>(
        `UPDATE app.agent_update_runs
            SET state = 'done', finished_at = $1,
                result = CASE WHEN state = 'queued' THEN 'held' ELSE 'failed' END,
                message = CASE WHEN state = 'queued' THEN 'No updater picked this run up, so nothing changed.' ELSE 'The updater started this run and did not report back, so it is treated as failed.' END
          WHERE (state = 'queued' AND queued_at < $1::timestamptz - make_interval(secs => $2))
             OR (state = 'running' AND coalesce(started_at, queued_at) < $1::timestamptz - make_interval(secs => $3))
        RETURNING id, workspace_id, agent, trigger, check_only, state, from_version, to_version`,
        [at, QUEUED_LIMIT_MS / 1000, RUNNING_LIMIT_MS / 1000],
      );
      for (const r of stale.rows) {
        await ctx.audit.emit(tx, {
          type: 'agent_updates.run.finished',
          workspaceId: r.workspace_id,
          runId: r.id,
          agent: r.agent as (typeof UPDATE_AGENTS)[number],
          trigger: r.trigger,
          checkOnly: r.check_only,
          result: 'failed',
          fromVersion: r.from_version,
          toVersion: r.to_version,
          finishedAt: at.toISOString(),
        });
      }
      await tx.query(`DELETE FROM app.agent_update_runs WHERE state = 'done' AND finished_at < $1::timestamptz - make_interval(days => $2)`, [at, KEEP_DAYS]);
      if (queued > 0) job.log.info(`agent-updates: ${queued} scheduled run(s) queued`);
    },
    { cron: '*/5 * * * *', maxAttempts: 1, concurrency: 1 },
  );
}
