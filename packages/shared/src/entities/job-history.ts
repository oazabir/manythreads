import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';

// Job history (PLAN P39-03): how long the platform keeps its finished timer jobs, and what the last cleanup removed. A timer job is one run of
// the platform's own repeating work. Jobs of other kinds (a bot's run, a message to send) and jobs that failed are never removed by this.

/** Days a finished timer job is kept. The API refuses a value outside these, and the table's CHECK states the same bounds. */
export const JOB_HISTORY_DAYS = { min: 1, default: 7, max: 365 } as const;

/** What the newest cleanup did. */
export const JobHistoryCleanup = z.object({
  finishedAt: IsoDateTime,
  /** Finished timer jobs it removed. */
  removed: z.number().int().nonnegative(),
  /** The number of days it kept. */
  keepDays: z.number().int().positive(),
});
export type JobHistoryCleanup = z.infer<typeof JobHistoryCleanup>;

export const JobHistorySettings = z.object({
  keepDays: z.number().int().min(JOB_HISTORY_DAYS.min).max(JOB_HISTORY_DAYS.max),
  /** False when the deployment switched retention off (`MANYTHREADS_RETENTION=off`): nothing is removed then. */
  cleanupOn: z.boolean(),
  /** Null before the first cleanup. */
  lastCleanup: JobHistoryCleanup.nullable(),
  /** When an admin last changed the number of days; null for a workspace that never did. */
  updatedAt: IsoDateTime.nullable(),
});
export type JobHistorySettings = z.infer<typeof JobHistorySettings>;
