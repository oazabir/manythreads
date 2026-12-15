import { JOB_HISTORY_DAYS, type JobHistoryCleanup, type JobsTableSize } from '@manythreads/shared';
import { ago, formatStamp } from '../../../components/when';

/** What is wrong with the number typed, or null when the server would take it. */
export function daysError(typed: string): string | null {
  const n = Number(typed);
  return typed.trim() !== '' && Number.isInteger(n) && n >= JOB_HISTORY_DAYS.min && n <= JOB_HISTORY_DAYS.max
    ? null
    : `Enter a whole number from ${JOB_HISTORY_DAYS.min} to ${JOB_HISTORY_DAYS.max}.`;
}

const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** "Last cleanup 15 Dec 2026, 13:23 UTC (2 hours ago): removed 1,831 finished jobs older than 7 days." */
export function lastCleanupText(last: JobHistoryCleanup | null, now: number = Date.now()): string {
  if (!last) return 'No cleanup has run yet.';
  return `Last cleanup ${formatStamp(last.finishedAt)} (${ago(last.finishedAt, now)}): removed ${count(last.removed, 'finished job')} older than ${count(last.keepDays, 'day')}.`;
}

/** The size of the jobs table, as the database reports it. */
export function jobsTableText(size: JobsTableSize | null): string | null {
  if (!size) return null;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = size.bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  const bytes = `${i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`;
  return `The jobs table holds about ${count(size.rows, 'row')} right now (the database’s own estimate) and takes ${bytes} of disk. This number is what shrinks it. The Maintenance report counts the same way but shows the figure from when it was made.`;
}

/** A failed job goes with the finished ones, so a short time can remove a failure before anyone looked at it. */
export const SHORT_KEEP_DAYS = 7;
export const shortKeepWarning = (typed: string): string | null => {
  const n = Number(typed);
  return daysError(typed) === null && n < SHORT_KEEP_DAYS
    ? `Failed jobs are removed after this many days too. With fewer than ${SHORT_KEEP_DAYS}, a failure can be gone before anyone looks at it.`
    : null;
};
