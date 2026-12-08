import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelMessage, MessageAckSummary } from '@manythreads/shared';
import { setTransport, type TransportRequest } from '../src/api/client';
import { attachItems, type AttachEnv } from '../src/channels/composerAttach';
import { formatBarVisible } from '../src/channels/formatBar';
import {
  ACK_REFETCH_MS, EMPTY_ACK, NEEDS_PEOPLE_TEXT, NO_PRIORITY, ackButtonText, ackCountText, ackFailureText, ackLine, ackNow, ackOf, applyAckPush, buttonName, buttonWord, checkApply,
  mentionsSomeone, messageLabel, normalize, persistentReason, persistentRefusal, priorityRefusalText, priorityRequest, withAck, withLevel, withPersistent, withoutPersistent,
} from '../src/channels/priority';
import { ChannelStore, asChannelMessage, channelKey } from '../src/channels/store';

const uuid = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const CH = uuid(900);
const WS = uuid(901);
const ME = uuid(1);
const THEM = uuid(2);

const urgentAck = { level: 'urgent', requestAck: true, persistent: false } as const;

describe('what Apply allows', () => {
  it('a standard message asks for nothing: choosing Standard clears the switches', () => {
    expect(withLevel({ level: 'urgent', requestAck: true, persistent: true }, 'standard')).toEqual(NO_PRIORITY);
    expect(withAck(NO_PRIORITY, true)).toEqual(NO_PRIORITY);
    expect(withPersistent(NO_PRIORITY, true)).toEqual(NO_PRIORITY);
  });

  it('persistent notifications are for Urgent only: Important cannot turn them on, and leaving Urgent turns them off', () => {
    expect(withPersistent({ level: 'important', requestAck: true, persistent: false }, true).persistent).toBe(false);
    expect(withLevel({ level: 'urgent', requestAck: true, persistent: true }, 'important')).toEqual({ level: 'important', requestAck: true, persistent: false });
    expect(withPersistent(urgentAck, true)).toEqual({ level: 'urgent', requestAck: true, persistent: true });
    expect(normalize({ level: 'important', requestAck: false, persistent: true }).persistent).toBe(false);
  });

  it('says in plain words why a switch cannot be used', () => {
    expect(persistentReason('urgent')).toBeNull();
    expect(persistentReason('important')).toMatch(/only an urgent message/i);
    expect(persistentReason('standard')).toMatch(/choose urgent/i);
  });

  it('a channel message that asks for persistent notifications must mention someone; a direct message always has someone', () => {
    const persistent = { level: 'urgent', requestAck: false, persistent: true } as const;
    expect(persistentRefusal(persistent, { direct: false, text: 'the build is down' })).toBe(NEEDS_PEOPLE_TEXT);
    expect(persistentRefusal(persistent, { direct: false, text: 'the build is down @ana' })).toBeNull();
    expect(persistentRefusal(persistent, { direct: false, text: '@channel the build is down' })).toBeNull();
    expect(persistentRefusal(persistent, { direct: true, text: 'the build is down' })).toBeNull();
    expect(persistentRefusal(urgentAck, { direct: false, text: 'no mention needed without persistent' })).toBeNull();
  });

  it('an @ that is not a mention does not count (an e-mail address, a lone @)', () => {
    expect(mentionsSomeone('write to ana@example.com')).toBe(false);
    expect(mentionsSomeone('@ later')).toBe(false);
    expect(mentionsSomeone('(@ana) please')).toBe(true);
    expect(mentionsSomeone('ping @ana')).toBe(true);
  });

  it('Apply takes the choice when it holds together and refuses with a sentence when it does not', () => {
    const ok = checkApply({ level: 'urgent', requestAck: true, persistent: true }, { direct: false, text: 'hi @ana' });
    expect(ok).toEqual({ ok: true, choice: { level: 'urgent', requestAck: true, persistent: true } });
    const no = checkApply({ level: 'urgent', requestAck: true, persistent: true }, { direct: false, text: 'hi' });
    expect(no).toEqual({ ok: false, text: NEEDS_PEOPLE_TEXT });
  });
});

