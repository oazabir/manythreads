import {
  JOB_HISTORY_DAYS,
  MAINTENANCE_DAYS,
  MAINTENANCE_SCHEDULE_DEFAULT,
  MAINTENANCE_TASKS,
  MaintenanceRunSummary,
  MaintenanceSettings,
  type MaintenanceTaskId,
} from '@manythreads/shared';
import { dueSlot, nextSlot, type DueInput } from './schedule.ts';

// The one mapper of `app.maintenance_settings`: a row (or none: nobody changed anything and the weekly timer has not seen the workspace yet) becomes
// the shared `MaintenanceSettings`. Nothing else turns this table's columns into a value.

export interface SettingsRow extends Record<string, unknown> {
  enabled: boolean;
  weekday: number;
  hour: number;
  disabled_tasks: string[];
  outbox_days: number;
  jobs_days: number;
  baseline_at: Date;
  last_run: unknown;
  last_preview: unknown;
  running_run_id: string | null;
  running_since: Date | null;
  updated_at: Date | null;
}

export const SETTINGS_COLUMNS =
  'enabled, weekday, hour, disabled_tasks, outbox_days, jobs_days, baseline_at, last_run, last_preview, running_run_id, running_since, updated_at';

/** A run whose last step is older than this is taken to have died (a crash, a job that gave up): it no longer blocks the next one. */
export const STALE_RUN_MS = 2 * 60 * 60_000;

const summaryOf = (value: unknown): MaintenanceRunSummary | null => {
  if (value === null || value === undefined) return null;
  const parsed = MaintenanceRunSummary.safeParse(value);
  return parsed.success ? parsed.data : null;
};

export const isRunning = (row: Pick<SettingsRow, 'running_run_id' | 'running_since'> | undefined, now: Date): boolean =>
  !!row?.running_run_id && !!row.running_since && now.getTime() - row.running_since.getTime() < STALE_RUN_MS;

export interface Chosen {
  enabled: boolean;
  weekday: number;
  hour: number;
  disabled: ReadonlySet<MaintenanceTaskId>;
  outboxDays: number;
  jobsDays: number;
}

/** What the workspace chose, with the defaults for what it never changed. */
export function chosenOf(row: SettingsRow | undefined): Chosen {
  return {
    enabled: row?.enabled ?? true,
    weekday: row?.weekday ?? MAINTENANCE_SCHEDULE_DEFAULT.weekday,
    hour: row?.hour ?? MAINTENANCE_SCHEDULE_DEFAULT.hour,
    disabled: new Set((row?.disabled_tasks ?? []).filter((t): t is MaintenanceTaskId => (MAINTENANCE_TASKS as readonly string[]).includes(t))),
    outboxDays: row?.outbox_days ?? MAINTENANCE_DAYS.outbox.default,
    jobsDays: row?.jobs_days ?? MAINTENANCE_DAYS.jobs.default,
  };
}

export const dueInputOf = (row: SettingsRow | undefined, now: Date): DueInput => {
  const chosen = chosenOf(row);
  return {
    enabled: chosen.enabled,
    weekday: chosen.weekday,
    hour: chosen.hour,
    baselineAt: row?.baseline_at ?? now,
    lastRunStartedAt: summaryOf(row?.last_run) ? new Date(summaryOf(row?.last_run)!.startedAt) : null,
    running: isRunning(row, now),
  };
};

/** `jobsKeepDays` is the workspace's one "days to keep" for jobs (Settings → Job history); the weekly jobs task uses that number and has none of its own. */
export function toSettings(row: SettingsRow | undefined, now: Date, deploymentOn: boolean, jobsKeepDays: number = JOB_HISTORY_DAYS.default): MaintenanceSettings {
  const chosen = chosenOf(row);
  const due = dueInputOf(row, now);
  return MaintenanceSettings.parse({
    enabled: chosen.enabled,
    weekday: chosen.weekday,
    hour: chosen.hour,
    tasks: MAINTENANCE_TASKS.map((id) => ({
      id,
      enabled: !chosen.disabled.has(id),
      days: id === 'outbox' ? chosen.outboxDays : id === 'jobs' ? jobsKeepDays : null,
    })),
    deploymentOn,
    nextRunAt: chosen.enabled && deploymentOn ? nextSlot(now, due).toISOString() : null,
    running: due.running,
    lastRun: summaryOf(row?.last_run),
    lastPreview: summaryOf(row?.last_preview),
    updatedAt: row?.updated_at?.toISOString() ?? null,
  });
}

export { dueSlot };
