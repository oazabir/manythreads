import type { BotRunnersProvider, ClaudePodsProvider, PluginContext, PluginTx, PodRunnerInfo, PodRunnerState, RunnerPlacementCheck, RunnerResolution, RunnerTarget, TeamRunnerInfo } from '@manythreads/sdk';
import { BotRunnerName, effectivePodNetwork, hasSignInScopeChoice, modelRunnerProblem, type PodNetworkMode, type RunnerNetworkChoice } from '@manythreads/shared';
import { podNetworkAllow } from './pod-network.ts';
import { effectiveStatus, RUNNER_SELECT, type RunnerRow } from './rows.ts';
import { scopeDrift, serverProfileRule } from './servers.ts';
import { anyTeamSignedIn, followTeams, pruneTeamSignIns, storeTeamSignIn } from './team-signins.ts';
import type { TunnelRegistry } from './tunnel/registry.ts';

// `resolveRunner`: the one place that turns a runner's NAME into where a run goes (PLAN P19-02). A connection, a team pod and a runner all answer "where does
// this bot's run go?"; runtime-hermes asks here for every runner and for every connection an admin has adopted, so two lookups cannot disagree.
//
// It runs as the system actor, because it is the only reader of a Hermes gateway's key. What it returns never leaves the server: a BOT.md, a bot API answer
// and a log carry the name only. The refusals are plain sentences safe to post in a thread; none of them holds an address, a key or a node.

export const DEFAULT_PROFILE_RULE = '{bot}';
/** The bridge's profile of a bot in a shared Claude or Codex pod: `<team>--<bot>`. `{team}` is filled in by runtime-hermes. */
export const CLAUDE_PROFILE_RULE = '{team}--{bot}';

const refuse = (reason: Extract<RunnerResolution, { ok: false }>['reason'], message: string, wait = false): RunnerResolution => ({ ok: false, reason, message, ...(wait ? { wait: true as const } : {}) });

/** The name as a sentence may carry it: only what the name rule allows, so a hostile BOT.md cannot put text into a message by way of it. */
const shown = (name: string): string => (BotRunnerName.safeParse(name).success ? `"${name}"` : 'that name');

/** The kinds that run a bot. A kind not on this list is listed to admins and teams but answers `not_runnable`. */
const RUNNABLE_KINDS: ReadonlySet<string> = new Set(['hermes_gateway', 'hermes_pod', 'llm_gateway', 'claude_cli', 'codex_cli', 'server_agent']);

/**
 * The states in which a runner turns a run away, in the words a thread may carry. `ready` runs; so does `not_set_up` when the runner has an address and a key (an admin changed
 * something and has not pressed Test yet; a bot that worked a minute ago keeps working). Every other state cannot serve a run.
 */
const UNREADY_STATES: Readonly<Record<string, string>> = {
  waiting_for_sign_in: 'waiting for a sign-in',
  starting: 'still starting',
  needs_sign_in: 'needing a new sign-in',
  waiting_for_node: 'waiting for its machine',
  moving: 'being moved',
  paused: 'paused',
};

/** The refusal of a run for a team that has not signed in on a runner where each team signs in (docs/plans/per-team-sign-in.md section 1). Names cut to keep the line short. */
export const teamNotSignedIn = (teamName: string, kind: 'claude_cli' | 'codex_cli', runnerLabel: string): string =>
  `Team ${teamName.slice(0, 80)} has not signed in to ${kind === 'codex_cli' ? 'Codex' : 'Claude Code'} on runner ${runnerLabel.slice(0, 80)} yet. An admin can sign it in on the Runners page.`;

/** The refusal of a run for a team whose own plan limit was reached on a runner where each team signs in. */
export const teamLimited = (teamName: string, kind: 'claude_cli' | 'codex_cli', runnerLabel: string, until: Date): string =>
  `Team ${teamName.slice(0, 80)} reached the limit of its ${kind === 'codex_cli' ? 'ChatGPT' : 'Claude'} plan on runner ${runnerLabel.slice(0, 80)}. Its runs wait until ${until.toISOString().slice(11, 16)} UTC.`;

