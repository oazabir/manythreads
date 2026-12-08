import { enqueue } from '@manythreads/kernel';
import { ChannelMessage, ChannelMessageAckedEvent, ChannelMessageNudgedEvent, GetThreadResponse, ListMessageAcksResponse, ListMessagesResponse, ListPinsResponse, MessageAckSummary, PERSISTENT_MAX_NUDGES } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ensureChannels, eventually, personas, type ApiResult, type Persona, type World } from './world.ts';

// P49-01: message priority through the HTTP routes and the minute job of persistent notifications, against the database. The clock the server reads
// (`ctx.runtime.now`) is moved by `skewMs`, so a reminder can come due without waiting.

const { omar, nadia, rafi, priya, sameera, lena } = personas;
const MINUTE = 60_000;

let skewMs = 0;
const clock = (): Date => new Date(Date.now() + skewMs);

let w: World;
let dev = '';
let releases = '';
beforeAll(async () => {
  w = await createWorld({ now: clock });
  await ensureChannels(w);
  dev = await w.channelId('engineering', 'dev');
  releases = await w.channelId('engineering', 'releases');
  for (const who of [nadia, rafi, priya]) await w.call(who, 'POST', `/api/channels/${dev}/join`);
}, 180_000);
afterAll(async () => {
  await w?.close();
});

const ok = <T>(res: ApiResult<T>, status = 200): T => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body;
};
const choice = (level: 'standard' | 'important' | 'urgent', requestAck = false, persistent = false) => ({ level, requestAck, persistent });
const send = (who: Persona, channelId: string, body: string, extra: Record<string, unknown> = {}) =>
  w.call<{ id: string; meta: Record<string, unknown> }>(who, 'POST', `/api/channels/${channelId}/messages`, { channelId, body, threadRootId: null, ...extra });
const postOk = async (who: Persona, channelId: string, body: string, extra: Record<string, unknown> = {}): Promise<string> => ok(await send(who, channelId, body, extra), 201).id;
const reply = async (who: Persona, channelId: string, root: string, body: string): Promise<string> =>
  ok(await send(who, channelId, body, { threadRootId: root }), 201).id;
const ackUrl = (channelId: string, id: string): string => `/api/channels/${channelId}/messages/${id}/ack`;
const ack = (who: Persona, channelId: string, id: string) => w.call<MessageAckSummary>(who, 'POST', ackUrl(channelId, id));
const unack = (who: Persona, channelId: string, id: string) => w.call<MessageAckSummary>(who, 'DELETE', ackUrl(channelId, id));
const get = async (who: Persona, channelId: string, id: string): Promise<ChannelMessage> =>
  ChannelMessage.parse(ok(await w.call(who, 'GET', `/api/channels/${channelId}/messages/${id}`)));
const storedMeta = (id: string): Promise<Record<string, unknown>> =>
  w.system(async (tx) => (await tx.query<{ meta: Record<string, unknown> }>('SELECT meta FROM app.messages WHERE id = $1', [id])).rows[0]!.meta);
const nudgeRow = (id: string) =>
  w.system(async (tx) => (await tx.query<{ round: number; next_at: Date }>('SELECT round, next_at FROM app.message_nudges WHERE message_id = $1', [id])).rows[0]);
const eventsOf = (type: string, messageId: string) =>
  w.system(async (tx) =>
    (await tx.query<{ payload: Record<string, unknown>; actor_id: string | null }>('SELECT payload, actor_id FROM app.events WHERE type = $1 AND payload->>\'messageId\' = $2 ORDER BY id', [type, messageId])).rows,
  );
const nudges = async (messageId: string) => (await eventsOf('channel.message.nudged', messageId)).map((e) => ChannelMessageNudgedEvent.parse({ ...e.payload, type: 'channel.message.nudged', schemaVersion: 1, workspaceId: omar.workspaceId }));

