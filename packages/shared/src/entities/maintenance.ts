import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';

// Weekly maintenance (PLAN P43-01; docs/plugins/maintenance.md): once a week, at a time a workspace admin chooses, the platform removes the bookkeeping
// nothing reads again and keeps the database's own statistics fresh. It never touches the audit trail, a person's content, or what the retention
// sweep and the job history cleanup already look after.

/**
 * The weekly tasks, in the order they run.
 * - `outbox`: delivered outbox rows and the "already handled" marks of consumers, older than the days chosen.
 * - `jobs`: finished and failed background jobs older than the days chosen on the Job history page (the one "days to keep" for jobs; the hourly job history cleanup removes finished timer jobs under the same number).
 * - `links`: sign-in and password-reset links already used, or expired a week ago.
 * - `statistics`: refreshes the database's statistics for tables that changed a lot, and writes the table health report.
 */
export const MAINTENANCE_TASKS = ['outbox', 'jobs', 'links', 'statistics'] as const;
export const MaintenanceTaskId = z.enum(MAINTENANCE_TASKS);
export type MaintenanceTaskId = z.infer<typeof MaintenanceTaskId>;

/** The two tasks that keep what is recent and so take a number of days. The API refuses a value outside these, and the table's CHECKs state the same bounds. */
export const MAINTENANCE_DAYS = {
  outbox: { min: 7, default: 14, max: 365 },
  jobs: { min: 7, default: 30, max: 365 },
} as const;
export const MaintenanceDaysTask = z.enum(['outbox', 'jobs']);
export type MaintenanceDaysTask = z.infer<typeof MaintenanceDaysTask>;

/** Sunday 03:00 UTC: the quietest hour of the week for most teams. `weekday` counts from Sunday = 0, in UTC, like the platform's other timers. */
export const MAINTENANCE_SCHEDULE_DEFAULT = { weekday: 0, hour: 3 } as const;

export const MaintenanceWeekday = z.number().int().min(0).max(6);
export const MaintenanceHour = z.number().int().min(0).max(23);

export const MaintenanceTaskSetting = z.object({
  id: MaintenanceTaskId,
  enabled: z.boolean(),
  /** Days kept, for `outbox` and `jobs`; null for the tasks that have no such number. For `jobs` it is the number set on the Job history page, read-only here. */
  days: z.number().int().positive().nullable(),
});
export type MaintenanceTaskSetting = z.infer<typeof MaintenanceTaskSetting>;

/** What one task did: rows removed (in a preview, rows that would be); for `statistics`, tables refreshed (in a preview, tables that would be). */
export const MaintenanceTaskResult = z.object({ id: MaintenanceTaskId, count: z.number().int().nonnegative() });
export type MaintenanceTaskResult = z.infer<typeof MaintenanceTaskResult>;

export const MaintenanceTable = z.object({
  name: z.string().max(80),
  bytes: z.number().int().nonnegative(),
  liveRows: z.number().int().nonnegative(),
  deadRows: z.number().int().nonnegative(),
});
export type MaintenanceTable = z.infer<typeof MaintenanceTable>;

/** The table health report the `statistics` task writes: how big the database is, the biggest tables, and tables the database's own cleaner is behind on. */
export const MaintenanceReport = z.object({
  databaseBytes: z.number().int().nonnegative(),
  tablesChecked: z.number().int().nonnegative(),
  largest: z.array(MaintenanceTable).max(5),
  /** Tables where dead rows are a fifth or more of the rows and at least 10,000: the automatic cleaner has not caught up. */
  behind: z.array(MaintenanceTable).max(10),
});
export type MaintenanceReport = z.infer<typeof MaintenanceReport>;

export const MaintenanceTrigger = z.enum(['weekly', 'manual']);
export type MaintenanceTrigger = z.infer<typeof MaintenanceTrigger>;

/** What one run did. A preview (`dryRun`) counts and changes nothing. */
export const MaintenanceRunSummary = z.object({
  runId: z.uuid(),
  dryRun: z.boolean(),
  trigger: MaintenanceTrigger,
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime,
  tasks: z.array(MaintenanceTaskResult),
  /** Null when the statistics task was off. */
  report: MaintenanceReport.nullable(),
});
export type MaintenanceRunSummary = z.infer<typeof MaintenanceRunSummary>;

export const MaintenanceSettings = z.object({
  enabled: z.boolean(),
  /** UTC. */
  weekday: MaintenanceWeekday,
  hour: MaintenanceHour,
  tasks: z.array(MaintenanceTaskSetting),
  /** False when the deployment switched maintenance off (`MANYTHREADS_MAINTENANCE=off`): nothing runs then, not even a preview. */
  deploymentOn: z.boolean(),
  /** The next weekly run; null when it is switched off here or by the deployment. */
  nextRunAt: IsoDateTime.nullable(),
  /** A run has started and not yet finished. */
  running: z.boolean(),
  /** The newest run that changed things (weekly or "run now"); null before the first. A preview never replaces it. */
  lastRun: MaintenanceRunSummary.nullable(),
  lastPreview: MaintenanceRunSummary.nullable(),
  /** When an admin last changed a setting; null for a workspace that never did. */
  updatedAt: IsoDateTime.nullable(),
});
export type MaintenanceSettings = z.infer<typeof MaintenanceSettings>;
