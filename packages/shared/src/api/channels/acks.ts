import { z } from 'zod';
import { IsoDateTime } from '../../common/time.ts';
import { MessagePathParams } from './messages.ts';
import { MessageAckSummary, MessageAuthor } from './common.ts';

// Acknowledging a message that asked for it (P49-01). A person presses Acknowledge once; pressing again does nothing, and Undo takes it back. Bots cannot acknowledge.

/** Acknowledge: needs the right to read the channel and a live message that asked for an acknowledgement (409 `no_ack_requested` otherwise). Answers the summary now. */
export const ackMessageRoute = { method: 'POST', path: '/api/channels/:channelId/messages/:messageId/ack' } as const;
export const AckMessageParams = MessagePathParams;
export const AckMessageResponse = MessageAckSummary;
export type AckMessageResponse = z.infer<typeof AckMessageResponse>;

/** Undo the caller's own acknowledgement. */
export const unackMessageRoute = { method: 'DELETE', path: '/api/channels/:channelId/messages/:messageId/ack' } as const;

/** Everyone who acknowledged, oldest first, at most 200 (the message's author sees the full list; any reader of the message may). */
export const listMessageAcksRoute = { method: 'GET', path: '/api/channels/:channelId/messages/:messageId/acks' } as const;
export const MessageAckEntry = z.object({ person: MessageAuthor, at: IsoDateTime });
export type MessageAckEntry = z.infer<typeof MessageAckEntry>;
export const ListMessageAcksResponse = z.object({ items: z.array(MessageAckEntry).max(200), count: z.number().int().nonnegative() });
export type ListMessageAcksResponse = z.infer<typeof ListMessageAcksResponse>;
