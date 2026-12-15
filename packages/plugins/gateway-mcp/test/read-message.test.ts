import { CapabilityBroker, CapabilityRegistry, createAppPool, createDbGrantSource, createRunService, createSystemPool } from '@manythreads/kernel';
import { McpRunMintResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorld, ensureChannels, personas, type World } from '../../channels/test/world.ts';

// `messages.read` through the gateway's own door (owner request, 2026-12-14): a bot reads what a pasted link points at, as the person who asked, and in a
// team context never outside the run's team. No grant is given: every bot has the tool.

const { omar, nadia } = personas;
vi.setConfig({ testTimeout: 180_000 });

let world: World;
let teamId: string;
let devId: string;
let botId: string;
let rootId: string;
let replyId: string;
let dmMessageId: string;
let dmId: string;
let privateId: string;
let secretRootId: string;
let secretReplyId: string;

const post = async (channelId: string, body: string, threadRootId: string | null = null) => {
  const res = await world.call(nadia, 'POST', `/api/channels/${channelId}/messages`, { channelId, body, threadRootId });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; body: string };
};

// a mention in a channel is a team context; a chat with the person ('conversation') is a private one
async function openRun(askerActorId: string | null, channelId: string, asked: 'mention' | 'conversation' = 'mention'): Promise<McpRunMintResponse> {
  const appPool = createAppPool(world.server.db.appUrl);
  const systemPool = createSystemPool(world.server.db.systemUrl, 2);
  try {
    const registry = new CapabilityRegistry();
    const broker = new CapabilityBroker({ registry, grants: createDbGrantSource({ pool: systemPool }) });
    const service = createRunService({ pool: appPool, systemPool, registry, broker, handlers: new Map() });
    const { run, token } = await service.open({ botId, teamId, workspaceId: omar.workspaceId, trigger: askerActorId === null ? 'webhook' : asked, channelId, ...(askerActorId === null ? {} : { askerActorId }) });
    return McpRunMintResponse.parse({ runId: run.runId, botId: run.botId, url: `${world.server.url}/api/mcp/runs/${run.runId}`, token, expiresAt: run.expiresAt });
  } finally {
    await appPool.end();
    await systemPool.end();
  }
}

