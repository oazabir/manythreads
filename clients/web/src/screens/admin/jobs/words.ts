import { JOB_HISTORY_DAYS, type JobHistoryCleanup } from '@manythreads/shared';

/** What is wrong with the number typed, or null when the server would take it. */
export function daysError(typed: string): string | null {
  const n = Number(typed);
  return typed.trim() !== '' && Number.isInteger(n) && n >= JOB_HISTORY_DAYS.min && n <= JOB_HISTORY_DAYS.max
    ? null
    : `Enter a whole number from ${JOB_HISTORY_DAYS.min} to ${JOB_HISTORY_DAYS.max}.`;
}

const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

export function lastCleanupText(last: JobHistoryCleanup | null): string {
  if (!last) return 'No cleanup has run yet.';
  return `Last cleanup ${new Date(last.finishedAt).toLocaleString()}: removed ${count(last.removed, 'finished job')} older than ${count(last.keepDays, 'day')}.`;
}
