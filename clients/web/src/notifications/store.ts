import {
  DEFAULT_NOTIFICATION_PREFS,
  NotificationCreatedPush,
  NotificationReadPush,
  type MarkNotificationsReadRequest,
  type Notification as InboxItem,
  type NotificationPrefs,
} from '@manythreads/shared';
import { isApiError } from '../api/client';
import {
  fetchNotificationPrefs,
  fetchNotificationSummary,
  fetchNotifications,
  markNotificationsRead,
  saveNotificationPrefs,
} from '../api/endpoints';
import { onPersonChange } from '../app/caches';
import { laterStore } from '../later/store';
import type { Push, RealtimeClient } from '../realtime/socket';
import { inDesktopApp } from './push';
import { mentionedChannelIds, splitUnread, type UnreadRow } from './model';

/*
 * The bell's data (PLAN P3-16, docs/plugins/notifications.md): the unread count from `GET /api/notifications/summary` kept live by
 * `notification.created` / `notification.read`, the list the popover shows, and the person's settings. The summary route belongs to the
 * notifications plugin, so the bell feature-detects it: a server without it answers 404 and the bell stays out of the header.
 * A push is a hint, `GET /summary` the authoritative count (a reconnect refetches it).
 */

export type NotificationsSnapshot = {
  /** The server has the notifications plugin (known after the first summary answer). */
  supported: boolean;
  /** Everything unread, as the server counts it. */
  unread: number;
  /** Of `unread`, how many are background news (a message in a channel set to "all"): shown as a grey dot, not in the red number. */
  activity: number;
  /** Channels and direct messages with an unread mention of the person (the red badge in Jump to). */
  mentionChannels: readonly string[];
  items: readonly InboxItem[];
  /** `idle` until the popover is first opened. */
  itemsStatus: 'idle' | 'loading' | 'ok' | 'error';
  prefs: NotificationPrefs | null;
};

const INITIAL: NotificationsSnapshot = { supported: false, unread: 0, activity: 0, mentionChannels: [], items: [], itemsStatus: 'idle', prefs: null };
const PAGE = 30;
/** How many unread rows the store asks for to split the count (more than this is rare; the total still comes from the summary). */
const UNREAD_WINDOW = 100;

/** What the browser says about operating-system alerts (`unsupported` when there is no Notification API, e.g. an old WebView). */
export type BrowserAlerts = 'unsupported' | 'default' | 'granted' | 'denied';
export function browserAlerts(): BrowserAlerts {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    const p = Notification.permission;
    return p === 'granted' || p === 'denied' ? p : 'default';
  } catch {
    return 'unsupported';
  }
}

/** The line a notification makes in the popover and in an operating-system alert. */
export function notificationTitle(n: Pick<InboxItem, 'kind' | 'actorName' | 'channelName'> & { keyword?: string | null }): string {
  const where = n.channelName ? ` in #${n.channelName.replace(/^#/, '')}` : '';
  if (n.kind === 'mention') return n.keyword ? `${n.actorName} wrote “${n.keyword}”${where}` : `${n.actorName} mentioned you${where}`;
  if (n.kind === 'reply') return `${n.actorName} replied in a thread${where}`;
  if (n.kind === 'message') return `${n.actorName}${where}`;
  if (n.kind === 'reminder') return `Reminder: ${n.actorName}${where}`;
  if (n.kind === 'meeting_actions') return `${n.actorName} gave you action items${where}`;
  if (n.kind === 'meeting_soon') return `A meeting starts in 5 minutes${where}`;
  if (n.kind === 'meeting_invite') return `${n.actorName} invited you to a call${where}`;
  // the team schedule (P36-06, P36-07): the preview names the meeting and its time
  if (n.kind === 'appointment_invite') return `${n.actorName} invited you to a meeting`;
  if (n.kind === 'appointment_soon') return 'A meeting starts in 5 minutes';
  // a question a bot waits on (P42-01): the preview says what it wants to do
  if (n.kind === 'approval') return `${n.actorName} is waiting for your answer${where}`;
  return `${n.actorName} sent you a message`;
}

