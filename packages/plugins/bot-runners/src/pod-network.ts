import { invalid, json, route, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  BotRunnerPathParams,
  DEFAULT_POD_NETWORK,
  GetPodNetworkResponse,
  POD_NETWORK_GROUPS,
  PutPodNetworkRequest,
  PutPodNetworkResponse,
  SetRunnerNetworkRequest,
  SetRunnerNetworkResponse,
  cleanPodNetwork,
  effectivePodNetwork,
  getPodNetworkRoute,
  hasPodNetworkChoice,
  podNetworkAllowList,
  podNetworkHostProblem,
  podNetworkProblem,
  putPodNetworkRoute,
  setRunnerNetworkRoute,
  type PodNetworkRunner,
  type PodNetworkSetting,
  type RunnerNetworkChoice,
} from '@manythreads/shared';
import { loadRunner, requireWorkspaceAdmin } from './common.ts';

// What an agent pod may reach on the internet (PLAN P47-10, docs/plugins/claude-pods.md "Pod network"). Three admin routes:
//   GET /api/admin/pod-network               the workspace choice, the predefined groups, and each pod runner's own choice
//   PUT /api/admin/pod-network               open or closed, the groups switched on, the admin's own hosts
//   PUT /api/admin/bot-runners/:id/network   one pod runner: inherit, open or closed
// The controller of the pods (claude-pods) reads the result through the `bot.runners` provider (`podRunners` carries each runner's effective mode, `podNetworkAllow` the list).

const READ_LIMIT = { limit: 120, windowMs: 60_000 };
const WRITE_LIMIT = { limit: 60, windowMs: 60_000 };

type SettingRow = { default_network: 'open' | 'closed'; groups: string[]; hosts: string[] };

/** The stored setting (or the default when an admin never saved one), cleaned so that nothing a route would refuse reaches the pods. */
export function settingOf(row: SettingRow | undefined): PodNetworkSetting {
  if (!row) return DEFAULT_POD_NETWORK;
  const groups = row.groups.filter((g) => POD_NETWORK_GROUPS.some((x) => x.id === g && x.locked !== true));
  const hosts = row.hosts.filter((h) => podNetworkHostProblem(h) === null);
  return cleanPodNetwork({ default: row.default_network, groups, hosts });
}

async function readSetting(tx: PluginTx, workspaceId: string): Promise<PodNetworkSetting> {
  const row = (await tx.query<SettingRow>('SELECT default_network, groups, hosts FROM app.pod_network_settings WHERE workspace_id = $1::uuid', [workspaceId])).rows[0];
  return settingOf(row);
}

/** The words for a closed runner when the admin has switched nothing on: it can reach the platform and its own agent service, and nothing else. */
export const CLOSED_NOTHING_ALLOWED =
  'Closed, and no site is allowed yet: this pod can reach only this platform and its own agent service. Tick a group or add a host in Pod network to let it reach more.';

async function present(ctx: PluginContext, tx: PluginTx): Promise<GetPodNetworkResponse> {
  const workspaceId = tx.actor.workspaceId;
  const setting = await readSetting(tx, workspaceId);
  const rows = (
    await tx.query<{ id: string; name: string; label: string; kind: string; network: RunnerNetworkChoice }>(
      "SELECT id, name, label, kind, network FROM app.bot_runners WHERE workspace_id = $1::uuid AND kind IN ('claude_cli', 'codex_cli') ORDER BY label, name",
      [workspaceId],
    )
  ).rows;
  const nothing = podNetworkAllowList(setting).length === 0;
  const runners = rows.map((r) => {
    const effective = effectivePodNetwork(r.network, setting.default);
    return { id: r.id, name: r.name, label: r.label, kind: r.kind, network: r.network, effective, note: effective === 'closed' && nothing ? CLOSED_NOTHING_ALLOWED : null } as PodNetworkRunner;
  });
  return GetPodNetworkResponse.parse({
    setting,
    groups: POD_NETWORK_GROUPS.map((g) => ({ id: g.id, label: g.label, hint: g.hint, hosts: [...g.hosts], locked: g.locked === true })),
    runners,
    // the pods (and so the proxy) exist only where the chart turns them on
    enforced: ctx.providers.get('claude.pods') !== undefined,
  });
}

/**
 * The hosts a closed pod may reach, for every workspace that has a closed runner (the proxy is one per install, so its list is the union). Runs as the system actor and re-checks every
 * stored host, so a row written by hand cannot put a name the routes would refuse on the list.
 */
