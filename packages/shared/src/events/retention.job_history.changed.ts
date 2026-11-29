import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, WorkspaceId } from '../ids.ts';

/**
 * A workspace admin changed how long finished timer jobs are kept (PLAN P39-03). A shorter time deletes data, so the change is an audited act:
 * who, when, from what to what.
 */
export const RetentionJobHistoryChangedEvent = z.object({
  type: z.literal('retention.job_history.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  changedBy: ActorId,
  keepDays: z.object({ from: z.number().int().positive(), to: z.number().int().positive() }),
  changedAt: IsoDateTime,
});
export type RetentionJobHistoryChangedEvent = z.infer<typeof RetentionJobHistoryChangedEvent>;