/** Runs the reminder job once and waits for it. */
const runJob = async (): Promise<void> => {
  const id = await w.system(async (tx) => (await enqueue(tx, 'channels.nudge_urgent', {})).id);
  await eventually(
    async () => {
      const row = (await w.system(async (tx) => (await tx.query<{ state: string; last_error: string | null }>('SELECT state, last_error FROM app.jobs WHERE id = $1', [id])).rows[0]))!;
      expect(row.last_error).toBeNull();
      return row.state === 'done' ? true : undefined;
    },
    20_000,
    'the reminder job',
  );
};
/** Moves the server clock to this many minutes after `since` and runs the job. */
const jobAt = async (minutes: number): Promise<void> => {
  skewMs = minutes * MINUTE;
  await runJob();
};
/** Everything below posts "now" in server time (the clock moves forward only): the first reminder is due 5 minutes after the post. */
const dmWith = async (a: Persona, b: Persona): Promise<string> => {
  const res = await w.call<{ dm: { channel: { id: string } } }>(a, 'POST', '/api/dms', { personIds: [b.personId] });
  expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
  return res.body.dm.channel.id;
};

describe('posting with a priority', () => {
  it('stores the mark the server checked, shows an Acknowledge summary only when it was asked for, and a standard choice stores nothing', async () => {
    const id = await postOk(nadia, dev, 'Please read this', { priority: choice('important', true) });
    expect(await storedMeta(id)).toMatchObject({ priority: { level: 'important', ack: true, persistent: false } });
    const shown = await get(rafi, dev, id);
    expect(shown.meta.priority).toEqual({ level: 'important', ack: true, persistent: false });
    expect(shown.ack).toEqual({ count: 0, mine: false, people: [] });

    const plainMark = await postOk(nadia, dev, 'Heads up', { priority: choice('important') });
    expect((await get(rafi, dev, plainMark)).ack).toBeUndefined();
    expect((await get(rafi, dev, plainMark)).meta.priority).toEqual({ level: 'important', ack: false, persistent: false });

    const standard = await postOk(nadia, dev, 'Nothing special', { priority: choice('standard') });
    expect(await storedMeta(standard)).not.toHaveProperty('priority');
    expect((await get(rafi, dev, standard)).ack).toBeUndefined();
    expect(await nudgeRow(id)).toBeUndefined();
  });

  it('refuses a mark on a reply, a voice message and a channel/direct-message-only rule, in plain sentences', async () => {
    const root = await postOk(nadia, dev, 'A thread root');
    const onReply = await send(rafi, dev, 'a reply', { threadRootId: root, priority: choice('urgent', true) });
    expect(onReply.status).toBe(400);
    expect(JSON.stringify(onReply.body)).toMatch(/reply in a thread/);
    const onVoice = await send(nadia, dev, 'ignored', {
      attachments: ['00000000-0000-7000-8000-0000000000f1'],
      voice: { fileId: '00000000-0000-7000-8000-0000000000f1', durationMs: 42_000, language: 'en', transcript: 'device', peaks: [1, 2] },
      priority: choice('important'),
    });
    expect(onVoice.status).toBe(400);
    expect(JSON.stringify(onVoice.body)).toMatch(/voice message/);
    // the shared rules of the request itself: a standard mark with options, persistent without urgent
    expect((await send(nadia, dev, 'x', { priority: choice('standard', true) })).status).toBe(400);
    expect((await send(nadia, dev, 'x', { priority: choice('important', true, true) })).status).toBe(400);
    expect((await send(nadia, dev, 'x', { priority: { level: 'urgent', surprise: 1 } })).status).toBe(400);
    // a client cannot write the mark through meta
    expect((await send(nadia, dev, 'x', { meta: { priority: { level: 'urgent', ack: true, persistent: true } } })).status).toBe(400);
  });

  it('persistent notifications need people: a channel message must mention someone, a direct message always has the other person', async () => {
    const none = await send(nadia, dev, 'Everyone, please look', { priority: choice('urgent', true, true) });
    expect(none.status).toBe(400);
    expect(none.body).toMatchObject({ error: { code: 'persistent_needs_people' } });
    // nothing was left behind by the refused post
    expect(await w.system(async (tx) => (await tx.query('SELECT 1 FROM app.messages WHERE body = $1', ['Everyone, please look'])).rows.length)).toBe(0);

    const mentioned = await postOk(nadia, dev, 'Deploy is stuck @rafi', { priority: choice('urgent', true, true) });
    expect(await nudgeRow(mentioned)).toMatchObject({ round: 0 });
    const dm = await dmWith(nadia, rafi);
    const inDm = await postOk(nadia, dm, 'Call me when you see this', { priority: choice('urgent', false, true) });
    expect(await nudgeRow(inDm)).toMatchObject({ round: 0 });
  });

  it('keeps the mark when the text is edited, and a forward does not copy it', async () => {
    const id = await postOk(nadia, dev, 'Release at noon', { priority: choice('urgent', true) });
    ok(await w.call(nadia, 'PATCH', `/api/channels/${dev}/messages/${id}`, { body: 'Release at one' }));
    const edited = await get(rafi, dev, id);
    expect(edited.body).toBe('Release at one');
    expect(edited.meta.priority).toEqual({ level: 'urgent', ack: true, persistent: false });
    expect(edited.ack).toEqual({ count: 0, mine: false, people: [] });
    const forwarded = ok<{ id: string }>(await w.call(rafi, 'POST', `/api/channels/${dev}/messages/${id}/forward`, { targetChannelId: dev, note: 'fyi' }), 201);
    expect(await storedMeta(forwarded.id)).not.toHaveProperty('priority');
  });
});