export class NotificationStore {
  private snap: NotificationsSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private detach: Array<() => void> = [];
  private absent = false;
  /** Ids already counted, also while the list was never opened: a reply that became a mention is the same row, not a new one. */
  private readonly counted = new Set<string>();
  private settle: ReturnType<typeof setTimeout> | null = null;
  /** The unread rows the store knows of, by id: what splits the count into the red number and the grey dot. */
  private readonly unreadRows = new Map<string, UnreadRow>();

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
  snapshot = (): NotificationsSnapshot => this.snap;
  private set(next: Partial<NotificationsSnapshot>): void {
    this.snap = { ...this.snap, ...next };
    for (const l of [...this.listeners]) l();
  }

  /** Puts the split of the count and the mention channels back in step with the rows the store knows of. */
  private derive(extra: Partial<NotificationsSnapshot> = {}): Partial<NotificationsSnapshot> {
    const unread = extra.unread ?? this.snap.unread;
    return { ...extra, activity: splitUnread(unread, this.unreadRows.values()).activity, mentionChannels: mentionedChannelIds(this.unreadRows.values()) };
  }

  reset(): void {
    this.absent = false;
    this.counted.clear();
    this.unreadRows.clear();
    this.snap = INITIAL;
    for (const l of [...this.listeners]) l();
  }

  attach(client: RealtimeClient): void {
    this.detach.forEach((d) => d());
    this.detach = [
      client.onPush((p) => this.handlePush(p)),
      client.onReconnected(() => {
        void this.refreshSummary();
        if (this.snap.itemsStatus === 'ok') void this.loadItems();
      }),
    ];
  }

  handlePush(push: Push): void {
    if (push.type === 'notification.created') {
      const p = NotificationCreatedPush.safeParse(push.payload);
      if (!p.success) return;
      const { notification, browser } = p.data;
      const known = this.counted.has(notification.id) || this.snap.items.some((n) => n.id === notification.id);
      this.counted.add(notification.id);
      if (this.counted.size > 1_000) this.counted.delete(this.counted.values().next().value as string);
      // upsert by id: a reply or dm that became a mention replaces its row; only a new id raises the badge
      const items = known ? this.snap.items.map((n) => (n.id === notification.id ? notification : n)) : [notification, ...this.snap.items];
      if (notification.readAt === null) this.unreadRows.set(notification.id, { kind: notification.kind, channelId: notification.channelId });
      else this.unreadRows.delete(notification.id);
      this.set(
        this.derive({
          supported: true,
          items: this.snap.itemsStatus === 'ok' || known ? items : this.snap.items,
          unread: known || notification.readAt !== null ? this.snap.unread : this.snap.unread + 1,
        }),
      );
      if (!known && browser) raiseAlert(notification);
      // a reminder falling due moves its item to the top of Later
      if (!known && notification.kind === 'reminder') void laterStore.load(true);
      // the push is a hint, the summary the count: settle any drift a moment later
      if (this.settle) clearTimeout(this.settle);
      this.settle = setTimeout(() => void this.refreshSummary(), 1_500);
    } else if (push.type === 'notification.read') {
      const p = NotificationReadPush.safeParse(push.payload);
      if (!p.success) return;
      const at = new Date().toISOString();
      const ids = new Set<string>(p.data.ids);
      if (p.data.all) this.unreadRows.clear();
      else for (const id of ids) this.unreadRows.delete(id);
      this.set(
        this.derive({
          unread: p.data.unreadCount,
          items: this.snap.items.map((n) => (n.readAt === null && (p.data.all || ids.has(n.id)) ? { ...n, readAt: at } : n)),
        }),
      );
    }
  }

  async refreshSummary(): Promise<void> {
    if (this.absent) return;
    try {
      const s = await fetchNotificationSummary();
      this.set({ supported: true, ...this.derive({ unread: s.unreadCount }) });
      void this.syncUnreadRows(s.unreadCount);
    } catch (e) {
      if (isApiError(e) && (e.status === 404 || e.status === 403)) this.absent = true;
    }
  }

  /** Re-reads which rows are unread (the newest hundred), so the count can be split into the red number and the grey dot. */
  private async syncUnreadRows(total: number): Promise<void> {
    if (total === 0) {
      this.unreadRows.clear();
      this.set(this.derive());
      return;
    }
    try {
      const page = await fetchNotifications({ limit: UNREAD_WINDOW, unread: true });
      this.unreadRows.clear();
      for (const n of page.items) if (n.readAt === null) this.unreadRows.set(n.id, { kind: n.kind, channelId: n.channelId });
      this.set(this.derive());
    } catch {
      /* the total is still right; the split keeps what it knew */
    }
  }

