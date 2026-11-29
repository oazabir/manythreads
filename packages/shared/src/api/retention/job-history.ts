import { z } from 'zod';
import { JOB_HISTORY_DAYS, JobHistorySettings } from '../../entities/job-history.ts';
import type { ApiRoute } from '../client/route.ts';

// Settings → Jobs (PLAN P39-03). Workspace owners and admins only.

/** A value outside the bounds is refused, never clamped. */
export const SetJobHistorySettingsRequest = z.strictObject({
  keepDays: z.number().int().min(JOB_HISTORY_DAYS.min).max(JOB_HISTORY_DAYS.max),
});
export type SetJobHistorySettingsRequest = z.infer<typeof SetJobHistorySettingsRequest>;

export const JobHistorySettingsResponse = z.object({ settings: JobHistorySettings });
export type JobHistorySettingsResponse = z.infer<typeof JobHistorySettingsResponse>;

export const getJobHistorySettingsRoute = { method: 'GET', path: '/api/workspace/job-history' } as const satisfies ApiRoute;
export const setJobHistorySettingsRoute = { method: 'PUT', path: '/api/workspace/job-history' } as const satisfies ApiRoute;
