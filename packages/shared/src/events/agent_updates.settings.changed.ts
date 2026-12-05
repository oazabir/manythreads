import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, WorkspaceId } from '../ids.ts';

/** A workspace admin changed when an agent program is updated (PLAN P44-01): switched it on or off, or moved its days or hour. Who, when, which setting, from what to what. */
export const AgentUpdatesSettingsChangedEvent = z.object({
  type: z.literal('agent_updates.settings.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  changedBy: ActorId,
  changes: z.array(z.object({ setting: z.string().max(40), from: z.string().max(40), to: z.string().max(40) })).min(1).max(16),
  changedAt: IsoDateTime,
});
export type AgentUpdatesSettingsChangedEvent = z.infer<typeof AgentUpdatesSettingsChangedEvent>;