describe('the request that goes out', () => {
  it('a standard message sends no priority at all', () => {
    expect(priorityRequest(NO_PRIORITY)).toBeUndefined();
    expect(priorityRequest({ level: 'standard', requestAck: true, persistent: true })).toBeUndefined();
  });

  it('an Important or Urgent message sends the three fields, made consistent', () => {
    expect(priorityRequest(urgentAck)).toEqual({ level: 'urgent', requestAck: true, persistent: false });
    expect(priorityRequest({ level: 'important', requestAck: false, persistent: true })).toEqual({ level: 'important', requestAck: false, persistent: false });
  });

  it('the server\'s refusal for nobody to notify is shown in its own words, with ours as the fallback', () => {
    expect(priorityRefusalText({ code: 'persistent_needs_people', message: 'Mention someone first.' })).toBe('Mention someone first.');
    expect(priorityRefusalText({ code: 'persistent_needs_people', message: '' })).toBe(NEEDS_PEOPLE_TEXT);
    expect(priorityRefusalText({ code: 'internal', status: 500, message: 'down' })).toBeNull();
    expect(priorityRefusalText(null)).toBeNull();
    // the page reads a closed list of error codes: a 400 on a persistent message is the same refusal whatever the code arrived as
    expect(priorityRefusalText({ code: 'validation_failed', status: 400, message: 'Mention someone first.' }, true)).toBe('Mention someone first.');
    expect(priorityRefusalText({ code: 'internal', status: 400, message: 'Request failed (400)' }, true)).toBe(NEEDS_PEOPLE_TEXT);
    expect(priorityRefusalText({ code: 'validation_failed', status: 400, message: 'The text is too long.' }, false)).toBeNull();
  });

  it('"send without the repeats" keeps the mark and drops the persistent notifications', () => {
    expect(withoutPersistent({ level: 'urgent', requestAck: true, persistent: true })).toEqual(urgentAck);
    expect(withoutPersistent(undefined)).toBeUndefined();
  });
});

describe('the words', () => {
  it('names the button after the choice', () => {
    expect(buttonName(NO_PRIORITY)).toBe('Message priority');
    expect(buttonName(urgentAck)).toBe('Message priority: Urgent, acknowledgement requested');
    expect(buttonName({ level: 'urgent', requestAck: true, persistent: true })).toBe('Message priority: Urgent, acknowledgement requested, persistent notifications');
    expect(buttonName({ level: 'important', requestAck: false, persistent: false })).toBe('Message priority: Important');
    expect(buttonWord(NO_PRIORITY)).toBeNull();
    expect(buttonWord(urgentAck)).toBe('Urgent');
  });

  it('the label beside the time', () => {
    expect(messageLabel({ level: 'urgent' })).toBe('URGENT');
    expect(messageLabel({ level: 'important' })).toBe('IMPORTANT');
    expect(messageLabel(undefined)).toBeNull();
  });

  it('the acknowledgement line: the count, and for the author the wait', () => {
    expect(ackCountText(3)).toBe('3 acknowledged');
    expect(ackLine({ count: 3, mine: false, people: [] }, false)).toBe('3 acknowledged');
    expect(ackLine(EMPTY_ACK, true)).toBe('Waiting for acknowledgement');
    expect(ackLine(EMPTY_ACK, false)).toBeNull();
    expect(ackButtonText(false)).toBe('Acknowledge');
    expect(ackButtonText(true)).toBe('Acknowledged');
    expect(ackFailureText({ code: 'no_ack_requested', status: 409 })).toMatch(/does not ask/);
    expect(ackFailureText({ code: 'conflict', status: 409 })).toMatch(/does not ask/);
    expect(ackFailureText({ status: 500 })).toMatch(/try again/i);
  });
});

describe('the composer around the menu', () => {
  it('the formatting bar stays drawn while a mark is chosen, so its button says so', () => {
    expect(formatBarVisible({ pinned: false, focusInside: false, hasText: false })).toBe(false);
    expect(formatBarVisible({ pinned: false, focusInside: false, hasText: false, marked: true })).toBe(true);
  });

  it('Send later is kept in the Attach menu but says why it cannot be used while a mark is chosen', () => {
    const env: AttachEnv = { files: true, capture: true, polls: true, sendLater: true, hasText: true, hasFiles: false, busy: false, formatShown: false };
    const later = (e: AttachEnv) => attachItems(e).find((i) => i.entry.id === 'send-later');
    expect(later(env)?.blocked).toBeNull();
    expect(later({ ...env, marked: true })?.blocked).toMatch(/no priority mark/);
  });
});

