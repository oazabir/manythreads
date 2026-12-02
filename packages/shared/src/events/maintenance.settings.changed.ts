import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, WorkspaceId } from '../ids.ts';

/**
 * A workspace admin changed the weekly maintenance (PLAN P43-01): switched it on or off, moved its time, turned a task on or off or changed the days a
 * task keeps. A shorter time deletes more, so a change is an audited act: who, when, which setting, from what to what.
 */
export const MaintenanceSettingsChangedEvent = z.object({
  type: z.literal('maintenance.settings.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  changedBy: ActorId,
  changes: z.array(z.object({ setting: z.string().max(40), from: z.string().max(40), to: z.string().max(40) })).min(1).max(16),
  changedAt: IsoDateTime,
});
export type MaintenanceSettingsChangedEvent = z.infer<typeof MaintenanceSettingsChangedEvent>;
