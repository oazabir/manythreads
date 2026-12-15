import { randomUUID } from 'node:crypto';
import type { PluginContext, PluginTx } from '@manythreads/sdk';
import {
  JOB_HISTORY_DAYS,
  MAINTENANCE_DAYS,
  MAINTENANCE_TASKS,
  IsoDateTime,
  MaintenanceReport,
  MaintenanceRunSummary,
  MaintenanceTaskId,
  MaintenanceTaskResult,
  MaintenanceTrigger,
} from '@manythreads/shared';
import { z } from 'zod';
import { maintenanceBatch, maintenanceOn } from './config.ts';
import { chosenOf, dueInputOf, SETTINGS_COLUMNS, type SettingsRow } from './rows.ts';
import { dueSlot } from './schedule.ts';
import { jobsBatch, linksBatch, outboxBatch, statisticsBatch, type Batch } from './tasks.ts';

// One weekly run is a chain of `maintenance.step` jobs: each step does one batch of one task in one transaction and enqueues the next with the state it
// reached. The state carries progress only. What a step deletes and how far back is read from the workspace's settings at that step, never from the
// payload (`app.enqueue_job` is callable by the request role, so a payload is whatever a caller wrote).

export const TICK_QUEUE = 'maintenance.tick';
export const STEP_QUEUE = 'maintenance.step';
const DAY_MS = 24 * 60 * 60_000;

export const StepState = z.object({
  workspaceId: z.uuid(),
  runId: z.uuid(),
  dryRun: z.boolean(),
  trigger: MaintenanceTrigger,
  startedAt: IsoDateTime,
  /** The task being run; absent before the first step. */
  at: MaintenanceTaskId.optional(),
  /** What `at` has removed so far. */
  removed: z.number().int().nonnegative().default(0),
  /** The tasks already finished, in order. */
  done: z.array(MaintenanceTaskResult).default([]),
  report: MaintenanceReport.nullable().default(null),
  step: z.number().int().nonnegative().default(0),
});
export type StepState = z.infer<typeof StepState>;

/** The state a run starts from. */
export const firstState = (workspaceId: string, dryRun: boolean, trigger: 'weekly' | 'manual', now: Date): Record<string, unknown> => ({
  workspaceId,
  runId: randomUUID(),
  dryRun,
  trigger,
  startedAt: now.toISOString(),
});

async function loadRow(tx: PluginTx, workspaceId: string): Promise<SettingsRow | undefined> {
  return (await tx.query<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM app.maintenance_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];
}

/**
 * Jobs and the outbox belong to the whole installation: the longest time any workspace asks for is the one kept. The days for jobs are not a maintenance
 * setting: they are the one "days to keep" of Settings → Job history (`app.job_history_settings`, P56-01), so the hourly cleanup and this weekly task never disagree.
 */
async function installationDays(tx: PluginTx): Promise<{ outbox: number; jobs: number }> {
  const row = (
    await tx.query<{ outbox: number | null; jobs: number | null }>(
      `SELECT max(coalesce(s.outbox_days, $1))::int AS outbox, max(coalesce(h.keep_days, $2))::int AS jobs
         FROM app.workspaces w
         LEFT JOIN app.maintenance_settings s ON s.workspace_id = w.id
         LEFT JOIN app.job_history_settings h ON h.workspace_id = w.id`,
      [MAINTENANCE_DAYS.outbox.default, JOB_HISTORY_DAYS.default],
    )
  ).rows[0];
  return { outbox: row?.outbox ?? MAINTENANCE_DAYS.outbox.default, jobs: row?.jobs ?? JOB_HISTORY_DAYS.default };
}

