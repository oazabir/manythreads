import type { MessageAckSummary, MessagePriority, MessagePriorityChoice, MessagePriorityLevel } from '@manythreads/shared';

/*
 * Message priority (P49-01), as plain data: what the composer's Message priority menu lets a person choose, what Apply allows, the request that goes out, the words on
 * the button and on a message, and how the acknowledgement count of a message follows a push. Nothing here touches the page, so tests need none of it.
 * The rules are the server's (docs/plans/message-priority.md); the page checks them first only so a person is told before they send, and the server's answer is still shown.
 */

/** The choice when nothing is marked: a standard message (it is never stored, and the request leaves `priority` out). */
export const NO_PRIORITY: MessagePriorityChoice = { level: 'standard', requestAck: false, persistent: false };

export const PRIORITY_TITLE = 'Message priority';

/** The three choices of the menu, in the order they are drawn. */
export const PRIORITY_LEVELS: readonly { level: MessagePriorityLevel; label: string }[] = [
  { level: 'standard', label: 'Standard' },
  { level: 'important', label: 'Important' },
  { level: 'urgent', label: 'Urgent' },
];

export const levelName = (level: MessagePriorityLevel): string => PRIORITY_LEVELS.find((l) => l.level === level)?.label ?? 'Standard';

export const ACK_LABEL = 'Request acknowledgement';
export const ACK_HINT = 'An acknowledgement button will appear with your message';
export const PERSISTENT_LABEL = 'Send persistent notifications';
export const PERSISTENT_HINT = 'Recipients will be notified every 5 minutes until they acknowledge or reply';

/** Why the acknowledgement switch cannot be used (a standard message has none), or null. */
export function ackReason(level: MessagePriorityLevel): string | null {
  return level === 'standard' ? 'Choose Important or Urgent to ask for an acknowledgement.' : null;
}

/** Why the persistent-notifications switch cannot be used, or null: only an Urgent message repeats its notification. */
export function persistentReason(level: MessagePriorityLevel): string | null {
  return level === 'urgent' ? null : 'Only an Urgent message can send persistent notifications. Choose Urgent to turn this on.';
}

/** A choice that holds together: a standard message asks for nothing, and only an urgent one is persistent. */
export function normalize(c: MessagePriorityChoice): MessagePriorityChoice {
  if (c.level === 'standard') return NO_PRIORITY;
  return { level: c.level, requestAck: c.requestAck, persistent: c.level === 'urgent' && c.persistent };
}

/** The level was chosen in the menu: what the new level cannot keep is switched off. */
export const withLevel = (c: MessagePriorityChoice, level: MessagePriorityLevel): MessagePriorityChoice => normalize({ ...c, level });
export const withAck = (c: MessagePriorityChoice, on: boolean): MessagePriorityChoice => (c.level === 'standard' ? c : normalize({ ...c, requestAck: on }));
export const withPersistent = (c: MessagePriorityChoice, on: boolean): MessagePriorityChoice => (c.level === 'urgent' ? normalize({ ...c, persistent: on }) : c);

/** True when the choice puts a mark on the message. */
export const isMarked = (c: MessagePriorityChoice): boolean => c.level !== 'standard';

/** The same choice (the menu's Apply changed nothing). */
export const sameChoice = (a: MessagePriorityChoice, b: MessagePriorityChoice): boolean => a.level === b.level && a.requestAck === b.requestAck && a.persistent === b.persistent;