describe('the acknowledgement count follows the push', () => {
  const ack = (count: number, mine: boolean, names = count): MessageAckSummary => ({ count, mine, people: Array.from({ length: Math.min(5, names) }, (_, i) => ({ actorId: uuid(700 + i), kind: 'person', displayName: `P${i}` })) as MessageAckSummary['people'] });

  it('someone else pressed: the count moves, `mine` stays, the faces are cut to the count', () => {
    expect(applyAckPush(ack(2, false), { acked: true, count: 3, byMe: false })).toMatchObject({ count: 3, mine: false });
    expect(applyAckPush(ack(3, false), { acked: false, count: 1, byMe: false }).people).toHaveLength(1);
  });

  it('the reader pressed (in another tab): `mine` follows', () => {
    expect(applyAckPush(ack(0, false), { acked: true, count: 1, byMe: true })).toMatchObject({ count: 1, mine: true });
    expect(applyAckPush(ack(1, true), { acked: false, count: 0, byMe: true })).toMatchObject({ count: 0, mine: false, people: [] });
  });

  it('a message that held no summary yet starts from an empty one, and no name is made up', () => {
    expect(applyAckPush(undefined, { acked: true, count: 4, byMe: false })).toEqual({ count: 4, mine: false, people: [] });
  });

  it('pressing counts at once and never goes below zero, and pressing twice does nothing', () => {
    expect(ackNow(ack(2, false), true)).toMatchObject({ count: 3, mine: true });
    expect(ackNow(ack(3, true), true)).toMatchObject({ count: 3, mine: true });
    expect(ackNow(ack(1, true), false)).toMatchObject({ count: 0, mine: false });
    expect(ackNow(ack(0, false), false).count).toBe(0);
  });

  it('a fresh message that asked for acknowledgements has an empty summary; one that did not has none', () => {
    expect(ackOf({ meta: { priority: { level: 'urgent', ack: true, persistent: false } } })).toEqual(EMPTY_ACK);
    expect(ackOf({ meta: { priority: { level: 'urgent', ack: false, persistent: false } } })).toBeUndefined();
    expect(ackOf({ meta: {} })).toBeUndefined();
  });
});

// ---- the store ----------------------------------------------------------------------------------------------------------------------

function msg(n: number, over: Partial<ChannelMessage> = {}): ChannelMessage {
  return {
    id: uuid(100 + n),
    workspaceId: WS,
    channelId: CH,
    authorId: THEM,
    body: `message ${n}`,
    bodyPlain: `message ${n}`,
    threadRootId: null,
    editedAt: null,
    deletedAt: null,
    meta: { priority: { level: 'urgent', ack: true, persistent: false } },
    createdAt: `2026-12-08T08:${String(10 + n).padStart(2, '0')}:00.000Z`,
    reactions: [],
    replyCount: 0,
    lastReplyAt: null,
    ack: { count: 1, mine: false, people: [{ actorId: THEM, kind: 'person', displayName: 'Them' }] },
    ...over,
  } as ChannelMessage;
}