  async loadItems(): Promise<void> {
    if (this.snap.itemsStatus !== 'ok') this.set({ itemsStatus: 'loading' });
    try {
      const page = await fetchNotifications({ limit: PAGE });
      for (const n of page.items) this.counted.add(n.id);
      this.set({ items: page.items, itemsStatus: 'ok' });
    } catch {
      this.set({ itemsStatus: this.snap.items.length > 0 ? 'ok' : 'error' });
    }
  }

  /** Mark some (or, with no ids, all) read: the badge drops at once, the server's count settles it. */
  async markRead(ids?: readonly string[]): Promise<void> {
    const at = new Date().toISOString();
    const wanted = ids ? new Set(ids) : null;
    const fresh = this.snap.items.filter((n) => n.readAt === null && (wanted === null || wanted.has(n.id)));
    if (wanted !== null && fresh.length === 0) return;
    if (wanted === null) this.unreadRows.clear();
    else for (const id of wanted) this.unreadRows.delete(id);
    this.set(
      this.derive({
        items: this.snap.items.map((n) => (n.readAt === null && (wanted === null || wanted.has(n.id)) ? { ...n, readAt: at } : n)),
        unread: wanted === null ? 0 : Math.max(0, this.snap.unread - fresh.length),
      }),
    );
    try {
      const res = await markNotificationsRead(wanted === null ? { all: true } : { ids: [...wanted] as Extract<MarkNotificationsReadRequest, { ids: unknown }>['ids'] });
      this.set(this.derive({ unread: res.unreadCount }));
    } catch {
      void this.refreshSummary();
    }
  }

  async loadPrefs(): Promise<void> {
    if (this.snap.prefs) return;
    try {
      this.set({ prefs: await fetchNotificationPrefs() });
    } catch {
      /* the popover then does not offer the alerts row */
    }
  }

  /** Turn the in-app notification of one kind on or off (the Notifications settings). */
  async setInApp(kind: 'mention' | 'reply' | 'dm' | 'approval', on: boolean): Promise<void> {
    if (!this.snap.prefs) await this.loadPrefs();
    const cur = this.snap.prefs ?? DEFAULT_NOTIFICATION_PREFS;
    const next: NotificationPrefs = { ...cur, [kind]: { ...cur[kind], inApp: on } };
    this.set({ prefs: next });
    try {
      this.set({ prefs: await saveNotificationPrefs(next) });
    } catch {
      this.set({ prefs: cur });
      throw new Error('Could not save the setting');
    }
  }

  /** Turn operating-system alerts on or off for every kind (the popover's "Allow browser alerts?"). */
  async setBrowserAlerts(on: boolean): Promise<void> {
    const cur = this.snap.prefs ?? DEFAULT_NOTIFICATION_PREFS;
    const next: NotificationPrefs = {
      mention: { ...cur.mention, browser: on },
      reply: { ...cur.reply, browser: on },
      dm: { ...cur.dm, browser: on },
      approval: { ...cur.approval, browser: on },
      mutedChannels: cur.mutedChannels,
    };
    this.set({ prefs: next });
    try {
      this.set({ prefs: await saveNotificationPrefs(next) });
    } catch {
      this.set({ prefs: cur });
      throw new Error('Could not save the setting');
    }
  }
}

/**
 * Whether the person is looking at the app. Inside the desktop app the shell reports the real window focus, because WebView2 keeps
 * saying "visible" and focused after the window is minimised or another app is in front.
 */
function lookingAtApp(): boolean {
  if (inDesktopApp()) {
    const focused = (window as unknown as { __manythreadsDesktopFocused?: unknown }).__manythreadsDesktopFocused;
    if (typeof focused === 'boolean') return focused;
  }
  return document.visibilityState === 'visible' && document.hasFocus();
}

/** The operating-system alert for a live notification, only when the person allowed them and is looking elsewhere. */
function raiseAlert(n: InboxItem): void {
  try {
    if (browserAlerts() !== 'granted') return;
    if (lookingAtApp()) return;
    new Notification(notificationTitle(n), { body: n.preview, tag: n.id });
  } catch {
    /* some WebViews have the constructor but refuse it: the in-app badge still shows */
  }
}

export const notificationStore = new NotificationStore();
onPersonChange(() => notificationStore.reset());
