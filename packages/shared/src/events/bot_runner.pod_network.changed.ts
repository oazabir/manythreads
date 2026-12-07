import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, BotRunnerId, WorkspaceId } from '../ids.ts';

/**
 * A workspace admin changed what agent pods may reach on the internet (P47-10): the workspace choice and its list (`runnerId` null) or one runner's own choice. Content-blind: the event
 * carries the mode that now applies and how many groups and own hosts are on the list, never a host name.
 */
export const BotRunnerPodNetworkChangedEvent = z.object({
  type: z.literal('bot_runner.pod_network.changed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  /** The runner whose own choice changed; null when the workspace setting changed. */
  runnerId: BotRunnerId.nullable(),
  /** `open` or `closed`: what the workspace default is now, or what the runner comes to now. */
  mode: z.enum(['open', 'closed']),
  groupCount: z.number().int().min(0).max(40),
  hostCount: z.number().int().min(0).max(100),
  actorId: ActorId,
  at: IsoDateTime,
});
export type BotRunnerPodNetworkChangedEvent = z.infer<typeof BotRunnerPodNetworkChangedEvent>;