describe('acknowledging', () => {
  it('acknowledge, again (nothing changes), undo, undo again; the summary follows in the list, the single message, the pins and the thread', async () => {
    const id = await postOk(nadia, dev, 'Please acknowledge', { priority: choice('important', true) });
    const first = MessageAckSummary.parse(ok(await ack(rafi, dev, id)));
    expect(first).toMatchObject({ count: 1, mine: true });
    expect(first.people.map((p) => [p.displayName, p.kind])).toEqual([[rafi.name, 'person']]);
    expect(MessageAckSummary.parse(ok(await ack(rafi, dev, id)))).toMatchObject({ count: 1, mine: true });
    const second = MessageAckSummary.parse(ok(await ack(priya, dev, id)));
    expect(second.count).toBe(2);
    expect(second.people.map((p) => p.displayName)).toEqual([priya.name, rafi.name]); // newest first

    // each reader sees their own `mine`
    expect((await get(nadia, dev, id)).ack).toMatchObject({ count: 2, mine: false });
    expect((await get(priya, dev, id)).ack).toMatchObject({ count: 2, mine: true });
    const feed = ListMessagesResponse.parse(ok(await w.call(rafi, 'GET', `/api/channels/${dev}/messages`))).items.find((m) => m.id === id);
    expect(feed?.ack).toMatchObject({ count: 2, mine: true });
    ok(await w.call(nadia, 'PUT', `/api/channels/${dev}/messages/${id}/pin`));
    const pinned = ListPinsResponse.parse(ok(await w.call(priya, 'GET', `/api/channels/${dev}/pins`))).items.find((m) => m.id === id);
    expect(pinned?.ack).toMatchObject({ count: 2, mine: true });
    await reply(rafi, dev, id, 'on it');
    const thread = GetThreadResponse.parse(ok(await w.call(priya, 'GET', `/api/threads/${id}`)));
    expect(thread.root.ack).toMatchObject({ count: 2, mine: true });

    const listed = ListMessageAcksResponse.parse(ok(await w.call(nadia, 'GET', `/api/channels/${dev}/messages/${id}/acks`)));
    expect(listed.count).toBe(2);
    expect(listed.items.map((i) => i.person.displayName)).toEqual([rafi.name, priya.name]); // oldest first

    expect(MessageAckSummary.parse(ok(await unack(rafi, dev, id)))).toMatchObject({ count: 1, mine: false });
    expect(MessageAckSummary.parse(ok(await unack(rafi, dev, id)))).toMatchObject({ count: 1, mine: false });

    // one audit event per real change, as the actor, ids only
    const events = (await eventsOf('channel.message.acked', id)).map((e) => ChannelMessageAckedEvent.parse({ ...e.payload, type: 'channel.message.acked', schemaVersion: 1, workspaceId: omar.workspaceId }));
    expect(events.map((e) => [e.actorId, e.acked])).toEqual([[rafi.actorId, true], [priya.actorId, true], [rafi.actorId, false]]);
    expect(JSON.stringify(events)).not.toMatch(/acknowledge/);
  });

  it('a message that did not ask, a deleted message and an unknown one are refused; a bot is 403; nobody who cannot read the channel gets anything', async () => {
    const plain = await postOk(nadia, dev, 'No button here', { priority: choice('important') });
    const refused = await ack(rafi, dev, plain);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ error: { code: 'no_ack_requested' } });
    expect((await w.call(rafi, 'GET', `/api/channels/${dev}/messages/${plain}/acks`)).status).toBe(409);
    const ordinary = await postOk(nadia, dev, 'ordinary');
    expect((await ack(rafi, dev, ordinary)).status).toBe(409);

    const gone = await postOk(nadia, dev, 'Will be deleted', { priority: choice('important', true) });
    ok(await w.call(nadia, 'DELETE', `/api/channels/${dev}/messages/${gone}`));
    expect((await ack(rafi, dev, gone)).status).toBe(409);
    expect((await ack(rafi, dev, '00000000-0000-7000-8000-0000000000aa')).status).toBe(404);

    const asked = await postOk(nadia, dev, 'Needs a button', { priority: choice('important', true) });
    const botHeader = JSON.stringify({ kind: 'bot', id: '00000000-0000-7000-8000-00000000b077', workspaceId: nadia.workspaceId });
    const asBot = async (method: string): Promise<number> =>
      (await fetch(`${w.server.url}${ackUrl(dev, asked)}`, { method, headers: { 'x-manythreads-dev-actor': botHeader } })).status;
    expect(await asBot('POST')).toBe(403);
    expect(await asBot('DELETE')).toBe(403);

    // Sameera is not on Engineering: she cannot read #dev, so she can neither acknowledge nor see who did
    expect((await ack(sameera, dev, asked)).status).toBe(403);
    expect((await unack(sameera, dev, asked)).status).toBe(403);
    expect((await w.call(sameera, 'GET', `/api/channels/${dev}/messages/${asked}/acks`)).status).toBe(403);
    expect((await w.call(null, 'POST', ackUrl(dev, asked))).status).toBe(401);
    // a message of another channel is not found through this one
    expect((await ack(rafi, releases, asked)).status).toBe(404);
    // her own table read shows nothing either
    expect(await w.system(async (tx) => (await tx.query('SELECT 1 FROM app.message_acks WHERE message_id = $1', [asked])).rows.length)).toBe(0);
  });

  it('a guest who can only read the channel may acknowledge, and the people list names them', async () => {
    await w.system((tx) =>
      tx.query(
        `INSERT INTO app.acl_entries (workspace_id, resource_type, resource_id, subject_type, subject_id, permission)
         VALUES ($1, 'channel', $2, 'person', $3, 'read') ON CONFLICT DO NOTHING`,
        [lena.workspaceId, releases, lena.personId],
      ),
    );
    const id = await postOk(omar, releases, 'Release notes are out', { priority: choice('important', true) });
    expect(MessageAckSummary.parse(ok(await ack(lena, releases, id)))).toMatchObject({ count: 1, mine: true });
    const list = ListMessageAcksResponse.parse(ok(await w.call(lena, 'GET', `/api/channels/${releases}/messages/${id}/acks`)));
    expect(list.items.map((i) => i.person.displayName)).toEqual([lena.name]);
  });
});