/** Is the runner open to the team: every team, or the team is on its list. The list is the permission. */
async function openToTeam(tx: PluginTx, runner: { id: string; all_teams: boolean }, teamId: string): Promise<boolean> {
  if (runner.all_teams) return true;
  return (await tx.query('SELECT 1 FROM app.bot_runner_teams WHERE runner_id = $1::uuid AND team_id = $2::uuid', [runner.id, teamId])).rows.length > 0;
}

export async function resolveRunner(ctx: PluginContext, query: { teamId: string; runner: string }, tunnel?: TunnelRegistry): Promise<RunnerResolution> {
  return ctx.db.system(async (tx) => {
    const team = (await tx.query<{ workspace_id: string; slug: string; name: string }>('SELECT workspace_id, slug, name FROM app.teams WHERE id = $1::uuid', [query.teamId])).rows[0];
    if (!team) return refuse('unknown', `This bot's team could not be found, so its runner ${shown(query.runner)} cannot be used.`);
    const runner = (
      await tx.query<RunnerRow>(`SELECT ${RUNNER_SELECT} WHERE r.workspace_id = $1::uuid AND r.name = $2`, [team.workspace_id, query.runner])
    ).rows[0];
    if (!runner) return refuse('unknown', `This bot runs on a runner called ${shown(query.runner)}, which does not exist. An admin may have removed it.`);
    // The team's list is judged first, and in words that do not name the runner: a team that is not on the list learns nothing about it, not even that it exists or is off.
    if (!(await openToTeam(tx, runner, query.teamId))) return refuse('not_available_to_team', 'This bot runs on a runner this team may not use. An admin can add the team to its list.');
    if (!runner.enabled) return refuse('disabled', `This bot runs on ${runner.label}, which an admin has switched off.`);
    if (!RUNNABLE_KINDS.has(runner.kind)) return refuse('not_runnable', `This bot runs on ${runner.label}, which cannot run bots yet.`);
    // A runner where each team signs in (P35-10) runs a team's bots only on that team's own sign-in, as last stored by the pod controller or the Runners page: a team that has not
    // signed in is refused at once, and never falls back to another team's sign-in or to a shared one.
    // A team's plan limit holds that team's runs until it resets (a limit that has run out counts as signed in), and the runner's own sign-in states say nothing about a team that is
    // signed in: only what concerns the pods themselves (starting, moving, a machine, a pause, off) is judged after this.
    // a server runner of Claude Code or Codex signs in per team the same way (P35-10b): its stored states come from the Runners page and the server's sign-in refresh
    const perTeam = runner.sign_in_scope === 'per_team' && hasSignInScopeChoice(runner);
    // a server whose bridge keeps another choice than this runner's (or could not read its own) runs nothing on it until an admin sets both again (P35-10b)
    if (runner.kind === 'server_agent' && runner.server_id !== null && hasSignInScopeChoice(runner)) {
      const kept = (await tx.query<{ kept: string | null }>('SELECT signin_scopes ->> $2 AS kept FROM app.bot_servers WHERE id = $1::uuid', [runner.server_id, runner.agent === 'codex' ? 'codex' : 'claude'])).rows[0]?.kept ?? null;
      const drift = scopeDrift(runner, kept);
      if (drift !== null) return refuse('not_ready', `This bot runs on ${runner.label}, which is not ready: ${drift}`);
    }
    if (perTeam) {
      const podKind = runner.kind === 'codex_cli' || (runner.kind === 'server_agent' && runner.agent === 'codex') ? 'codex_cli' : 'claude_cli';
      const own = (await tx.query<{ state: string; paused_until: Date | null }>('SELECT state, paused_until FROM app.bot_runner_team_signins WHERE runner_id = $1::uuid AND team_id = $2::uuid', [runner.id, query.teamId])).rows[0];
      const limitedUntil = own?.state === 'limited' && own.paused_until !== null && own.paused_until.getTime() > ctx.runtime.now().getTime() ? own.paused_until : null;
      if (limitedUntil !== null) return refuse('not_ready', teamLimited(team.name, podKind, runner.label, limitedUntil));
      if (own?.state !== 'signed_in' && own?.state !== 'limited') return refuse('not_ready', teamNotSignedIn(team.name, podKind, runner.label));
    }
    const status = effectiveStatus(runner);
    const unready = perTeam && (status === 'waiting_for_sign_in' || status === 'needs_sign_in') ? undefined : UNREADY_STATES[status];
    if (unready !== undefined) {
      const until = status === 'paused' && runner.paused_until !== null ? ` until ${runner.paused_until.toISOString().slice(11, 16)} UTC` : '';
      return refuse('not_ready', `This bot runs on ${runner.label}, which is not ready: it is ${unready}${until}.`, status === 'starting' || status === 'moving' || status === 'waiting_for_node');
    }
    const base = { runner: runner.name, label: runner.label, status, profileRule: runner.profile_rule ?? DEFAULT_PROFILE_RULE, modelAlias: null } as const;

    if (runner.kind === 'hermes_gateway') {
      if (runner.base_url === null || runner.secret_id === null) return refuse('not_set_up', `This bot runs on ${runner.label}, which is not set up yet. An admin has to give it an address and a key.`);
      const key = await ctx.secrets.get(tx, runner.secret_id);
      const target: RunnerTarget = { ...base, kind: 'hermes_gateway', address: runner.base_url, key, agent: runner.agent, guard: true };
      return { ok: true, target };
    }
    // A Claude Code runner has one pod for each team on its list, all on the runner's one sign-in (P26-21, agents-anywhere section 9b): the run goes to the pod of its own team. The address is
    // that pod's Service and the key its bridge key, which only this resolver reads. No outbound guard: nobody types this address. The team list was judged above, so a trigger of any kind
    // (a person, a mention, a hand-off, a routine) is allowed for a team on it.
    if (runner.kind === 'claude_cli') {
      const bridge = await ctx.providers.get<ClaudePodsProvider>('claude.pods')?.bridge({ runnerName: runner.name, agent: 'claude', teamSlug: team.slug }).catch(() => null);
      if (!bridge) return refuse('not_set_up', `This bot runs on ${runner.label}, which is not running yet.`);
      const target: RunnerTarget = { ...base, kind: 'claude_cli', address: bridge.address, key: bridge.key, agent: 'claude-code', guard: false, profileRule: runner.profile_rule ?? CLAUDE_PROFILE_RULE };
      return { ok: true, target };
    }
    // A Codex runner is the same shape: one pod for each team on its list, answered by the same agent bridge with a `codex` profile.
    if (runner.kind === 'codex_cli') {
      const bridge = await ctx.providers.get<ClaudePodsProvider>('claude.pods')?.bridge({ runnerName: runner.name, agent: 'codex', teamSlug: team.slug }).catch(() => null);
      if (!bridge) return refuse('not_set_up', `This bot runs on ${runner.label}, which is not running yet.`);
      const target: RunnerTarget = { ...base, kind: 'codex_cli', address: bridge.address, key: bridge.key, agent: 'codex', guard: false, profileRule: runner.profile_rule ?? CLAUDE_PROFILE_RULE };
      return { ok: true, target };
    }
    // One agent on an enrolled server: the run goes through the server's open connection, so the target carries its own `fetch` (the address is a placeholder, and the key one the
    // tunnel never sends: the bridge answers requests from its own connection with its own key). A server that is not connected, or dropped a while ago, cannot serve a run.
    if (runner.kind === 'server_agent') {
      const server = runner.server_id === null ? undefined : (await tx.query<{ name: string; key_hash: string | null }>('SELECT name, key_hash FROM app.bot_servers WHERE id = $1::uuid', [runner.server_id])).rows[0];
      if (!server || runner.server_id === null || tunnel === undefined || server.key_hash === null) return refuse('not_set_up', `This bot runs on ${runner.label}, whose server is not set up yet.`);
      if (!tunnel.reachable(runner.server_id)) return refuse('not_ready', `This bot runs on ${runner.label}, whose server is not connected. Check that the machine is on and the bridge is running.`);
      const agent = runner.agent === 'claude-code' || runner.agent === 'codex' || runner.agent === 'hermes-acp' || runner.agent === 'opencode' ? runner.agent : null;
      if (agent === null) return refuse('not_set_up', `This bot runs on ${runner.label}, which has no agent set.`);
      const target: RunnerTarget = {
        ...base,
        kind: 'server_agent',
        address: 'http://server.invalid',
        key: 'tunnel',
        agent,
        guard: false,
        profileRule: runner.profile_rule ?? serverProfileRule(agent),
        fetch: tunnel.fetchFor(runner.server_id, server.name),
        // the site's half of full access, for the two agents that have it (P35-01); Hermes and OpenCode have no command questions of their own to bypass
        ...(agent === 'codex' || agent === 'claude-code' ? { fullAccess: runner.full_access } : {}),
      };
      return { ok: true, target };
    }
    // An LLM gateway runner has no address or key of its own: the run is a loop of model calls made through the platform's gateway on the runner's alias (`model-runtime.ts`).
    if (runner.kind === 'llm_gateway') {
      if (runner.model_alias === null) return refuse('not_set_up', `This bot runs on ${runner.label}, which is not set up yet. An admin has to pick its model alias.`);
      const target: RunnerTarget = { ...base, kind: 'llm_gateway', address: null, key: null, agent: 'hermes', guard: false, modelAlias: runner.model_alias };
      return { ok: true, target };
    }
    // The pod is the team's own: its address is where the platform registered it (the reserved connection `managed`), and each bot's profile has its own key,
    // which only runtime-hermes holds. So the address comes back, the key does not.
    const pod = (await tx.query<{ base_url: string | null }>("SELECT base_url FROM app.hermes_connections WHERE team_id = $1::uuid AND name = 'managed'", [query.teamId])).rows[0];
    if (!pod || pod.base_url === null) return refuse('not_set_up', `This bot runs on ${runner.label}, but the team's Hermes pod is not running yet.`);
    const target: RunnerTarget = { ...base, kind: 'hermes_pod', address: pod.base_url, key: null, agent: 'hermes', guard: false };
    return { ok: true, target };
  });
}

