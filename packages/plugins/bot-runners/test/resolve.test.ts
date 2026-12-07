import { createSystemPool, getSecret, putSecret, withSystem, type Tx } from '@manythreads/kernel';
import type { PluginContext } from '@manythreads/sdk';
import {
  botRunnersMigrationSource,
  botsMigrationSource,
  channelsMigrationSource,
  createPersonas,
  createTestDatabase,
  dropTestDatabase,
  personas,
  runtimeHermesMigrationSource,
  TEAM_IDS,
  teamsMigrationSource,
  testKernelMigrationSource,
  type TestDatabase,
} from '@manythreads/test-utils';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { modelRunnerNoReply, modelRunnerRefusal } from '@manythreads/shared';
import { checkPlacement, kindOf, pauseRunner, resolveRunner, teamNotSignedIn, teamRunners } from '../src/resolve.ts';

// resolveRunner is the one place a runner's name becomes a place to run. It refuses what the admin has not allowed, and answers with the address and key only to
// the server code that calls it. The context here is the two things it needs: the system transaction and the secret reader.

const { omar } = personas;
let db: TestDatabase;
let sysPool: pg.Pool;
const sys = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => withSystem(fn, { pool: sysPool, workspaceId: omar.workspaceId });
let ctx: PluginContext;
const KEY = 'resolver-key-0123456789abcdef';

const insertRunner = (name: string, fields: { kind: string; agent?: string; enabled?: boolean; allTeams?: boolean; baseUrl?: string; secretId?: string | null; teams?: string[]; serverId?: string }): Promise<string> =>
  sys(async (tx) => {
    const id = (
      await tx.query<{ id: string }>(
        `INSERT INTO app.bot_runners (workspace_id, name, label, kind, enabled, all_teams, base_url, secret_id, status, agent, server_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ready', $9, $10) RETURNING id`,
        [omar.workspaceId, name, `Label of ${name}`, fields.kind, fields.enabled ?? true, fields.allTeams ?? false, fields.baseUrl ?? null, fields.secretId ?? null, fields.agent ?? 'hermes', fields.serverId ?? null],
      )
    ).rows[0]!.id;
    for (const team of fields.teams ?? []) await tx.query('INSERT INTO app.bot_runner_teams (runner_id, team_id) VALUES ($1, $2)', [id, team]);
    return id;
  });

beforeAll(async () => {
  db = await createTestDatabase({ sources: [testKernelMigrationSource, teamsMigrationSource, channelsMigrationSource, botsMigrationSource, runtimeHermesMigrationSource, botRunnersMigrationSource] });
  await createPersonas(db);
  sysPool = createSystemPool(db.systemUrl, 2);
  ctx = {
    db: { system: (fn: (tx: Tx) => Promise<unknown>, options?: { workspaceId?: string }) => withSystem(fn, { pool: sysPool, workspaceId: (options?.workspaceId ?? omar.workspaceId) as never }) },
    secrets: { get: (tx: Tx, id: string) => getSecret(tx, id) },
  } as unknown as PluginContext;
}, 120_000);
afterAll(async () => {
  await sysPool?.end();
  if (db) await dropTestDatabase(db);
});

const resolve = (runner: string, teamId: string = TEAM_IDS.Engineering) => resolveRunner(ctx, { teamId, runner });