/** An `@` that starts a word and is followed by a name: a mention of someone (or `@channel`, `@here`). The server decides who is really meant. */
export function mentionsSomeone(text: string): boolean {
  return /(^|[\s(])@[\p{L}\p{N}_]/u.test(text);
}

/** What the page knows about where the message goes. A direct message always has someone; a channel message is for the people it mentions. */
export type PriorityPlace = { direct: boolean; text: string };

export const NEEDS_PEOPLE_TEXT = 'Persistent notifications go to the people your message is for. Mention at least one person in your message, for example @name, then apply this again.';

/** The sentence that says why persistent notifications cannot be sent from here, or null when they can. */
export function persistentRefusal(c: MessagePriorityChoice, place: PriorityPlace): string | null {
  if (!c.persistent) return null;
  if (c.level !== 'urgent') return persistentReason(c.level);
  return place.direct || mentionsSomeone(place.text) ? null : NEEDS_PEOPLE_TEXT;
}

/** What Apply does with the menu's choice: take it, or say why not (the menu stays open and shows the sentence). */
export function checkApply(c: MessagePriorityChoice, place: PriorityPlace): { ok: true; choice: MessagePriorityChoice } | { ok: false; text: string } {
  const choice = normalize(c);
  const why = persistentRefusal(choice, place);
  return why === null ? { ok: true, choice } : { ok: false, text: why };
}

/** The `priority` of the post request: nothing for a standard message. */
export function priorityRequest(c: MessagePriorityChoice): MessagePriorityChoice | undefined {
  const choice = normalize(c);
  return isMarked(choice) ? choice : undefined;
}

/** The name of the Message priority button (read aloud) and its tooltip: "Message priority: Urgent, acknowledgement requested". */
export function buttonName(c: MessagePriorityChoice): string {
  if (!isMarked(c)) return PRIORITY_TITLE;
  const parts = [levelName(c.level), ...(c.requestAck ? ['acknowledgement requested'] : []), ...(c.persistent ? ['persistent notifications'] : [])];
  return `${PRIORITY_TITLE}: ${parts.join(', ')}`;
}

/** The small word beside the button's icon while a mark is chosen. */
export const buttonWord = (c: MessagePriorityChoice): string | null => (isMarked(c) ? levelName(c.level) : null);

/** The label beside a message's time: IMPORTANT or URGENT; nothing for a message with no mark (and nothing for a deleted one: the caller passes null). */
export function messageLabel(p: Pick<MessagePriority, 'level'> | null | undefined): 'IMPORTANT' | 'URGENT' | null {
  return p ? (p.level === 'urgent' ? 'URGENT' : 'IMPORTANT') : null;
}

/** The label's name for a screen reader: "Urgent message". */
export const messageLabelName = (p: Pick<MessagePriority, 'level'>): string => (p.level === 'urgent' ? 'Urgent message' : 'Important message');

/**
 * The sentence for a send the server refused because its persistent notifications have nobody to go to (400 `persistent_needs_people`), else null. The server's own
 * words are used when it sent some. A 400 on a message that asked for persistent notifications is read the same way even when the answer carries another code or none
 * the page knows (the error codes the page reads are a closed list), with this page's own sentence when the answer has no words of its own.
 */
export function priorityRefusalText(err: { code?: string; status?: number; message?: string } | null | undefined, sentPersistent = false): string | null {
  if (!err) return null;
  const words = err.message && err.message.trim() !== '' && !/^Request failed \(\d+\)$/.test(err.message) ? err.message : null;
  if (err.code === 'persistent_needs_people') return words ?? NEEDS_PEOPLE_TEXT;
  if (sentPersistent && err.status === 400) return words ?? NEEDS_PEOPLE_TEXT;
  return null;
}

/** The same choice without the persistent notifications (the way out of a refusal for "needs people"). */
export const withoutPersistent = (c: MessagePriorityChoice | undefined): MessagePriorityChoice | undefined => (c ? normalize({ ...c, persistent: false }) : undefined);

// ---- the acknowledgement of a message -----------------------------------------------------------------------------------------------

/** A message that asked for acknowledgements and has none yet. */
export const EMPTY_ACK: MessageAckSummary = { count: 0, mine: false, people: [] };

/** The acknowledgement summary a message should carry: its own, or an empty one when the mark asked for it and the copy has none yet (a fresh post or a push). */
export function ackOf(m: { meta: { priority?: MessagePriority | undefined }; ack?: MessageAckSummary | undefined }): MessageAckSummary | undefined {
  if (m.ack) return m.ack;
  return m.meta.priority?.ack ? EMPTY_ACK : undefined;
}

/**
 * Someone acknowledged the message or took it back (the push `message.ack_changed`). The push has the new count and who did it, not the list of people:
 * the count follows it, `mine` moves only when the reader is the one who pressed, and the people shown are cut to the count; the names are read again from
 * the server (the store asks), never made up.
 */
export function applyAckPush(ack: MessageAckSummary | undefined, change: { acked: boolean; count: number; byMe: boolean }): MessageAckSummary {
  const base = ack ?? EMPTY_ACK;
  return { count: change.count, mine: change.byMe ? change.acked : base.mine, people: base.people.slice(0, Math.min(5, change.count)) };
}

/** The reader pressed Acknowledge or Undo: counted at once, before the server answers (the answer replaces it). */
export function ackNow(ack: MessageAckSummary | undefined, on: boolean): MessageAckSummary {
  const base = ack ?? EMPTY_ACK;
  if (base.mine === on) return base;
  const count = Math.max(0, base.count + (on ? 1 : -1));
  return { count, mine: on, people: base.people.slice(0, Math.min(5, count)) };
}

/** "3 acknowledged"; nothing is said at 0 (the author is told it is still waiting, see `waitingText`). */
export const ackCountText = (count: number): string => (count > 0 ? `${count} acknowledged` : '');

/** What the author sees while nobody has acknowledged yet. */
export const WAITING_TEXT = 'Waiting for acknowledgement';

/** The text of the line under the message: the count, or for the author the wait. Null when there is nothing to say. */
export function ackLine(ack: MessageAckSummary, own: boolean): string | null {
  if (ack.count > 0) return ackCountText(ack.count);
  return own ? WAITING_TEXT : null;
}

/** The button: Acknowledge, then Acknowledged (with Undo beside it) for the reader who pressed. */
export function ackButtonText(mine: boolean): string {
  return mine ? 'Acknowledged' : 'Acknowledge';
}

/** The sentence when pressing Acknowledge or Undo failed. */
export function ackFailureText(err: { status?: number; code?: string } | null | undefined): string {
  // 409 `no_ack_requested`: the message never asked for one, or no longer does
  if (err?.code === 'no_ack_requested' || err?.status === 409) return 'This message does not ask for an acknowledgement any more.';
  if (err?.status === 403) return 'You cannot acknowledge this message.';
  if (err?.status === 404) return 'This message is not there any more.';
  return 'The acknowledgement did not go through. Try again.';
}

/** When a push for a message should make the page read the message again: the people list is not in the push. Bursts of pushes for one message are folded into one read. */
export const ACK_REFETCH_MS = 600;
