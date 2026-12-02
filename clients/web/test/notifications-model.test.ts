import { describe, expect, it } from 'vitest';
import type { Notification } from '@manythreads/shared';
import { DEFAULT_NOTIFICATION_PREFS } from '@manythreads/shared';
import { approvalTarget, forTab, groupByDay, isActivityKind } from '../src/notifications/model';
import { notificationTitle } from '../src/notifications/store';

const n = (id: string, createdAt: string, readAt: string | null): Notification => ({ id, createdAt, readAt }) as unknown as Notification;
const now = new Date(2026, 10, 6, 12, 0, 0);

describe('bell model', () => {
  const items = [n('1', new Date(2026, 10, 6, 9).toISOString(), null), n('2', new Date(2026, 10, 5, 9).toISOString(), 'x'), n('3', new Date(2026, 10, 5, 8).toISOString(), null), n('4', new Date(2026, 9, 1).toISOString(), null)];
  it('Unread keeps unread items', () => {
    expect(forTab(items, 'unread').map((i) => i.id)).toEqual(['1', '3', '4']);
    expect(forTab(items, 'all')).toHaveLength(4);
  });
  it('groups by day in order', () => {
    expect(groupByDay(items, now).map((g) => [g.day, g.items.length])).toEqual([['Today', 1], ['Yesterday', 2], ['Earlier', 1]]);
    expect(groupByDay([], now)).toEqual([]);
  });
});

describe('bell model boundaries', () => {
  it('Unread is empty when everything is read, All keeps order', () => {
    const all = [n('1', new Date(2026, 10, 6, 9).toISOString(), 'r'), n('2', new Date(2026, 10, 6, 8).toISOString(), 'r')];
    expect(forTab(all, 'unread')).toEqual([]);
    expect(forTab(all, 'all').map((i) => i.id)).toEqual(['1', '2']);
  });
  it('starts a new group when the day returns, and cuts at midnight and 7 days', () => {
    const items = [n('a', new Date(2026, 10, 6, 0, 0).toISOString(), null), n('b', new Date(2026, 10, 5, 23, 59).toISOString(), null), n('c', new Date(2026, 10, 6, 1).toISOString(), null), n('d', new Date(2026, 9, 30, 12).toISOString(), null)];
    expect(groupByDay(items, now).map((g) => [g.day, g.items.map((i) => i.id)])).toEqual([['Today', ['a']], ['Yesterday', ['b']], ['Today', ['c']], ['Earlier', ['d']]]);
  });
});

describe('a question a bot waits on (P42-01)', () => {
  const root = '01a2365c-ea5d-7646-99bb-131fc054166b';
  it('opens the thread it was asked in, and the channel when it was not asked in a thread', () => {
    expect(approvalTarget({ kind: 'approval', refType: 'approval', threadRootId: root as never })).toBe(root);
    expect(approvalTarget({ kind: 'approval', refType: 'approval', threadRootId: null })).toBeNull();
    expect(approvalTarget({ kind: 'mention', refType: 'message', threadRootId: root as never })).toBeNull();
  });

  it('is worded as the bot waiting, with the channel when there is one', () => {
    expect(notificationTitle({ kind: 'approval', actorName: 'Committer', channelName: 'dev' })).toBe('Committer is waiting for your answer in #dev');
    expect(notificationTitle({ kind: 'approval', actorName: 'Committer', channelName: null })).toBe('Committer is waiting for your answer');
  });

  it('is addressed to the person: it counts in the red number, not the grey dot', () => {
    expect(isActivityKind('approval')).toBe(false);
  });

  it('is on in the settings by default, in the app and in the browser', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.approval).toEqual({ inApp: true, browser: true });
  });
});
