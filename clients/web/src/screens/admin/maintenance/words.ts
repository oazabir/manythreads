import {
  MAINTENANCE_DAYS,
  type MaintenanceDaysTask,
  type MaintenanceRunSummary,
  type MaintenanceSettings,
  type MaintenanceTaskId,
  type RetentionSettings,
  type RetentionSweepSummary,
} from '@manythreads/shared';
import { RETENTION_MEMORY_LOG_DAYS, RETENTION_RUN_LOG_DAYS } from '@manythreads/shared';

// The words of Settings → Maintenance (P43-01), kept apart from the page so they are tested on their own. Plain language: a person who has never
// heard of an outbox or a vacuum reads what each task does and what it never touches.

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const HOURS = Array.from({ length: 24 }, (_, h) => h);
export const hourText = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

export interface TaskWords {
  title: string;
  text: string;
  /** The label of the days box, for the two tasks that keep what is recent. */
  daysLabel?: string;
}

export const TASKS: Record<MaintenanceTaskId, TaskWords> = {
  outbox: {
    title: 'Delivered events',
    text: 'Removes the note that an event reached each part of the platform that listens for it, once the event is older than the days below. The audit trail itself is never touched.',
    daysLabel: 'Days to keep',
  },
  jobs: {
    title: 'Finished and failed jobs',
    text: 'Removes background jobs that finished or gave up more than this many days ago. A failed job shows on System health until it is removed, so look at those first.',
    daysLabel: 'Days to keep',
  },
  links: {
    title: 'Used sign-in links',
    text: 'Removes password-reset and email-confirmation links that were used, or ran out, more than a week ago. A link that still works is never removed.',
  },
  statistics: {
    title: 'Database statistics',
    text: 'Refreshes what the database knows about its busiest tables so it keeps choosing quick ways to answer, and writes the table health report below. Nothing is removed.',
  },
};

/** What is wrong with the days typed for a task, or null when the server would take it. */
export function daysError(task: MaintenanceDaysTask, typed: string): string | null {
  const { min, max } = MAINTENANCE_DAYS[task];
  const n = Number(typed);
  return typed.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? null : `Enter a whole number from ${min} to ${max}.`;
}

export const timeText = (weekday: number, hour: number): string => `${WEEKDAYS[weekday] ?? 'Sunday'} at ${hourText(hour)} UTC`;

const stamp = (iso: string, zone?: 'UTC'): string =>
  new Date(iso).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) });

/** When the next weekly run is, in UTC and in the reader's own time. */
export function nextRunText(settings: MaintenanceSettings, now: Date = new Date()): string {
  if (!settings.deploymentOn) return 'Switched off for this installation, so nothing runs.';
  if (!settings.enabled || settings.nextRunAt === null) return 'Not scheduled: weekly maintenance is off.';
  if (settings.running) return 'Running now.';
  if (new Date(settings.nextRunAt).getTime() <= now.getTime()) return 'Due now: it starts within a quarter of an hour.';
  return `Next run: ${stamp(settings.nextRunAt, 'UTC')} UTC (${stamp(settings.nextRunAt)} your time).`;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const NOUNS: Record<Exclude<MaintenanceTaskId, 'statistics'>, [string, string]> = {
  outbox: ['delivered event note', 'delivered event notes'],
  jobs: ['old job', 'old jobs'],
  links: ['used link', 'used links'],
};

/** One line for what a run did, or would have done. */
export function summaryText(summary: MaintenanceRunSummary | null, kind: 'run' | 'preview'): string {
  if (!summary) return kind === 'run' ? 'No weekly run yet.' : 'No preview yet.';
  const when = new Date(summary.finishedAt).toLocaleString();
  const parts: string[] = [];
  for (const task of summary.tasks) {
    if (task.id === 'statistics') parts.push(`${summary.dryRun ? 'would refresh' : 'refreshed'} the statistics of ${count(task.count, 'table')}`);
    else parts.push(`${summary.dryRun ? 'would remove' : 'removed'} ${count(task.count, NOUNS[task.id][0], NOUNS[task.id][1])}`);
  }
  const what = parts.length > 0 ? parts.join('; ') : 'no task was on';
  const who = summary.trigger === 'weekly' ? 'Weekly run' : kind === 'preview' ? 'Preview' : 'Run now';
  return `${who}, ${when}: ${what}.`;
}

export function sizeText(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`;
}

// ---- logs and memory notes (the retention windows) --------------------------------------------------------------------------------------------

export function windowError(kind: 'run' | 'memory', typed: string): string | null {
  const { min, max } = kind === 'run' ? RETENTION_RUN_LOG_DAYS : RETENTION_MEMORY_LOG_DAYS;
  const n = Number(typed);
  return typed.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? null : `Enter a whole number from ${min} to ${max}.`;
}

export function retentionModeText(mode: RetentionSettings['mode']): string | null {
  if (mode === 'on') return null;
  if (mode === 'off') return 'Clean-up of old logs is switched off for this installation, so nothing is counted or removed.';
  return 'This installation only counts what the windows would remove. An operator turns removing on with MANYTHREADS_RETENTION=on.';
}

export function sweepText(summary: RetentionSweepSummary | null, kind: 'sweep' | 'preview'): string {
  if (!summary) return kind === 'sweep' ? 'No clean-up has removed anything yet.' : 'No preview yet.';
  const c = summary.counts;
  const when = new Date(summary.finishedAt).toLocaleString();
  const verb = summary.dryRun ? 'would remove' : 'removed';
  return `${summary.dryRun ? 'Preview' : 'Clean-up'}, ${when}: ${verb} ${count(c.runs, 'run log')} and ${count(c.memoryLogLines, 'memory note')}.`;
}
