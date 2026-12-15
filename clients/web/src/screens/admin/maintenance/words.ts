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
import { ago, formatStamp } from '../../../components/when';

// The words of Settings → Maintenance (P43-01), kept apart from the page so they are tested on their own. Plain language: a person who has never
// heard of an outbox or a vacuum reads what each task does and what it never touches.

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const HOURS = Array.from({ length: 24 }, (_, h) => h);
export const hourText = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

export interface TaskWords {
  title: string;
  text: string;
  /** The label of the days box, for the task that keeps what is recent (the jobs task has none: it uses the Job history page's number). */
  daysLabel?: string;
}

export const TASKS: Record<MaintenanceTaskId, TaskWords> = {
  outbox: {
    title: 'Delivery receipts for internal events',
    text: 'When something happens (a message is posted, a file is saved) the platform keeps a receipt that every part that listens has been told. A receipt is only needed for a few days. This removes receipts older than the days below. You lose nothing you can see: the audit trail itself is never touched.',
    daysLabel: 'Days to keep',
  },
  jobs: {
    title: 'Finished and failed jobs',
    text: 'Removes background jobs that finished or failed, once they are older than the days set on Job history. A failed job shows on System health until it is removed, so look at those first.',
  },
  links: {
    title: 'Used sign-in links',
    text: 'Removes password-reset and email-confirmation links that were used, or ran out, more than 7 days ago (a fixed time, so there is no number to set). A link that still works is never removed.',
  },
  statistics: {
    title: 'Database statistics',
    text: 'Refreshes what the database knows about its busiest tables, so it keeps choosing quick ways to answer, and writes the table health report below. Nothing is removed.',
  },
};

/** What is wrong with the days typed for a task, or null when the server would take it. */
export function daysError(task: MaintenanceDaysTask, typed: string): string | null {
  const { min, max } = MAINTENANCE_DAYS[task];
  const n = Number(typed);
  return typed.trim() !== '' && Number.isInteger(n) && n >= min && n <= max ? null : `Enter a whole number from ${min} to ${max}.`;
}

export const timeText = (weekday: number, hour: number): string => `${WEEKDAYS[weekday] ?? 'Sunday'} at ${hourText(hour)} UTC`;

/** When the next weekly run is, in UTC. */
export function nextRunText(settings: MaintenanceSettings, now: Date = new Date()): string {
  if (!settings.deploymentOn) return 'Switched off for this installation, so nothing runs.';
  if (!settings.enabled || settings.nextRunAt === null) return 'Not scheduled: weekly maintenance is off.';
  if (settings.running) return 'Running now.';
  if (new Date(settings.nextRunAt).getTime() <= now.getTime()) return 'Due now: it starts within a quarter of an hour.';
  const day = WEEKDAYS[new Date(settings.nextRunAt).getUTCDay()];
  return `Next run: ${day}, ${formatStamp(settings.nextRunAt)}.`;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

const NOUNS: Record<Exclude<MaintenanceTaskId, 'statistics'>, [string, string]> = {
  outbox: ['delivery receipt', 'delivery receipts'],
  jobs: ['old job', 'old jobs'],
  links: ['used link', 'used links'],
};

/** What one task did, or would have done: "1,200 delivery receipts removed" / "would remove 1,200 delivery receipts"; `null` when the task was off. */
export function taskResultText(summary: MaintenanceRunSummary | null, id: MaintenanceTaskId): string | null {
  const task = summary?.tasks.find((t) => t.id === id);
  if (!summary || !task) return null;
  if (id === 'statistics') return `${summary.dryRun ? 'would refresh' : 'refreshed'} ${count(task.count, 'table')}`;
  return `${summary.dryRun ? 'would remove' : 'removed'} ${count(task.count, NOUNS[id][0], NOUNS[id][1])}`;
}

/** "Weekly run" / "Run now" / "Preview", then the stamp and "ago": the head of a result column. */
export function summaryHead(summary: MaintenanceRunSummary | null, kind: 'run' | 'preview', now: number = Date.now()): string {
  if (!summary) return kind === 'run' ? 'No weekly run yet.' : 'No preview yet.';
  const who = summary.trigger === 'weekly' ? 'Weekly run' : kind === 'preview' ? 'Preview' : 'Run now';
  return `${who}, ${formatStamp(summary.finishedAt)} (${ago(summary.finishedAt, now)})`;
}

/** A preview made before the last real run counted rows that run has since removed: it is out of date. */
export const previewIsStale = (preview: MaintenanceRunSummary | null, run: MaintenanceRunSummary | null): boolean =>
  !!preview && !!run && run.finishedAt > preview.finishedAt;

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

/**
 * Why the day boxes of "Logs and memory notes" are locked, or null when removing is on. `code` marks the words the page draws as code (the variable an operator sets).
 * Changing these days now would change nothing but a count, so the boxes stay locked until an operator turns removing on.
 */
export function retentionModeText(mode: RetentionSettings['mode']): string | null {
  if (mode === 'on') return null;
  if (mode === 'off') return 'Clean-up of old logs is switched off for this installation, so nothing is counted or removed and these days cannot be changed.';
  return 'This installation only counts what a clean-up would remove; it deletes nothing, so changing these days would do nothing yet. An operator turns removing on by setting `MANYTHREADS_RETENTION=on` on the server. Until then you can press Preview to see the counts.';
}

/** The parts of a sentence, with `text` between backticks marked as code. */
export function codeParts(text: string): Array<{ text: string; code: boolean }> {
  return text.split('`').map((part, i) => ({ text: part, code: i % 2 === 1 })).filter((p) => p.text !== '');
}

export function sweepHead(summary: RetentionSweepSummary | null, kind: 'sweep' | 'preview', now: number = Date.now()): string {
  if (!summary) return kind === 'sweep' ? 'No clean-up has removed anything yet.' : 'No preview yet.';
  return `${summary.dryRun ? 'Preview' : 'Clean-up'}, ${formatStamp(summary.finishedAt)} (${ago(summary.finishedAt, now)})`;
}

export function sweepCounts(summary: RetentionSweepSummary): { runs: string; memory: string } {
  const c = summary.counts;
  const verb = summary.dryRun ? 'would remove' : 'removed';
  return { runs: `${verb} ${count(c.runs, 'run log')}`, memory: `${verb} ${count(c.memoryLogLines, 'memory note')}` };
}