describe('the live pushes', () => {
  it('a new message that asks for an acknowledgement rides in the push with an empty summary, and each change is pushed with the new count', async () => {
    const header = JSON.stringify({ kind: 'person', id: priya.actorId, workspaceId: priya.workspaceId });
    const ws = new WebSocket(w.server.url.replace('http', 'ws') + '/ws', { headers: { 'x-manythreads-dev-actor': header } } as never);
    const frames: { type: string; payload: Record<string, unknown> }[] = [];
    ws.onmessage = (e) => void frames.push(JSON.parse(String(e.data)));
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('socket failed to open'));
    });
    ws.send(JSON.stringify({ type: 'ping', id: 'hello', payload: {} }));
    const until = async (match: () => boolean): Promise<void> => {
      for (let i = 0; i < 150 && !match(); i += 1) await new Promise((r) => setTimeout(r, 20));
    };
    await until(() => frames.some((f) => f.type === 'pong'));
    await new Promise((r) => setTimeout(r, 150));
    try {
      const id = await postOk(nadia, dev, 'Pushed and acknowledged', { priority: choice('important', true) });
      await until(() => frames.some((f) => f.type === 'message.posted' && f.payload['messageId'] === id));
      const posted = frames.find((f) => f.type === 'message.posted' && f.payload['messageId'] === id);
      expect((posted?.payload['message'] as { ack?: unknown } | undefined)?.ack).toEqual({ count: 0, mine: false, people: [] });
      ok(await ack(rafi, dev, id));
      await until(() => frames.some((f) => f.type === 'message.ack_changed' && f.payload['messageId'] === id));
      expect(frames.find((f) => f.type === 'message.ack_changed' && f.payload['messageId'] === id)?.payload).toEqual({ channelId: dev, messageId: id, actorId: rafi.actorId, acked: true, count: 1 });
      // an edit of such a message is pushed without a body: the reader's own `mine` is not the editor's
      ok(await w.call(nadia, 'PATCH', `/api/channels/${dev}/messages/${id}`, { body: 'Pushed and acknowledged, edited' }));
      await until(() => frames.some((f) => f.type === 'message.edited' && f.payload['messageId'] === id));
      expect(frames.find((f) => f.type === 'message.edited' && f.payload['messageId'] === id)?.payload['message']).toBeUndefined();
    } finally {
      ws.close();
    }
  });
});