describe('resolveRunner', () => {
  it('answers a Hermes gateway runner with its address and key, guarded, for a team on its list', async () => {
    const secretId = await sys((tx) => putSecret(tx, KEY));
    await insertRunner('gw', { kind: 'hermes_gateway', baseUrl: 'http://hermes.example.test:8642', secretId, teams: [TEAM_IDS.Engineering] });
    const answer = await resolve('gw');
    expect(answer).toMatchObject({ ok: true, target: { runner: 'gw', kind: 'hermes_gateway', address: 'http://hermes.example.test:8642', key: KEY, agent: 'hermes', guard: true, profileRule: '{bot}', status: 'ready' } });
  });

  it('answers a gateway runner that fronts the agent bridge with that agent (claude-code or codex), still guarded and with its own key; a Hermes one says hermes (P19-14)', async () => {
    const secretId = await sys((tx) => putSecret(tx, KEY));
    for (const agent of ['claude-code', 'codex'] as const) {
      await insertRunner(`bridge-${agent}`, { kind: 'hermes_gateway', agent, baseUrl: 'http://10.42.0.1:8650', secretId, teams: [TEAM_IDS.Engineering] });
      expect(await resolve(`bridge-${agent}`)).toMatchObject({ ok: true, target: { kind: 'hermes_gateway', address: 'http://10.42.0.1:8650', key: KEY, agent, guard: true, profileRule: '{bot}' } });
    }
    expect(await resolve('gw')).toMatchObject({ ok: true, target: { agent: 'hermes' } });
    // the refusals do not change with the agent, and still hold no address or key
    expect(await resolve('bridge-codex', TEAM_IDS.Marketing)).toMatchObject({ ok: false, reason: 'not_available_to_team' });
  });

  it('only a gateway runner can name a bridge agent: the database refuses it on any other kind, and an unknown word on a gateway (P19-14)', async () => {
    await expect(insertRunner('pod-codex', { kind: 'hermes_pod', agent: 'codex' })).rejects.toThrow(/bot_runners_agent_is_gateway/);
    await expect(insertRunner('llm-claude', { kind: 'llm_gateway', agent: 'claude-code' })).rejects.toThrow(/bot_runners_agent_is_gateway/);
    await expect(insertRunner('gw-other', { kind: 'hermes_gateway', agent: 'gemini' })).rejects.toThrow(/bot_runners_agent_check/);
  });

  it('refuses a runner outside the team\'s list, in words that hold no address or key', async () => {
    const answer = await resolve('gw', TEAM_IDS.Marketing);
    expect(answer).toMatchObject({ ok: false, reason: 'not_available_to_team' });
    expect(JSON.stringify(answer)).not.toMatch(/hermes\.example|resolver-key|Label of gw|"gw"/);
  });

  it('a runner for every team is open to every team; one switched off is open to none', async () => {
    await insertRunner('everyone', { kind: 'hermes_pod', allTeams: true });
    await sys((tx) => tx.query("INSERT INTO app.hermes_connections (workspace_id, team_id, name, kind, base_url) VALUES ($1, $2, 'managed', 'managed', 'http://pod.internal:8642')", [omar.workspaceId, TEAM_IDS.Marketing]));
    expect(await resolve('everyone', TEAM_IDS.Marketing)).toMatchObject({ ok: true, target: { kind: 'hermes_pod', address: 'http://pod.internal:8642', key: null, guard: false } });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = false WHERE name = 'everyone'"));
    expect(await resolve('everyone', TEAM_IDS.Marketing)).toMatchObject({ ok: false, reason: 'disabled' });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = true WHERE name = 'everyone'"));
  });

  it('a pod runner for a team with no pod yet, an unknown name and a name that is not a name are refused', async () => {
    expect(await resolve('everyone', TEAM_IDS.Engineering)).toMatchObject({ ok: false, reason: 'not_set_up' });
    expect(await resolve('nope')).toMatchObject({ ok: false, reason: 'unknown' });
    const odd = await resolve('<script>alert(1)</script>');
    expect(odd).toMatchObject({ ok: false, reason: 'unknown' });
    expect(JSON.stringify(odd)).not.toContain('script');
  });

  it('a gateway without a key is "not set up"; a Codex runner is runnable now, and with no pod provider in this context it is "not set up" like a Claude one', async () => {
    await insertRunner('later-codex', { kind: 'codex_cli', allTeams: true });
    await insertRunner('half-made', { kind: 'hermes_gateway', allTeams: true, baseUrl: 'http://x.example.test' });
    const bare = { ...ctx, providers: { get: () => undefined } } as unknown as PluginContext;
    expect(await resolveRunner(bare, { teamId: TEAM_IDS.Engineering, runner: 'later-codex' })).toMatchObject({ ok: false, reason: 'not_set_up' });
    expect(await resolve('half-made')).toMatchObject({ ok: false, reason: 'not_set_up' });
  });

  it('a team of another workspace gets "unknown", not "not available"', async () => {
    expect(await resolve('gw', '00000000-0000-7000-8000-00000000dead')).toMatchObject({ ok: false, reason: 'unknown' });
  });
});

