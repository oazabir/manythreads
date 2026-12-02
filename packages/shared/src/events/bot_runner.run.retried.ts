import { z } from 'zod';
import { BotId, ChannelId, MessageId, PersonId, RunId, WorkspaceId } from '../ids.ts';

/**
 * A person pressed "Try again" on a run that failed (PLAN P42-02). The bot's runtime listens and starts one more run for the message that started the failed one, with the same
 * bot and the same thread. Ids only: no text of the message or of the failure. Workspace-scoped like `conversations.turn.regenerated`.
 */
export const BotRunnerRunRetriedEvent = z.object({
  type: z.literal('bot_runner.run.retried'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  botId: BotId,
  personId: PersonId,
  channelId: ChannelId,
  /** The failed run that is tried again. */
  runId: RunId,
  /** The message that started it, which the new run answers. */
  messageId: MessageId,
});
export type BotRunnerRunRetriedEvent = z.infer<typeof BotRunnerRunRetriedEvent>;
