import { z } from 'zod';
import { ActorId, ChannelId, MessageId, TeamId, WorkspaceId } from '../ids.ts';

/** A person acknowledged a message that asked for it (`acked: true`), or took it back. Only a real change is an event. Carries ids, never text. */
export const ChannelMessageAckedEvent = z.object({
  type: z.literal('channel.message.acked'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  channelId: ChannelId,
  teamId: TeamId.nullable(),
  messageId: MessageId,
  actorId: ActorId,
  acked: z.boolean(),
});
export type ChannelMessageAckedEvent = z.infer<typeof ChannelMessageAckedEvent>;
