import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { ActorId, ChannelId, MessageId, NotificationId } from '../ids.ts';
import { ChannelKind } from './channel.ts';

// Phase 3 notifications (PLAN.md A.3 `notifications`, `notification_prefs`; plugin `notifications`, P3-09).

/**
 * Why a person is told: named in a message (or a keyword of theirs is in it), a reply in a thread they follow, a direct message, or any message
 * in a channel they asked to hear everything from (`message`, P14-09), a reminder they set themself (`reminder`, P14-04), or action items from a meeting that were given to them
 * (`meeting_actions`, P15-12), a planned room that starts in five minutes (`meeting_soon`, P16-05), an invitation to a live call (`meeting_invite`, P15-27), or a question a bot
 * waits on that the person may decide (`approval`, P42-01).
 * Matches the SQL CHECK exactly.
 */
export const NotificationKind = z.enum(['mention', 'reply', 'dm', 'message', 'reminder', 'meeting_actions', 'meeting_soon', 'meeting_invite', 'appointment_invite', 'appointment_soon', 'approval']);
export type NotificationKind = z.infer<typeof NotificationKind>;

/**
 * What `refId` points at: a message either way. `reminder` keeps a reminder's row apart from the notification the same message may already have
 * made for the person (one row per person and reference), so a mention and a reminder on one message are two rows. `meeting` is the action items of one meeting: `refId` is then the
 * meeting's id (not a message), and opening it goes to the meeting page. `meeting_invite` is an invitation to a call: `refId` is the meeting's id and `threadRootId` its start
 * message (the call card), which opening it goes to. `approval` is a waiting question: `refId` is the approval's id, `threadRootId` the thread it was asked in
 * (opening it goes there, to the question).
 */
export const NotificationRefType = z.enum(['message', 'reminder', 'meeting', 'scheduled_meeting', 'meeting_invite', 'appointment_invite', 'appointment', 'approval']);
export type NotificationRefType = z.infer<typeof NotificationRefType>;

/**
 * One item of a person's inbox. `refId` is the message to open (with `channelId`, and `threadRootId` when it is a reply, so a click can
 * land on the message or open the thread panel). `actorName` and `preview` are snapshots taken when the notification was made; the
 * preview is plain text, one line, at most 140 characters.
 */
export const Notification = z.object({
  id: NotificationId,
  kind: NotificationKind,
  refType: NotificationRefType,
  refId: MessageId,
  channelId: ChannelId,
  /** `dev` for a channel; null for a direct message or other conversation without a name. */
  channelName: z.string().nullable(),
  channelKind: ChannelKind,
  threadRootId: MessageId.nullable(),
  actorId: ActorId,
  actorName: z.string(),
  preview: z.string().max(280),
  /** The person's own keyword that made this a `mention` (P14-09); null when they were named, or for any other kind. Optional on the wire (null when absent), so a push from an older server still reads. */
  keyword: z.string().max(80).nullable().default(null),
  readAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type Notification = z.infer<typeof Notification>;

/** How one kind of notification reaches the person. `browser` is read by the web client: it raises an operating-system alert from the live push. */
export const NotificationDelivery = z.object({ inApp: z.boolean(), browser: z.boolean() });
export type NotificationDelivery = z.infer<typeof NotificationDelivery>;

export const MAX_MUTED_CHANNELS = 500;

/** A person's notification settings; the stored document and what the API serves (defaults when never saved). */
export const NotificationPrefs = z.object({
  mention: NotificationDelivery,
  reply: NotificationDelivery,
  dm: NotificationDelivery,
  /** A question a bot waits on that the person may decide (P42-01). Absent in a document saved before it existed. */
  approval: NotificationDelivery.default({ inApp: true, browser: true }),
  /** Channels that never notify this person (on top of a channel membership they muted). */
  mutedChannels: z.array(ChannelId).max(MAX_MUTED_CHANNELS),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;

/** What a person gets before they change anything: everything in the app, no operating-system alerts until they allow them. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  mention: { inApp: true, browser: false },
  reply: { inApp: true, browser: false },
  dm: { inApp: true, browser: false },
  // a waiting question stops a bot's work, so it tells by default, in the app and (once the person allowed alerts in their browser) outside it
  approval: { inApp: true, browser: true },
  mutedChannels: [],
};
