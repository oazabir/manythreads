import { z } from 'zod';
import { ChannelId, MessageId, PersonId, TeamId, WorkspaceId } from '../ids.ts';

/**
 * A message with persistent notifications is still waiting for one of the people it is for (they have not acknowledged it or replied): tell them again (P49-01). `round` counts the reminders
 * sent to this person, from 1 (the first one comes 5 minutes after the message). The notifications plugin turns it into a notification; it carries ids, never text.
 */
export const ChannelMessageNudgedEvent = z.object({
  type: z.literal('channel.message.nudged'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  channelId: ChannelId,
  teamId: TeamId.nullable(),
  messageId: MessageId,
  personId: PersonId,
  round: z.number().int().min(1).max(50),
});
export type ChannelMessageNudgedEvent = z.infer<typeof ChannelMessageNudgedEvent>;