export async function podNetworkAllow(ctx: PluginContext): Promise<string[]> {
  return ctx.db.system(async (tx) => {
    const rows = (await tx.query<SettingRow & { workspace_id: string }>('SELECT workspace_id, default_network, groups, hosts FROM app.pod_network_settings')).rows;
    const byWorkspace = new Map(rows.map((r) => [r.workspace_id, settingOf(r)]));
    const runners = (await tx.query<{ workspace_id: string; network: RunnerNetworkChoice }>("SELECT workspace_id, network FROM app.bot_runners WHERE kind IN ('claude_cli', 'codex_cli') AND enabled")).rows;
    const out = new Set<string>();
    for (const r of runners) {
      const s = byWorkspace.get(r.workspace_id) ?? DEFAULT_POD_NETWORK;
      if (effectivePodNetwork(r.network, s.default) === 'closed') for (const h of podNetworkAllowList(s)) out.add(h);
    }
    return [...out].sort();
  });
}

export function registerPodNetworkRoutes(ctx: PluginContext): void {
  ctx.http.route({
    method: getPodNetworkRoute.method,
    path: getPodNetworkRoute.path,
    rateLimit: READ_LIMIT,
    schema: { response: GetPodNetworkResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json(await present(ctx, tx));
    }),
  });

  ctx.http.route({
    method: putPodNetworkRoute.method,
    path: putPodNetworkRoute.path,
    rateLimit: WRITE_LIMIT,
    schema: { body: PutPodNetworkRequest, response: PutPodNetworkResponse },
    handler: route(async (req, tx) => {
      const asked = PutPodNetworkRequest.parse(req.body);
      await requireWorkspaceAdmin(tx);
      const problem = podNetworkProblem(asked);
      if (problem !== null) throw invalid(problem);
      const body = cleanPodNetwork(asked);
      const before = await readSetting(tx, tx.actor.workspaceId);
      await tx.query(
        `INSERT INTO app.pod_network_settings (workspace_id, default_network, groups, hosts, updated_by) VALUES (app.workspace_id(), $1, $2::text[], $3::text[], app.actor())
         ON CONFLICT (workspace_id) DO UPDATE SET default_network = EXCLUDED.default_network, groups = EXCLUDED.groups, hosts = EXCLUDED.hosts, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [body.default, body.groups, body.hosts],
      );
      const changed = before.default !== body.default || before.groups.join() !== body.groups.join() || before.hosts.join() !== body.hosts.join();
      if (changed) {
        await ctx.audit.emit(tx, {
          type: 'bot_runner.pod_network.changed',
          workspaceId: tx.actor.workspaceId,
          runnerId: null,
          mode: body.default,
          groupCount: body.groups.length,
          hostCount: body.hosts.length,
          actorId: tx.actor.id,
          at: ctx.runtime.now().toISOString(),
        });
      }
      return json(await present(ctx, tx));
    }),
  });

  ctx.http.route({
    method: setRunnerNetworkRoute.method,
    path: setRunnerNetworkRoute.path,
    rateLimit: WRITE_LIMIT,
    schema: { body: SetRunnerNetworkRequest, response: SetRunnerNetworkResponse },
    handler: route(async (req, tx) => {
      const { id } = BotRunnerPathParams.parse(req.params);
      const body = SetRunnerNetworkRequest.parse(req.body);
      await requireWorkspaceAdmin(tx);
      const current = await loadRunner(tx, id, true);
      if (!hasPodNetworkChoice(current)) throw invalid('A network choice belongs to a Claude Code or Codex runner only.');
      const before = (await tx.query<{ network: RunnerNetworkChoice }>('SELECT network FROM app.bot_runners WHERE id = $1::uuid', [id])).rows[0]?.network;
      if (before !== body.network) {
        await tx.query('UPDATE app.bot_runners SET network = $2, updated_at = now() WHERE id = $1::uuid', [id, body.network]);
        const setting = await readSetting(tx, current.workspace_id);
        await ctx.audit.emit(tx, {
          type: 'bot_runner.pod_network.changed',
          workspaceId: current.workspace_id,
          runnerId: id,
          mode: effectivePodNetwork(body.network, setting.default),
          groupCount: setting.groups.length,
          hostCount: setting.hosts.length,
          actorId: tx.actor.id,
          at: ctx.runtime.now().toISOString(),
        });
      }
      return json(await present(ctx, tx));
    }),
  });
}