type Handler = (req: TransportRequest) => { status: number; body: unknown };
function serve(handler: Handler): TransportRequest[] {
  const seen: TransportRequest[] = [];
  setTransport(async (req) => {
    seen.push(req);
    return handler(req);
  });
  return seen;
}
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('the store', () => {
  let store: ChannelStore;
  beforeEach(() => {
    store = new ChannelStore();
    store.setSelf(ME);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const push = (actorId: string, acked: boolean, count: number): void =>
    store.handlePush({ type: 'message.ack_changed', id: `a${count}`, payload: { channelId: CH, messageId: msg(1).id, actorId, acked, count } });

  it('a push updates the count in every open copy; the one for the reader moves `mine`; the list is read again once, not invented', async () => {
    const m = msg(1);
    const seen = serve((req) => (req.url.startsWith(`/api/channels/${CH}/messages/${m.id}`) ? { status: 200, body: { ...m, ack: { count: 3, mine: false, people: [] } } } : { status: 200, body: { items: [m], nextCursor: null } }));
    await store.loadChannel(CH);
    vi.useFakeTimers();
    push(THEM, true, 2);
    push(THEM, true, 3);
    expect(store.get(channelKey(CH)).items[0]?.ack).toMatchObject({ count: 3, mine: false });
    const reads = (): number => seen.filter((r) => r.method === 'GET' && r.url === `/api/channels/${CH}/messages/${m.id}`).length;
    expect(reads()).toBe(0);
    await vi.advanceTimersByTimeAsync(ACK_REFETCH_MS + 50);
    expect(reads()).toBe(1);
    expect(store.get(channelKey(CH)).items[0]?.ack?.count).toBe(3);

    push(ME, true, 4);
    expect(store.get(channelKey(CH)).items[0]?.ack).toMatchObject({ count: 4, mine: true });
  });

  it('a push about a message nobody has open reads nothing', async () => {
    const seen = serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    await store.loadChannel(CH);
    vi.useFakeTimers();
    push(THEM, true, 1);
    await vi.advanceTimersByTimeAsync(ACK_REFETCH_MS + 50);
    expect(seen.filter((r) => r.url.includes('/messages/')).length).toBe(0);
  });

  it('Acknowledge counts at once, settles with the server\'s summary and goes back when it is refused', async () => {
    const m = msg(1);
    serve(() => ({ status: 200, body: { items: [m], nextCursor: null } }));
    await store.loadChannel(CH);
    const summary = { count: 2, mine: true, people: [{ actorId: ME, kind: 'person', displayName: 'Me' }] };
    const seen = serve(() => ({ status: 200, body: summary }));
    await store.setAck(CH, null, m.id, true);
    expect(seen[0]).toMatchObject({ method: 'POST', url: `/api/channels/${CH}/messages/${m.id}/ack` });
    expect(store.get(channelKey(CH)).items[0]?.ack).toEqual(summary);

    serve(() => ({ status: 409, body: { error: { code: 'conflict', message: 'No acknowledgement was asked for.' } } }));
    await expect(store.setAck(CH, null, m.id, false)).rejects.toMatchObject({ status: 409 });
    expect(store.get(channelKey(CH)).items[0]?.ack).toEqual(summary);
  });

  it('Undo takes the acknowledgement back; an answer with no summary makes the page read the message', async () => {
    const m = msg(1, { ack: { count: 1, mine: true, people: [] } });
    serve(() => ({ status: 200, body: { items: [m], nextCursor: null } }));
    await store.loadChannel(CH);
    const seen = serve((req) => (req.method === 'DELETE' ? { status: 200, body: { ok: true } } : { status: 200, body: { ...m, ack: { count: 0, mine: false, people: [] } } }));
    await store.setAck(CH, null, m.id, false);
    expect(seen.map((r) => r.method)).toEqual(['DELETE', 'GET']);
    expect(store.get(channelKey(CH)).items[0]?.ack).toEqual({ count: 0, mine: false, people: [] });
  });

  it('a message sent with a mark carries it in the request, and a failed send keeps it for the retry', async () => {
    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    await store.loadChannel(CH);
    const seen = serve(() => ({ status: 500, body: { error: { code: 'internal', message: 'down' } } }));
    await store.send(CH, null, 'hello @ana', [], false, false, { level: 'urgent', requestAck: true, persistent: true });
    expect(JSON.parse(seen[0]?.body ?? '{}')).toMatchObject({ body: 'hello @ana', priority: { level: 'urgent', requestAck: true, persistent: true } });
    const [p] = store.get(channelKey(CH)).pending;
    expect(p).toMatchObject({ status: 'failed', priority: { level: 'urgent' } });
  });

  it('a standard message sends no priority', async () => {
    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    await store.loadChannel(CH);
    const seen = serve(() => ({ status: 500, body: { error: { code: 'internal', message: 'down' } } }));
    await store.send(CH, null, 'hello', [], false, false, undefined);
    expect(JSON.parse(seen[0]?.body ?? '{}')).not.toHaveProperty('priority');
  });

  it('the server\'s refusal for nobody to notify stays on the unsent row, and "send without the repeats" sends the mark without them', async () => {
    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    await store.loadChannel(CH);
    serve(() => ({ status: 400, body: { error: { code: 'validation_failed', message: 'Mention someone first.' } } }));
    await store.send(CH, null, 'hello', [], false, false, { level: 'urgent', requestAck: true, persistent: true });
    const [p] = store.get(channelKey(CH)).pending;
    expect(p).toMatchObject({ status: 'failed', refused: 'Mention someone first.' });

    const seen = serve(() => ({ status: 500, body: { error: { code: 'internal', message: 'down' } } }));
    await store.retry(CH, null, p?.localId ?? '', false, true);
    expect(JSON.parse(seen[0]?.body ?? '{}')).toMatchObject({ priority: { level: 'urgent', requestAck: true, persistent: false } });
    expect(store.get(channelKey(CH)).pending[0]?.refused).toBeUndefined();
  });

  it('a message that was just posted with an acknowledgement request starts with an empty summary, for the sender and for a reader of the push', async () => {
    const bare = { ...msg(2), ack: undefined } as unknown as ChannelMessage;
    const posted = asChannelMessage({ id: bare.id, workspaceId: WS, channelId: CH, authorId: ME, body: 'x', bodyPlain: 'x', threadRootId: null, editedAt: null, deletedAt: null, meta: bare.meta, createdAt: bare.createdAt } as never);
    expect(posted.ack).toEqual(EMPTY_ACK);
    serve(() => ({ status: 200, body: { items: [], nextCursor: null } }));
    await store.loadChannel(CH);
    store.handlePush({ type: 'message.posted', id: 'p', payload: { channelId: CH, messageId: bare.id, threadRootId: null, message: { ...bare, ack: { count: 2, mine: true, people: [] } } } });
    await tick();
    expect(store.get(channelKey(CH)).items[0]?.ack).toMatchObject({ count: 2, mine: false });
  });
});
