import {
  MessageAckChangedPush,
  MessageAckSummary,
  MessageDeletedPush,
  MessageEditedPush,
  MessagePinChangedPush,
  MessagePostedPush,
  PollChangedPush,
  ReactionChangedPush,
  ReadStateEntry,
  TypingStartedPush,
  type ChannelMessage,
  type CreatePollRequest,
  type FileSummary,
  type MessagePin,
  type MessagePriorityChoice,
  type Message,
  type PollView,
  type ReactionSummary,
  type VoiceMeta,
} from '@manythreads/shared';
import { z } from 'zod';
import { isApiError } from '../api/client';
import { onPersonChange } from '../app/caches';
import {
  ackMessage,
  unackMessage,
  addReaction,
  closePoll,
  fetchPollResults,
  createPoll,
  deleteMessage,
  editMessage,
  fetchMessage,
  fetchMessages,
  fetchReadStates,
  fetchThread,
  fetchUnreadSummary,
  retryVoiceTranscript,
  markMessageUnread,
  pinMessage,
  unpinMessage,
  markRead,
  postMessage,
  removeReaction,
  uploadChannelFile,
  votePoll,
  withdrawVote,
} from '../api/endpoints';
import { withServerPoll, withTotals, withVote } from './polls';
import { ACK_REFETCH_MS, ackNow, ackOf, applyAckPush, priorityRefusalText, withoutPersistent } from './priority';
import { buildVoiceSend } from './voice/send';
import { clipFileName } from './voice/support';
import type { RecordedClip } from './voice/capture';
import { setPlayedOwner } from './voice/played';
import type { Push, RealtimeClient } from '../realtime/socket';
import {
  applyReaction,
  emptyTimeline,
  fromPage,
  mergeItems,
  patchMessage,
  removeMessage,
  withReply,
  type PendingSend,
  type Timeline,
} from './timeline';

/*
 * The small client store behind the channel view, the thread panel and the sidebar badges (PLAN P3-13). It owns the loaded
 * timelines, applies the WebSocket pushes to them, keeps unread counts, and does the writes (optimistic send with retry, edit,
 * delete, react). React reads it through `useSyncExternalStore`: every change replaces the timeline object it touched, so a
 * component re-renders only when its own slice moved.
 */

/** A message that arrived, changed or went, as the hooks of `onMessageChange` hear of it. */
export type MessageChange = { type: 'posted' | 'edited'; message: ChannelMessage } | { type: 'deleted'; channelId: string; messageId: string; threadRootId: string | null };

export const channelKey = (channelId: string): string => `c:${channelId}`;
export const threadKey = (rootId: string): string => `t:${rootId}`;

const READ_PUSH = ReadStateEntry.extend({ reason: z.enum(['posted', 'read', 'followed']).optional() });
const PAGE = 50;
const OLDER_PAGE = 100;
const TYPING_GRACE_MS = 250;

export type TypingEntry = { personId: string; until: number };
export type Snapshot = {
  /** Unread messages per channel, from the sidebar directory, the unread summary and live read-state pushes. */
  unread: Readonly<Record<string, number>>;
  /** Threads with unread replies (the Threads badge). */
  threadsUnread: number;
};

const EMPTY: Timeline = emptyTimeline();
const NO_TYPING: TypingEntry[] = [];
const idOf = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

/** The `ChannelMessage` for a message the server just accepted (a POST answers a bare `Message`). */
export function asChannelMessage(m: Message, attachments?: FileSummary[]): ChannelMessage {
  const ack = ackOf({ meta: m.meta });
  return { ...m, reactions: [], replyCount: 0, lastReplyAt: null, ...(attachments && attachments.length > 0 ? { attachments } : {}), ...(ack ? { ack } : {}) };
}

/** A pushed message carries the sender's `mine` flags, which mean nothing to the reader: they start false (the acknowledgement's too; a message that asked for one and carries none has none yet). */
const forReader = (m: ChannelMessage): ChannelMessage => {
  const ack = ackOf(m);
  return { ...m, reactions: m.reactions.map((r) => ({ ...r, mine: false })), ...(ack ? { ack: { ...ack, mine: false } } : {}) };
};