describe('an LLM gateway runner (P19-10)', () => {
  it('runs bots once it names a model alias: no address, no key, not guarded, the alias in the answer', async () => {
    await insertRunner('model', { kind: 'llm_gateway', allTeams: true });
    expect(await resolve('model')).toMatchObject({ ok: false, reason: 'not_set_up' });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET model_alias = 'smart' WHERE name = 'model'"));
    const answer = await resolve('model');
    expect(answer).toMatchObject({ ok: true, target: { runner: 'model', kind: 'llm_gateway', address: null, key: null, guard: false, modelAlias: 'smart' } });
  });

  it('is never what a Hermes runner answers: the others carry no model alias', async () => {
    expect(await resolve('gw')).toMatchObject({ ok: true, target: { modelAlias: null } });
  });

  it('is not a default or a pod runner for any team', async () => {
    const info = await teamRunners(ctx, { teamId: TEAM_IDS.Engineering });
    expect(info.podRunners).not.toContain('model');
    expect(info.defaultRunner).not.toBe('model');
  });

  it('says what kind a runner is, with its alias, and nothing for a name that is not one', async () => {
    expect(await sys((tx) => kindOf(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'model' }))).toEqual({ kind: 'llm_gateway', modelAlias: 'smart' });
    expect(await sys((tx) => kindOf(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'gw' }))).toEqual({ kind: 'hermes_gateway', modelAlias: null });
    expect(await sys((tx) => kindOf(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'nope' }))).toBeNull();
  });

  it('cannot take a bot that asks for a shell, files or a browser: the placement check refuses it in plain words, and passes it when it asks for none', async () => {
    const refused = await sys((tx) => checkPlacement(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'model', runtimeGrants: ['shell', 'files'] }));
    expect(refused).toEqual({ ok: false, message: modelRunnerRefusal('Label of model', ['shell', 'files']) });
    expect((refused as { message: string }).message).toContain('only calls a model');
    expect((refused as { message: string }).message).toContain('shell, files');
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'model', runtimeGrants: [] }))).toEqual({ ok: true });
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'model' }))).toEqual({ ok: true });
  });

  it('cannot take a bot with no way to post its reply: refused with what to add, accepted with messages.post, answer.post or a namespace grant, and not asked when the grants are not given', async () => {
    const team = TEAM_IDS.Engineering;
    const refused = await sys((tx) => checkPlacement(tx as never, { teamId: team, runner: 'model', runtimeGrants: [], nativeGrants: ['memory.recall'] }));
    expect(refused).toEqual({ ok: false, message: modelRunnerNoReply('Label of model') });
    expect((refused as { message: string }).message).toContain('add messages.post (or answer.post)');
    for (const native of [['messages.post'], ['answer.post'], ['messages.*'], ['answer.*']]) {
      expect(await sys((tx) => checkPlacement(tx as never, { teamId: team, runner: 'model', nativeGrants: native })), native.join()).toEqual({ ok: true });
    }
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: team, runner: 'model', nativeGrants: [] }))).toMatchObject({ ok: false });
    // a shell is named first when both problems stand
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: team, runner: 'model', runtimeGrants: ['shell'], nativeGrants: [] }))).toEqual({ ok: false, message: modelRunnerRefusal('Label of model', ['shell']) });
    // a Hermes runner is never asked
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: team, runner: 'gw', nativeGrants: [] }))).toEqual({ ok: true });
  });

  it('leaves a Hermes runner as it was for a bot that asks for a shell', async () => {
    expect(await sys((tx) => checkPlacement(tx as never, { teamId: TEAM_IDS.Engineering, runner: 'gw', runtimeGrants: ['shell'] }))).toEqual({ ok: true });
  });
});