/**
 * The loader's question (P19-03): may a bot of this team name this runner in `placement.runs_on`? Answers on the caller's transaction. Existence and the team list only: a switched-off or
 * not-ready runner is no reason to refuse the definition (an admin may switch it back on), it is a reason to refuse a run. The sentence never says whether a runner the team may not use exists.
 */
export async function checkPlacement(tx: PluginTx, query: { teamId: string; runner: string; runtimeGrants?: readonly string[]; nativeGrants?: readonly string[] }): Promise<RunnerPlacementCheck> {
  const team = (await tx.query<{ workspace_id: string }>('SELECT workspace_id FROM app.teams WHERE id = $1::uuid', [query.teamId])).rows[0];
  if (!team) return { ok: false, message: 'The team of this bot could not be found.' };
  const runner = (await tx.query<{ id: string; all_teams: boolean; kind: string; label: string }>('SELECT id, all_teams, kind, label FROM app.bot_runners WHERE workspace_id = $1::uuid AND name = $2', [team.workspace_id, query.runner])).rows[0];
  if (!runner || !(await openToTeam(tx, runner, query.teamId))) {
    return { ok: false, message: `There is no runner called "${query.runner}" that this team may use. Pick one from the Runs on list on the bot's page, or ask an admin to add the team to it.` };
  }
  // A model-only runner has no shell, no files and no browser (P19-10), and the platform posts the reply for the bot (so the bot needs a way to post): a bot that asks for a shell,
  // files or a browser, or (when its native capabilities are given) has no way to post, cannot be placed on it, and is told which.
  if (runner.kind === 'llm_gateway') {
    const problem = modelRunnerProblem(runner.label, { runtime: query.runtimeGrants ?? [], native: query.nativeGrants });
    if (problem !== null) return { ok: false, message: problem };
  }
  return { ok: true };
}