export class ChannelStore {
  private timelines = new Map<string, Timeline>();
  private readStates = new Map<string, ReadStateEntry>();
  private typing = new Map<string, TypingEntry[]>();
  private snap: Snapshot = { unread: {}, threadsUnread: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly counted = new Set<string>();
  private self: string | null = null;
  private summaryTimer: ReturnType<typeof setTimeout> | null = null;
  private resyncHooks = new Set<() => void>();
  private activityHooks = new Set<(channelId: string, at: string) => void>();
  private changeHooks = new Set<(c: MessageChange) => void>();
  private pinHooks = new Set<(channelId: string) => void>();
  private detach: Array<() => void> = [];

  // ---- subscription -------------------------------------------------------------------------------------
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private emit(): void {
    for (const l of [...this.listeners]) l();
  }

  get = (key: string): Timeline => this.timelines.get(key) ?? EMPTY;
  snapshot = (): Snapshot => this.snap;
  readState = (targetKey: string): ReadStateEntry | undefined => this.readStates.get(targetKey);
  typingIn = (key: string): TypingEntry[] => this.typing.get(key) ?? NO_TYPING;

  /** Forget everything held (the signed-in person changed). */
  reset(): void {
    this.timelines.clear();
    this.readStates.clear();
    this.typing.clear();
    this.counted.clear();
    this.snap = { unread: {}, threadsUnread: 0 };
    this.self = null;
    setPlayedOwner(null);
    this.emit();
  }

  /** The reader's actor id (from the roster): it decides whose reaction is "mine" and which messages are own. */
  setSelf(actorId: string | null): void {
    this.self = actorId;
    setPlayedOwner(actorId);
  }
  get selfActor(): string | null {
    return this.self;
  }

  private put(key: string, next: Timeline | ((t: Timeline) => Timeline)): void {
    const cur = this.timelines.get(key) ?? emptyTimeline();
    this.timelines.set(key, typeof next === 'function' ? next(cur) : next);
    this.emit();
  }

  // ---- realtime wiring --------------------------------------------------------------------------------
  /** Listen to the tab's socket: pushes go into the timelines, a reconnect refetches what was missed. */
  attach(client: RealtimeClient): void {
    this.detach.forEach((d) => d());
    this.detach = [client.onPush((p) => this.handlePush(p)), client.onReconnected(() => void this.resync())];
  }
  /** A hook for the sidebar directory, which lives outside the store: called after a reconnect and when a channel is created. */
  onResync(cb: () => void): () => void {
    this.resyncHooks.add(cb);
    return () => this.resyncHooks.delete(cb);
  }

  /** A hook for the sidebar: called with a channel's id and the time of every message that arrives in it (pushed, or sent from here). */
  onActivity(cb: (channelId: string, at: string) => void): () => void {
    this.activityHooks.add(cb);
    return () => this.activityHooks.delete(cb);
  }

  /** A hook for the DM list (its last line, P34-05): every message that arrives (pushed, or sent from here), is edited or is deleted. */
  onMessageChange(cb: (c: MessageChange) => void): () => void {
    this.changeHooks.add(cb);
    return () => this.changeHooks.delete(cb);
  }

  /** A hook for the pinned list (P31-07): called with the channel's id whenever a message of it is pinned or unpinned, here or elsewhere. */
  onPinChange(cb: (channelId: string) => void): () => void {
    this.pinHooks.add(cb);
    return () => this.pinHooks.delete(cb);
  }

  /** Pin (`on`) or unpin a message; the row changes at once and the pinned lists are told. Throws the server's refusal (no right to post, the cap). */
  async setPin(channelId: string, messageId: string, on: boolean): Promise<void> {
    const res = await (on ? pinMessage(channelId, messageId) : unpinMessage(channelId, messageId));
    if (!on) return this.applyPin(channelId, messageId, null);
    // credited to the reader only when this call pinned it; already pinned means somebody else did: the server says who
    if (res.changed) return this.applyPin(channelId, messageId, { by: this.self, at: new Date().toISOString() } as MessagePin);
    let pin: MessagePin | undefined;
    try {
      pin = (await fetchMessage(channelId, messageId)).pinned;
    } catch {
      pin = undefined;
    }
    this.mapMessageAnywhere(channelId, messageId, (m) => (pin ? { ...m, pinned: pin } : m));
    for (const h of [...this.pinHooks]) h(channelId);
  }

  private applyPin(channelId: string, messageId: string, pinned: MessagePin | null): void {
    this.mapMessageAnywhere(channelId, messageId, (m) => {
      if (pinned === null) return m.pinned ? withoutPin(m) : m;
      // a pin already held keeps who pinned it and when (the push and our own answer both arrive)
      return m.pinned ? m : { ...m, pinned };
    });
    for (const h of [...this.pinHooks]) h(channelId);
  }

  handlePush(push: Push): void {
    switch (push.type) {
      case 'message.posted': {
        const p = MessagePostedPush.safeParse(push.payload);
        if (p.success) void this.onPosted(p.data);
        return;
      }
      case 'message.edited': {
        const p = MessageEditedPush.safeParse(push.payload);
        if (p.success) void this.onEdited(p.data);
        return;
      }
      case 'message.deleted': {
        const p = MessageDeletedPush.safeParse(push.payload);
        if (p.success) this.onDeleted(p.data.channelId, p.data.messageId, p.data.threadRootId);
        return;
      }
      case 'reaction.changed': {
        const p = ReactionChangedPush.safeParse(push.payload);
        if (p.success) this.onReaction(p.data);
        return;
      }
      case 'message.ack_changed': {
        const p = MessageAckChangedPush.safeParse(push.payload);
        if (p.success) this.onAckChanged(p.data);
        return;
      }
      case 'message.pin_changed': {
        const p = MessagePinChangedPush.safeParse(push.payload);
        if (p.success) this.applyPin(p.data.channelId, p.data.messageId, p.data.pinned);
        return;
      }
      case 'poll.changed': {
        // totals only (never who voted); the reader's own vote is not in it and stays as it was
        const p = PollChangedPush.safeParse(push.payload);
        if (p.success) this.mapMessageAnywhere(p.data.channelId, p.data.messageId, (m) => (m.poll && m.poll.id === p.data.pollId ? { ...m, poll: withTotals(m.poll, p.data) } : m));
        return;
      }
      case 'typing.started': {
        const p = TypingStartedPush.safeParse(push.payload);
        if (p.success) this.onTyping(p.data.channelId, p.data.threadRootId, p.data.personId, Date.parse(p.data.expiresAt));
        return;
      }
      case 'channel.created':
        for (const h of [...this.resyncHooks]) h();
        return;
      case 'reading.state.changed': {
        const p = READ_PUSH.safeParse(push.payload);
        if (p.success) this.onReadState(p.data);
        return;
      }
      default:
        return;
    }
  }

  // ---- messages in ----------------------------------------------------------------------------------------
  private async onPosted(p: MessagePostedPush): Promise<void> {
    let message = p.message;
    if (!message) {
      try {
        message = await fetchMessage(p.channelId, p.messageId);
      } catch {
        return;
      }
    }
    this.applyPosted(forReader(message));
  }

  /** A message arrived (push, or the answer to our own POST): into its timeline, counted once, pending copy dropped. */
  applyPosted(arrived: ChannelMessage, localId?: string): void {
    const message = this.withNewerTranscript(arrived);
    for (const h of [...this.activityHooks]) h(message.channelId, message.createdAt);
    for (const h of [...this.changeHooks]) h({ type: 'posted', message });
    const root = message.threadRootId;
    const key = root ? threadKey(root) : channelKey(message.channelId);
    const mine = this.self !== null && message.authorId === this.self;
    const existing = this.timelines.get(key);
    if (existing) {
      this.put(key, (t) => ({
        ...t,
        // already held (the push and the answer to our own POST both arrive): keep its reactions and counts, take the text
        items: t.items.some((m) => m.id === message.id)
          ? patchMessage(t.items, message.id, (m) => (m.meta.voice && message.meta.voice && isNewerVoice(m.meta.voice, message.meta.voice) ? { ...m, author: m.author ?? message.author } : { ...m, author: m.author ?? message.author, body: message.body, bodyPlain: message.bodyPlain, editedAt: message.editedAt }))
          : mergeItems(t.items, [message]),
        pending: t.pending.filter((x) => x.localId !== localId && !(mine && x.status === 'sending' && (x.clip ? x.voice !== undefined && x.voice.fileId === message.meta.voice?.fileId : x.body === message.body))),
      }));
    }
    if (root && !this.counted.has(message.id)) {
      this.counted.add(message.id);
      if (this.counted.size > 5_000) this.counted.delete(this.counted.values().next().value as string);
      const chan = this.timelines.get(channelKey(message.channelId));
      if (chan) this.put(channelKey(message.channelId), (t) => ({ ...t, items: patchMessage(t.items, root, (m) => withReply({ ...m, replyCount: m.replyCount + 1, lastReplyAt: message.createdAt }, message, mine)) }));
      const thread = this.timelines.get(threadKey(root));
      if (thread?.root) this.put(threadKey(root), (t) => (t.root ? { ...t, root: { ...t.root, replyCount: t.root.replyCount + 1, lastReplyAt: message.createdAt } } : t));
    }
  }

  /**
   * The newest transcript of each voice message that an edit push carried (the last 100). The server may finish the words before the answer to our own
   * POST comes back, and that answer still says `pending`: it must not put the stand-in line back over the words.
   */
  private readonly voiceEdits = new Map<string, ChannelMessage>();
  private withNewerTranscript(m: ChannelMessage): ChannelMessage {
    const voice = m.meta.voice;
    const seen = this.voiceEdits.get(m.id);
    if (!voice || !seen?.meta.voice || !isNewerVoice(seen.meta.voice, voice)) return m;
    return { ...m, body: seen.body, bodyPlain: seen.bodyPlain, editedAt: seen.editedAt, meta: { ...m.meta, voice: seen.meta.voice } };
  }

  private async onEdited(p: MessageEditedPush): Promise<void> {
    let message = p.message;
    if (!message) {
      try {
        message = await fetchMessage(p.channelId, p.messageId);
      } catch {
        return;
      }
    }
    const next = message;
    if (next.meta.voice) {
      this.voiceEdits.delete(next.id);
      this.voiceEdits.set(next.id, next);
      if (this.voiceEdits.size > 100) this.voiceEdits.delete(this.voiceEdits.keys().next().value as string);
    }
    this.mapMessage(next.channelId, next.threadRootId, next.id, (m) => withEdit(m, next));
    for (const h of [...this.changeHooks]) h({ type: 'edited', message: next });
  }

  private onDeleted(channelId: string, messageId: string, rootId: string | null): void {
    for (const h of [...this.changeHooks]) h({ type: 'deleted', channelId, messageId, threadRootId: rootId });
    const at = new Date().toISOString();
    if (rootId === null) {
      if (this.timelines.has(channelKey(channelId))) this.put(channelKey(channelId), (t) => ({ ...t, items: removeMessage(t.items, messageId, at) }));
      const th = this.timelines.get(threadKey(messageId));
      if (th?.root) this.put(threadKey(messageId), (t) => (t.root ? { ...t, root: { ...t.root, body: '[deleted]', bodyPlain: '', deletedAt: at, reactions: [] } } : t));
      return;
    }
    const gone = this.timelines.get(threadKey(rootId))?.items.some((m) => m.id === messageId) ?? false;
    if (this.timelines.has(threadKey(rootId))) this.put(threadKey(rootId), (t) => ({ ...t, items: t.items.filter((m) => m.id !== messageId), root: t.root ? { ...t.root, replyCount: Math.max(0, t.root.replyCount - 1) } : t.root }));
    if (gone || this.counted.delete(messageId)) {
      if (this.timelines.has(channelKey(channelId))) this.put(channelKey(channelId), (t) => ({ ...t, items: patchMessage(t.items, rootId, (m) => ({ ...m, replyCount: Math.max(0, m.replyCount - 1) })) }));
    }
  }

  private onReaction(p: ReactionChangedPush): void {
    const byMe = this.self !== null && p.actorId === this.self;
    this.mapMessageAnywhere(p.channelId, p.messageId, (m) => ({ ...m, reactions: applyReaction(m.reactions, { emoji: p.emoji, count: p.count, added: p.added, byMe }) }));
  }

  /**
   * Someone acknowledged a message or took it back: the count follows the push at once. The push does not carry the people, so the message is read again (a burst of
   * pushes for one message is folded into one read) rather than names being made up; the answer also settles `mine` for the reader.
   */
  private readonly ackReads = new Map<string, ReturnType<typeof setTimeout>>();
  private onAckChanged(p: MessageAckChangedPush): void {
    if (!this.holds(p.channelId, p.messageId)) return;
    const byMe = this.self !== null && p.actorId === this.self;
    this.mapMessageAnywhere(p.channelId, p.messageId, (m) => (m.ack || m.meta.priority?.ack ? { ...m, ack: applyAckPush(m.ack, { acked: p.acked, count: p.count, byMe }) } : m));
    this.readAckSoon(p.channelId, p.messageId);
  }
  private readAckSoon(channelId: string, messageId: string): void {
    const held = this.ackReads.get(messageId);
    if (held) clearTimeout(held);
    this.ackReads.set(
      messageId,
      setTimeout(() => {
        this.ackReads.delete(messageId);
        void this.readAck(channelId, messageId);
      }, ACK_REFETCH_MS),
    );
  }
  private async readAck(channelId: string, messageId: string): Promise<void> {
    try {
      const fresh = await fetchMessage(channelId, messageId);
      if (fresh.ack) this.setAckAnywhere(channelId, messageId, fresh.ack);
    } catch {
      /* the count from the push stands; the next push reads again */
    }
  }
  private setAckAnywhere(channelId: string, messageId: string, ack: MessageAckSummary): void {
    this.mapMessageAnywhere(channelId, messageId, (m) => ({ ...m, ack }));
  }
  /** Whether any timeline held in this tab has the message (a push about a message nobody has open needs nothing). */
  private holds(channelId: string, id: string): boolean {
    if (this.timelines.get(channelKey(channelId))?.items.some((m) => m.id === id)) return true;
    for (const [key, t] of this.timelines) if (key.startsWith('t:') && (t.items.some((m) => m.id === id) || t.root?.id === id)) return true;
    return false;
  }

  /**
   * The reader presses Acknowledge (`on`) or Undo: counted at once, then settled with the server's summary. When it fails the count goes back to what the page held
   * and the refusal is thrown, so the row can say why in words.
   */
  async setAck(channelId: string, rootId: string | null, id: string, on: boolean): Promise<void> {
    const before = this.findMessage(channelId, rootId, id)?.ack;
    this.mapMessage(channelId, rootId, id, (m) => ({ ...m, ack: ackNow(m.ack, on) }));
    try {
      const res = on ? await ackMessage(channelId, id) : await unackMessage(channelId, id);
      const answer = MessageAckSummary.safeParse(res);
      if (answer.success) this.mapMessage(channelId, rootId, id, (m) => ({ ...m, ack: answer.data }));
      else await this.readAck(channelId, id);
    } catch (e) {
      this.mapMessage(channelId, rootId, id, (m) => {
        const next = { ...m };
        if (before) next.ack = before;
        else delete next.ack;
        return next;
      });
      throw e;
    }
  }

  private onTyping(channelId: string, rootId: string | null, personId: string, until: number): void {
    const key = rootId ? threadKey(rootId) : channelKey(channelId);
    const now = Date.now();
    const list = (this.typing.get(key) ?? []).filter((t) => t.personId !== personId && t.until > now);
    list.push({ personId, until });
    this.typing.set(key, list);
    this.emit();
    setTimeout(() => {
      const left = (this.typing.get(key) ?? []).filter((t) => t.until > Date.now());
      this.typing.set(key, left);
      this.emit();
    }, Math.max(0, until - now) + TYPING_GRACE_MS);
  }

  private onReadState(p: z.infer<typeof READ_PUSH>): void {
    this.readStates.set(`${p.targetType}:${p.targetId}`, ReadStateEntry.parse(p));
    if (p.targetType === 'channel') this.setUnread(p.targetId, p.unreadCount);
    else {
      const th = this.timelines.get(threadKey(p.targetId));
      if (th?.thread) this.put(threadKey(p.targetId), (t) => (t.thread ? { ...t, thread: { ...t.thread, followed: p.followed, unreadCount: p.unreadCount, lastReadId: p.lastReadId } } : t));
      // the dot on the reply count goes when the thread has nothing unread (P21-03)
      if (p.unreadCount === 0) {
        for (const [key, t] of this.timelines) {
          if (key.startsWith('c:') && t.items.some((m) => m.id === p.targetId && m.unreadReplies === true)) this.put(key, (x) => ({ ...x, items: patchMessage(x.items, p.targetId, (m) => ({ ...m, unreadReplies: false })) }));
        }
      }
      this.refreshSummarySoon();
    }
  }

  /** Apply `fn` to one message in the timeline that holds it (channel or thread, and the thread's root). */
  private mapMessage(channelId: string, rootId: string | null, id: string, fn: (m: ChannelMessage) => ChannelMessage): void {
    if (rootId === null) {
      if (this.timelines.has(channelKey(channelId))) this.put(channelKey(channelId), (t) => ({ ...t, items: patchMessage(t.items, id, fn) }));
      if (this.timelines.get(threadKey(id))?.root) this.put(threadKey(id), (t) => (t.root ? { ...t, root: fn(t.root) } : t));
    } else if (this.timelines.has(threadKey(rootId))) {
      this.put(threadKey(rootId), (t) => ({ ...t, items: patchMessage(t.items, id, fn) }));
    }
  }
  /** Same, when the message's place is not known (a reaction push does not say whether it is a reply). */
  private mapMessageAnywhere(channelId: string, id: string, fn: (m: ChannelMessage) => ChannelMessage): void {
    const chan = this.timelines.get(channelKey(channelId));
    if (chan?.items.some((m) => m.id === id)) this.mapMessage(channelId, null, id, fn);
    for (const [key, t] of this.timelines) {
      if (!key.startsWith('t:')) continue;
      if (t.items.some((m) => m.id === id)) this.put(key, (x) => ({ ...x, items: patchMessage(x.items, id, fn) }));
      else if (t.root?.id === id) this.put(key, (x) => (x.root ? { ...x, root: fn(x.root) } : x));
    }
  }

  // ---- loading ------------------------------------------------------------------------------------------------
  /** Open a channel: the newest page. A channel already held is refreshed in place (no flash of "loading"). */
  async loadChannel(channelId: string): Promise<void> {
    const key = channelKey(channelId);
    const had = this.timelines.get(key);
    if (!had || had.status === 'error') this.put(key, emptyTimeline());
    try {
      const page = await fetchMessages(channelId, { limit: PAGE });
      this.put(key, (t) => this.merged(t, page.items, page.nextCursor, PAGE));
    } catch (e) {
      this.put(key, (t) => (t.items.length > 0 ? t : { ...t, status: 'error', error: errorOf(e) }));
    }
  }

  /** Merge a newest-first page into a timeline; a page that does not reach back to what is held replaces it (a gap). */
  private merged(t: Timeline, page: readonly ChannelMessage[], nextCursor: string | null, limit: number): Timeline {
    const fresh = fromPage(page);
    const newestHeld = t.items.at(-1)?.id;
    const gap = newestHeld !== undefined && page.length >= limit && (fresh[0]?.id ?? '') > newestHeld;
    if (t.items.length === 0 || gap) return { ...t, status: 'ready', error: null, items: fresh, cursor: nextCursor, pageStarts: [] };
    return { ...t, status: 'ready', error: null, items: mergeItems(t.items, fresh) };
  }

  async loadOlder(key: string, channelId: string, rootId: string | null): Promise<void> {
    const t = this.get(key);
    if (!t.cursor || t.loadingOlder || t.status !== 'ready') return;
    this.put(key, (x) => ({ ...x, loadingOlder: true }));
    try {
      const page = await fetchMessages(channelId, { before: t.cursor, limit: OLDER_PAGE, ...(rootId ? { threadRootId: rootId } : {}) });
      // the message that was the oldest held starts its page: the older page above it is a different stretch for link-preview dedupe
      this.put(key, (x) => {
        const first = x.items[0]?.id;
        const pageStarts = first === undefined ? (x.pageStarts ?? []) : [...(x.pageStarts ?? []), first];
        return { ...x, loadingOlder: false, items: mergeItems(x.items, fromPage(page.items)), cursor: page.nextCursor, pageStarts };
      });
    } catch {
      this.put(key, (x) => ({ ...x, loadingOlder: false }));
    }
  }

  /**
   * Open a thread in the panel. The threads plugin answers with the root, the caller's state and the first replies. A server
   * without that plugin has no such route: with the channel known (the panel sits beside it) the channel API gives the same.
   */
  async loadThread(rootId: string, channelHint: string | null): Promise<void> {
    const key = threadKey(rootId);
    const had = this.timelines.get(key);
    if (!had || had.status === 'error') this.put(key, emptyTimeline());
    try {
      const r = await fetchThread(rootId, { limit: PAGE });
      this.put(key, (t) => ({ ...this.merged(t, r.replies.items, r.replies.nextCursor, PAGE), channel: r.channel, root: r.root, thread: r.thread }));
    } catch (e) {
      if (isApiError(e) && e.status === 404 && channelHint) {
        try {
          const [root, page] = await Promise.all([fetchMessage(channelHint, rootId), fetchMessages(channelHint, { limit: PAGE, threadRootId: rootId })]);
          this.put(key, (t) => ({ ...this.merged(t, page.items, page.nextCursor, PAGE), root, thread: t.thread }));
          return;
        } catch (e2) {
          this.put(key, (t) => (t.items.length > 0 || t.root ? t : { ...t, status: 'error', error: errorOf(e2) }));
          return;
        }
      }
      this.put(key, (t) => (t.items.length > 0 || t.root ? t : { ...t, status: 'error', error: errorOf(e) }));
    }
  }

  /** After a reconnect: every open timeline gets its newest page again, the badges are recounted. */
  async resync(): Promise<void> {
    const jobs: Array<Promise<void>> = [];
    for (const [key, t] of this.timelines) {
      if (t.status !== 'ready') continue;
      if (key.startsWith('c:')) jobs.push(this.loadChannel(key.slice(2)));
      else if (t.channel || t.root) jobs.push(this.loadThread(key.slice(2), t.root?.channelId ?? t.channel?.id ?? null));
    }
    for (const h of [...this.resyncHooks]) h();
    jobs.push(this.refreshSummary());
    await Promise.allSettled(jobs);
  }

  // ---- unread ------------------------------------------------------------------------------------------------
  private setUnread(channelId: string, n: number): void {
    if (this.snap.unread[channelId] === n) return;
    this.snap = { ...this.snap, unread: { ...this.snap.unread, [channelId]: n } };
    this.emit();
  }

  /** The sidebar directory's counts (every channel it lists). */
  seedUnread(channels: ReadonlyArray<{ id: string; unread: number }>): void {
    const unread = { ...this.snap.unread };
    for (const c of channels) unread[c.id] = c.unread;
    this.snap = { ...this.snap, unread };
    this.emit();
  }

  async refreshSummary(): Promise<void> {
    try {
      const s = await fetchUnreadSummary();
      const unread = { ...this.snap.unread };
      for (const id of Object.keys(unread)) if (!s.channels.some((c) => c.channelId === id)) unread[id] = 0;
      for (const c of s.channels) unread[c.channelId] = c.unreadCount;
      this.snap = { unread, threadsUnread: s.threads.threadCount };
      this.emit();
    } catch {
      /* no read-state plugin, or signed out: the badges stay as they were */
    }
  }
  private refreshSummarySoon(): void {
    if (this.summaryTimer) return;
    this.summaryTimer = setTimeout(() => {
      this.summaryTimer = null;
      void this.refreshSummary();
    }, 400);
  }

  /** Where the person had read up to (for the unread divider). */
  async loadReadState(targetType: 'channel' | 'thread', targetId: string): Promise<ReadStateEntry | null> {
    try {
      const r = await fetchReadStates(`${targetType}:${targetId}`);
      const entry = r.states[0] ?? null;
      if (entry) {
        this.readStates.set(`${targetType}:${targetId}`, entry);
        if (targetType === 'channel') this.setUnread(targetId, entry.unreadCount);
      }
      return entry;
    } catch {
      return null;
    }
  }

  /** Channels and threads the person marked unread on purpose: opening and watching them does not read them again until the view is left. */
  private readonly held = new Set<string>();

  /** The view of this channel or thread was left: it may be read automatically again. */
  releaseUnreadHold(targetType: 'channel' | 'thread', targetId: string): void {
    this.held.delete(`${targetType}:${targetId}`);
  }

  /**
   * "Mark unread from here" on a message: the read position goes back to just before it (the server decides where), the badge counts again, and
   * the view stays unread while it is open. Resolves to the new position, so the open view can draw its "New" line there.
   */
  async markUnread(channelId: string, messageId: string, rootId: string | null): Promise<ReadStateEntry> {
    const targetType = rootId ? 'thread' : 'channel';
    const targetId = rootId ?? channelId;
    this.held.add(`${targetType}:${targetId}`);
    try {
      const entry = await markMessageUnread(channelId, messageId);
      this.readStates.set(`${targetType}:${targetId}`, entry);
      if (targetType === 'channel') this.setUnread(targetId, entry.unreadCount);
      else {
        this.put(threadKey(targetId), (t) => (t.thread ? { ...t, thread: { ...t.thread, unreadCount: entry.unreadCount, lastReadId: entry.lastReadId } } : t));
        this.refreshSummarySoon();
      }
      return entry;
    } catch (e) {
      this.held.delete(`${targetType}:${targetId}`);
      throw e;
    }
  }

  /** The person has seen everything up to `upTo` in this channel or thread. Resolves false when the server did not take it (the caller may say so; issue #28). */
  async markRead(targetType: 'channel' | 'thread', targetId: string, upTo: string): Promise<boolean> {
    if (this.held.has(`${targetType}:${targetId}`)) return false;
    const had = this.readStates.get(`${targetType}:${targetId}`);
    // An older position moves nothing, so it is not sent, unless the stored count is still above zero: the position can be a message that was
    // deleted afterwards (newer than everything left) and the count taken before it, and only the server counting again can clear that.
    if (had?.lastReadId && had.lastReadId >= upTo && had.unreadCount === 0) return true;
    try {
      const entry = await markRead(targetType, targetId, upTo);
      this.readStates.set(`${targetType}:${targetId}`, entry);
      if (targetType === 'channel') this.setUnread(targetId, entry.unreadCount);
      else {
        this.put(threadKey(targetId), (t) => (t.thread ? { ...t, thread: { ...t.thread, unreadCount: entry.unreadCount, lastReadId: entry.lastReadId } } : t));
        this.refreshSummarySoon();
      }
      return true;
    } catch {
      /* try again when the reader scrolls or the next push arrives */
      return false;
    }
  }

  // ---- writes ------------------------------------------------------------------------------------------------
  /** Optimistic send: the message shows at once as "sending"; on failure it stays with "Not sent · Retry". */
  async send(channelId: string, rootId: string | null, body: string, attachments: FileSummary[] = [], alsoToChannel = false, confirmBroadcast = false, priority?: MessagePriorityChoice): Promise<void> {
    const key = rootId ? threadKey(rootId) : channelKey(channelId);
    const item: PendingSend = {
      localId: idOf(),
      body,
      attachments,
      status: 'sending',
      createdAt: new Date().toISOString(),
      ...(alsoToChannel && rootId ? { alsoToChannel: true } : {}),
      // the writer confirmed that @channel or @here goes to a big room; kept so a retry sends what was confirmed
      ...(confirmBroadcast ? { confirmBroadcast: true } : {}),
      // the mark chosen in the Message priority menu (P49-01); kept on the pending copy so a retry sends the same mark
      ...(priority ? { priority } : {}),
    };
    this.put(key, (t) => ({ ...t, pending: [...t.pending, item] }));
    await this.deliver(key, channelId, rootId, item);
  }

  /**
   * Sends a recorded voice message (P32-05): no preview, no waiting for words. The row shows at once as "Sending…" and holds the clip; the clip is
   * uploaded, then the message is posted. The server writes the transcript afterwards and tells the page by a `message.edited` push. A failed upload
   * or post leaves the row with Try again and Delete, and the clip is kept for the retry.
   */
  async sendVoice(channelId: string, rootId: string | null, clip: RecordedClip): Promise<void> {
    const key = rootId ? threadKey(rootId) : channelKey(channelId);
    const item: PendingSend = {
      localId: idOf(),
      body: '',
      attachments: [],
      status: 'sending',
      createdAt: new Date().toISOString(),
      clip: { blob: clip.blob, mime: clip.mime, durationMs: clip.durationMs, peaks: clip.peaks },
    };
    this.put(key, (t) => ({ ...t, pending: [...t.pending, item] }));
    await this.deliver(key, channelId, rootId, item);
  }

  /** Sends a failed message again. `confirmBroadcast` is the writer's "Send anyway" to a refusal that asked them to confirm `@channel` / `@here`. */
  retry(channelId: string, rootId: string | null, localId: string, confirmBroadcast = false, withoutRepeats = false): Promise<void> {
    const key = rootId ? threadKey(rootId) : channelKey(channelId);
    const found = this.get(key).pending.find((p) => p.localId === localId);
    if (!found) return Promise.resolve();
    const item: PendingSend = { ...found, status: 'sending', ...(confirmBroadcast ? { confirmBroadcast: true } : {}) };
    delete item.askConfirm;
    delete item.refused;
    // "Send without the repeats" after the server said the message has nobody to notify: the mark stays, the persistent notifications go
    if (withoutRepeats) {
      const kept = withoutPersistent(item.priority);
      if (kept) item.priority = kept;
    }
    this.put(key, (t) => ({ ...t, pending: t.pending.map((p) => (p.localId === localId ? item : p)) }));
    return this.deliver(key, channelId, rootId, item);
  }

  discard(channelId: string, rootId: string | null, localId: string): void {
    const key = rootId ? threadKey(rootId) : channelKey(channelId);
    this.put(key, (t) => ({ ...t, pending: t.pending.filter((p) => p.localId !== localId) }));
  }

  private async deliver(key: string, channelId: string, rootId: string | null, start: PendingSend): Promise<void> {
    let item = start;
    try {
      if (item.clip && item.attachments.length === 0) {
        // the clip goes up first; once it is on the server a retry of a failed post does not upload it again
        const file = new File([item.clip.blob], clipFileName(item.clip.mime), { type: item.clip.mime });
        const up = await uploadChannelFile(channelId, file, () => undefined);
        const built = buildVoiceSend({ fileId: up.id, durationMs: item.clip.durationMs, peaks: item.clip.peaks });
        const uploaded: PendingSend = { ...item, body: built.body, voice: built.voice, attachments: [{ id: up.id, name: up.name, size: up.size, mime: up.mime }] };
        item = uploaded;
        this.put(key, (t) => ({ ...t, pending: t.pending.map((p) => (p.localId === uploaded.localId ? uploaded : p)) }));
      }
      const m = await postMessage(channelId, item.body, rootId, item.attachments.map((a) => a.id), item.alsoToChannel === true, item.confirmBroadcast === true, item.voice, item.priority);
      this.applyPosted(asChannelMessage(m, item.attachments), item.localId);
      // the push may have come first and already removed the pending copy; either way it is gone now
      this.put(key, (t) => ({ ...t, pending: t.pending.filter((p) => p.localId !== item.localId) }));
    } catch (err) {
      // refused only because @channel / @here would notify a big room (the room grew since the question, or the question could not be asked): the sentence stays and "Send anyway" confirms it
      const ask = isApiError(err) && err.code === 'broadcast_needs_confirmation' ? err.message : null;
      // refused because a persistent notification has nobody to go to (P49-01): the server's sentence is shown on the unsent row
      const refused = isApiError(err) ? priorityRefusalText(err, item.priority?.persistent === true) : null;
      this.put(key, (t) => ({
        ...t,
        pending: t.pending.map((p) => {
          if (p.localId !== item.localId) return p;
          const next: PendingSend = { ...p, status: 'failed' };
          if (ask) next.askConfirm = ask;
          else delete next.askConfirm;
          if (refused) next.refused = refused;
          else delete next.refused;
          return next;
        }),
      }));
    }
  }

  async edit(channelId: string, rootId: string | null, id: string, body: string, confirmBroadcast = false): Promise<void> {
    const m = await editMessage(channelId, id, body, confirmBroadcast);
    this.mapMessage(channelId, rootId, id, (x) => withEdit(x, m));
  }

  /**
   * "Try again" on a voice message whose transcript failed (the author only): the server queues the job again and answers with the message, which is
   * `pending` once more; the result arrives as a `message.edited` push like the first one.
   */
  async retryTranscript(channelId: string, rootId: string | null, id: string): Promise<void> {
    // an older held copy (the failure) must not be put over what comes next; and a push that arrives while the request is out is newer than its answer
    this.voiceEdits.delete(id);
    const m = await retryVoiceTranscript(id);
    if (this.voiceEdits.has(id)) return;
    this.mapMessage(channelId, rootId, id, (x) => withEdit(x, m));
  }

  async remove(channelId: string, rootId: string | null, id: string): Promise<void> {
    await deleteMessage(channelId, id);
    this.onDeleted(channelId, id, rootId);
  }

  /** Toggle my reaction: shown at once, then settled with what the server answers. */
  async toggleReaction(channelId: string, rootId: string | null, id: string, emoji: string): Promise<void> {
    const current = this.findMessage(channelId, rootId, id)?.reactions.find((r) => r.emoji === emoji);
    const adding = !current?.mine;
    const optimistic = (reactions: readonly ReactionSummary[]): ReactionSummary[] =>
      applyReaction(reactions, { emoji, count: Math.max(0, (current?.count ?? 0) + (adding ? 1 : -1)), added: adding, byMe: true });
    this.mapMessage(channelId, rootId, id, (m) => ({ ...m, reactions: optimistic(m.reactions) }));
    try {
      const res = adding ? await addReaction(channelId, id, emoji) : await removeReaction(channelId, id, emoji);
      this.mapMessage(channelId, rootId, id, (m) => ({ ...m, reactions: res.reactions }));
    } catch {
      this.mapMessage(channelId, rootId, id, (m) => ({ ...m, reactions: current ? applyReaction(m.reactions, { emoji, count: current.count, added: current.mine, byMe: true }) : applyReaction(m.reactions, { emoji, count: 0, added: false, byMe: true }) }));
    }
  }

  /** Ask a poll: the message the server answers with goes into the timeline at once (its push would bring the same). */
  async createPoll(channelId: string, request: CreatePollRequest): Promise<ChannelMessage> {
    const message = await createPoll(channelId, request);
    this.applyPosted(message);
    return message;
  }

  /** Set the reader's vote on a poll to exactly these options (none: withdraw it). Counted on the page at once, then settled with the server's answer. */
  async vote(channelId: string, rootId: string | null, messageId: string, poll: PollView, options: readonly number[]): Promise<void> {
    await this.changeVote(channelId, rootId, messageId, poll, options, options.length === 0 ? withdrawVote : (c, p) => votePoll(c, p, [...options]));
  }

  private async changeVote(
    channelId: string,
    rootId: string | null,
    messageId: string,
    before: PollView,
    options: readonly number[],
    send: (channelId: string, pollId: string) => Promise<{ poll: PollView }>,
  ): Promise<void> {
    this.mapMessage(channelId, rootId, messageId, (m) => (m.poll ? { ...m, poll: withVote(m.poll, options) } : m));
    try {
      const res = await send(channelId, before.id);
      this.mapMessage(channelId, rootId, messageId, (m) => (m.poll ? { ...m, poll: withServerPoll(m.poll, res.poll) } : m));
    } catch (e) {
      // Not put back from a snapshot (a push may have moved the totals meanwhile): the poll is read again. Only if that fails too is the old copy restored.
      let fresh: PollView | null = null;
      try {
        fresh = (await fetchPollResults(channelId, before.id)).poll;
      } catch {
        fresh = null;
      }
      this.mapMessage(channelId, rootId, messageId, (m) => (m.poll ? { ...m, poll: fresh ? { ...withServerPoll(m.poll, fresh), mine: fresh.mine } : before } : m));
      throw e;
    }
  }

  /** The author closes a poll early; the poll on the page takes the closed state the server answers with. */
  async closePoll(channelId: string, rootId: string | null, messageId: string, pollId: string): Promise<void> {
    const res = await closePoll(channelId, pollId);
    this.mapMessage(channelId, rootId, messageId, (m) => (m.poll ? { ...m, poll: withServerPoll(m.poll, res.poll) } : m));
  }

  private findMessage(channelId: string, rootId: string | null, id: string): ChannelMessage | undefined {
    if (rootId === null) return this.timelines.get(channelKey(channelId))?.items.find((m) => m.id === id) ?? this.timelines.get(threadKey(id))?.root ?? undefined;
    return this.timelines.get(threadKey(rootId))?.items.find((m) => m.id === id);
  }

  /** Follow state of an open thread, after the follow route answered. */
  setFollowed(rootId: string, followed: boolean): void {
    if (this.timelines.has(threadKey(rootId))) this.put(threadKey(rootId), (t) => (t.thread ? { ...t, thread: { ...t.thread, followed } } : t));
  }
}

/** A message after an edit: the new text and time, and the voice record (an edited voice message says its transcript is `edited`). */
/** The message without its pin (P31-07). */
function withoutPin(m: ChannelMessage): ChannelMessage {
  const next = { ...m };
  delete next.pinned;
  return next;
}

function withEdit(m: ChannelMessage, next: ChannelMessage): ChannelMessage {
  const voice = next.meta.voice;
  return { ...m, body: next.body, bodyPlain: next.bodyPlain, editedAt: next.editedAt, ...(voice && m.meta.voice ? { meta: { ...m.meta, voice } } : {}) };
}

/** True when `held` is further along than `incoming`: the transcript was written (or failed, or was edited) and `incoming` still says `pending`. */
function isNewerVoice(held: VoiceMeta, incoming: VoiceMeta): boolean {
  return incoming.transcript === 'pending' && held.transcript !== 'pending';
}

function errorOf(e: unknown): { status: number; message: string } {
  return isApiError(e) ? { status: e.status, message: e.message } : { status: 0, message: e instanceof Error ? e.message : 'Something went wrong' };
}

/** The app's store. */
export const channelStore = new ChannelStore();
onPersonChange(() => channelStore.reset());
