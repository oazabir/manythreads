import { enqueue } from '@manythreads/kernel';
import { ListNotificationsResponse, type Notification } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, drained, ensureChannels, eventually, personas, type ApiResult, type Persona, type World } from './world.ts';

const { nadia, rafi, priya } = personas;

// P49-01: a reminder of an urgent message with persistent notifications (the channels plugin's `channel.message.nudged` event) reaches the person like a
// mention, marked as an urgent message with the number of the reminder. A muted channel and the person's level do not silence it; Do not disturb holds it;
// someone who cannot read the channel gets nothing; the author never does. The reminders come from the channels job, run here with a moved clock.

let skewMs = 0;
const clock = (): Date => new Date(Date.now() + skewMs);
const MINUTE = 60_000;

let w: World;
let dev = '';
beforeAll(async () => {
  w = await createWorld({ now: clock });
  await ensureChannels(w);
  dev = await w.channelId('engineering', 'dev');
  for (const who of [nadia, rafi, priya]) await w.call(who, 'POST', `/api/channels/${dev}/join`);
}, 180_000);
afterAll(async () => {
  await w?.close();
});

const ok = <T>(res: ApiResult<T>, status = 200): T => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body;
};
const urgent = { level: 'urgent', requestAck: true, persistent: true };
const post = async (who: Persona, channelId: string, body: string, priority: unknown = urgent): Promise<string> =>
  ok(await w.call<{ id: string }>(who, 'POST', `/api/channels/${channelId}/messages`, { channelId, body, threadRootId: null, priority }), 201).id;
const inbox = async (who: Persona, messageId: string): Promise<Notification[]> =>
  ListNotificationsResponse.parse(ok(await w.call(who, 'GET', '/api/notifications'))).items.filter((n) => n.refId === messageId);
const rowsOf = (who: Persona, messageId: string) =>
  w.system(async (tx) => (await tx.query<{ kind: string; preview: string; held: boolean; read: boolean }>('SELECT kind, preview, held_at IS NOT NULL AS held, read_at IS NOT NULL AS read FROM app.notifications WHERE person_id = $1 AND ref_id = $2', [who.personId, messageId])).rows);
/** Moves the clock to this many minutes ahead, runs the reminder job once, and waits until the outbox has handled what it sent. */
const remind = async (minutes: number): Promise<void> => {
  skewMs = minutes * MINUTE;
  const id = await w.system(async (tx) => (await enqueue(tx, 'channels.nudge_urgent', {})).id);
  await eventually(async () => ((await w.system(async (tx) => (await tx.query<{ state: string }>('SELECT state FROM app.jobs WHERE id = $1', [id])).rows[0]?.state)) === 'done' ? true : undefined), 20_000, 'the reminder job');
  await drained(w);
};

describe('a reminder of an urgent message', () => {
  it('reaches the person marked as urgent with its number, raises the same notification again each round, and never tells the author', async () => {
    const id = await post(nadia, dev, 'Production is down, @rafi please look');
    await drained(w);
    // the mention made when the message was posted
    expect((await inbox(rafi, id)).map((n) => n.preview)).toEqual(['Production is down, @rafi please look']);
    await remind(6);
    const first = await inbox(rafi, id);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ kind: 'mention', refType: 'message', refId: id, channelId: dev, actorName: nadia.name });
    expect(first[0]!.preview).toMatch(/^Urgent message \(reminder 1\): Production is down/);
    expect(first[0]!.readAt).toBeNull();
    // read it; the next round makes it unread again with the next number (one notification, not a second row)
    ok(await w.call(rafi, 'POST', '/api/notifications/mark-read', { ids: [first[0]!.id] }));
    expect((await inbox(rafi, id))[0]!.readAt).not.toBeNull();
    await remind(12);
    const second = await inbox(rafi, id);
    expect(second).toHaveLength(1);
    expect(second[0]!.id).toBe(first[0]!.id);
    expect(second[0]!.preview).toMatch(/^Urgent message \(reminder 2\)/);
    expect(second[0]!.readAt).toBeNull();
    expect(await inbox(nadia, id)).toEqual([]);
    expect(await inbox(priya, id)).toEqual([]);
  });

  it('is not silenced by the channel being muted or the person\'s level', async () => {
    ok(await w.call(rafi, 'PUT', `/api/notifications/levels/${dev}`, { level: 'nothing' }));
    await w.system((tx) => tx.query('UPDATE app.channel_members SET muted = true WHERE channel_id = $1 AND person_id = $2', [dev, rafi.personId]));
    const id = await post(nadia, dev, 'Even on mute, @rafi');
    await drained(w);
    // the ordinary mention is silenced by "nothing" and the mute; the reminder is not
    expect(await rowsOf(rafi, id)).toEqual([]);
    await remind(Math.ceil(skewMs / MINUTE) + 6);
    const rows = await rowsOf(rafi, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'mention', held: false });
    expect(rows[0]!.preview).toMatch(/^Urgent message \(reminder 1\)/);
    expect((await inbox(rafi, id)).length).toBe(1);
  });

  it('is held by Do not disturb as a mention is, and arrives when it ends', async () => {
    ok(await w.call(priya, 'PUT', '/api/presence/dnd', { enabled: true }));
    const id = await post(nadia, dev, 'Wake up @priya');
    await remind(Math.ceil(skewMs / MINUTE) + 6);
    const rows = await rowsOf(priya, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ held: true });
    expect(await inbox(priya, id)).toEqual([]);
    ok(await w.call(priya, 'PUT', '/api/presence/dnd', { enabled: false }));
    await eventually(async () => ((await inbox(priya, id)).length === 1 ? true : undefined), 20_000, 'the held reminder to arrive');
    expect((await inbox(priya, id))[0]!.preview).toMatch(/^Urgent message \(reminder 1\)/);
  });
});
