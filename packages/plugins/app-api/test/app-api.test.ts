import { CapabilityBroker, CapabilityRegistry, createAppPool, createDbGrantSource, createRunService, createSystemPool } from '@manythreads/kernel';
import { McpRunMintResponse } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorld, ensureChannels, personas, type World } from '../../channels/test/world.ts';
import { OPERATIONS } from '../src/index.ts';

// What a bot can ask the app to do for the person it is talking to (PLAN P46-02): each operation is the app's own route, called AS the person who asked.

const { omar, nadia, rafi } = personas;
vi.setConfig({ testTimeout: 180_000 });

let world: World;
let teamId: string;
let bot: { botId: string; actorId: string };

const post = async (path: string, token: string, body: unknown): Promise<{ status: number; body: unknown }> => {
  const res = await fetch(`${world.server.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

async function openRun(trigger: 'conversation' | 'webhook', asker?: { actorId: string }, rehearsal = false): Promise<McpRunMintResponse> {
  const appPool = createAppPool(world.server.db.appUrl);
  const systemPool = createSystemPool(world.server.db.systemUrl, 2);
  try {
    const registry = new CapabilityRegistry();
    const broker = new CapabilityBroker({ registry, grants: createDbGrantSource({ pool: systemPool }) });
    const service = createRunService({ pool: appPool, systemPool, registry, broker, handlers: new Map() });
    const { run, token } = await service.open({
      botId: bot.botId,
      teamId,
      workspaceId: omar.workspaceId,
      trigger,
      ...(asker ? { askerActorId: asker.actorId } : {}),
      ...(rehearsal ? { rehearsal: true } : {}),
    });
    return McpRunMintResponse.parse({ runId: run.runId, botId: run.botId, url: `${world.server.url}/api/mcp/runs/${run.runId}`, token, expiresAt: run.expiresAt });
  } finally {
    await appPool.end();
    await systemPool.end();
  }
}

const rpc = async (run: McpRunMintResponse, method: string, params: Record<string, unknown>) =>
  (await post(new URL(run.url).pathname, run.token, { jsonrpc: '2.0', id: 1, method, params })).body as { result: { tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean } };

const call = async (run: McpRunMintResponse, name: string, args: Record<string, unknown> = {}) => {
  const result = (await rpc(run, 'tools/call', { name, arguments: args })).result;
  return { isError: result.isError === true, answer: JSON.parse(result.content![0]!.text) as Record<string, unknown> };
};

const statusOf = (personId: string) => world.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.people WHERE id = $1', [personId])).rows[0]?.status);

beforeAll(async () => {
  world = await createWorld();
  await ensureChannels(world);
  teamId = await world.system(async (tx) => (await tx.query<{ id: string }>("SELECT id FROM app.teams WHERE slug = 'engineering'")).rows[0]!.id);
  bot = await world.system(async (tx) => {
    const row = await tx.query<{ id: string }>(
      `INSERT INTO app.bots (workspace_id, team_id, slug, kind, runtime, visibility, definition_sha, status)
       VALUES ($1, $2, 'operator', 'agent', 'rules', 'team', repeat('d', 64), 'active') RETURNING id`,
      [omar.workspaceId, teamId],
    );
    const botId = row.rows[0]!.id;
    const actor = await tx.query<{ id: string }>("INSERT INTO app.actors (kind, workspace_id, ref_id) VALUES ('bot', $1, $2) RETURNING id", [omar.workspaceId, botId]);
    await tx.query(`INSERT INTO app.team_members (team_id, actor_id, workspace_id, role) VALUES ($1, $2, $3, 'member')`, [teamId, actor.rows[0]!.id, omar.workspaceId]);
    for (const op of OPERATIONS) {
      await tx.query(`INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints) VALUES ($1, $2, $3, false, '{}')`, [teamId, actor.rows[0]!.id, op.name]);
    }
    return { botId, actorId: actor.rows[0]!.id };
  });
});

afterAll(async () => {
  await world?.close();
});

describe('who is offered the operations', () => {
  it('offers every granted operation to a run a person started, and none to a run nobody asked', async () => {
    const asked = await openRun('conversation', omar);
    const listed = (await rpc(asked, 'tools/list', {})).result.tools!.map((t) => t.name);
    for (const op of OPERATIONS) expect(listed).toContain(op.name);
    const unasked = await openRun('webhook');
    const none = (await rpc(unasked, 'tools/list', {})).result.tools!.map((t) => t.name);
    for (const op of OPERATIONS) expect(none).not.toContain(op.name);
  });

  it('turns away a call from a run nobody asked, even for a granted tool', async () => {
    const unasked = await openRun('webhook');
    const { isError, answer } = await call(unasked, 'people.list');
    expect(isError || answer['ok'] === false).toBe(true);
    expect(JSON.stringify(answer)).toMatch(/not_available|forbidden|nobody asked|unknown_tool/);
  });
});

describe('people', () => {
  it('lists, locks and unlocks as an admin, through the settings route', async () => {
    const run = await openRun('conversation', omar);
    const listed = await call(run, 'people.list');
    expect(listed.answer['ok']).toBe(true);
    const people = listed.answer['people'] as Array<{ personId: string; email: string }>;
    expect(people.map((p) => p.personId)).toContain(nadia.personId);
    const locked = await call(run, 'people.lock', { person: nadia.personId });
    expect(locked.isError).toBe(false);
    expect(await statusOf(nadia.personId)).toBe('suspended');
    const unlocked = await call(run, 'people.unlock', { person: nadia.personId });
    expect(unlocked.isError).toBe(false);
    expect(await statusOf(nadia.personId)).toBe('active');
  });

  it('refuses a member who asks to lock somebody: the route’s own rule, not a new one', async () => {
    const run = await openRun('conversation', nadia);
    const refused = await call(run, 'people.lock', { person: rafi.personId });
    expect(refused.isError).toBe(true);
    expect(refused.answer['code']).toMatch(/forbidden|not_found/);
    expect(await statusOf(rafi.personId)).toBe('active');
  });

  it('refuses arguments the route would not take, naming what is wrong', async () => {
    const run = await openRun('conversation', omar);
    const bad = await call(run, 'people.lock', { person: 'not-an-id', extra: 1 });
    expect(bad.isError).toBe(true);
    expect(bad.answer['code']).toBe('validation_failed');
  });

  it('holds an invitation for a person to approve, and sends it only after they do', async () => {
    const run = await openRun('conversation', omar);
    const first = await call(run, 'people.invite', { email: 'ada.new@kahf.example', role: 'member' });
    expect(first.answer['code']).toBe('approval_pending');
    const before = await world.system(async (tx) => (await tx.query('SELECT 1 FROM app.invitations WHERE lower(email) = $1', ['ada.new@kahf.example'])).rows.length);
    expect(before).toBe(0);
    const approvalId = first.answer['approvalId'] as string;
    // the person who asked cannot decide their own request: the platform's rule, so a risky operation needs a second person
    const own = await world.call(omar, 'POST', `/api/teams/engineering/approvals/${approvalId}/approve`, {});
    expect(own.status).toBe(403);
    // Nadia is made a lead of Engineering for the moment: a lead who is not the requester may decide
    await world.system((tx) => tx.query('UPDATE app.team_members SET role = $3 WHERE team_id = $1 AND actor_id = $2', [teamId, nadia.actorId, 'lead']));
    try {
      const approved = await world.call(nadia, 'POST', `/api/teams/engineering/approvals/${approvalId}/approve`, {});
      expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    } finally {
      await world.system((tx) => tx.query('UPDATE app.team_members SET role = $3 WHERE team_id = $1 AND actor_id = $2', [teamId, nadia.actorId, 'member']));
    }
    await vi.waitFor(async () => {
      const after = await world.system(async (tx) => (await tx.query('SELECT 1 FROM app.invitations WHERE lower(email) = $1', ['ada.new@kahf.example'])).rows.length);
      expect(after).toBe(1);
    }, { timeout: 30_000, interval: 500 });
  });

  it('does nothing in a rehearsal', async () => {
    const run = await openRun('conversation', omar, true);
    const held = await call(run, 'people.lock', { person: rafi.personId });
    expect(held.answer['rehearsal']).toBe(true);
    expect(await statusOf(rafi.personId)).toBe('active');
  });

  it('stops acting for a person who was locked while the run was open', async () => {
    const run = await openRun('conversation', rafi);
    await world.system((tx) => tx.query("UPDATE app.people SET status = 'suspended' WHERE id = $1", [rafi.personId]));
    try {
      const refused = await call(run, 'channels.list', { team: 'engineering' });
      expect(refused.isError).toBe(true);
      expect(refused.answer['code']).toBe('forbidden');
    } finally {
      await world.system((tx) => tx.query("UPDATE app.people SET status = 'active' WHERE id = $1", [rafi.personId]));
    }
  });
});

describe('channels', () => {
  it('creates, lists, renames, archives, unarchives and adds and removes a member', async () => {
    const run = await openRun('conversation', omar);
    const created = await call(run, 'channels.create', { team: 'engineering', name: 'ops-by-bot', purpose: 'made by a bot for the person who asked' });
    expect(created.isError).toBe(false);
    const channelId = created.answer['channelId'] as string;
    const listed = await call(run, 'channels.list', { team: 'engineering' });
    expect((listed.answer['channels'] as Array<{ channelId: string }>).map((c) => c.channelId)).toContain(channelId);
    expect((await call(run, 'channels.update', { channelId, purpose: 'changed' })).isError).toBe(false);
    expect((await call(run, 'channels.add_member', { channelId, person: nadia.personId })).isError).toBe(false);
    expect((await call(run, 'channels.remove_member', { channelId, person: nadia.personId })).isError).toBe(false);
    expect((await call(run, 'channels.archive', { channelId })).isError).toBe(false);
    const archived = await world.system(async (tx) => (await tx.query<{ archived_at: string | null }>('SELECT archived_at FROM app.channels WHERE id = $1', [channelId])).rows[0]?.archived_at);
    expect(archived).not.toBeNull();
    expect((await call(run, 'channels.unarchive', { channelId })).isError).toBe(false);
  });

  it('is refused for a person who may not do it themselves', async () => {
    // Nadia is a member of Engineering only: she may not create a channel in another team
    const run = await openRun('conversation', nadia);
    const refused = await call(run, 'channels.create', { team: 'marketing', name: 'not-for-nadia' });
    expect(refused.isError).toBe(true);
    expect(refused.answer['code']).toMatch(/forbidden|not_found/);
  });
});