/** What kind of runner `runner` is for a team's workspace, and its model alias; null when there is none. On the caller's transaction. */
export async function kindOf(tx: PluginTx, query: { teamId: string; runner: string }): Promise<{ kind: RunnerTarget['kind']; modelAlias: string | null } | null> {
  const row = (
    await tx.query<{ kind: RunnerTarget['kind']; model_alias: string | null }>(
      `SELECT r.kind, r.model_alias FROM app.bot_runners r JOIN app.teams t ON t.workspace_id = r.workspace_id AND t.id = $1::uuid WHERE r.name = $2`,
      [query.teamId, query.runner],
    )
  ).rows[0];
  return row ? { kind: row.kind, modelAlias: row.model_alias } : null;
}

/** The workspace default runner when this team may use it and it is enabled and of a kind that runs bots; and the team's usable pod runners. */
export async function teamRunners(ctx: PluginContext, query: { teamId: string }): Promise<TeamRunnerInfo> {
  return ctx.db.system(async (tx) => {
    const rows = await tx.query<{ name: string; kind: string; is_default: boolean; node: string | null }>(
      `SELECT r.name, r.kind, r.is_default, r.node
         FROM app.bot_runners r JOIN app.teams t ON t.workspace_id = r.workspace_id AND t.id = $1::uuid
        WHERE r.enabled AND r.kind IN ('hermes_gateway', 'hermes_pod')
          AND (r.all_teams OR EXISTS (SELECT 1 FROM app.bot_runner_teams rt WHERE rt.runner_id = r.id AND rt.team_id = t.id))
        ORDER BY r.name`,
      [query.teamId],
    );
    const pods = rows.rows.filter((r) => r.kind === 'hermes_pod');
    // One pod per team, however many pod runners the team may use: the default runner's machine wins, then the first name (the rows are in name order).
    return {
      defaultRunner: rows.rows.find((r) => r.is_default)?.name ?? null,
      podRunners: pods.map((r) => r.name),
      podNode: pickPodNode(pods),
    };
  });
}

