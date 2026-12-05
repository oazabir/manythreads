import {
  conflict,
  createLockout,
  forbidden,
  HttpError,
  json,
  route,
  type HttpRequest,
  type PluginContext,
  type PluginTx,
} from '@manythreads/sdk';
import {
  abuseLimit,
  AgentUpdaterKeyResponse,
  AgentUpdatesResponse,
  ClaimAgentUpdatesRequest,
  ClaimAgentUpdatesResponse,
  claimAgentUpdatesRoute,
  getAgentUpdatesRoute,
  newAgentUpdaterKeyRoute,
  reportAgentUpdateRoute,
  ReportAgentUpdateRequest,
  ReportAgentUpdateResponse,
  RunAgentUpdatesRequest,
  RunAgentUpdatesResponse,
  runAgentUpdatesRoute,
  setAgentUpdatesRoute,
  SetAgentUpdatesRequest,
  UPDATE_AGENT_LABELS,
  type AgentUpdatesState,
  type UpdateAgent,
} from '@manythreads/shared';
import { bearerUpdaterKey, hashKey, newUpdaterKey } from './keys.ts';
import { RUN_COLUMNS, SETTING_COLUMNS, toSetting, toState, UPDATER_COLUMNS, type RunRow, type SettingRow, type UpdaterRow } from './rows.ts';

// Settings → Agent updates: read and change when each agent program is updated, ask for a run now, make the updater's key. Workspace owners and admins only (the tables'
// policies say the same). The updater's two calls carry its key and nothing else. A change is an audited event.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const FIFTEEN_MINUTES = 15 * 60_000;

async function requireWorkspaceAdmin(tx: PluginTx): Promise<void> {
  const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
  if (role !== 'owner' && role !== 'admin') throw forbidden('Only workspace admins can manage agent updates.');
}

export async function loadState(ctx: PluginContext, tx: PluginTx, workspaceId: string): Promise<AgentUpdatesState> {
  const settings = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.agent_update_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows;
  const runs = (await tx.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM app.agent_update_runs WHERE workspace_id = $1::uuid ORDER BY queued_at DESC, id LIMIT 30`, [workspaceId])).rows;
  const updater = (await tx.query<UpdaterRow>(`SELECT ${UPDATER_COLUMNS} FROM app.agent_updater WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];
  return toState(settings, runs, updater, ctx.runtime.now());
}