describe('persistent notifications (the minute job)', () => {
  it('in a direct message: a reminder every 5 minutes to the other person, once per run, until they reply', async () => {
    const dm = await dmWith(nadia, rafi);
    const id = await postOk(nadia, dm, 'Server is down, call me', { priority: choice('urgent', false, true) });
    const base = skewMs / MINUTE;
    await jobAt(base + 4);
    expect(await nudges(id)).toEqual([]);
    await jobAt(base + 6);
    expect((await nudges(id)).map((e) => [e.personId, e.round])).toEqual([[rafi.personId, 1]]);
    // a second run at the same time does not send the round again
    await runJob();
    expect(await nudges(id)).toHaveLength(1);
    expect(await nudgeRow(id)).toMatchObject({ round: 1 });
    await jobAt(base + 12);
    expect((await nudges(id)).map((e) => e.round)).toEqual([1, 2]);
    // the other person replies in the conversation: the next round ends the reminders
    await postOk(rafi, dm, 'On it');
    await jobAt(base + 18);
    expect(await nudges(id)).toHaveLength(2);
    expect(await nudgeRow(id)).toBeUndefined();
  });

  it('in a channel: only the people it mentions, each stops by acknowledging or by replying in the thread, and the author is never told', async () => {
    const id = await postOk(nadia, dev, 'Production is down @rafi @priya', { priority: choice('urgent', true, true) });
    const base = Math.ceil(skewMs / MINUTE);
    await jobAt(base + 6);
    expect((await nudges(id)).map((e) => [e.personId, e.round]).sort()).toEqual([[priya.personId, 1], [rafi.personId, 1]].sort());
    ok(await ack(priya, dev, id));
    await jobAt(base + 12);
    expect((await nudges(id)).filter((e) => e.round === 2).map((e) => e.personId)).toEqual([rafi.personId]);
    await reply(rafi, dev, id, 'looking now');
    await jobAt(base + 18);
    expect((await nudges(id)).filter((e) => e.round === 3)).toEqual([]);
    expect(await nudgeRow(id)).toBeUndefined();
    expect((await nudges(id)).some((e) => e.personId === nadia.personId)).toBe(false);
    // the events carry ids, never the text
    expect(JSON.stringify(await eventsOf('channel.message.nudged', id))).not.toMatch(/Production/);
  });

  it('an acknowledgement does not count when none was asked for: only a reply stops the reminders', async () => {
    const dm = await dmWith(nadia, priya);
    const id = await postOk(nadia, dm, 'Please confirm the numbers', { priority: choice('urgent', false, true) });
    const base = Math.ceil(skewMs / MINUTE);
    await jobAt(base + 6);
    // priya has no Acknowledge button on this message (409), so nothing she presses can stop it
    expect((await ack(priya, dm, id)).status).toBe(409);
    await jobAt(base + 12);
    expect((await nudges(id)).map((e) => e.round)).toEqual([1, 2]);
    ok(await w.call(nadia, 'DELETE', `/api/channels/${dm}/messages/${id}`));
    await jobAt(base + 18);
    expect(await nudges(id)).toHaveLength(2);
    expect(await nudgeRow(id)).toBeUndefined();
  });

  it('a message deleted before the first reminder sends nothing', async () => {
    const id = await postOk(nadia, dev, 'Never mind @rafi', { priority: choice('urgent', true, true) });
    ok(await w.call(nadia, 'DELETE', `/api/channels/${dev}/messages/${id}`));
    await jobAt(Math.ceil(skewMs / MINUTE) + 6);
    expect(await nudges(id)).toEqual([]);
    expect(await nudgeRow(id)).toBeUndefined();
  });

  it('a person who can no longer read the channel is not told again, and the reminders end with nobody left', async () => {
    const room = ok<{ channel: { id: string } }>(await w.call(omar, 'POST', '/api/teams/engineering/channels', { name: 'urgent-private', private: true }), 201).channel.id;
    ok(await w.call(omar, 'POST', `/api/channels/${room}/members`, { personId: rafi.personId }));
    const id = await postOk(omar, room, 'Private alarm @rafi', { priority: choice('urgent', false, true) });
    const base = Math.ceil(skewMs / MINUTE);
    await jobAt(base + 6);
    expect((await nudges(id)).map((e) => e.round)).toEqual([1]);
    ok(await w.call(omar, 'DELETE', `/api/channels/${room}/members/${rafi.personId}`));
    await jobAt(base + 12);
    expect(await nudges(id)).toHaveLength(1);
    expect(await nudgeRow(id)).toBeUndefined();
  });

  it('stops after the tenth reminder', async () => {
    const dm = await dmWith(omar, rafi);
    const id = await postOk(omar, dm, 'Ten times at most', { priority: choice('urgent', false, true) });
    const base = Math.ceil(skewMs / MINUTE);
    for (let n = 1; n <= PERSISTENT_MAX_NUDGES + 2; n += 1) await jobAt(base + n * 6);
    const sent = await nudges(id);
    expect(sent.map((e) => e.round)).toEqual(Array.from({ length: PERSISTENT_MAX_NUDGES }, (_, i) => i + 1));
    expect(await nudgeRow(id)).toBeUndefined();
  });
});