describe('the run-start refusals (P19-03)', () => {
  it('say who the bot runs on and why, in one plain sentence, with no address or key', async () => {
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = false WHERE name = 'gw'"));
    const off = await resolve('gw');
    expect(off).toMatchObject({ ok: false, reason: 'disabled', message: 'This bot runs on Label of gw, which an admin has switched off.' });
    expect(JSON.stringify(off)).not.toMatch(/hermes\.example|resolver-key/);
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = true WHERE name = 'gw'"));
  });

  it('turn a run away in every state a runner cannot serve, and let ready and not-set-up (with an address and key) through', async () => {
    for (const status of ['waiting_for_sign_in', 'starting', 'needs_sign_in', 'waiting_for_node', 'moving', 'paused']) {
      await sys((tx) => tx.query('UPDATE app.bot_runners SET status = $1 WHERE name = $2', [status, 'gw']));
      const answer = await resolve('gw');
      expect(answer, status).toMatchObject({ ok: false, reason: 'not_ready' });
      expect(JSON.stringify(answer)).not.toMatch(/hermes\.example|resolver-key/);
    }
    await sys((tx) => tx.query("UPDATE app.bot_runners SET status = 'not_set_up' WHERE name = 'gw'"));
    expect(await resolve('gw')).toMatchObject({ ok: true });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET status = 'ready' WHERE name = 'gw'"));
    expect(await resolve('gw')).toMatchObject({ ok: true });
  });
});

describe("checkPlacement (the loader's question)", () => {
  const check = (runner: string, teamId: string = TEAM_IDS.Engineering) => sys((tx) => checkPlacement(tx as never, { teamId, runner }));

  it('passes a runner the team may use, also when it is switched off', async () => {
    expect(await check('gw')).toEqual({ ok: true });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = false WHERE name = 'gw'"));
    expect(await check('gw')).toEqual({ ok: true });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = true WHERE name = 'gw'"));
  });

  it('refuses a name that is no runner and a runner the team is not on, in the same words', async () => {
    const missing = await check('does-not-exist');
    const hidden = await check('gw', TEAM_IDS.Marketing);
    expect(missing.ok).toBe(false);
    expect(hidden.ok).toBe(false);
    expect(JSON.stringify(hidden)).not.toMatch(/Label of gw|hermes\.example/);
    expect((hidden as { message: string }).message.replace('"gw"', '"X"')).toBe((missing as { message: string }).message.replace('"does-not-exist"', '"X"'));
  });
});

describe('teamRunners', () => {
  it('names the default runner only when the team may use it, and the pod runners the team may use', async () => {
    await sys((tx) => tx.query("UPDATE app.bot_runners SET is_default = true WHERE name = 'gw'"));
    expect(await teamRunners(ctx, { teamId: TEAM_IDS.Engineering })).toMatchObject({ defaultRunner: 'gw' });
    expect((await teamRunners(ctx, { teamId: TEAM_IDS.Marketing })).defaultRunner).toBeNull();
    expect((await teamRunners(ctx, { teamId: TEAM_IDS.Marketing })).podRunners).toContain('everyone');
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = false WHERE name = 'gw'"));
    expect((await teamRunners(ctx, { teamId: TEAM_IDS.Engineering })).defaultRunner).toBeNull();
    await sys((tx) => tx.query("UPDATE app.bot_runners SET enabled = true, is_default = false WHERE name = 'gw'"));
  });
});

