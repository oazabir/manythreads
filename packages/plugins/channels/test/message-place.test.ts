import { MessagePlaceResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, ensureChannels, personas, type ApiResult, type Persona, type World } from './world.ts';

// P42-05: where a message lives, from its id alone ("message 01a2... in #dev"). Only for a reader; an unreadable message, a deleted one and an unknown one are the same 404.

const { omar, nadia, sameera } = personas;

let w: World;
let dev = '';
beforeAll(async () => {
  w = await createWorld();
  await ensureChannels(w);
  dev = await w.channelId('engineering', 'dev');
}, 180_000);
afterAll(async () => {
  await w?.close();
});

const ok = <T>(res: ApiResult, status = 200): T => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const post = async (who: Persona, channelId: string, body: string, threadRootId: string | null = null): Promise<string> =>
  ok<{ id: string }>(await w.call(who, 'POST', `/api/channels/${channelId}/messages`, { channelId, body, threadRootId }), 201).id;
const place = (who: Persona, id: string) => w.call(who, 'GET', `/api/messages/${id}/place`);

describe('where a message lives, from its id (P42-05)', () => {
  it('names the channel and the thread of a message the caller may read', async () => {
    const root = await post(nadia, dev, 'place root');
    const reply = await post(nadia, dev, 'place reply', root);
    expect(MessagePlaceResponse.parse(ok(await place(omar, root)))).toMatchObject({ channelId: dev, channelKind: 'channel', channelName: 'dev', threadRootId: null });
    expect(MessagePlaceResponse.parse(ok(await place(omar, reply)))).toMatchObject({ channelId: dev, threadRootId: root });
  });

  it('answers a private channel to its members only, and a stranger gets the same 404 as for an id that does not exist', async () => {
    const ch = ok<{ channel: { id: string } }>(await w.call(omar, 'POST', '/api/teams/engineering/channels', { name: 'place-private', private: true }), 201).channel.id;
    const id = await post(omar, ch, 'private place');
    expect((await place(omar, id)).status).toBe(200);
    const stranger = await place(sameera, id);
    const unknown = await place(sameera, '01900000-0000-7000-8000-000000000000');
    expect(stranger.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(JSON.stringify(stranger.body)).toBe(JSON.stringify(unknown.body));
    expect(JSON.stringify(stranger.body)).not.toContain('place-private');
  });

  it('is a 404 for a message that was deleted', async () => {
    const id = await post(nadia, dev, 'soon gone');
    ok(await w.call(nadia, 'DELETE', `/api/channels/${dev}/messages/${id}`));
    expect((await place(omar, id)).status).toBe(404);
  });
});