const dayList = (days: readonly number[]): string => [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(', ');

export function registerRoutes(ctx: PluginContext): void {
  const now = (): Date => ctx.runtime.now();

  ctx.http.route({
    method: getAgentUpdatesRoute.method,
    path: getAgentUpdatesRoute.path,
    schema: { response: AgentUpdatesResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json({ state: await loadState(ctx, tx, tx.actor.workspaceId) });
    }),
  });

  ctx.http.route({
    method: setAgentUpdatesRoute.method,
    path: setAgentUpdatesRoute.path,
    rateLimit: abuseLimit(setAgentUpdatesRoute.method, setAgentUpdatesRoute.path),
    schema: { body: SetAgentUpdatesRequest, response: AgentUpdatesResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = SetAgentUpdatesRequest.parse(req.body);
      if (new Set(body.agents.map((a) => a.agent)).size !== body.agents.length) throw new HttpError(400, 'validation_failed', 'Each agent can be changed once per request.');
      const workspaceId = tx.actor.workspaceId;
      const current = (await tx.query<SettingRow>(`SELECT ${SETTING_COLUMNS} FROM app.agent_update_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows;
      const changes: Array<{ setting: string; from: string; to: string }> = [];
      const at = now();
      for (const change of body.agents) {
        const before = toSetting(change.agent, current.find((r) => r.agent === change.agent), at);
        const weekdays = change.weekdays ? [...change.weekdays].sort((a, b) => a - b) : before.weekdays;
        const next = { enabled: change.enabled ?? before.enabled, weekdays, hour: change.hour ?? before.hour };
        const name = UPDATE_AGENT_LABELS[change.agent];
        const onOff = (v: boolean): string => (v ? 'on' : 'off');
        const mine: Array<{ setting: string; from: string; to: string }> = [];
        if (next.enabled !== before.enabled) mine.push({ setting: `${name} update`, from: onOff(before.enabled), to: onOff(next.enabled) });
        if (dayList(next.weekdays) !== dayList(before.weekdays)) mine.push({ setting: `${name} days`, from: dayList(before.weekdays).slice(0, 40), to: dayList(next.weekdays).slice(0, 40) });
        if (next.hour !== before.hour) mine.push({ setting: `${name} hour (UTC)`, from: String(before.hour), to: String(next.hour) });
        // Saying what is already so writes nothing and leaves no audit line.
        if (mine.length === 0) continue;
        await tx.query(
          `INSERT INTO app.agent_update_settings (workspace_id, agent, enabled, weekdays, hour, baseline_at, updated_by, updated_at)
           VALUES ($1::uuid, $2, $3, $4::smallint[], $5, $6, $7::uuid, $6)
           ON CONFLICT (workspace_id, agent) DO UPDATE SET enabled = EXCLUDED.enabled, weekdays = EXCLUDED.weekdays, hour = EXCLUDED.hour,
             baseline_at = EXCLUDED.baseline_at, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
          [workspaceId, change.agent, next.enabled, next.weekdays, next.hour, at, tx.actor.id],
        );
        changes.push(...mine);
      }
      if (changes.length > 0) {
        await ctx.audit.emit(tx, { type: 'agent_updates.settings.changed', workspaceId, changedBy: tx.actor.id, changes: changes.slice(0, 16), changedAt: at.toISOString() });
      }
      return json({ state: await loadState(ctx, tx, workspaceId) });
    }),
  });

  ctx.http.route({
    method: runAgentUpdatesRoute.method,
    path: runAgentUpdatesRoute.path,
    rateLimit: abuseLimit(runAgentUpdatesRoute.method, runAgentUpdatesRoute.path),
    schema: { body: RunAgentUpdatesRequest, response: RunAgentUpdatesResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = RunAgentUpdatesRequest.parse(req.body);
      const agents = [...new Set(body.agents)];
      const open = (
        await tx.query<{ agent: UpdateAgent }>(`SELECT agent FROM app.agent_update_runs WHERE workspace_id = $1::uuid AND state <> 'done' AND agent = ANY($2::text[])`, [tx.actor.workspaceId, agents])
      ).rows;
      if (open.length > 0) throw conflict(`${open.map((r) => UPDATE_AGENT_LABELS[r.agent]).join(' and ')} already has an update waiting or running.`);
      for (const agent of agents) {
        await tx.query(
          `INSERT INTO app.agent_update_runs (workspace_id, agent, trigger, check_only, requested_by) VALUES ($1::uuid, $2, 'manual', $3, $4::uuid)`,
          [tx.actor.workspaceId, agent, body.checkOnly, tx.actor.id],
        );
      }
      return json({ queued: true as const }, 202);
    }),
  });

  ctx.http.route({
    method: newAgentUpdaterKeyRoute.method,
    path: newAgentUpdaterKeyRoute.path,
    rateLimit: abuseLimit(newAgentUpdaterKeyRoute.method, newAgentUpdaterKeyRoute.path),
    schema: { response: AgentUpdaterKeyResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      const key = newUpdaterKey();
      const had = (await tx.query('SELECT 1 FROM app.agent_updater WHERE workspace_id = $1::uuid', [tx.actor.workspaceId])).rows.length > 0;
      if (had) await tx.query('UPDATE app.agent_updater SET key_hash = $2, key_created_at = $3 WHERE workspace_id = $1::uuid', [tx.actor.workspaceId, hashKey(key), now()]);
      else await tx.query('INSERT INTO app.agent_updater (workspace_id, key_hash, key_created_at) VALUES ($1::uuid, $2, $3)', [tx.actor.workspaceId, hashKey(key), now()]);
      await ctx.audit.emit(tx, {
        type: 'agent_updates.settings.changed',
        workspaceId: tx.actor.workspaceId,
        changedBy: tx.actor.id,
        changes: [{ setting: 'Updater key', from: had ? 'set' : 'none', to: 'new key made' }],
        changedAt: now().toISOString(),
      });
      return json({ key });
    }),
  });

  // --- The updater's calls (no signed-in person; the key is the credential) ------------------------------------------------------------------------------

  // Refused keys per client address: ten in fifteen minutes lock the address for fifteen minutes (docs/deploy/rate-limits.md).
  const keyLock = createLockout({ now, max: 10, windowMs: FIFTEEN_MINUTES, lockMs: FIFTEEN_MINUTES });
  async function workspaceOfKey(req: HttpRequest): Promise<string> {
    const check = keyLock.check(req.ip);
    if (check.locked) throw new HttpError(429, 'rate_limited', 'Too many refused keys. Wait and try again.', { 'retry-after': String(Math.max(1, Math.ceil(check.retryAfterMs / 1000))) });
    const key = bearerUpdaterKey(req.headers['authorization']);
    const row = key === null ? undefined : await ctx.db.system(async (tx) => (await tx.query<{ workspace_id: string }>('SELECT workspace_id FROM app.agent_updater WHERE key_hash = $1', [hashKey(key)])).rows[0]);
    if (!row) {
      keyLock.fail(req.ip);
      throw new HttpError(401, 'unauthenticated', 'That key is not accepted.');
    }
    return row.workspace_id;
  }

  ctx.http.route({
    method: claimAgentUpdatesRoute.method,
    path: claimAgentUpdatesRoute.path,
    public: true,
    rateLimit: abuseLimit(claimAgentUpdatesRoute.method, claimAgentUpdatesRoute.path),
    rateLimitBy: 'address',
    schema: { body: ClaimAgentUpdatesRequest, response: ClaimAgentUpdatesResponse },
    handler: async (req) => {
      const workspaceId = await workspaceOfKey(req);
      const body = ClaimAgentUpdatesRequest.parse(req.body);
      const at = now();
      const runs = await ctx.db.system(async (tx) => {
        await tx.query('UPDATE app.agent_updater SET last_seen_at = $2, seen_versions = $3::jsonb WHERE workspace_id = $1::uuid', [workspaceId, at, JSON.stringify(body.versions)]);
        // A run is handed out once: it is running from now on.
        return (
          await tx.query<{ id: string; agent: UpdateAgent; check_only: boolean }>(
            `UPDATE app.agent_update_runs SET state = 'running', started_at = $2
              WHERE workspace_id = $1::uuid AND state = 'queued' RETURNING id, agent, check_only`,
            [workspaceId, at],
          )
        ).rows;
      });
      return json(ClaimAgentUpdatesResponse.parse({ runs: runs.map((r) => ({ runId: r.id, agent: r.agent, checkOnly: r.check_only })) }));
    },
  });

  ctx.http.route({
    method: reportAgentUpdateRoute.method,
    path: reportAgentUpdateRoute.path,
    public: true,
    rateLimit: abuseLimit(reportAgentUpdateRoute.method, reportAgentUpdateRoute.path),
    rateLimitBy: 'address',
    schema: { body: ReportAgentUpdateRequest, response: ReportAgentUpdateResponse },
    handler: async (req) => {
      const workspaceId = await workspaceOfKey(req);
      const body = ReportAgentUpdateRequest.parse(req.body);
      const at = now();
      await ctx.db.system(async (tx) => {
        const run = (
          await tx.query<RunRow>(`SELECT ${RUN_COLUMNS} FROM app.agent_update_runs WHERE id = $1::uuid AND workspace_id = $2::uuid FOR UPDATE`, [body.runId, workspaceId])
        ).rows[0];
        if (!run) throw new HttpError(404, 'not_found', 'No such run.');
        if (body.versions) await tx.query('UPDATE app.agent_updater SET seen_versions = $2::jsonb WHERE workspace_id = $1::uuid', [workspaceId, JSON.stringify(body.versions)]);
        if (body.newest !== undefined && body.newest !== null) {
          await tx.query(`UPDATE app.agent_updater SET newest = jsonb_set(newest, ARRAY[$2::text], $3::jsonb) WHERE workspace_id = $1::uuid`, [
            workspaceId,
            run.agent,
            JSON.stringify({ version: body.newest, at: at.toISOString() }),
          ]);
        }
        // a run that is already finished stays as it is: a repeated report changes nothing
        if (run.state === 'done') return;
        if (body.state === 'running') {
          await tx.query('UPDATE app.agent_update_runs SET state = $2, started_at = coalesce(started_at, $3), message = coalesce($4, message) WHERE id = $1::uuid', [run.id, 'running', at, body.message ?? null]);
          return;
        }
        const from = body.fromVersion ?? run.from_version;
        const to = body.toVersion ?? run.to_version;
        await tx.query(
          `UPDATE app.agent_update_runs SET state = 'done', result = $2, from_version = $3, to_version = $4, message = $5, started_at = coalesce(started_at, $6), finished_at = $6 WHERE id = $1::uuid`,
          [run.id, body.result, from, to, body.message ?? null, at],
        );
        await ctx.audit.emit(tx, {
          type: 'agent_updates.run.finished',
          workspaceId,
          runId: run.id,
          agent: run.agent,
          trigger: run.trigger,
          checkOnly: run.check_only,
          result: body.result!,
          fromVersion: from,
          toVersion: to,
          finishedAt: at.toISOString(),
        });
      });
      return json({ ok: true as const });
    },
  });
}