const rpc = async (run: McpRunMintResponse, method: string, params?: unknown) => {
  const res = await fetch(run.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${run.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  return ((await res.json()) as { result: { isError?: boolean; content: Array<{ text: string }>; tools?: Array<{ name: string }> } }).result;
};
type Answer = { thread?: { messages: Array<{ id: string }> } } & Record<string, unknown>;
const read = async (run: McpRunMintResponse, args: Record<string, unknown>) => {
  const result = await rpc(run, 'tools/call', { name: 'messages.read', arguments: args });
  return { error: result.isError === true, body: JSON.parse(result.content[0]!.text) as Answer };
};

beforeAll(async () => {
  world = await createWorld();
  await ensureChannels(world);
  devId = await world.channelId('engineering', 'dev');
  teamId = await world.system(async (tx) => (await tx.query<{ id: string }>("SELECT id FROM app.teams WHERE slug = 'engineering'")).rows[0]!.id);
  botId = await world.system(async (tx) => {
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO app.bots (workspace_id, team_id, slug, kind, runtime, visibility, definition_sha, status)
         VALUES ($1, $2, 'linkreader', 'agent', 'rules', 'team', repeat('e', 64), 'active') RETURNING id`,
        [omar.workspaceId, teamId],
      )
    ).rows[0]!.id;
    const actor = await tx.query<{ id: string }>("INSERT INTO app.actors (kind, workspace_id, ref_id) VALUES ('bot', $1, $2) RETURNING id", [omar.workspaceId, id]);
    await tx.query(`INSERT INTO app.team_members (team_id, actor_id, workspace_id, role) VALUES ($1, $2, $3, 'member')`, [teamId, actor.rows[0]!.id, omar.workspaceId]);
    return id;
  });
  rootId = (await post(devId, 'We keep the cache for three hundred seconds.')).id;
  replyId = (await post(devId, 'Agreed, and we clear it on write.', rootId)).id;
  const dm = await world.call(nadia, 'POST', '/api/dms', { personIds: [omar.personId] });
  expect([200, 201], JSON.stringify(dm.body)).toContain(dm.status);
  dmId = (dm.body as { dm: { channel: { id: string } } }).dm.channel.id;
  dmMessageId = (await post(dmId, 'A note between the two of us.')).id;
  // a private channel of the same team that only Omar is in (Nadia reads the team's public channels, not this one)
  const priv = await world.call(omar, 'POST', '/api/teams/engineering/channels', { name: 'link-secret', private: true });
  expect(priv.status, JSON.stringify(priv.body)).toBe(201);
  privateId = (priv.body as { channel: { id: string } }).channel.id;
  const asOmar = async (body: string, threadRootId: string | null = null) => {
    const res = await world.call(omar, 'POST', `/api/channels/${privateId}/messages`, { channelId: privateId, body, threadRootId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return (res.body as { id: string }).id;
  };
  secretRootId = await asOmar('The launch moves to March.');
  secretReplyId = await asOmar('Do not tell the customers yet.', secretRootId);
});

afterAll(async () => {
  await world?.close();
});

describe('messages.read', () => {
  it('a link posted with the site’s address is stored relative', async () => {
    const res = await post(devId, `see http://localhost:3000/open?channel=${devId}&message=${rootId}`);
    expect(res.body).toBe(`see /open?channel=${devId}&message=${rootId}`);
  });

  it('is offered to a bot with no grant, and reads a message and its thread from the link', async () => {
    const run = await openRun(omar.actorId, devId);
    expect((await rpc(run, 'tools/list')).tools!.map((t) => t.name)).toContain('messages.read');
    const one = await read(run, { link: `/open?channel=${devId}&message=${replyId}&root=${rootId}` });
    expect(one.body, JSON.stringify(one.body)).toMatchObject({ ok: true, message: { id: replyId, author: 'Nadia', text: 'Agreed, and we clear it on write.' }, threadRootId: rootId, replyCount: 1 });
    expect(one.body.thread).toBeUndefined();
    const thread = await read(run, { link: `/open?channel=${devId}&message=${rootId}&root=${rootId}` });
    expect(thread.body.thread!.messages.map((m) => m.id)).toEqual([rootId, replyId]);
    const logged = await world.system(async (tx) => (await tx.query<{ source_ref: string }>("SELECT source_ref FROM app.run_source_log WHERE run_id = $1 AND source_type = 'message'", [run.runId])).rows.map((r) => r.source_ref));
    expect(new Set(logged)).toEqual(new Set([rootId, replyId]));
  });

  it('does not read a direct message in a run asked in a team channel, and does in one asked in that conversation', async () => {
    const inTeam = await read(await openRun(omar.actorId, devId), { messageId: dmMessageId });
    expect(inTeam.error, JSON.stringify(inTeam.body)).toBe(true);
    expect(JSON.stringify(inTeam.body)).not.toContain('between the two of us');
    const inDm = await read(await openRun(omar.actorId, dmId, 'conversation'), { messageId: dmMessageId });
    expect(inDm.body, JSON.stringify(inDm.body)).toMatchObject({ ok: true, message: { text: 'A note between the two of us.' } });
  });

  it('answers the same for a message nobody asking may read as for one that is not there', async () => {
    const run = await openRun(null, devId);
    const hidden = await read(run, { messageId: dmMessageId });
    const missing = await read(run, { messageId: '01900000-0000-7000-8000-00000000abcd' });
    expect([hidden.error, missing.error]).toEqual([true, true]);
    expect(hidden.body).toEqual(missing.body);
  });

  it('reads a private channel only for an asker who is in it: a link is no key', async () => {
    const link = `/open?channel=${privateId}&message=${secretReplyId}&root=${secretRootId}`;
    // Nadia is in the team, not in the private channel: neither the message, the reply, the thread nor the link form gives her anything
    const run = await openRun(nadia.actorId, devId);
    for (const args of [{ messageId: secretReplyId }, { messageId: secretRootId }, { messageId: secretRootId, thread: true }, { link }, { link: `${link}&thread=1` }]) {
      const res = await read(run, args);
      expect(res.error, JSON.stringify(args)).toBe(true);
      expect(JSON.stringify(res.body)).not.toMatch(/launch|customers|link-secret|March/);
    }
    // also when the chat is the asker's own conversation, where more teams are open
    const own = await read(await openRun(nadia.actorId, dmId, 'conversation'), { link });
    expect(own.error).toBe(true);
    expect(JSON.stringify(own.body)).not.toMatch(/launch|customers|link-secret|March/);
    // a bot with no asker (a routine, a webhook) is no member of it either
    const bot = await read(await openRun(null, devId), { link });
    expect(bot.error).toBe(true);
    // Omar is in it: the same call gives him the thread
    const mine = await read(await openRun(omar.actorId, devId), { link, thread: true });
    expect(mine.body, JSON.stringify(mine.body)).toMatchObject({ ok: true, message: { text: 'Do not tell the customers yet.' } });
    expect(mine.body.thread!.messages.map((m) => m.id)).toEqual([secretRootId, secretReplyId]);
  });

  it('follows the asker as it is now: a person taken out of the channel loses the thread in the same run', async () => {
    const added = await world.call(omar, 'POST', `/api/channels/${privateId}/members`, { personId: nadia.personId });
    expect([200, 201, 204], JSON.stringify(added.body)).toContain(added.status);
    const run = await openRun(nadia.actorId, devId);
    expect((await read(run, { messageId: secretRootId })).error).toBe(false);
    const removed = await world.call(omar, 'DELETE', `/api/channels/${privateId}/members/${nadia.personId}`);
    expect([200, 204], JSON.stringify(removed.body)).toContain(removed.status);
    expect((await read(run, { messageId: secretRootId, thread: true })).error).toBe(true);
  });
});
