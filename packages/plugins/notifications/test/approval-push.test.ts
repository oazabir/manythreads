import { describe, expect, it } from 'vitest';
import { approvalPreview } from '../src/approval.ts';
import { prefKey } from '../src/prefs.ts';
import { PRIVATE_BODY, buildPushPayload, type PushFacts } from '../src/push.ts';

// P42-01: the line and the browser push of a question a bot waits on. Who is told, and when it is cleared, is tested with the approvals plugin (approvals/test/approvals.test.ts).

const base: PushFacts = {
  notificationId: '0198f000-0000-7000-8000-000000000001',
  kind: 'approval',
  keyword: null,
  actorName: 'Committer',
  preview: 'pages.write · pages/release.md',
  channelId: '0198f000-0000-7000-8000-0000000000aa',
  channelKind: 'channel',
  channelName: 'dev',
  channelPrivate: false,
  messageId: '0198f000-0000-7000-8000-0000000000bb',
  threadRootId: '0198f000-0000-7000-8000-0000000000cc',
};

describe('the line under the bot\'s name', () => {
  it('is the approval\'s own summary, one line, cut at 140 characters', () => {
    expect(approvalPreview('pages.write · pages/release.md')).toBe('pages.write · pages/release.md');
    expect(approvalPreview('  two \n lines  ')).toBe('two lines');
    expect([...approvalPreview('x'.repeat(400))]).toHaveLength(140);
    expect(approvalPreview('   ')).toBe('A question is waiting for your answer');
  });
  it('has a setting of its own', () => {
    expect(prefKey('approval')).toBe('approval');
  });
});

describe('the push', () => {
  it('says who is waiting, names an open channel, and opens the thread it was asked in (the message and the thread)', () => {
    const p = buildPushPayload(base);
    expect(p.title).toBe('Committer is waiting for your answer in #dev');
    expect(p.body).toBe('pages.write · pages/release.md');
    expect(p.url).toBe(`/open?channel=${base.channelId}&message=${base.threadRootId}&root=${base.threadRootId}`);
  });
  it('opens only the channel when the question was not asked in a thread', () => {
    expect(buildPushPayload({ ...base, threadRootId: null }).url).toBe(`/open?channel=${base.channelId}`);
  });
  it('keeps a private channel\'s name and text off the lock screen', () => {
    const p = buildPushPayload({ ...base, channelPrivate: true, channelName: 'secret-launch', preview: 'pages.write · pages/secret-launch.md' });
    expect(p.title).toBe('Committer is waiting for your answer');
    expect(p.body).toBe(PRIVATE_BODY);
    expect(JSON.stringify(p)).not.toContain('secret-launch');
  });
});
