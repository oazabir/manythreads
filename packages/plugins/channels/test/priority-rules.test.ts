import type { PluginTx } from '@manythreads/sdk';
import { describe, expect, it } from 'vitest';
import { decidePriority, priorityOf, type PostMessageInput } from '../src/service.ts';
import type { ChannelRow } from '../src/rows.ts';

// P49-01: who may carry a mark, decided without a database: only a person's top-level message in a channel or a direct message.

const tx = (kind: 'person' | 'bot' | 'system'): PluginTx => ({ actor: { kind } }) as unknown as PluginTx;
const channel = (kind: string): ChannelRow => ({ kind }) as unknown as ChannelRow;
const input = (over: Partial<PostMessageInput> = {}): PostMessageInput => ({
  channelId: 'c',
  body: 'x',
  priority: { level: 'urgent', requestAck: true, persistent: false },
  ...over,
});

describe('decidePriority', () => {
  it("gives a person's top-level message in a channel or a direct message the mark the sender chose", () => {
    expect(decidePriority(tx('person'), channel('channel'), input())).toEqual({ level: 'urgent', ack: true, persistent: false });
    expect(decidePriority(tx('person'), channel('dm'), input({ priority: { level: 'important', requestAck: false, persistent: false } }))).toEqual({ level: 'important', ack: false, persistent: false });
  });

  it('stores nothing for a standard choice or for none', () => {
    expect(decidePriority(tx('person'), channel('channel'), input({ priority: { level: 'standard', requestAck: false, persistent: false } }))).toBeUndefined();
    expect(decidePriority(tx('person'), channel('channel'), input({ priority: undefined }))).toBeUndefined();
    expect(decidePriority(tx('bot'), channel('channel'), input({ priority: undefined }))).toBeUndefined();
  });

  it('refuses a bot, the platform, a reply, a voice message and a chat with a bot, each in a plain sentence', () => {
    expect(() => decidePriority(tx('bot'), channel('channel'), input())).toThrow(/only a person/);
    expect(() => decidePriority(tx('system'), channel('channel'), input())).toThrow(/only a person/);
    expect(() => decidePriority(tx('person'), channel('channel'), input({ systemAuthorId: 'a' }))).toThrow(/only a person/);
    expect(() => decidePriority(tx('person'), channel('channel'), input({ threadRootId: 'r' }))).toThrow(/reply in a thread/);
    expect(() => decidePriority(tx('person'), channel('channel'), input({ voice: {} as never }))).toThrow(/voice message/);
    expect(() => decidePriority(tx('person'), channel('bot_conversation'), input())).toThrow(/channel or a direct message/);
  });
});

describe('priorityOf', () => {
  it('reads the stored mark and ignores a value that does not read', () => {
    expect(priorityOf({ priority: { level: 'urgent', ack: true, persistent: true } })).toEqual({ level: 'urgent', ack: true, persistent: true });
    expect(priorityOf({ priority: { level: 'urgent' } })).toBeUndefined();
    expect(priorityOf({ priority: 'urgent' })).toBeUndefined();
    expect(priorityOf({})).toBeUndefined();
  });
});