describe('a runner of an enrolled server (P26-15)', () => {
  const HASH = 'a'.repeat(64);
  const tunnel = { reachable: () => true, fetchFor: () => fetch } as never;

  it('carries the admin\'s full-access switch for a Codex or Claude Code agent (P35-01)', async () => {
    const serverId = (
      await sys((tx) => tx.query<{ id: string }>("INSERT INTO app.bot_servers (workspace_id, name, label, key_hash, status) VALUES ($1, 'fa-box', 'Box', $2, 'connected') RETURNING id", [omar.workspaceId, HASH]))
    ).rows[0]!.id;
    for (const [name, agent] of [['fa-box-codex', 'codex'], ['fa-box-claude', 'claude-code']] as const) {
      await insertRunner(name, { kind: 'server_agent', agent, teams: [TEAM_IDS.Engineering], serverId });
    }
    const answer = async (name: string) => {
      const r = await resolveRunner(ctx, { teamId: TEAM_IDS.Engineering, runner: name }, tunnel);
      if (!r.ok) throw new Error(r.message);
      return r.target;
    };
    expect((await answer('fa-box-codex')).fullAccess).toBe(false);
    await sys((tx) => tx.query("UPDATE app.bot_runners SET full_access = true WHERE name = 'fa-box-codex'"));
    expect((await answer('fa-box-codex')).fullAccess).toBe(true);
    // P35-01: a server's Claude Code runner sends the site's half too
    expect((await answer('fa-box-claude')).fullAccess).toBe(false);
    await sys((tx) => tx.query("UPDATE app.bot_runners SET full_access = true WHERE name = 'fa-box-claude'"));
    expect((await answer('fa-box-claude')).fullAccess).toBe(true);
  });
});

describe('an OpenCode runner of an enrolled server', () => {
  const tunnel = { reachable: () => true, fetchFor: () => fetch } as never;

  it('resolves to an OpenCode target with its own profile rule and no full-access switch (its tools are held to the bot\'s grants by the bridge, not by the site)', async () => {
    const serverId = (
      await sys((tx) => tx.query<{ id: string }>("INSERT INTO app.bot_servers (workspace_id, name, label, key_hash, status) VALUES ($1, 'oc-res', 'Box', $2, 'connected') RETURNING id", [omar.workspaceId, 'c'.repeat(64)]))
    ).rows[0]!.id;
    await insertRunner('oc-res-opencode', { kind: 'server_agent', agent: 'opencode', teams: [TEAM_IDS.Engineering], serverId });
    await sys((tx) => tx.query("UPDATE app.bot_runners SET profile_rule = 'opencode--{team}--{bot}' WHERE name = 'oc-res-opencode'"));
    const r = await resolveRunner(ctx, { teamId: TEAM_IDS.Engineering, runner: 'oc-res-opencode' }, tunnel);
    if (!r.ok) throw new Error(r.message);
    expect(r.target).toMatchObject({ kind: 'server_agent', agent: 'opencode', profileRule: 'opencode--{team}--{bot}' });
    expect(r.target.fullAccess).toBeUndefined();
    // a server that is not connected cannot serve it
    const gone = await resolveRunner(ctx, { teamId: TEAM_IDS.Engineering, runner: 'oc-res-opencode' }, { reachable: () => false, fetchFor: () => fetch } as never);
    expect(gone).toMatchObject({ ok: false, reason: 'not_ready' });
  });
});

