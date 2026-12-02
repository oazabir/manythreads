import { describe, expect, it } from 'vitest';
import { readOnlyReason } from '../src/channels/readOnly';

const info = (over: { name?: string; priv?: boolean; archived?: boolean; member?: boolean }) =>
  ({ channel: { name: over.name ?? 'general', private: over.priv ?? false, archivedAt: over.archived ? '2026-11-01T00:00:00.000Z' : null }, isMember: over.member ?? false, canPost: false }) as never;

describe('why a thread cannot be answered (P42-09)', () => {
  it('says an archived channel is closed to everyone, with no way in', () => {
    expect(readOnlyReason(info({ archived: true, member: true }))).toEqual({ text: '#general is archived, so this thread is closed. Nobody can reply.', canJoin: false });
  });
  it('offers to join an open channel the person is not in', () => {
    expect(readOnlyReason(info({ member: false }))).toEqual({ text: 'You can read this thread, but you are not in #general. Join the channel to reply.', canJoin: true });
  });
  it('does not offer to join a private channel', () => {
    const r = readOnlyReason(info({ priv: true, name: '#eng-leads' }));
    expect(r.canJoin).toBe(false);
    expect(r.text).toContain('#eng-leads is a private channel you are not in');
  });
  it('says a member with a read-only grant has no permission to post', () => {
    expect(readOnlyReason(info({ member: true }))).toEqual({ text: 'You can read #general, but you have no permission to post in it. Ask a channel manager.', canJoin: false });
  });
});