export function registerRun(ctx: PluginContext): void {
  // The weekly timer: every 15 minutes, start the run of each workspace whose slot has come. Slots are judged by the settings, so a missed one is caught up once.
  ctx.jobs.register(
    TICK_QUEUE,
    async (_payload, tx, job) => {
      if (!maintenanceOn()) return;
      const now = ctx.runtime.now();
      await tx.query('INSERT INTO app.maintenance_settings (workspace_id) SELECT id FROM app.workspaces ON CONFLICT (workspace_id) DO NOTHING');
      const rows = (await tx.query<SettingsRow & { workspace_id: string }>(`SELECT workspace_id, ${SETTINGS_COLUMNS} FROM app.maintenance_settings ORDER BY workspace_id`)).rows;
      let started = 0;
      for (const row of rows) {
        const slot = dueSlot(now, dueInputOf(row, now));
        if (!slot) continue;
        await ctx.jobs.enqueue(tx, STEP_QUEUE, firstState(row.workspace_id, false, 'weekly', now), { dedupeKey: `week:${row.workspace_id}:${slot.toISOString()}` });
        started += 1;
      }
      if (started > 0) job.log.info(`maintenance: ${started} weekly run(s) started`);
    },
    { cron: '*/15 * * * *', maxAttempts: 1, concurrency: 1 },
  );

  ctx.jobs.register(STEP_QUEUE, async (payload, tx, job) => {
    const parsed = StepState.safeParse(payload);
    if (!parsed.success) {
      job.log.warn('maintenance: a step with a payload it cannot read was dropped');
      return;
    }
    const state = parsed.data;
    if (!maintenanceOn()) return;
    const now = ctx.runtime.now();
    // A forged workspace id would only name a workspace that is not there.
    if (!(await tx.query('SELECT 1 FROM app.workspaces WHERE id = $1::uuid', [state.workspaceId])).rows[0]) return;
    await tx.query('INSERT INTO app.maintenance_settings (workspace_id) VALUES ($1::uuid) ON CONFLICT (workspace_id) DO NOTHING', [state.workspaceId]);
    const chosen = chosenOf(await loadRow(tx, state.workspaceId));
    const enabled = MAINTENANCE_TASKS.filter((t) => !chosen.disabled.has(t));

    const at = state.at ?? enabled[0];
    if (state.at === undefined && !state.dryRun) {
      await tx.query('UPDATE app.maintenance_settings SET running_run_id = $2::uuid, running_since = $3 WHERE workspace_id = $1::uuid', [state.workspaceId, state.runId, now]);
    } else if (!state.dryRun) {
      await tx.query('UPDATE app.maintenance_settings SET running_since = $2 WHERE workspace_id = $1::uuid AND running_run_id = $3::uuid', [state.workspaceId, now, state.runId]);
    }

    let removed = state.removed;
    let report = state.report;
    // A task an admin switched off while the run was under way is left where it is.
    if (at !== undefined && enabled.includes(at)) {
      const days = await installationDays(tx);
      const limit = maintenanceBatch();
      let batch: Batch;
      if (at === 'outbox') batch = await outboxBatch(tx, new Date(now.getTime() - days.outbox * DAY_MS), limit, state.dryRun);
      else if (at === 'jobs') batch = await jobsBatch(tx, new Date(now.getTime() - days.jobs * DAY_MS), limit, state.dryRun);
      else if (at === 'links') batch = await linksBatch(tx, now, limit, state.dryRun);
      else {
        const stats = await statisticsBatch(tx, state.dryRun);
        batch = stats.batch;
        report = stats.report;
      }
      removed += batch.count;
      if (batch.more) {
        await ctx.jobs.enqueue(tx, STEP_QUEUE, { ...state, at, removed, report, step: state.step + 1 }, { dedupeKey: `step:${state.runId}:${state.step + 1}` });
        return;
      }
    }

    const done = at === undefined ? state.done : [...state.done, { id: at, count: removed }];
    const next = at === undefined ? undefined : enabled.find((t) => MAINTENANCE_TASKS.indexOf(t) > MAINTENANCE_TASKS.indexOf(at!));
    if (next !== undefined) {
      await ctx.jobs.enqueue(tx, STEP_QUEUE, { ...state, at: next, removed: 0, done, report, step: state.step + 1 }, { dedupeKey: `step:${state.runId}:${state.step + 1}` });
      return;
    }

    const summary = MaintenanceRunSummary.parse({
      runId: state.runId,
      dryRun: state.dryRun,
      trigger: state.trigger,
      startedAt: state.startedAt,
      finishedAt: now.toISOString(),
      tasks: done,
      report,
    });
    // A preview never replaces what the last real run did: each has its own column.
    const column = summary.dryRun ? 'last_preview' : 'last_run';
    await tx.query(
      `UPDATE app.maintenance_settings SET ${column} = $2::jsonb${summary.dryRun ? '' : ', running_run_id = NULL, running_since = NULL'} WHERE workspace_id = $1::uuid`,
      [state.workspaceId, JSON.stringify(summary)],
    );
    await ctx.audit.emit(tx, {
      type: 'maintenance.run.completed',
      workspaceId: state.workspaceId,
      runId: summary.runId,
      dryRun: summary.dryRun,
      trigger: summary.trigger,
      tasks: summary.tasks,
      durationMs: Math.max(0, now.getTime() - new Date(summary.startedAt).getTime()),
    });
    job.log.info(`maintenance: workspace ${state.workspaceId} ${summary.dryRun ? 'preview' : 'run'} finished: ${summary.tasks.map((t) => `${t.id} ${t.count}`).join(', ') || 'no task was on'}`);
  });
}