/** One team, one pod: the default pod runner decides the machine, then the first name (the rows are in name order). A pod runner with no machine chosen has no say. */
export function pickPodRunner<T extends { is_default: boolean; node: string | null }>(podRunners: readonly T[]): T | null {
  const pinned = podRunners.filter((r) => r.node !== null);
  return pinned.find((r) => r.is_default) ?? pinned[0] ?? null;
}

export function pickPodNode(podRunners: readonly { is_default: boolean; node: string | null }[]): string | null {
  return pickPodRunner(podRunners)?.node ?? null;
}

/**
 * The runner that decides the machine of each of `teamIds` (null: every team of the workspace), and the machine, by the rule of `pickPodRunner`. `override` stands in for
 * one runner's machine (the value it is about to get, or `'*'` for "any machine"), so the caller can ask which teams that runner governs. Only enabled pod runners the
 * team may use count.
 */
export async function podNodesByTeam(
  tx: PluginTx,
  workspaceId: string,
  teamIds: readonly string[] | null,
  override?: { runnerId: string; node: string | null },
): Promise<Map<string, { runnerId: string; node: string }>> {
  const rows = await tx.query<{ team_id: string; id: string; is_default: boolean; node: string | null }>(
    `SELECT t.id AS team_id, r.id, r.is_default, r.node
       FROM app.teams t JOIN app.bot_runners r ON r.workspace_id = t.workspace_id
      WHERE t.workspace_id = $1::uuid AND ($2::uuid[] IS NULL OR t.id = ANY($2::uuid[]))
        AND r.enabled AND r.kind = 'hermes_pod'
        AND (r.all_teams OR EXISTS (SELECT 1 FROM app.bot_runner_teams rt WHERE rt.runner_id = r.id AND rt.team_id = t.id))
      ORDER BY r.name`,
    [workspaceId, teamIds === null ? null : [...teamIds]],
  );
  const byTeam = new Map<string, { id: string; is_default: boolean; node: string | null }[]>();
  for (const r of rows.rows) {
    const list = byTeam.get(r.team_id) ?? [];
    list.push({ id: r.id, is_default: r.is_default, node: override && r.id === override.runnerId ? override.node : r.node });
    byTeam.set(r.team_id, list);
  }
  const out = new Map<string, { runnerId: string; node: string }>();
  for (const [team, list] of byTeam) {
    const pick = pickPodRunner(list);
    if (pick !== null && pick.node !== null) out.set(team, { runnerId: pick.id, node: pick.node });
  }
  return out;
}