describe('a server runner where each team signs in (P35-10b)', () => {
  const HASH = 'b'.repeat(64);
  const tunnel = { reachable: () => true, fetchFor: () => fetch } as never;
  const timed = (): PluginContext => ({ ...ctx, runtime: { now: () => new Date() } }) as unknown as PluginContext;
  const state = (runner: string, team: string, value: string) =>
    sys((tx) => tx.query(`INSERT INTO app.bot_runner_team_signins (runner_id, team_id, state) SELECT id, $2::uuid, $3 FROM app.bot_runners WHERE name = $1 ON CONFLICT (runner_id, team_id) DO UPDATE SET state = EXCLUDED.state`, [runner, team, value]));

  it('runs a team\'s bots only on that team\'s own stored sign-in, refuses the others in the plan\'s sentence, and a refused sign-in of one team holds only that team', async () => {
    const serverId = (
      await sys((tx) => tx.query<{ id: string }>("INSERT INTO app.bot_servers (workspace_id, name, label, key_hash, status, team_users) VALUES ($1, 'pt-box', 'Box', $2, 'connected', true) RETURNING id", [omar.workspaceId, HASH]))
    ).rows[0]!.id;
    for (const [name, agent] of [['pt-box-claude', 'claude-code'], ['pt-box-codex', 'codex']] as const) {
      await insertRunner(name, { kind: 'server_agent', agent, teams: [TEAM_IDS.Engineering, TEAM_IDS.Marketing], serverId });
      await sys((tx) => tx.query("UPDATE app.bot_runners SET sign_in_scope = 'per_team', status = 'waiting_for_sign_in' WHERE name = $1", [name]));
    }
    const names = await sys(async (tx) => Object.fromEntries((await tx.query<{ id: string; name: string }>('SELECT id, name FROM app.teams WHERE id = ANY($1::uuid[])', [[TEAM_IDS.Engineering, TEAM_IDS.Marketing]])).rows.map((r) => [r.id, r.name])));
    const go = (runner: string, team: string) => resolveRunner(timed(), { teamId: team, runner }, tunnel);
    expect(await go('pt-box-claude', TEAM_IDS.Engineering)).toEqual({ ok: false, reason: 'not_ready', message: teamNotSignedIn(names[TEAM_IDS.Engineering]!, 'claude_cli', 'Label of pt-box-claude') });
    expect(await go('pt-box-codex', TEAM_IDS.Engineering)).toMatchObject({ ok: false, message: expect.stringContaining('has not signed in to Codex on runner') });
    await state('pt-box-claude', TEAM_IDS.Engineering, 'signed_in');
    // the runner's own `waiting_for_sign_in` says nothing about a team that is signed in
    expect(await go('pt-box-claude', TEAM_IDS.Engineering)).toMatchObject({ ok: true, target: { kind: 'server_agent', agent: 'claude-code' } });
    expect(await go('pt-box-claude', TEAM_IDS.Marketing)).toMatchObject({ ok: false, reason: 'not_ready' });
    // a run of Engineering met a refused sign-in (the bridge's own refusal of a signed-out team says needs_sign_in): Engineering only
    await state('pt-box-claude', TEAM_IDS.Marketing, 'signed_in');
    await pauseRunner(timed(), { runner: 'pt-box-claude', teamId: TEAM_IDS.Engineering, reason: 'needs_sign_in', until: null });
    const rows = await sys(async (tx) => (await tx.query<{ team_id: string; state: string }>("SELECT s.team_id, s.state FROM app.bot_runner_team_signins s JOIN app.bot_runners r ON r.id = s.runner_id WHERE r.name = 'pt-box-claude' ORDER BY s.team_id")).rows);
    expect(Object.fromEntries(rows.map((r) => [r.team_id, r.state]))).toEqual({ [TEAM_IDS.Engineering]: 'refused', [TEAM_IDS.Marketing]: 'signed_in' });
    expect(await go('pt-box-claude', TEAM_IDS.Engineering)).toMatchObject({ ok: false, reason: 'not_ready' });
    expect(await go('pt-box-claude', TEAM_IDS.Marketing)).toMatchObject({ ok: true });
    // the server's bridge says it keeps the other choice: nothing runs on the runner until an admin sets both again
    await sys((tx) => tx.query(`UPDATE app.bot_servers SET signin_scopes = '{"claude": "shared"}'::jsonb WHERE name = 'pt-box'`));
    expect(await go('pt-box-claude', TEAM_IDS.Marketing)).toMatchObject({ ok: false, reason: 'not_ready', message: expect.stringContaining('The server keeps one sign-in for all teams for Claude Code') });
    await sys((tx) => tx.query(`UPDATE app.bot_servers SET signin_scopes = '{"claude": "per_team"}'::jsonb WHERE name = 'pt-box'`));
    expect(await go('pt-box-claude', TEAM_IDS.Marketing)).toMatchObject({ ok: true });
    // a shared server runner is still the bridge's own gate's business: the site's row is not paused
    await sys((tx) => tx.query("UPDATE app.bot_runners SET sign_in_scope = 'shared', status = 'ready' WHERE name = 'pt-box-codex'"));
    await pauseRunner(timed(), { runner: 'pt-box-codex', teamId: TEAM_IDS.Engineering, reason: 'needs_sign_in', until: null });
    expect((await sys((tx) => tx.query<{ status: string }>("SELECT status FROM app.bot_runners WHERE name = 'pt-box-codex'"))).rows[0]!.status).toBe('ready');
  });
});
