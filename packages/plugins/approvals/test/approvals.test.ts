import { CapabilityBroker, CapabilityRegistry, createAppPool, createDbGrantSource, createRunService, createSystemPool, hashRunToken, withActor } from '@manythreads/kernel';
import { NoEligibleApproverError, requestToolApproval, type ApprovalProvider, type BotRunHandle, type PluginRuns, type PluginTx } from '@manythreads/sdk';
import { Approval, ChannelApprovalsResponse, GetApprovalArgsResponse, ListApprovalsResponse, ListThreadApprovalsResponse, GetApprovalsSummaryResponse, previewArgsDetailed } from '@manythreads/shared';
import { personaActor, type Persona } from '@manythreads/test-utils';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRepoWorld, personas, TEAM_IDS, type RepoWorld } from '../../repo-git/test/world.ts';

// The approvals plugin against a real database and the real server (PLAN P5-20): the one handler files a pending approval for a run, the
// inbox lists it with the answer to "may I decide this?", the requester never can, the approver scope decides who can, a decision is final,
// and approving a tool call re-runs it once, as the bot. The unit-level shape of the pieces is in the rls and events suites.

const { omar, nadia, rafi, priya, sameera } = personas;
vi.setConfig({ testTimeout: 180_000 });

let w: RepoWorld;
let appPool: pg.Pool;
let systemPool: pg.Pool;
let runs: PluginRuns;
let provider: ApprovalProvider;
let channelId = '';
let rootId = '';
let scoped: { botId: string; actorId: string }; // approvers: role:on-call
let leadsOnly: { botId: string; actorId: string }; // no approvers named