/**
 * The Claude Code (or Codex) runners with what their pod needs to be built: the machine, the concurrency, the teams on the list and the bots placed on them (P19-05). A runner open to every team
 * serves every team of its workspace. Runs as the system actor; no key or address is read.
 */
export async function podRunners(ctx: PluginContext, query: { kind: 'claude_cli' | 'codex_cli' }): Promise<PodRunnerInfo[]> {
  return ctx.db.system(async (tx) => {
    const runners = (
      await tx.query<{ id: string; workspace_id: string; name: string; enabled: boolean; all_teams: boolean; node: string | null; max_concurrent: number | null; full_access: boolean; sign_in_scope: 'shared' | 'per_team'; network: RunnerNetworkChoice }>(
        'SELECT id, workspace_id, name, enabled, all_teams, node, max_concurrent, full_access, sign_in_scope, network FROM app.bot_runners WHERE kind = $1 ORDER BY workspace_id, name',
        [query.kind],
      )
    ).rows;
    const out: PodRunnerInfo[] = [];
    // each workspace's default (no row: open); a runner's own choice wins (P47-10)
    const defaults = new Map((await tx.query<{ workspace_id: string; default_network: PodNetworkMode }>('SELECT workspace_id, default_network FROM app.pod_network_settings')).rows.map((d) => [d.workspace_id, d.default_network]));
    for (const r of runners) {
      const teams = (
        await tx.query<{ id: string; slug: string }>(
          r.all_teams
            ? 'SELECT id, slug FROM app.teams WHERE workspace_id = $1::uuid AND archived_at IS NULL ORDER BY slug'
            : 'SELECT t.id, t.slug FROM app.bot_runner_teams rt JOIN app.teams t ON t.id = rt.team_id WHERE rt.runner_id = $1::uuid AND t.archived_at IS NULL ORDER BY t.slug',
          [r.all_teams ? r.workspace_id : r.id],
        )
      ).rows;
      const bots =
        teams.length === 0
          ? []
          : (
              await tx.query<{ team_id: string; team_slug: string; bot_slug: string }>(
                `SELECT b.team_id, t.slug AS team_slug, b.slug AS bot_slug
                   FROM app.bots b JOIN app.teams t ON t.id = b.team_id
                  WHERE b.team_id = ANY($1::uuid[]) AND b.status = 'active' AND b.placement ->> 'runs_on' = $2
                  ORDER BY t.slug, b.slug`,
                [teams.map((t) => t.id), r.name],
              )
            ).rows.map((b) => ({ teamId: b.team_id, teamSlug: b.team_slug, botSlug: b.bot_slug }));
      out.push({ id: r.id, workspaceId: r.workspace_id, name: r.name, enabled: r.enabled, node: r.node, maxConcurrent: r.max_concurrent, fullAccess: r.full_access, teams, allTeams: r.all_teams, bots, signInScope: r.sign_in_scope, network: effectivePodNetwork(r.network, defaults.get(r.workspace_id) ?? 'open') });
    }
    return out;
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** States the controller may overwrite. `paused` and `needs_sign_in` are decided elsewhere (a limit, a refused sign-in) and only a new sign-in or the clock clears them. */
const POD_OWNED_STATES = ['not_set_up', 'waiting_for_sign_in', 'starting', 'ready', 'waiting_for_node', 'moving'];

export async function reportPodState(ctx: PluginContext, state: PodRunnerState): Promise<void> {
  await ctx.db.system(async (tx) => {
    let { status, detail } = state;
    // A runner where each team signs in: what each team pod said this pass (only for a runner that still signs in per team), and no row for a team that left it. Its readiness is
    // the STORED states: a team whose pod did not answer this pass (restarting, slow) keeps its sign-in, so the runner does not flap to waiting while one team is signed in.
    if (state.teams !== undefined) {
      for (const t of state.teams) if (UUID.test(t.teamId)) await storeTeamSignIn(tx, state.runnerId, t.teamId, t.state);
      await pruneTeamSignIns(tx, state.runnerId);
      if (status === 'waiting_for_sign_in' && (await anyTeamSignedIn(tx, state.runnerId))) [status, detail] = ['ready', null];
    }
    await tx.query(
      `UPDATE app.bot_runners
          SET status = $2, status_detail = $3, last_checked_at = now(), updated_at = now()
        WHERE id = $1::uuid AND kind IN ('claude_cli', 'codex_cli')
          AND (status = ANY($4::text[]) OR (status = 'paused' AND paused_until IS NOT NULL AND paused_until <= now()))
          AND (status, status_detail) IS DISTINCT FROM ($2, $3)`,
      [state.runnerId, status, detail, POD_OWNED_STATES],
    );
  });
}

/** Count one run for a team and day. A runner that is not a Claude Code or Codex runner of the team's workspace is ignored. */
export async function recordUsage(ctx: PluginContext, input: { runner: string; teamId: string; seconds: number; cost: number | null }): Promise<void> {
  await ctx.db.system(async (tx) => {
    await tx.query(
      `INSERT INTO app.bot_runner_usage (workspace_id, runner_id, team_id, day, runs, seconds, cli_cost)
       SELECT r.workspace_id, r.id, t.id, (now() AT TIME ZONE 'UTC')::date, 1, $3::int, $4::numeric
         FROM app.bot_runners r JOIN app.teams t ON t.workspace_id = r.workspace_id AND t.id = $2::uuid
        WHERE r.name = $1 AND r.kind IN ('claude_cli', 'codex_cli')
       ON CONFLICT (runner_id, team_id, day) DO UPDATE
         SET runs = app.bot_runner_usage.runs + 1, seconds = app.bot_runner_usage.seconds + EXCLUDED.seconds, cli_cost = app.bot_runner_usage.cli_cost + EXCLUDED.cli_cost`,
      [input.runner, input.teamId, Math.max(0, Math.round(input.seconds)), input.cost !== null && Number.isFinite(input.cost) && input.cost >= 0 ? input.cost : 0],
    );
  });
}

/** The words an admin reads on the page for each pause. */
const PAUSE_DETAIL = {
  claude_cli: {
    plan_limit: "The Claude plan's limit was reached. Runs wait until it resets.",
    needs_sign_in: 'Claude refused this sign-in. Upload a new sign-in file to start this runner again.',
  },
  codex_cli: {
    plan_limit: "The ChatGPT plan's limit was reached. Runs wait until it resets.",
    needs_sign_in: 'Codex refused this sign-in. Upload a new sign-in file to start this runner again.',
  },
} as const;

/** A pause with no usable reset time lasts this long, then the next run tries again (a pause with no end would hold the runner until an admin uploads a file). */
export const DEFAULT_PAUSE_MS = 30 * 60_000;
/** The longest pause taken from the CLI's own text (its weekly limit is the longest); a number in the text that looks like a far-off date is not trusted. */
export const MAX_PAUSE_MS = 8 * 24 * 3_600_000;

/** When a plan-limit pause ends: the reset time the bridge read, kept within a day-and-a-bit of sanity; else a short default. */
export function pauseEnd(resetsAt: string | null, nowMs: number): string {
  const asked = resetsAt === null ? Number.NaN : Date.parse(resetsAt);
  const ms = Number.isFinite(asked) && asked > nowMs ? Math.min(asked, nowMs + MAX_PAUSE_MS) : nowMs + DEFAULT_PAUSE_MS;
  return new Date(ms).toISOString();
}

export async function pauseRunner(ctx: PluginContext, input: { runner: string; teamId: string; reason: 'plan_limit' | 'needs_sign_in'; until: string | null }): Promise<void> {
  await ctx.db.system(async (tx) => {
    const status = input.reason === 'plan_limit' ? 'paused' : 'needs_sign_in';
    const until = input.reason === 'plan_limit' ? pauseEnd(input.until, ctx.runtime.now().getTime()) : null;
    // The detail sentence names the program, so it is chosen by the runner's kind: the kind is read here, then written with the state in one statement.
    const found = (
      await tx.query<{ id: string; kind: string; agent: string; sign_in_scope: string }>(
        'SELECT r.id, r.kind, r.agent, r.sign_in_scope FROM app.bot_runners r JOIN app.teams t ON t.workspace_id = r.workspace_id AND t.id = $2::uuid WHERE r.name = $1',
        [input.runner, input.teamId],
      )
    ).rows[0];
    const kind = found?.kind;
    // a server runner where each team signs in (P35-10b): the team's own state, as for a pod runner below; a server's shared sign-in is the bridge's own gate's business
    const serverPerTeam = found !== undefined && kind === 'server_agent' && found.sign_in_scope === 'per_team' && hasSignInScopeChoice(found);
    if (!found || (kind !== 'claude_cli' && kind !== 'codex_cli' && !serverPerTeam)) return;
    // A runner where each team signs in (P35-10): the sign-in and the plan are the team's own. A refused sign-in marks that team `refused` (the controller's pass may not undo it:
    // the pod may still read its old file as signed in; only a new sign-in on the page does), and a plan limit marks it `limited` until the reset. The other teams and the runner's
    // own state are not changed, except that a runner with no team signed in any more waits for one.
    if (found.sign_in_scope === 'per_team') {
      if (input.reason === 'needs_sign_in') await storeTeamSignIn(tx, found.id, input.teamId, 'refused', { force: true });
      else await storeTeamSignIn(tx, found.id, input.teamId, 'limited', { force: true, pausedUntil: pauseEnd(input.until, ctx.runtime.now().getTime()) });
      await followTeams(tx, found.id);
      return;
    }
    if (kind !== 'claude_cli' && kind !== 'codex_cli') return;
    const changed = await tx.query<{ id: string; workspace_id: string; name: string }>(
      `UPDATE app.bot_runners r
          SET status = $3, status_detail = $4, paused_until = $5::timestamptz, last_checked_at = now(), updated_at = now()
         FROM app.teams t
        WHERE r.name = $1 AND r.kind = $6 AND t.id = $2::uuid AND t.workspace_id = r.workspace_id
          AND (r.status, r.paused_until) IS DISTINCT FROM ($3, $5::timestamptz)
        RETURNING r.id, r.workspace_id, r.name`,
      [input.runner, input.teamId, status, PAUSE_DETAIL[kind][input.reason], until, kind],
    );
    const row = changed.rows[0];
    if (!row) return;
    const at = ctx.runtime.now().toISOString();
    if (kind === 'codex_cli') await ctx.audit.emit(tx, { type: 'codex_pod.runner.paused', workspaceId: row.workspace_id, runnerId: row.id, name: row.name, reason: input.reason, until, at });
    else await ctx.audit.emit(tx, { type: 'claude_pod.runner.paused', workspaceId: row.workspace_id, runnerId: row.id, name: row.name, reason: input.reason, until, at });
  });
}

export function createBotRunnersProvider(ctx: PluginContext, tunnel?: TunnelRegistry): BotRunnersProvider {
  return {
    id: 'bot.runners',
    resolveRunner: (query) => resolveRunner(ctx, query, tunnel),
    checkPlacement: (tx, query) => checkPlacement(tx, query),
    kindOf: (tx, query) => kindOf(tx, query),
    teamRunners: (query) => teamRunners(ctx, query),
    podRunners: (query) => podRunners(ctx, query),
    podNetworkAllow: () => podNetworkAllow(ctx),
    reportPodState: (state) => reportPodState(ctx, state),
    recordUsage: (input) => recordUsage(ctx, input),
    pauseRunner: (input) => pauseRunner(ctx, input),
  };
}
