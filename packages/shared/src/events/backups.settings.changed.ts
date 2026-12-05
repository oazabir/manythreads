import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, WorkspaceId } from '../ids.ts';

/**
 * A workspace admin changed how the install is backed up (PLAN P45-01): the schedule, how many are kept, the destination, or the bucket's details. Who, when, which setting,
 * from what to what. A secret key is never in it: only that it was changed.
 */
export const BackupsSettingsChangedEvent = z.object({
  type: z.literal('backups.settings.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  changedBy: ActorId,
  changes: z.array(z.object({ setting: z.string().max(40), from: z.string().max(80), to: z.string().max(80) })).min(1).max(16),
  changedAt: IsoDateTime,
});
export type BackupsSettingsChangedEvent = z.infer<typeof BackupsSettingsChangedEvent>;