const until = async <T>(fn: () => Promise<T | null | undefined | false>, ms: number, what: string): Promise<T> => {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const botMd = (name: string, approvers: string[]): string =>
  [
    '---',
    'schema: 1',
    `name: ${name}`,
    'role: Asks before it writes',
    'kind: automation',
    'runtime: rules',
    'triggers:',
    '  - type: mention',
    'capabilities:',
    '  native: [pages.write]',
    'approvals:',
    '  needsApproval: [pages.write]',
    ...(approvers.length > 0 ? [`  approvers: [${approvers.join(', ')}]`] : []),
    '---',
    '',
    `# ${name}`,
    '',
    'Prose.',
    '',
  ].join('\n');

async function loadBot(slug: string, md: string): Promise<{ botId: string; actorId: string }> {
  const committed = await w.commit(omar, 'engineering', [{ op: 'put', path: `bots/${slug}/BOT.md`, content: md }], `Add ${slug}`);
  expect(committed.status, JSON.stringify(committed.body)).toBe(201);
  const botId = await until(
    () =>
      w.system(async (tx) => {
        const r = await tx.query<{ id: string }>(`SELECT b.id FROM app.bots b WHERE b.team_id = $1 AND b.slug = $2 AND b.status = 'active'`, [TEAM_IDS.Engineering, slug]);
        return r.rows[0]?.id ?? null;
      }),
    20_000,
    `the loader to load ${slug}`,
  );
  const actorId = await until(
    () => w.system(async (tx) => (await tx.query<{ id: string }>(`SELECT id FROM app.actors WHERE kind = 'bot' AND ref_id = $1`, [botId])).rows[0]?.id ?? null),
    5_000,
    `the actor of ${slug}`,
  );
  return { botId, actorId };
}

/** A run of a bot asked by a person (or nobody), answering in #dev under `rootId`. */
async function openRun(bot: { botId: string }, asker: { actorId: string } | null, where: { channelId?: string; replyRootId?: string; ttlSeconds?: number } = {}): Promise<BotRunHandle> {
  const { run } = await runs.open({
    botId: bot.botId,
    teamId: TEAM_IDS.Engineering,
    workspaceId: omar.workspaceId,
    trigger: 'mention',
    askerActorId: asker?.actorId ?? null,
    channelId: where.channelId ?? channelId,
    replyRootId: where.replyRootId ?? rootId,
    ...(where.ttlSeconds === undefined ? {} : { ttlSeconds: where.ttlSeconds }),
  });
  return run;
}

const PAGE = (path: string, content = 'written after approval', extra: Record<string, unknown> = {}) => ({ team: TEAM_IDS.Engineering, mode: 'create', path, content, ...extra });

/** File a grant-source approval for a `pages.write` call, the way the MCP gateway does: in the run's own transaction, as its bot. */
function request(run: BotRunHandle, path: string, extra: { dedupeKey?: string; content?: string; args?: Record<string, unknown>; keepRunning?: boolean } = {}) {
  const args = extra.args ?? PAGE(path, extra.content);
  const { preview, truncated } = previewArgsDetailed(args);
  const filed = runs.asBot(run, (tx) =>
    provider.request(tx, {
      runId: run.runId,
      source: 'grant',
      tool: 'pages.write',
      summary: `pages.write · ${path}`,
      argsPreview: preview,
      argsTruncated: truncated,
      resume: { kind: 'tool', capability: 'pages.write', args, trigger: 'mention' },
      ...(extra.dedupeKey ? { dedupeKey: extra.dedupeKey } : {}),
    }),
  );
  // what the runtime does next: a run that asked for an approval ends `stopped` (the re-run reads its source log, which is only whole once it has)
  return filed.then(async (result) => {
    if (extra.keepRunning !== true) await runs.close(run.runId, 'stopped');
    return result;
  });
}

const rowOf = (id: string) =>
  w.system(
    async (tx) =>
      (
        await tx.query<{ status: string; outcome: string; outcome_detail: string; source: string; requester_id: string; approver_scope: { roles: string[]; people: string[]; leads: boolean }; resume: { kind: string } }>(
          'SELECT status, outcome, outcome_detail, source, requester_id, approver_scope, resume FROM app.approvals WHERE id = $1',
          [id],
        )
      ).rows[0],
  );

const list = async (who: Persona, status: 'pending' | 'decided' = 'pending') => {
  const res = await w.call(who, 'GET', `/api/teams/engineering/approvals?status=${status}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return ListApprovalsResponse.parse(res.body);
};
const decide = (who: Persona, id: string, verb: 'approve' | 'deny', note = '') => w.call(who, 'POST', `/api/teams/engineering/approvals/${id}/${verb}`, { note });

const eventsOf = (type: string): Promise<Array<Record<string, unknown>>> =>
  w.system(async (tx) => (await tx.query<{ payload: Record<string, unknown> }>('SELECT payload FROM app.events WHERE type = $1 ORDER BY id', [type])).rows.map((r) => r.payload));

beforeAll(async () => {
  w = await createRepoWorld();
  appPool = createAppPool(w.server.db.appUrl, 4);
  systemPool = createSystemPool(w.server.db.systemUrl, 2);
  const registry = new CapabilityRegistry();
  const broker = new CapabilityBroker({ registry, grants: createDbGrantSource({ pool: systemPool }) });
  runs = createRunService({ pool: appPool, systemPool, registry, broker, handlers: new Map() });
  provider = w.server.host.registries.providers.approvals.values()[0] as ApprovalProvider;
  expect(provider, 'the approvals plugin registers its provider').toBeDefined();

  expect((await w.call(omar, 'GET', '/api/teams/engineering/channels')).status).toBe(200);
  channelId = await w.system(async (tx) => (await tx.query<{ id: string }>(`SELECT c.id FROM app.channels c WHERE c.team_id = $1 AND c.name = 'dev'`, [TEAM_IDS.Engineering])).rows[0]!.id);
  const posted = await w.call(nadia, 'POST', `/api/channels/${channelId}/messages`, { channelId, body: 'Please publish the weekly page.', threadRootId: null });
  expect(posted.status).toBe(201);
  rootId = (posted.body as { id: string }).id;

  scoped = await loadBot('page-writer', botMd('PageWriter', ['role:on-call']));
  leadsOnly = await loadBot('page-writer-leads', botMd('PageWriterLeads', []));
}, 240_000);

afterAll(async () => {
  await appPool?.end();
  await systemPool?.end();
  await w?.close();
});

describe('the one handler', () => {
  it('files a pending approval for the run, from the run\'s own bot, with the asker as requester and the thread it answers in', async () => {
    // the loader projected BOT.md's approvers onto the row the handler reads
    expect(await w.system(async (tx) => (await tx.query<{ approvers: string[] }>('SELECT approvers FROM app.bots WHERE id = $1', [scoped.botId])).rows[0]?.approvers)).toEqual(['role:on-call']);

    const run = await openRun(scoped, nadia);
    const filed = await request(run, 'pages/first.md');
    expect(filed.created).toBe(true);

    const row = await rowOf(filed.approvalId);
    expect(row).toMatchObject({ status: 'pending', outcome: 'none', source: 'grant', requester_id: nadia.actorId });
    expect(row?.approver_scope).toEqual({ roles: ['role:on-call'], people: [], leads: false });
    expect(row?.resume).toMatchObject({ kind: 'tool', capability: 'pages.write', trigger: 'mention' });

    // the thread it answers in is read from the run, and the event says an approval was requested (ids and the tool name, no arguments)
    const where = await w.system(async (tx) => (await tx.query<{ channel_id: string; thread_root_id: string; bot_id: string; run_id: string }>('SELECT channel_id, thread_root_id, bot_id, run_id FROM app.approvals WHERE id = $1', [filed.approvalId])).rows[0]);
    expect(where).toEqual({ channel_id: channelId, thread_root_id: rootId, bot_id: scoped.botId, run_id: run.runId });
    const requested = (await eventsOf('approvals.approval.requested')).find((e) => e['approvalId'] === filed.approvalId);
    expect(requested).toMatchObject({ source: 'grant', tool: 'pages.write', botId: scoped.botId, requesterId: nadia.actorId, runId: run.runId });
    expect(JSON.stringify(requested)).not.toContain('written after approval');
  });

  it('a run nobody asked is requested by the bot itself', async () => {
    const run = await openRun(scoped, null);
    const filed = await request(run, 'pages/nobody.md');
    expect((await rowOf(filed.approvalId))?.requester_id).toBe(scoped.actorId);
  });

  it('asking twice for the same pending thing is one approval', async () => {
    const run = await openRun(scoped, nadia);
    const first = await request(run, 'pages/dedupe.md', { dedupeKey: 'same-call' });
    const again = await request(await openRun(scoped, nadia), 'pages/dedupe.md', { dedupeKey: 'same-call' });
    expect(first.created).toBe(true);
    expect(again).toMatchObject({ approvalId: first.approvalId, created: false });
  });

  it('asking for the same call is one approval per asker: a second person gets a request of their own, which the first cannot be approved through', async () => {
    const byNadia = await request(await openRun(leadsOnly, nadia), 'pages/two-askers.md', { dedupeKey: 'identical-call' });
    const byOmar = await request(await openRun(leadsOnly, omar), 'pages/two-askers.md', { dedupeKey: 'identical-call' });
    expect(byOmar.created).toBe(true);
    expect(byOmar.approvalId).not.toBe(byNadia.approvalId);
    expect((await rowOf(byNadia.approvalId))?.requester_id).toBe(nadia.actorId);
    expect((await rowOf(byOmar.approvalId))?.requester_id).toBe(omar.actorId);
    // Omar leads the team and so decides Nadia's; he cannot decide his own, which the identical call would have been merged into
    expect((await decide(omar, byOmar.approvalId, 'approve')).status).toBe(403);
    expect((await decide(omar, byNadia.approvalId, 'deny')).status).toBe(200);
    // once Nadia's is settled the same asker may file the same call again, and it is a new approval (no stale NULL id, no conflict)
    const again = await request(await openRun(leadsOnly, nadia), 'pages/two-askers.md', { dedupeKey: 'identical-call' });
    expect(again.created).toBe(true);
    expect(again.approvalId).not.toBe(byNadia.approvalId);
  });

  it('refuses anyone but the run\'s own bot or the system: a person, another bot, a run that is not the transaction\'s', async () => {
    const run = await openRun(scoped, nadia);
    const input = {
      runId: run.runId,
      source: 'grant' as const,
      tool: 'pages.write',
      summary: 'pages.write · pages/forged.md',
      argsPreview: {},
      resume: { kind: 'tool' as const, capability: 'pages.write', args: PAGE('pages/forged.md'), trigger: 'mention' as const },
    };
    // a person, in a request transaction
    await expect(withActor(personaActor(nadia), (tx) => provider.request(tx as unknown as PluginTx, input), { pool: appPool })).rejects.toMatchObject({ code: '42501' });
    // another bot of the same team, with a run of its own: the run named is not its
    const other = await openRun(leadsOnly, nadia);
    await expect(runs.asBot(other, (tx) => provider.request(tx, input))).rejects.toMatchObject({ code: '42501' });
    // nothing was filed for either
    expect(await w.system(async (tx) => (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM app.approvals WHERE summary = 'pages.write · pages/forged.md'")).rows[0]?.n)).toBe(0);
  });

  it('the row\'s real arguments are not readable by the request role, and the role cannot write the table', async () => {
    const run = await openRun(scoped, nadia);
    const filed = await request(run, 'pages/hidden.md');
    const read = (sql: string) =>
      withActor(personaActor(omar), (tx) => tx.query(sql, [filed.approvalId]), { pool: appPool }).then(
        () => undefined,
        (e: { code?: string }) => e.code,
      );
    expect(await read('SELECT resume FROM app.approvals WHERE id = $1')).toBe('42501');
    expect(await read('SELECT dedupe_key FROM app.approvals WHERE id = $1')).toBe('42501');
    expect(await read("UPDATE app.approvals SET status = 'approved' WHERE id = $1")).toBe('42501');
    expect(await read('DELETE FROM app.approvals WHERE id = $1')).toBe('42501');
  });
});

describe('who may decide', () => {
  let pending: string;
  beforeAll(async () => {
    pending = (await request(await openRun(scoped, nadia), 'pages/decide.md')).approvalId;
  });

  it('every team member sees it; only a holder of the named role tag may decide it; the requester never, even holding the tag', async () => {
    const asNadia = (await list(nadia)).items.find((a) => a.id === pending)!;
    expect(asNadia).toMatchObject({ canDecide: false, blockReason: 'requester', requesterName: 'Nadia', botName: 'PageWriter', source: 'grant' });
    const asRafi = (await list(rafi)).items.find((a) => a.id === pending)!;
    expect(asRafi).toMatchObject({ canDecide: true, blockReason: null });
    // a team lead and workspace admin is not a named approver: a scope that names a tag means the tag
    const asOmar = (await list(omar)).items.find((a) => a.id === pending)!;
    expect(asOmar).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
    expect((await list(priya)).items.find((a) => a.id === pending)).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
    // someone outside the team does not see it at all
    expect((await list(sameera).catch(() => ({ items: [] }))).items.find((a) => a.id === pending)).toBeUndefined();
    // the preview is what the approver sees; the secret-named key is hidden and the real arguments are nowhere in the answer
    expect(asRafi.argsPreview).toMatchObject({ path: 'pages/decide.md' });
    expect(asRafi).not.toHaveProperty('resume');
  });

  it('says who a question waits for, by name, to the people who cannot decide it, and the channel it was asked in (P42-04)', async () => {
    const asOmar = (await list(omar)).items.find((a) => a.id === pending)!;
    // the tag holder is named; nobody else (the requester, the lead who does not hold the tag) is
    expect(asOmar.waitingFor).toEqual(['Rafi']);
    expect(asOmar.waitingForTotal).toBe(1);
    expect(asOmar.channelName).toEqual(expect.any(String));
    expect(asOmar.channelName).not.toBe('');
    // the person who may decide it has no one to wait for
    const asRafi = (await list(rafi)).items.find((a) => a.id === pending)!;
    expect(asRafi.waitingFor).toEqual([]);
    expect(asRafi.waitingForTotal).toBe(0);
  });

  it('the requester gets 403 on approve and on deny, a non-approver gets 403, and nothing changes', async () => {
    for (const who of [nadia, omar, priya]) {
      for (const verb of ['approve', 'deny'] as const) {
        const res = await decide(who, pending, verb);
        expect(res.status, `${who.key} ${verb}: ${JSON.stringify(res.body)}`).toBe(403);
      }
    }
    expect((await rowOf(pending))?.status).toBe('pending');
    expect((await eventsOf('approvals.approval.decided')).filter((e) => e['approvalId'] === pending)).toEqual([]);
  });

  it('a team without the approvals of another team: a member of Customer support cannot decide or read it', async () => {
    const res = await w.call(sameera, 'POST', `/api/teams/engineering/approvals/${pending}/approve`, { note: '' });
    expect([403, 404]).toContain(res.status);
    expect((await rowOf(pending))?.status).toBe('pending');
  });

  it('the sidebar summary counts what waits and what the caller may decide', async () => {
    const asRafi = GetApprovalsSummaryResponse.parse((await w.call(rafi, 'GET', '/api/teams/engineering/approvals/summary')).body);
    const asNadia = GetApprovalsSummaryResponse.parse((await w.call(nadia, 'GET', '/api/teams/engineering/approvals/summary')).body);
    expect(asRafi.waiting).toBeGreaterThanOrEqual(1);
    expect(asRafi.mine).toBeGreaterThanOrEqual(1);
    expect(asNadia.waiting).toBe(asRafi.waiting);
    expect(asNadia.mine).toBeLessThan(asRafi.mine);
  });

  it('the summary counts what has waited longer than a day, for the sidebar badge to turn amber', async () => {
    const before = GetApprovalsSummaryResponse.parse((await w.call(rafi, 'GET', '/api/teams/engineering/approvals/summary')).body);
    const fresh = (await request(await openRun(scoped, nadia), 'pages/overdue-fresh.md')).approvalId;
    const old = (await request(await openRun(scoped, nadia), 'pages/overdue-old.md')).approvalId;
    const justUnder = (await request(await openRun(scoped, nadia), 'pages/overdue-23h.md')).approvalId;
    await w.system(async (tx) => {
      await tx.query("UPDATE app.approvals SET created_at = now() - interval '30 hours' WHERE id = $1", [old]);
      await tx.query("UPDATE app.approvals SET created_at = now() - interval '23 hours' WHERE id = $1", [justUnder]);
    });
    const after = GetApprovalsSummaryResponse.parse((await w.call(rafi, 'GET', '/api/teams/engineering/approvals/summary')).body);
    expect(after.waiting).toBe(before.waiting + 3);
    expect(after.overdue).toBe(before.overdue + 1);
    // settling the old one takes it out of the overdue count
    expect((await decide(rafi, old, 'deny')).status).toBe(200);
    expect(GetApprovalsSummaryResponse.parse((await w.call(rafi, 'GET', '/api/teams/engineering/approvals/summary')).body).overdue).toBe(before.overdue);
    for (const id of [fresh, justUnder]) expect((await decide(rafi, id, 'deny')).status).toBe(200);
  });

  it('with no approver named, the team\'s leads and workspace admins decide, and others do not', async () => {
    const id = (await request(await openRun(leadsOnly, nadia), 'pages/leads.md')).approvalId;
    expect((await rowOf(id))?.approver_scope).toEqual({ roles: [], people: [], leads: true });
    expect((await list(omar)).items.find((a) => a.id === id)).toMatchObject({ canDecide: true });
    expect((await list(rafi)).items.find((a) => a.id === id)).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
    expect((await list(nadia)).items.find((a) => a.id === id)).toMatchObject({ canDecide: false, blockReason: 'requester' });
    const denied = await decide(omar, id, 'deny', 'not this week');
    expect(denied.status, JSON.stringify(denied.body)).toBe(200);
  });

  it('shows the card in the thread the run answered in, to the team and to nobody else', async () => {
    const mine = ListThreadApprovalsResponse.parse((await w.call(rafi, 'GET', `/api/threads/${rootId}/approvals`)).body);
    expect(mine.items.map((a) => a.id)).toContain(pending);
    const theirs = await w.call(sameera, 'GET', `/api/threads/${rootId}/approvals`);
    expect(theirs.status).toBe(200);
    expect(ListThreadApprovalsResponse.parse(theirs.body).items).toEqual([]);
  });
});

describe('the questions of a whole channel in one read (P29-03)', () => {
  const listChannel = async (who: Persona, channel: string): Promise<{ status: number; ids: string[] }> => {
    const res = await w.call(who, 'GET', `/api/channels/${channel}/approvals/pending`);
    return { status: res.status, ids: res.status === 200 ? ChannelApprovalsResponse.parse(res.body).items.map((a) => a.id) : [] };
  };

  it('answers the pending questions that came from a thread of the channel, to the team and to nobody else', async () => {
    const waiting = (await request(await openRun(scoped, nadia, { replyRootId: rootId }), 'pages/channel-listed.md')).approvalId;
    const mine = await listChannel(rafi, channelId);
    expect(mine.status).toBe(200);
    expect(mine.ids).toContain(waiting);
    expect((await listChannel(sameera, channelId)).ids).toEqual([]);
    expect((await w.call(null, 'GET', `/api/channels/${channelId}/approvals/pending`)).status).toBe(401);
  });

  it('a guest with a read grant on the channel reads no question (the policy is the team\'s)', async () => {
    await w.system((tx) => tx.query("INSERT INTO app.acl_entries (workspace_id, resource_type, resource_id, subject_type, subject_id, permission) VALUES ($1, 'channel', $2, 'person', $3, 'read') ON CONFLICT DO NOTHING", [omar.workspaceId, channelId, personas.lena.personId]));
    try {
      expect(await listChannel(personas.lena, channelId)).toEqual({ status: 200, ids: [] });
    } finally {
      await w.system((tx) => tx.query("DELETE FROM app.acl_entries WHERE resource_type = 'channel' AND resource_id = $1 AND subject_id = $2", [channelId, personas.lena.personId]));
    }
  });

  it('a settled question is not listed, and the push audience names the channel and the thread root', async () => {
    const id = (await request(await openRun(scoped, nadia, { replyRootId: rootId }), 'pages/channel-read.md')).approvalId;
    expect((await listChannel(rafi, channelId)).ids).toContain(id);
    const audience = await w.system(async (tx) => (await tx.query<{ o_channel_id: string | null; o_thread_root_id: string | null }>('SELECT o_channel_id, o_thread_root_id FROM app.approvals_audience($1)', [id])).rows[0]);
    expect(audience).toEqual({ o_channel_id: channelId, o_thread_root_id: rootId });
    expect((await decide(rafi, id, 'deny')).status).toBe(200);
    expect((await listChannel(rafi, channelId)).ids).not.toContain(id);
  });
});

describe('a bot question that names who decides (owner 2026-11-19)', () => {
  const ask = (run: BotRunHandle, key: string, approvers?: string[]) =>
    runs.asBot(run, (tx) =>
      provider.request(tx, {
        runId: run.runId,
        source: 'agent',
        tool: 'approvals.ask',
        summary: 'May I change the billing table?',
        argsPreview: { question: 'May I change the billing table?' },
        resume: { kind: 'handoff', payload: { kind: 'ask', runId: run.runId } },
        dedupeKey: key,
        ...(approvers ? { approvers } : {}),
      }),
    );

  it('only the named people decide: not the person the bot works for, not a lead; a question naming nobody is still theirs to answer', async () => {
    const named = await ask(await openRun(scoped, nadia), 'named-1', [`person:${personas.rafi.personId}`]);
    const asNadia = (await list(nadia)).items.find((a) => a.id === named.approvalId)!;
    expect(asNadia).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
    expect(asNadia.approvers).toMatchObject({ people: [personas.rafi.personId], leads: false, named: true });
    expect((await list(rafi)).items.find((a) => a.id === named.approvalId)).toMatchObject({ canDecide: true });
    expect((await list(omar)).items.find((a) => a.id === named.approvalId)).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
    // the person the bot works for cannot answer it through the API either
    expect((await decide(nadia, named.approvalId, 'approve')).status).toBe(403);

    const plain = await ask(await openRun(scoped, nadia), 'plain-1');
    expect((await list(nadia)).items.find((a) => a.id === plain.approvalId)).toMatchObject({ canDecide: true, blockReason: null });
  });

  it('naming the person the bot works for lets them decide', async () => {
    const filed = await ask(await openRun(scoped, nadia), 'named-2', [`person:${personas.nadia.personId}`]);
    expect((await list(nadia)).items.find((a) => a.id === filed.approvalId)).toMatchObject({ canDecide: true });
    expect((await list(rafi)).items.find((a) => a.id === filed.approvalId)).toMatchObject({ canDecide: false, blockReason: 'not_approver' });
  });
});

describe('deciding', () => {
  it('approving re-runs the stopped call once, as the bot, and records what became of it; a second decision is refused', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/approved.md')).approvalId;
    const res = await decide(rafi, id, 'approve', 'looks right');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const settled = Approval.parse((res.body as { approval: unknown }).approval);
    expect(settled).toMatchObject({ status: 'approved', canDecide: false, decision: { decision: 'approved', deciderName: 'Rafi', note: 'looks right' } });

    // the stored call ran, as the bot: the page exists and the commit's author is the bot's actor
    const done = await until(async () => {
      const row = await rowOf(id);
      return row?.outcome === 'ran' || row?.outcome === 'failed' ? row : null;
    }, 30_000, 'the approved call to run');
    expect(done, JSON.stringify(done)).toMatchObject({ outcome: 'ran' });
    const blob = await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/approved.md');
    expect(blob.status, JSON.stringify(blob.body)).toBe(200);
    expect((blob.body as { content: string }).content).toBe('written after approval');

    // exactly the events the contract lists, and a finished run for the re-run
    expect((await eventsOf('approvals.approval.decided')).filter((e) => e['approvalId'] === id)).toEqual([
      expect.objectContaining({ decision: 'approved', deciderId: rafi.actorId, requesterId: nadia.actorId, source: 'grant', tool: 'pages.write' }),
    ]);
    expect((await eventsOf('approvals.approval.resumed')).filter((e) => e['approvalId'] === id)).toEqual([expect.objectContaining({ outcome: 'ran' })]);

    // final: nobody decides it again, not even the same person the other way round
    expect((await decide(rafi, id, 'deny')).status).toBe(409);
    expect((await decide(rafi, id, 'approve')).status).toBe(409);
    // the page is written once: a later list shows it under Decided with the outcome
    const decided = (await list(nadia, 'decided')).items.find((a) => a.id === id)!;
    expect(decided).toMatchObject({ status: 'approved', outcome: 'ran' });
  });

  it('the re-run starts having read what the stopped run had read, so the memory rule still sees a person source behind what it writes', async () => {
    const original = await openRun(scoped, nadia);
    await w.system(async (tx) => {
      await tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 0, 'drive', 'finance/q3.xlsx', 'person'), ($1, 1, 'message', '00000000-0000-7000-8000-0000000000aa', 'channel')", [original.runId]);
    });
    const id = (await request(original, 'pages/inherits.md')).approvalId;
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    await until(async () => ((await rowOf(id))?.outcome === 'ran' ? true : null), 30_000, 'the approved call to run');

    const rerun = await w.system(
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM app.bot_runs WHERE bot_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1', [scoped.botId, original.runId])).rows[0]!.id,
    );
    const lines = await w.system(async (tx) => (await tx.query('SELECT source_type, source_ref, scope FROM app.run_source_log WHERE run_id = $1 ORDER BY seq', [rerun])).rows);
    expect(lines).toEqual([
      { source_type: 'drive', source_ref: 'finance/q3.xlsx', scope: 'person' },
      { source_type: 'message', source_ref: '00000000-0000-7000-8000-0000000000aa', scope: 'channel' },
    ]);
    // the page the re-run wrote is judged by those lines: the bot's text at that moment is refused for the bank
    const refusal = await w.system(async (tx) => {
      const at = (await tx.query<{ committed_at: Date }>("SELECT committed_at FROM app.repo_commits WHERE team_id = $1 AND 'pages/inherits.md' = ANY (paths) ORDER BY seq DESC LIMIT 1", [TEAM_IDS.Engineering])).rows[0]!.committed_at;
      return (await tx.query<{ retain_refusal: string | null }>('SELECT retain_refusal FROM app.memory_authored_verdict($1, $2::timestamptz)', [scoped.actorId, at.toISOString()])).rows[0]!.retain_refusal;
    });
    expect(refusal).toBe('person_source');
  });

  it('a long source log is inherited whole: a person line after more than 500 others still refuses what the re-run writes', async () => {
    const original = await openRun(scoped, nadia);
    await w.system(async (tx) => {
      // 700 distinct message lines (a model that searched a dozen times), then a person-scoped one at the end, and a duplicate that collapses
      await tx.query(
        `INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope)
         SELECT $1, g, 'message', uuidv7()::text, 'channel' FROM generate_series(0, 699) g`,
        [original.runId],
      );
      await tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 700, 'drive', 'finance/last.xlsx', 'person')", [original.runId]);
    });
    const id = (await request(original, 'pages/inherits-long.md')).approvalId;
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    await until(async () => ((await rowOf(id))?.outcome === 'ran' ? true : null), 30_000, 'the approved call to run');
    const rerun = await w.system(
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM app.bot_runs WHERE bot_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1', [scoped.botId, original.runId])).rows[0]!.id,
    );
    const counts = await w.system(async (tx) => (await tx.query<{ n: number; person: number }>("SELECT count(*)::int AS n, count(*) FILTER (WHERE scope = 'person')::int AS person FROM app.run_source_log WHERE run_id = $1", [rerun])).rows[0]!);
    expect(counts).toEqual({ n: 701, person: 1 });
    const verdict = await w.system(async (tx) => (await tx.query<{ retain_refusal: string | null }>('SELECT retain_refusal FROM app.run_retain_verdict($1)', [rerun])).rows[0]!.retain_refusal);
    expect(verdict).toBe('person_source');
  });

  it('inheriting a source log needs a stopped run to read from and a live one to write to, both of the same bot', async () => {
    const stopped = await openRun(scoped, nadia);
    await w.system((tx) => tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 0, 'drive', 'x', 'person')", [stopped.runId]));
    const live = await openRun(scoped, nadia);
    // the source is still running: its log can still grow, so a copy of it is not the whole
    await expect(runs.inheritSources(live, stopped.runId)).rejects.toThrow(/has ended/);
    await runs.close(stopped.runId, 'stopped');
    // another bot's run is not a source
    const other = await openRun(leadsOnly, nadia);
    await expect(runs.inheritSources(other, stopped.runId)).rejects.toThrow(/same bot/);
    // a run is not its own source
    await expect(runs.inheritSources(live, live.runId)).rejects.toThrow();
    // the one that works: ended source, live target
    expect(await runs.inheritSources(live, stopped.runId)).toBe(1);
    // a closed target is refused
    await runs.close(live.runId, 'done');
    await expect(runs.inheritSources(live, stopped.runId)).rejects.toThrow(/itself running/);
  });

  it('approving while the run that asked is still going waits for it to end, then makes the call with its whole source log', async () => {
    const original = await openRun(scoped, nadia);
    await w.system((tx) => tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 0, 'drive', 'finance/wait.xlsx', 'person')", [original.runId]));
    const id = (await request(original, 'pages/waits.md', { keepRunning: true })).approvalId;
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    // still going: the call has not been made, and the approval has not failed
    expect(await rowOf(id)).toMatchObject({ status: 'approved', outcome: 'running' });
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/waits.md')).status).toBe(404);
    // a late line the run logs before it ends is part of what the re-run inherits
    await w.system((tx) => tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 1, 'drive', 'finance/late.xlsx', 'person')", [original.runId]));
    await runs.close(original.runId, 'stopped');
    await until(async () => ((await rowOf(id))?.outcome === 'ran' ? true : null), 60_000, 'the call to be made once the run had ended');
    const rerun = await w.system(
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM app.bot_runs WHERE bot_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1', [scoped.botId, original.runId])).rows[0]!.id,
    );
    const refs = await w.system(async (tx) => (await tx.query<{ source_ref: string }>('SELECT source_ref FROM app.run_source_log WHERE run_id = $1 ORDER BY seq', [rerun])).rows.map((r) => r.source_ref));
    expect(refs).toEqual(['finance/wait.xlsx', 'finance/late.xlsx']);
  });

  it('a router run that is still working after the approval is left to finish until its own deadline, then ended; the call is made once it has', async () => {
    // a run with a short budget (its token's expiry is the run's deadline); nobody closes it, as a worker that is past its budget would not
    const original = await openRun(scoped, nadia, { ttlSeconds: 30 });
    await w.system((tx) => tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 0, 'drive', 'finance/slow.xlsx', 'person')", [original.runId]));
    const id = (await request(original, 'pages/slow-run.md', { keepRunning: true })).approvalId;
    const started = Date.now();
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 12_000));
    // the model is still working: the run is not ended under it, it can still log what it reads, and the call has not been made
    expect(await rowOf(id)).toMatchObject({ status: 'approved', outcome: 'running' });
    expect(await w.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.bot_runs WHERE id = $1', [original.runId])).rows[0]!.status)).toBe('running');
    await runs.asBot(original, (tx) => runs.logSource(tx, { sourceType: 'drive', sourceRef: 'finance/after-approval.xlsx', scope: 'person' }));
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/slow-run.md')).status).toBe(404);
    // past its own deadline (plus a short grace) it is ended all the same, and the call is made with the log as it stood
    await until(async () => ((await rowOf(id))?.outcome === 'ran' ? true : null), 120_000, 'the call to be made once the run was past its deadline');
    expect(Date.now() - started).toBeGreaterThan(30_000);
    expect(await w.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.bot_runs WHERE id = $1', [original.runId])).rows[0]!.status)).toBe('stopped');
    const rerun = await w.system(
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM app.bot_runs WHERE bot_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1', [scoped.botId, original.runId])).rows[0]!.id,
    );
    const refs = await w.system(async (tx) => (await tx.query<{ source_ref: string }>('SELECT source_ref FROM app.run_source_log WHERE run_id = $1 ORDER BY seq', [rerun])).rows.map((r) => r.source_ref));
    expect(refs).toEqual(['finance/slow.xlsx', 'finance/after-approval.xlsx']);
  }, 180_000);

  it('an external client’s run (nothing else will ever close it) is ended by the approval, not waited for: the call is made, with the log as it stood, and the run takes nothing more', async () => {
    // minted the way POST /api/mcp/runs does: no channel, no thread, no asker, and no router job behind it
    const { run: external, token } = await runs.open({ botId: scoped.botId, teamId: TEAM_IDS.Engineering, workspaceId: omar.workspaceId, trigger: 'webhook', askerActorId: null });
    await w.system((tx) => tx.query("INSERT INTO app.run_source_log (run_id, seq, source_type, source_ref, scope) VALUES ($1, 0, 'drive', 'finance/external.xlsx', 'person')", [external.runId]));
    const id = (await request(external, 'pages/external-run.md', { keepRunning: true })).approvalId;
    expect(await runs.resolve(hashRunToken(token))).not.toBeNull(); // the client could still call
    const started = Date.now();
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    const done = await until(async () => {
      const row = await rowOf(id);
      return row?.outcome === 'ran' || row?.outcome === 'failed' ? row : null;
    }, 30_000, 'the approved call to settle');
    expect(done, JSON.stringify(done)).toMatchObject({ outcome: 'ran' });
    expect(Date.now() - started).toBeLessThan(25_000); // not the five minutes a router run is given

    // the origin run was ended by the approval: stopped, its token revoked, and nothing can be appended to its log any more
    expect(await w.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.bot_runs WHERE id = $1', [external.runId])).rows[0]!.status)).toBe('stopped');
    expect(await runs.resolve(hashRunToken(token))).toBeNull();
    await expect(runs.asBot(external, (tx) => runs.logSource(tx, { sourceType: 'drive', sourceRef: 'late', scope: 'person' }))).rejects.toThrow(/has ended/);
    const rerun = await w.system(
      async (tx) =>
        (await tx.query<{ id: string }>('SELECT id FROM app.bot_runs WHERE bot_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 1', [scoped.botId, external.runId])).rows[0]!.id,
    );
    const refs = await w.system(async (tx) => (await tx.query<{ source_ref: string }>('SELECT source_ref FROM app.run_source_log WHERE run_id = $1 ORDER BY seq', [rerun])).rows.map((r) => r.source_ref));
    expect(refs).toEqual(['finance/external.xlsx']);
  });

  it('an ended run takes no more actions from a worker that still holds its handle: every door refuses it', async () => {
    const run = await openRun(scoped, nadia);
    // while it runs the door answers about the call itself (whatever that answer is), never "the run has ended"
    expect((await runs.authorize(run, 'pages.write', { path: 'pages/x.md' })).reason).not.toBe('the run has ended');
    await runs.close(run.runId, 'failed');
    await expect(runs.asBot(run, () => Promise.resolve('acted'))).rejects.toThrow(/has ended/);
    await expect(runs.asReader(run, () => Promise.resolve('read'))).rejects.toThrow(/has ended/);
    await expect(runs.asApproved(run, 'pages.write', () => Promise.resolve('approved'))).rejects.toThrow(/has ended/);
    expect(await runs.authorize(run, 'pages.write', { path: 'pages/x.md' })).toEqual({ allowed: false, reason: 'the run has ended', needsApproval: false });
    expect(await runs.may(run, 'pages.write', { path: 'pages/x.md' })).toMatchObject({ allowed: false });
  });

  it('an approval whose run is gone fails closed: the call is not made, and says why', async () => {
    const original = await openRun(scoped, nadia);
    const id = (await request(original, 'pages/orphaned-approval.md')).approvalId;
    expect(await w.system(async (tx) => (await tx.query<{ had_run: boolean }>('SELECT had_run FROM app.approvals WHERE id = $1', [id])).rows[0]!.had_run)).toBe(true);
    // the run goes (what ON DELETE SET NULL does to the approval when its run row is deleted): run_id becomes NULL, had_run stays
    await w.system((tx) => tx.query('UPDATE app.approvals SET run_id = NULL WHERE id = $1', [id]));
    expect(await w.system(async (tx) => (await tx.query<{ run_id: string | null; had_run: boolean }>('SELECT run_id, had_run FROM app.approvals WHERE id = $1', [id])).rows[0])).toEqual({ run_id: null, had_run: true });
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    const done = await until(async () => {
      const row = await rowOf(id);
      return row?.outcome === 'failed' || row?.outcome === 'ran' ? row : null;
    }, 30_000, 'the approved call to settle');
    expect(done).toMatchObject({ outcome: 'failed' });
    expect(done?.outcome_detail).toMatch(/no longer exists/);
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/orphaned-approval.md')).status).toBe(404);
  });

  it('denying settles it without running anything', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/denied.md')).approvalId;
    const res = await decide(rafi, id, 'deny', 'not now');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await rowOf(id))).toMatchObject({ status: 'denied', outcome: 'none' });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/denied.md')).status).toBe(404);
    expect((await eventsOf('approvals.approval.resumed')).filter((e) => e['approvalId'] === id)).toEqual([]);
  });

  it('an approved call the bot may no longer make ends failed, with the reason, and writes nothing', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/revoked.md')).approvalId;
    // the grant is revoked between the request and the approval
    await w.system((tx) => tx.query("DELETE FROM app.capability_grants WHERE actor_id = $1 AND capability = 'pages.write'", [scoped.actorId]));
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    const done = await until(async () => {
      const row = await rowOf(id);
      return row?.outcome === 'ran' || row?.outcome === 'failed' ? row : null;
    }, 30_000, 'the approved call to settle');
    expect(done).toMatchObject({ status: 'approved', outcome: 'failed' });
    expect(done?.outcome_detail).toContain('no longer');
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/revoked.md')).status).toBe(404);
  });

  it('two people deciding at once: exactly one wins', async () => {
    const id = (await request(await openRun(leadsOnly, nadia), 'pages/race.md')).approvalId;
    const [a, b] = await Promise.all([decide(omar, id, 'deny'), decide(omar, id, 'approve')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect((await w.system(async (tx) => (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.approval_decisions WHERE approval_id = $1', [id])).rows[0]?.n))).toBe(1);
  });
});

describe('a hand-back approval', () => {
  // The source is `environment`, not `dlp`: runtime-hermes listens for approved `dlp` approvals and claims them itself, and this test must be the one claiming.
  it('is taken back once by the plugin that asked, for its own bot and source only', async () => {
    const run = await openRun(scoped, nadia);
    const filed = await runs.asBot(run, (tx) =>
      provider.request(tx, {
        runId: run.runId,
        source: 'environment',
        tool: 'llm.call',
        summary: 'Model call held · api-key found in the message',
        argsPreview: { rules: ['api-key'] },
        resume: { kind: 'handoff', payload: { note: 'the stopped job' } },
      }),
    );
    const claim = (botId: string, source: 'dlp' | 'grant' | 'environment') => w.system((tx) => provider.claim(tx as unknown as PluginTx, filed.approvalId, { botId, source }));
    // not approved yet: nothing to take back
    expect(await claim(scoped.botId, 'environment')).toBeNull();
    expect((await decide(rafi, filed.approvalId, 'approve')).status).toBe(200);
    // a hand-back is not run by the approvals plugin: it waits for the asker, and it is not another bot's to take
    expect(await claim(leadsOnly.botId, 'environment')).toBeNull();
    expect(await claim(scoped.botId, 'grant')).toBeNull();
    expect(await claim(scoped.botId, 'environment')).toEqual({ note: 'the stopped job' });
    expect(await claim(scoped.botId, 'environment')).toBeNull(); // spent
    expect(await rowOf(filed.approvalId)).toMatchObject({ status: 'approved', outcome: 'ran' });
    // and a person's transaction cannot take it either
    const again = await withActor(personaActor(rafi), (tx) => provider.claim(tx as unknown as PluginTx, filed.approvalId, { botId: scoped.botId, source: 'environment' }), { pool: appPool });
    expect(again).toBeNull();
  });

  it('pendingForRun counts what a run is waiting on', async () => {
    const run = await openRun(scoped, nadia);
    expect(await w.system((tx) => provider.pendingForRun(tx as unknown as PluginTx, run.runId))).toBe(0);
    await request(run, 'pages/waits.md');
    expect(await w.system((tx) => provider.pendingForRun(tx as unknown as PluginTx, run.runId))).toBe(1);
  });

  it('withdraw takes a question back when its run was stopped: only a system transaction, only the bot\'s own, only while it is pending', async () => {
    const run = await openRun(scoped, nadia);
    const id = (await request(run, 'pages/withdrawn.md')).approvalId;
    const withdraw = (botId: string) => w.system((tx) => provider.withdraw(tx as unknown as PluginTx, id, { botId }));
    // another bot cannot withdraw it, a person's transaction cannot either
    expect(await withdraw(leadsOnly.botId)).toBe(false);
    expect(await withActor(personaActor(rafi), (tx) => provider.withdraw(tx as unknown as PluginTx, id, { botId: scoped.botId }), { pool: appPool })).toBe(false);
    expect(await rowOf(id)).toMatchObject({ status: 'pending' });
    expect(await withdraw(scoped.botId)).toBe(true);
    expect(await rowOf(id)).toMatchObject({ status: 'expired' });
    // nothing is left for the run to wait on, and a second withdraw (or a late answer) finds nothing pending
    expect(await w.system((tx) => provider.pendingForRun(tx as unknown as PluginTx, run.runId))).toBe(0);
    expect(await withdraw(scoped.botId)).toBe(false);
    expect((await decide(rafi, id, 'approve')).status).toBe(409);
  });
});

describe('a long call', () => {
  it('is clipped in the preview, flagged, and readable in full by the people who may decide it, with secrets still hidden', async () => {
    const long = 'x'.repeat(1_200);
    const filed = await request(await openRun(scoped, nadia), 'pages/long.md', { args: PAGE('pages/long.md', long, { apiToken: 'sk-live-real' }) });
    const asRafi = (await list(rafi)).items.find((a) => a.id === filed.approvalId)!;
    expect(asRafi.argsTruncated).toBe(true);
    expect((asRafi.argsPreview['content'] as string).length).toBe(301);
    expect(asRafi.argsPreview['apiToken']).toBe('[hidden]');
    // the whole call, for the approver
    const full = await w.call(rafi, 'GET', `/api/teams/engineering/approvals/${filed.approvalId}/args`);
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    const args = GetApprovalArgsResponse.parse(full.body).args!;
    expect(args['content']).toBe(long);
    expect(args['apiToken']).toBe('[hidden]');
    // not for the requester, a non-approver, a lead who is not named, or someone off the team
    for (const who of [nadia, priya, omar, sameera]) {
      expect([403, 404], `${who.key}`).toContain((await w.call(who, 'GET', `/api/teams/engineering/approvals/${filed.approvalId}/args`)).status);
    }
    // a short call is not flagged
    const short = await request(await openRun(scoped, nadia), 'pages/short.md');
    expect((await list(rafi)).items.find((a) => a.id === short.approvalId)?.argsTruncated).toBe(false);
  });
});

describe('a bot ask in the lists (review round)', () => {
  it('carries the first 300 characters of its details in every list, and the whole text by the args route, for anyone who can read it', async () => {
    const run = await openRun(scoped, nadia);
    const details = `${'line of context for the person who decides\n'.repeat(40)}the very end`;
    const filed = await runs.asBot(run, (tx) =>
      provider.request(tx, {
        runId: run.runId,
        source: 'agent',
        tool: 'approvals.ask',
        summary: 'Is this fine?',
        argsPreview: { question: 'Is this fine?', details },
        resume: { kind: 'handoff', payload: { kind: 'ask', runId: run.runId } },
      }),
    );
    const inList = (await list(rafi)).items.find((a) => a.id === filed.approvalId)!;
    expect((inList.argsPreview['details'] as string).length).toBeLessThanOrEqual(300);
    expect(inList.argsPreview['question']).toBe('Is this fine?');
    expect(inList.argsTruncated).toBe(true);
    // the whole text: by the args route, for a person who may decide and for one who may only read (the stored text of an ask is not a secret call)
    for (const who of [rafi, priya, nadia]) {
      const full = await w.call(who, 'GET', `/api/teams/engineering/approvals/${filed.approvalId}/args`);
      expect(full.status, `${who.key}: ${JSON.stringify(full.body)}`).toBe(200);
      expect(GetApprovalArgsResponse.parse(full.body).args?.['details']).toBe(details);
    }
    // someone off the team reads nothing
    expect([403, 404]).toContain((await w.call(sameera, 'GET', `/api/teams/engineering/approvals/${filed.approvalId}/args`)).status);
    // a short ask is not flagged
    const run2 = await openRun(scoped, nadia);
    const short = await runs.asBot(run2, (tx) =>
      provider.request(tx, { runId: run2.runId, source: 'agent', tool: 'approvals.ask', summary: 'Short one?', argsPreview: { question: 'Short one?', details: 'one line' }, resume: { kind: 'handoff', payload: { kind: 'ask', runId: run2.runId } } }),
    );
    expect((await list(rafi)).items.find((a) => a.id === short.approvalId)?.argsTruncated).toBe(false);
  });
});

describe('time', () => {
  const enqueue = (queue: string, payload: object, attempts = 0): Promise<string> =>
    w.system(async (tx) => {
      const job = (await tx.query<{ id: string }>("SELECT (app.enqueue_job($1, $2::jsonb, now() + interval '1 hour', NULL)).id AS id", [queue, JSON.stringify(payload)])).rows[0]!.id;
      await tx.query("UPDATE app.jobs SET attempts = $2, run_at = now() WHERE id = $1", [job, attempts]);
      await tx.query("SELECT pg_notify('manythreads_jobs', $1)", [queue]);
      return job;
    });
  const jobState = (id: string) => w.system(async (tx) => (await tx.query<{ state: string }>('SELECT state FROM app.jobs WHERE id = $1', [id])).rows[0]?.state);
  const finished = async (id: string) => until(async () => ((await jobState(id)) === 'done' || (await jobState(id)) === 'dead' ? true : null), 30_000, 'the job to finish');

  it('a pending approval lapses: it cannot be decided, the sweep calls it expired, and it is history', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/lapses.md')).approvalId;
    await w.system((tx) => tx.query("UPDATE app.approvals SET expires_at = now() - interval '1 minute' WHERE id = $1", [id]));
    // lapsed but not yet swept: the list says it cannot be decided, and deciding is refused
    expect((await list(rafi)).items.find((a) => a.id === id)).toMatchObject({ status: 'pending', canDecide: false });
    expect((await decide(rafi, id, 'approve')).status).toBe(409);
    await finished(await enqueue('approvals.sweep', {}));
    expect(await rowOf(id)).toMatchObject({ status: 'expired', outcome: 'none' });
    const settled = (await list(rafi, 'decided')).items.find((a) => a.id === id)!;
    expect(settled).toMatchObject({ status: 'expired', decision: null, canDecide: false });
    expect((await decide(rafi, id, 'deny')).status).toBe(409);
    expect(await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/lapses.md').then((r) => r.status)).toBe(404);
  });

  it('an approved call that never started, or started and never reported back, is called failed by the sweep and is never re-run', async () => {
    const queued = (await request(await openRun(scoped, nadia), 'pages/never-started.md')).approvalId;
    const running = (await request(await openRun(scoped, nadia), 'pages/never-reported.md')).approvalId;
    await w.system(async (tx) => {
      await tx.query("UPDATE app.approvals SET status = 'approved', decided_at = now() - interval '40 minutes', outcome = 'queued' WHERE id = $1", [queued]);
      await tx.query("UPDATE app.approvals SET status = 'approved', decided_at = now() - interval '40 minutes', outcome = 'running', started_at = now() - interval '39 minutes' WHERE id = $1", [running]);
    });
    await finished(await enqueue('approvals.sweep', {}));
    expect(await rowOf(queued)).toMatchObject({ status: 'approved', outcome: 'failed', outcome_detail: 'It was approved but never started.' });
    expect((await rowOf(running))?.outcome).toBe('failed');
    expect((await rowOf(running))?.outcome_detail).toContain('may or may not');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    for (const path of ['pages/never-started.md', 'pages/never-reported.md']) {
      expect((await w.call(omar, 'GET', `/api/teams/engineering/repo/blob?path=${path}`)).status).toBe(404);
    }
  });

  it('the call is made once: a second delivery of either job, or a retry of the execute job, makes nothing', async () => {
    // the grant an earlier test revoked is given back: this one is about the call being made once, not about being allowed to
    await w.system((tx) =>
      tx.query(
        `INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints) VALUES ($1, $2, 'pages.write', true, '{}')
         ON CONFLICT (actor_id, capability) DO UPDATE SET needs_approval = true`,
        [TEAM_IDS.Engineering, scoped.actorId],
      ),
    );
    const id = (await request(await openRun(scoped, nadia), 'pages/once.md')).approvalId;
    expect((await decide(rafi, id, 'approve')).status).toBe(200);
    await until(async () => ((await rowOf(id))?.outcome === 'ran' ? true : null), 30_000, 'the call to run');
    const commitsOf = () => w.system(async (tx) => (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM app.repo_commits WHERE 'pages/once.md' = ANY (paths)")).rows[0]!.n);
    expect(await commitsOf()).toBe(1);
    // the claim job delivered again: the row is no longer `queued`, so nothing is queued
    await finished(await enqueue('approvals.resume', { approvalId: id }));
    // the execute job delivered again, as a first attempt and as a retry, while the row says `running`: the retry refuses, and nothing is written
    await w.system((tx) => tx.query("UPDATE app.approvals SET outcome = 'running' WHERE id = $1", [id]));
    await finished(await enqueue('approvals.execute', { approvalId: id }, 1)); // attempts 1 -> this run is attempt 2
    expect(await rowOf(id)).toMatchObject({ outcome: 'failed' });
    expect((await rowOf(id))?.outcome_detail).toContain('interrupted');
    expect(await commitsOf()).toBe(1);
  });

  it('a retry of an execute job whose first attempt never reported back does not make the call', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/crashed.md')).approvalId;
    await w.system((tx) => tx.query("UPDATE app.approvals SET status = 'approved', decided_at = now(), outcome = 'running', started_at = now() WHERE id = $1", [id]));
    await finished(await enqueue('approvals.execute', { approvalId: id }, 1));
    expect(await rowOf(id)).toMatchObject({ status: 'approved', outcome: 'failed' });
    expect((await w.call(omar, 'GET', '/api/teams/engineering/repo/blob?path=pages/crashed.md')).status).toBe(404);
  });
});

describe('review round 3', () => {
  let secret = '';
  beforeAll(async () => {
    // a private channel of Engineering that only Nadia is in (yet)
    secret = await w.system(async (tx) => {
      const id = (await tx.query<{ id: string }>("INSERT INTO app.channels (workspace_id, team_id, name, kind, private) VALUES ($1, $2, 'war-room', 'channel', true) RETURNING id", [omar.workspaceId, TEAM_IDS.Engineering])).rows[0]!.id;
      await tx.query('INSERT INTO app.channel_members (channel_id, person_id) VALUES ($1, $2)', [id, nadia.personId]);
      return id;
    });
    await w.system((tx) =>
      tx.query(
        `INSERT INTO app.capability_grants (team_id, actor_id, capability, needs_approval, constraints) VALUES ($1, $2, 'pages.write', true, '{}')
         ON CONFLICT (actor_id, capability) DO UPDATE SET needs_approval = true`,
        [TEAM_IDS.Engineering, scoped.actorId],
      ),
    );
  });

  it('a repeat after the first one lapsed (and was not swept yet) files a fresh approval', async () => {
    const first = await request(await openRun(scoped, nadia), 'pages/repeat.md', { dedupeKey: 'repeat-after-lapse' });
    await w.system((tx) => tx.query("UPDATE app.approvals SET expires_at = now() - interval '1 minute' WHERE id = $1", [first.approvalId]));
    const again = await request(await openRun(scoped, nadia), 'pages/repeat.md', { dedupeKey: 'repeat-after-lapse' });
    expect(again.created).toBe(true);
    expect(again.approvalId).not.toBe(first.approvalId);
    expect((await rowOf(first.approvalId))?.status).toBe('expired');
    expect((await rowOf(again.approvalId))?.status).toBe('pending');
  });

  it('the same call asked from another conversation is an approval of its own', async () => {
    const here = await request(await openRun(scoped, nadia), 'pages/two-places.md', { dedupeKey: 'two-places' });
    const there = await request(await openRun(scoped, nadia, { replyRootId: '00000000-0000-7000-8000-00000000beef' }), 'pages/two-places.md', { dedupeKey: 'two-places' });
    expect(there.created).toBe(true);
    expect(there.approvalId).not.toBe(here.approvalId);
    const sameAgain = await request(await openRun(scoped, nadia), 'pages/two-places.md', { dedupeKey: 'two-places' });
    expect(sameAgain).toMatchObject({ approvalId: here.approvalId, created: false });
  });

  it('in a private conversation nobody else could decide, nothing is filed and the model is told why', async () => {
    const run = await openRun(scoped, nadia, { channelId: secret });
    // approvers are role:on-call (Rafi), who is not in the war room: nobody but Nadia, who asked, could decide
    await expect(runs.asBot(run, (tx) => provider.request(tx, {
      runId: run.runId, source: 'grant', tool: 'pages.write', summary: 's', argsPreview: {},
      resume: { kind: 'tool', capability: 'pages.write', args: PAGE('pages/secret.md'), trigger: 'mention' },
    }))).rejects.toBeInstanceOf(NoEligibleApproverError);
    const answered = await requestToolApproval({ providers: { get: () => provider }, runs } as never, run, 'pages.write', PAGE('pages/secret.md'));
    expect(answered).toMatchObject({ refused: expect.stringContaining('Nobody but you') });
    expect(await w.system(async (tx) => (await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.approvals WHERE channel_id = $1', [secret])).rows[0]?.n)).toBe(0);
  });

  it('a refusal leaves the caller transaction usable: the run can still be answered after it', async () => {
    const run = await openRun(scoped, nadia, { channelId: secret });
    // the door's AP001 used to abort the caller's transaction, so everything the runtime did next (the audit
    // line, the notice, closing the run) failed with "current transaction is aborted" and the run ended failed
    await runs.asBot(run, async (tx) => {
      await expect(provider.request(tx, {
        runId: run.runId, source: 'grant', tool: 'pages.write', summary: 's', argsPreview: {},
        resume: { kind: 'tool', capability: 'pages.write', args: PAGE('pages/secret.md'), trigger: 'mention' },
      })).rejects.toBeInstanceOf(NoEligibleApproverError);
      await expect(tx.query('SELECT 1 AS one')).resolves.toMatchObject({ rows: [{ one: 1 }] });
    });
    await runs.close(run.runId, 'stopped');
    expect(await w.system(async (tx) => (await tx.query<{ status: string }>('SELECT status FROM app.bot_runs WHERE id = $1', [run.runId])).rows[0]?.status)).toBe('stopped');
  });

  it('once a person who could decide is in it, it is filed for that conversation only: visible to its people, pushed to them, resumed without text', async () => {
    await w.system((tx) => tx.query('INSERT INTO app.channel_members (channel_id, person_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [secret, rafi.personId]));
    const run = await openRun(scoped, nadia, { channelId: secret, replyRootId: rootId });
    const filed = await request(run, 'pages/secret.md');
    expect(filed).toMatchObject({ created: true, visibleTo: 'conversation' });
    // who can see it: the war room's people, not Priya, not Omar (a lead and admin who is not in it)
    expect((await list(rafi)).items.map((a) => a.id)).toContain(filed.approvalId);
    expect((await list(priya)).items.map((a) => a.id)).not.toContain(filed.approvalId);
    expect((await list(omar)).items.map((a) => a.id)).not.toContain(filed.approvalId);
    // who a push would go to
    const audience = await w.system(async (tx) => (await tx.query<{ o_people: string[] }>('SELECT o_people FROM app.approvals_audience($1)', [filed.approvalId])).rows[0]!.o_people);
    expect([...audience].sort()).toEqual([nadia.personId, rafi.personId].sort());
    // approving it runs the call; its resumed event is team-wide, so it carries no sentence
    expect((await decide(rafi, filed.approvalId, 'approve')).status).toBe(200);
    await until(async () => ((await rowOf(filed.approvalId))?.outcome === 'ran' ? true : null), 30_000, 'the call to run');
    const resumed = (await eventsOf('approvals.approval.resumed')).find((e) => e['approvalId'] === filed.approvalId);
    expect(resumed).toMatchObject({ outcome: 'ran', detail: '' });
    // a public approval's event keeps its sentence
    const open = await request(await openRun(scoped, nadia), 'pages/public-detail.md');
    expect((await decide(rafi, open.approvalId, 'approve')).status).toBe(200);
    await until(async () => ((await rowOf(open.approvalId))?.outcome === 'ran' ? true : null), 30_000, 'the call to run');
    expect((await eventsOf('approvals.approval.resumed')).find((e) => e['approvalId'] === open.approvalId)?.['detail']).not.toBe('');
  });
});

describe('the questions of the listed threads in one read (P29-14)', () => {
  const listBatch = async (who: Persona, roots: string[]): Promise<{ status: number; ids: string[] }> => {
    const res = await w.call(who, 'GET', `/api/thread-batch/approvals?roots=${roots.join(',')}`);
    return { status: res.status, ids: res.status === 200 ? ChannelApprovalsResponse.parse(res.body).items.map((a) => a.id) : [] };
  };

  it('answers the pending questions of the named threads only, to the team and to nobody else; a bad list is refused', async () => {
    const waiting = (await request(await openRun(scoped, nadia, { replyRootId: rootId }), 'pages/batch-listed.md')).approvalId;
    const mine = await listBatch(rafi, [rootId]);
    expect(mine.status).toBe(200);
    expect(mine.ids).toContain(waiting);
    expect((await listBatch(rafi, ['00000000-0000-7000-8000-000000000000'])).ids).toEqual([]);
    expect((await listBatch(sameera, [rootId])).ids).toEqual([]);
    expect((await w.call(rafi, 'GET', '/api/thread-batch/approvals')).status).toBe(400);
    expect((await w.call(rafi, 'GET', '/api/thread-batch/approvals?roots=nope')).status).toBe(400);
    expect((await w.call(null, 'GET', `/api/thread-batch/approvals?roots=${rootId}`)).status).toBe(401);
    expect((await decide(rafi, waiting, 'deny')).status).toBe(200);
    expect((await listBatch(rafi, [rootId])).ids).not.toContain(waiting);
  });
});

describe('telling the people who may decide (P42-01)', () => {
  const notesOf = (personId: string, approvalId: string) =>
    w.system(async (tx) =>
      (
        await tx.query<{ id: string; read_at: Date | null; preview: string; actor_name: string; thread_root_id: string | null; channel_id: string }>(
          "SELECT id, read_at, preview, actor_name, thread_root_id, channel_id FROM app.notifications WHERE person_id = $1 AND ref_type = 'approval' AND ref_id = $2",
          [personId, approvalId],
        )
      ).rows,
    );
  const told = (personId: string, approvalId: string) => until(async () => {
    const rows = await notesOf(personId, approvalId);
    return rows.length > 0 ? rows : null;
  }, 20_000, 'the notification');

  it('each person who may decide gets one notification that opens the thread; the person who asked and the others get none', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/told.md')).approvalId;
    const rows = await told(rafi.personId, id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ read_at: null, actor_name: 'PageWriter', thread_root_id: rootId, channel_id: channelId });
    expect(rows[0]!.preview).toContain('pages/told.md');
    // the rule is the Decide button's: a lead who is not named, the requester and a member without the tag are told nothing
    for (const p of [nadia, omar, priya, sameera]) expect(await notesOf(p.personId, id), p.key).toEqual([]);
  });

  it('with no approver named the team leads and admins are told, and the person who asked is not', async () => {
    const id = (await request(await openRun(leadsOnly, nadia), 'pages/told-leads.md')).approvalId;
    expect(await told(omar.personId, id)).toHaveLength(1);
    for (const p of [nadia, rafi, sameera]) expect(await notesOf(p.personId, id), p.key).toEqual([]);
  });

  it('is marked read for everyone when anyone decides', async () => {
    const id = (await request(await openRun(scoped, nadia), 'pages/told-decided.md')).approvalId;
    expect((await told(rafi.personId, id))[0]!.read_at).toBeNull();
    expect((await decide(rafi, id, 'deny')).status).toBe(200);
    await until(async () => (await notesOf(rafi.personId, id)).every((n) => n.read_at !== null), 20_000, 'the notification to be read');
  });

  it('a person who turned them off in settings is not told', async () => {
    const mine = (await w.call(rafi, 'GET', '/api/notifications/prefs')).body as Record<string, unknown>;
    expect(mine['approval']).toEqual({ inApp: true, browser: true });
    expect((await w.call(rafi, 'PUT', '/api/notifications/prefs', { ...mine, approval: { inApp: false, browser: false } })).status).toBe(200);
    try {
      const off = (await request(await openRun(scoped, nadia), 'pages/told-off.md')).approvalId;
      // a later question that someone is told of: the consumer has been through the first by then
      const after = (await request(await openRun(leadsOnly, nadia), 'pages/told-off-barrier.md')).approvalId;
      await told(omar.personId, after);
      expect(await notesOf(rafi.personId, off)).toEqual([]);
    } finally {
      await w.call(rafi, 'PUT', '/api/notifications/prefs', mine);
    }
  });

  it('the sidebar summary says how many of the ones the caller may decide are overdue', async () => {
    const old = (await request(await openRun(scoped, nadia), 'pages/overdue-mine.md')).approvalId;
    const other = (await request(await openRun(leadsOnly, nadia), 'pages/overdue-not-mine.md')).approvalId;
    await w.system((tx) => tx.query("UPDATE app.approvals SET created_at = now() - interval '30 hours' WHERE id = ANY ($1::uuid[])", [[old, other]]));
    const asRafi = GetApprovalsSummaryResponse.parse((await w.call(rafi, 'GET', '/api/teams/engineering/approvals/summary')).body);
    // both are overdue in the team, only the first is Rafi's to decide
    expect(asRafi.overdue).toBeGreaterThan(asRafi.mineOverdue);
    expect(asRafi.mineOverdue).toBeGreaterThanOrEqual(1);
    for (const [who, id] of [[rafi, old], [omar, other]] as const) expect((await decide(who, id, 'deny')).status).toBe(200);
  });
});
