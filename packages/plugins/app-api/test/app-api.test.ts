import { CapabilityBroker, CapabilityRegistry, createAppPool, createDbGrantSource, createRunService, createSystemPool } from '@manythreads/kernel';
import { McpRunMintResponse } from '@manythreads/shared';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorld, ensureChannels, personas, type World } from '../../channels/test/world.ts';
import { OPERATIONS } from '../src/index.ts';
import { createAppApiSource } from '../src/source.ts';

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
  const raw = await rpc(run, 'tools/call', { name, arguments: args });
  const result = raw.result;
  if (!result) throw new Error(`no result: ${JSON.stringify(raw)}`);
  return { isError: result.isError === true, answer: JSON.parse(result.content![0]!.text) as Record<string, unknown> };
};

const statusOf = (personId: string) => world.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.people WHERE id = $1', [personId])).rows[0]?.status);

beforeAll(async () => {
  world = await createWorld();
  await ensureChannels(world);
  teamId = await world.system(async (tx) => (await tx.query<{ id: string }>("SELECT id FROM app.teams WHERE slug = 'engineering'")).rows[0]!.id);
  bot = await world.system(async (tx) => {
    const row = await tx.query<{ id: string }>(
      `INSERT INTO app.bots (workspace_id, team_id, slug, name, role, kind, runtime, visibility, definition_sha, status)
       VALUES ($1, $2, 'operator', 'Operator', 'Does what the person who asked it wants done.', 'agent', 'rules', 'team', repeat('d', 64), 'active') RETURNING id`,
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
  it('offers them in the one list a Hermes profile reads per bot (no run, no asker), but never to a real run nobody asked', async () => {
    const source = createAppApiSource({ call: async () => ({ status: 500, body: null }) });
    const base = { botId: bot.botId, botActorId: bot.actorId, teamId, workspaceId: omar.workspaceId, expiresAt: new Date(0).toISOString() };
    const listing = { ...base, runId: '00000000-0000-0000-0000-000000000000', trigger: 'conversation', askerActorId: null };
    expect(await source.offered(null as never, listing as never)).toHaveLength(OPERATIONS.length);
    const unasked = { ...base, runId: '01a248aa-0000-7000-8000-000000000001', trigger: 'webhook', askerActorId: null };
    expect(await source.offered(null as never, unasked as never)).toEqual([]);
    // and a call in a run nobody asked is still refused
    await expect(source.call(null as never, unasked as never, 'people.list', {})).rejects.toThrow(/nobody asked/);
  });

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

// Approves what is waiting, as a second person: Nadia is made a lead of Engineering for the moment, because the person who asked cannot decide their own request.
async function approveAsSecondPerson(approvalId: string): Promise<void> {
  await world.system((tx) => tx.query('UPDATE app.team_members SET role = $3 WHERE team_id = $1 AND actor_id = $2', [teamId, nadia.actorId, 'lead']));
  try {
    const approved = await world.call(nadia, 'POST', `/api/teams/engineering/approvals/${approvalId}/approve`, {});
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
  } finally {
    await world.system((tx) => tx.query('UPDATE app.team_members SET role = $3 WHERE team_id = $1 AND actor_id = $2', [teamId, nadia.actorId, 'member']));
  }
}

describe('memory', () => {
  it('lists a team\'s concepts, and reaches the confirm route with an encoded path (the route answers, not the door)', async () => {
    const run = await openRun('conversation', omar);
    const listed = await call(run, 'memory.concepts');
    expect(listed.isError).toBe(false);
    expect(Array.isArray(listed.answer['concepts'])).toBe(true);
    const missing = await call(run, 'memory.confirm', { path: 'memory/decisions/not-there.md' });
    expect(missing.isError).toBe(true);
    expect(missing.answer['code']).toMatch(/not_found|validation_failed|conflict/);
  });
});

describe('knowledge', () => {
  it('lists the team\'s bases without being told the team, and holds a new base for a second person', async () => {
    const run = await openRun('conversation', omar);
    expect((await call(run, 'knowledge.list')).isError).toBe(false);
    const held = await call(run, 'knowledge.create_base', { slug: 'handbook-by-bot', name: 'Handbook' });
    expect(held.answer['code']).toBe('approval_pending');
    const before = await world.call(omar, 'GET', '/api/teams/engineering/knowledge');
    expect(JSON.stringify(before.body)).not.toContain('handbook-by-bot');
    await approveAsSecondPerson(held.answer['approvalId'] as string);
    await vi.waitFor(async () => {
      const after = await world.call(omar, 'GET', '/api/teams/engineering/knowledge');
      expect(JSON.stringify(after.body)).toContain('handbook-by-bot');
    }, { timeout: 30_000, interval: 500 });
  });
});

describe('bots and skills are proposals', () => {
  const templateDir = join(process.cwd(), 'templates', 'engineering', 'bots');

  it('lists the bots of the team the run belongs to, and says plainly when a definition does not exist', async () => {
    const run = await openRun('conversation', omar);
    const listed = await call(run, 'bots.list');
    expect(listed.isError, JSON.stringify(listed.answer)).toBe(false);
    expect((listed.answer['bots'] as Array<{ slug: string }>).map((b) => b.slug)).toContain('operator');
    const none = await call(run, 'bots.read', { slug: 'operator' });
    expect(none.isError).toBe(true);
    expect(none.answer['code']).toBe('not_found');
  });

  it('files a new bot as a proposal in the person\'s name, checked by the BOT.md parser, and does not create it', async () => {
    const run = await openRun('conversation', omar);
    const text = readFileSync(join(templateDir, 'coder', 'BOT.md'), 'utf8').replace(/^name: .*$/m, 'name: Helper by bot');
    const filed = await call(run, 'bots.propose', { slug: 'helper-by-bot', text, summary: 'A second coder' });
    expect(filed.isError, JSON.stringify(filed.answer)).toBe(false);
    expect(filed.answer['status']).toBe('open');
    expect(filed.answer['applied']).toBe(false);
    expect(JSON.stringify(filed.answer['checks'])).not.toContain('"ok":false');
    const exists = await world.system(async (tx) => (await tx.query("SELECT 1 FROM app.bots WHERE slug = 'helper-by-bot'")).rows.length);
    expect(exists).toBe(0);
    const proposals = await world.call<{ proposals?: Array<{ path: string; status: string; authorName: string }> }>(omar, 'GET', '/api/teams/engineering/proposals');
    const mine = (proposals.body.proposals ?? []).find((p) => p.path === 'bots/helper-by-bot/BOT.md');
    expect(mine?.status).toBe('open');
  });

  it('refuses a definition the BOT.md parser would not accept, before anything is filed', async () => {
    const run = await openRun('conversation', omar);
    const filed = await call(run, 'bots.propose', { slug: 'broken-by-bot', text: 'no frontmatter at all' });
    // the route files it with a failed check, or refuses it; either way it cannot be applied
    const checks = JSON.stringify(filed.answer['checks'] ?? filed.answer['message'] ?? '');
    expect(filed.isError || /"ok":false/.test(checks)).toBe(true);
  });

  it('holds "apply it now" for a second person, and files nothing meanwhile', async () => {
    const run = await openRun('conversation', omar);
    const held = await call(run, 'skills.propose', { slug: 'release-checklist', text: '# Release checklist\n\nWhen asked to ship, check the canary first.\n', apply: true });
    expect(held.answer['code']).toBe('approval_pending');
    const after = await world.call<{ proposals?: Array<{ path: string }>; items?: Array<{ path: string }> }>(omar, 'GET', '/api/teams/engineering/proposals');
    const rows = after.body.proposals ?? after.body.items ?? [];
    expect(rows.some((p) => p.path === 'skills/release-checklist/SKILL.md')).toBe(false);
  });

  it('files a skill as a proposal without waiting for a card, and a member\'s proposal is still only a proposal', async () => {
    const asNadia = await openRun('conversation', nadia);
    const filed = await call(asNadia, 'skills.propose', { slug: 'triage-notes', text: '# Triage notes\n\nWrite what you saw, then what you tried.\n' });
    expect(filed.isError, JSON.stringify(filed.answer)).toBe(false);
    expect(filed.answer['applied']).toBe(false);
    const read = await call(asNadia, 'skills.read', { slug: 'triage-notes' });
    expect(read.isError).toBe(true);
  });
});

// Reads a file of the team's repository as a person, straight from the app (not through the bot), to see what really happened.
const repoText = async (who: { actorId: string }, path: string): Promise<string | null> => {
  const res = await world.call<{ content?: string }>(who as never, 'GET', `/api/teams/engineering/repo/blob?path=${encodeURIComponent(path)}`);
  return res.status === 200 ? (res.body.content ?? '') : null;
};
const backupsOf = async (who: { actorId: string }, path: string): Promise<string[]> => {
  const top = await world.call<{ entries?: Array<{ path: string; kind: string }> }>(who as never, 'GET', '/api/teams/engineering/repo/tree?path=backups');
  const found: string[] = [];
  for (const stamp of (top.body.entries ?? []).filter((e) => e.kind === 'dir')) {
    const text = await repoText(who, `${stamp.path}/${path}`);
    if (text !== null) found.push(text);
  }
  return found;
};

describe('files, and a copy before every change', () => {
  it('writes, lists, reads and overwrites a file, and keeps the earlier text under backups/', async () => {
    const run = await openRun('conversation', omar);
    const made = await call(run, 'team_files.write', { path: 'pages/by-bot/handbook.md', text: '# Handbook\n\nFirst text.\n', summary: 'Start the handbook' });
    expect(made.isError, JSON.stringify(made.answer)).toBe(false);
    expect(made.answer['copiedTo']).toBeUndefined(); // nothing was there to keep
    const listed = await call(run, 'team_files.list', { path: 'pages/by-bot' });
    expect(JSON.stringify(listed.answer['entries'])).toContain('handbook.md');
    const read = await call(run, 'team_files.read', { path: 'pages/by-bot/handbook.md' });
    expect(read.answer['text']).toBe('# Handbook\n\nFirst text.\n');

    const changed = await call(run, 'team_files.write', { path: 'pages/by-bot/handbook.md', text: '# Handbook\n\nSecond text.\n', baseBlobSha: read.answer['blobSha'] });
    expect(changed.isError, JSON.stringify(changed.answer)).toBe(false);
    expect((changed.answer['copiedTo'] as string[])[0]).toMatch(/^backups\/.+\/pages\/by-bot\/handbook\.md$/);
    expect(await repoText(omar, 'pages/by-bot/handbook.md')).toContain('Second text.');
    expect(await backupsOf(omar, 'pages/by-bot/handbook.md')).toEqual(['# Handbook\n\nFirst text.\n']);
  });

  it('refuses a write over a changed file, and refuses to write into backups/ by hand', async () => {
    const run = await openRun('conversation', omar);
    const stale = await call(run, 'team_files.write', { path: 'pages/by-bot/handbook.md', text: 'lost update', baseBlobSha: 'a'.repeat(40) });
    expect(stale.isError).toBe(true);
    expect(await repoText(omar, 'pages/by-bot/handbook.md')).toContain('Second text.');
    const into = await call(run, 'team_files.write', { path: 'backups/2026-01-01/pages/x.md', text: 'forged' });
    expect(into.isError).toBe(true);
    expect(String(into.answer['message'])).toContain('backups/');
    const outside = await call(run, 'team_files.read', { path: '../secrets.md' });
    expect(outside.isError).toBe(true);
  });

  it('shows the history, restores an earlier text, and copies the text it had before restoring', async () => {
    const run = await openRun('conversation', omar);
    const history = await call(run, 'team_files.history', { path: 'pages/by-bot/handbook.md' });
    const changes = history.answer['changes'] as Array<{ commit: string }>;
    expect(changes.length).toBeGreaterThanOrEqual(2);
    const oldest = changes[changes.length - 1]!.commit;
    const back = await call(run, 'team_files.restore', { path: 'pages/by-bot/handbook.md', commit: oldest });
    expect(back.isError, JSON.stringify(back.answer)).toBe(false);
    expect(await repoText(omar, 'pages/by-bot/handbook.md')).toContain('First text.');
    expect((await backupsOf(omar, 'pages/by-bot/handbook.md')).some((t) => t.includes('Second text.'))).toBe(true);
  });

  it('holds a delete for a second person, copies the file first, and the file can be brought back', async () => {
    const run = await openRun('conversation', omar);
    const held = await call(run, 'team_files.delete', { path: 'pages/by-bot/handbook.md' });
    expect(held.answer['code']).toBe('approval_pending');
    expect(await repoText(omar, 'pages/by-bot/handbook.md')).not.toBeNull();
    await approveAsSecondPerson(held.answer['approvalId'] as string);
    await vi.waitFor(async () => expect(await repoText(omar, 'pages/by-bot/handbook.md')).toBeNull(), { timeout: 30_000, interval: 500 });
    expect((await backupsOf(omar, 'pages/by-bot/handbook.md')).some((t) => t.includes('First text.'))).toBe(true);
  });

  it('refuses what the person could not do: the guarded folders, and a team they are not in', async () => {
    const asNadia = await openRun('conversation', nadia);
    const guarded = await call(asNadia, 'team_files.write', { path: 'skills/direct/SKILL.md', text: '# direct\n' });
    expect(guarded.isError).toBe(true);
    expect(await repoText(omar, 'skills/direct/SKILL.md')).toBeNull();
    // a person who is not in the team cannot even start the bot's run for this team
    await expect(openRun('conversation', personas.sameera)).rejects.toThrow('not a person of that team');
  });

  it('applying a skill at once copies the skill as it was first', async () => {
    const run = await openRun('conversation', omar);
    const first = await call(run, 'skills.propose', { slug: 'copy-me', text: '# copy me\n\nVersion one.\n', apply: true });
    expect(first.answer['code']).toBe('approval_pending');
    await approveAsSecondPerson(first.answer['approvalId'] as string);
    await vi.waitFor(async () => expect(await repoText(omar, 'skills/copy-me/SKILL.md')).toContain('Version one.'), { timeout: 30_000, interval: 500 });
    expect(await backupsOf(omar, 'skills/copy-me/SKILL.md')).toEqual([]); // a new skill had nothing to copy

    const again = await openRun('conversation', omar); // an approved call ends its run
    const second = await call(again, 'skills.propose', { slug: 'copy-me', text: '# copy me\n\nVersion two.\n', apply: true });
    await approveAsSecondPerson(second.answer['approvalId'] as string);
    await vi.waitFor(async () => expect(await repoText(omar, 'skills/copy-me/SKILL.md')).toContain('Version two.'), { timeout: 30_000, interval: 500 });
    expect((await backupsOf(omar, 'skills/copy-me/SKILL.md')).some((t) => t.includes('Version one.'))).toBe(true);
  });

  it('confirming a memory concept copies the concept first', async () => {
    await world.system((tx) => tx.query(`INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints) VALUES ($1, $2, 'memory.write', false, '{}')`, [teamId, bot.actorId]));
    const handler = world.server.host.registries.capabilityHandlers.get('memory.write')!.handler;
    const appPool = createAppPool(world.server.db.appUrl);
    const systemPool = createSystemPool(world.server.db.systemUrl, 2);
    try {
      const registry = new CapabilityRegistry();
      const broker = new CapabilityBroker({ registry, grants: createDbGrantSource({ pool: systemPool }) });
      const service = createRunService({ pool: appPool, systemPool, registry, broker, handlers: new Map() });
      const { run } = await service.open({ botId: bot.botId, teamId, workspaceId: omar.workspaceId, trigger: 'conversation', askerActorId: omar.actorId });
      const wrote = (await service.asBot(run, async (tx) => await handler({ path: 'memory/facts/cache-ttl.md', type: 'fact', title: 'Cache TTL', body: 'Thirty seconds.\n' }, tx))) as Record<string, unknown>;
      expect(wrote, JSON.stringify(wrote)).toMatchObject({ ok: true });
    } finally {
      await appPool.end();
      await systemPool.end();
    }
    const asOmar = await openRun('conversation', omar);
    const confirmed = await call(asOmar, 'memory.confirm', { path: 'memory/facts/cache-ttl.md' });
    expect(confirmed.isError, JSON.stringify(confirmed.answer)).toBe(false);
    expect((confirmed.answer['copiedTo'] as string[])[0]).toMatch(/^backups\/.+\/memory\/facts\/cache-ttl\.md$/);
    const copies = await backupsOf(omar, 'memory/facts/cache-ttl.md');
    expect(copies[0]).toContain('Thirty seconds.');
    expect(copies[0]).not.toContain('human:'); // the copy is the concept before it was confirmed
  });
});
