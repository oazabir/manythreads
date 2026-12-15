import type { PluginContext, PluginTx } from '@manythreads/sdk';
import {
  DeleteLlmLimitResponse,
  ListLlmLimitsResponse,
  LlmLimitPathParams,
  LlmLimitResponse,
  LlmSettingsResponse,
  LlmSpendQuery,
  LlmSpendResponse,
  SetLlmLimitRequest,
  SetLlmSettingsRequest,
  deleteLlmLimitRoute,
  getLlmSettingsRoute,
  listLlmLimitsRoute,
  listLlmSpendRoute,
  setLlmLimitRoute,
  setLlmSettingsRoute,
} from '@manythreads/shared';
import { invalid, json, notFound, requireWorkspaceAdmin, route } from './http.ts';
import { loadSettings, scopeSpend, spendSummary, windowStart } from './limits.ts';
import {
  LIMIT_COLUMNS,
  toLlmLimit,
  type LlmLimitRow,
} from './rows.ts';

/** The team or bot a limit targets must be this workspace's (RLS hides another's, so this answers a clear 404). */
async function requireTarget(tx: PluginTx, scope: string, teamId: string | null, botId: string | null): Promise<void> {
  if (scope === 'team') {
    if (!teamId) throw invalid('A team limit needs a team.');
    const found = await tx.query('SELECT 1 FROM app.teams WHERE id = $1', [teamId]);
    if (found.rows.length === 0) throw notFound('No such team.');
  }
  if (scope === 'bot' || scope === 'session') {
    if (!botId) throw invalid('A bot or session limit needs a bot.');
    const found = await tx.query('SELECT 1 FROM app.bots WHERE id = $1', [botId]);
    if (found.rows.length === 0) throw notFound('No such bot.');
  }
}

/**
 * Workspace → LLM → Budgets, rate limits, the guard preset and the spend report (SPEC §10.1, PLAN P5-07). Admin-only,
 * like the provider routes: a limit is a workspace-wide policy and the spend report is the admins' observability page.
 */
export function registerLimitRoutes(ctx: PluginContext): void {
  ctx.http.route({
    method: listLlmLimitsRoute.method,
    path: listLlmLimitsRoute.path,
    schema: { response: ListLlmLimitsResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      const res = await tx.query<LlmLimitRow>(`SELECT ${LIMIT_COLUMNS} FROM app.llm_limits ORDER BY scope, created_at`);
      // What each budget has used in its current window, so the page can show "$0.15 of $25.00". A session budget counts one session, so it has no number here.
      const now = ctx.runtime.now();
      const limits = [];
      for (const row of res.rows) {
        const spent =
          row.limit_usd === null || row.scope === 'session'
            ? null
            : await scopeSpend(
                tx,
                tx.actor.workspaceId,
                row.scope as 'workspace' | 'team' | 'bot',
                { teamId: row.team_id, botId: row.bot_id, sessionId: null },
                row.budget_window as 'day' | 'month',
                now,
              );
        limits.push(toLlmLimit(row, spent));
      }
      return json({ limits });
    }),
  });

  ctx.http.route({
    method: setLlmLimitRoute.method,
    path: setLlmLimitRoute.path,
    schema: { body: SetLlmLimitRequest, response: LlmLimitResponse },
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = SetLlmLimitRequest.parse(req.body);
      const teamId = body.scope === 'team' ? (body.teamId ?? null) : null;
      const botId = body.scope === 'bot' || body.scope === 'session' ? (body.botId ?? null) : null;
      await requireTarget(tx, body.scope, teamId, botId);

      // One row per target: read it back, then update or insert (the unique index is on an expression, so no ON CONFLICT).
      const existing = (
        await tx.query<LlmLimitRow>(
          `SELECT ${LIMIT_COLUMNS} FROM app.llm_limits
            WHERE workspace_id = $1 AND scope = $2 AND team_id IS NOT DISTINCT FROM $3 AND bot_id IS NOT DISTINCT FROM $4`,
          [tx.actor.workspaceId, body.scope, teamId, botId],
        )
      ).rows[0];
      const limitUsd = body.limitUsd === undefined ? (existing?.limit_usd ?? null) : body.limitUsd;
      const perMinute =
        body.requestsPerMinute === undefined ? (existing?.requests_per_minute ?? null) : body.requestsPerMinute;
      const window = body.window ?? ((existing?.budget_window as 'day' | 'month' | undefined) ?? 'day');
      if (limitUsd === null && perMinute === null) throw invalid('A limit needs a budget, a rate limit, or both.');

      const saved = existing
        ? await tx.query<LlmLimitRow>(
            `UPDATE app.llm_limits SET budget_window = $2, limit_usd = $3, requests_per_minute = $4, updated_at = now()
              WHERE id = $1 RETURNING ${LIMIT_COLUMNS}`,
            [existing.id, window, limitUsd, perMinute],
          )
        : await tx.query<LlmLimitRow>(
            `INSERT INTO app.llm_limits (workspace_id, scope, team_id, bot_id, budget_window, limit_usd, requests_per_minute)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${LIMIT_COLUMNS}`,
            [tx.actor.workspaceId, body.scope, teamId, botId, window, limitUsd, perMinute],
          );
      return json({ limit: toLlmLimit(saved.rows[0] as LlmLimitRow) }, existing ? 200 : 201);
    }),
  });

  ctx.http.route({
    method: deleteLlmLimitRoute.method,
    path: deleteLlmLimitRoute.path,
    schema: { response: DeleteLlmLimitResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const { limitId } = LlmLimitPathParams.parse(req.params);
      const deleted = await tx.query('DELETE FROM app.llm_limits WHERE id = $1 RETURNING id', [limitId]);
      if (deleted.rows.length === 0) throw notFound('No such limit.');
      return json({ ok: true as const });
    }),
  });

  ctx.http.route({
    method: getLlmSettingsRoute.method,
    path: getLlmSettingsRoute.path,
    schema: { response: LlmSettingsResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json({ settings: await loadSettings(tx, tx.actor.workspaceId) });
    }),
  });

  ctx.http.route({
    method: setLlmSettingsRoute.method,
    path: setLlmSettingsRoute.path,
    schema: { body: SetLlmSettingsRequest, response: LlmSettingsResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = SetLlmSettingsRequest.parse(req.body);
      const before = await loadSettings(tx, tx.actor.workspaceId);
      const settings = {
        preset: body.preset ?? before.preset,
        egressAllowlist: body.egressAllowlist ?? before.egressAllowlist,
        caching: body.caching ?? before.caching,
      };
      const saved = await tx.query<{ preset: string; egress_allowlist: string[]; caching: boolean; updated_at: Date }>(
        `INSERT INTO app.llm_settings AS s (workspace_id, preset, egress_allowlist, caching, updated_at)
         VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (workspace_id) DO UPDATE SET preset = EXCLUDED.preset, egress_allowlist = EXCLUDED.egress_allowlist,
           caching = EXCLUDED.caching, updated_at = now()
         RETURNING preset, egress_allowlist, caching, updated_at`,
        [tx.actor.workspaceId, settings.preset, settings.egressAllowlist, settings.caching],
      );
      const row = saved.rows[0] as { preset: string; egress_allowlist: string[]; caching: boolean; updated_at: Date };
      return json({
        settings: {
          preset: row.preset,
          egressAllowlist: row.egress_allowlist,
          caching: row.caching,
          updatedAt: row.updated_at.toISOString(),
        },
      });
    }),
  });

  ctx.http.route({
    method: listLlmSpendRoute.method,
    path: listLlmSpendRoute.path,
    schema: { query: LlmSpendQuery, response: LlmSpendResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const query = LlmSpendQuery.parse(req.query);
      const now = ctx.runtime.now();
      const since = query.since ? new Date(query.since) : windowStart('month', now);
      // `until` is exclusive in the query, so the current instant is included by stepping one millisecond past it.
      const until = query.until ? new Date(query.until) : new Date(now.getTime() + 1);
      if (since.getTime() > until.getTime()) throw invalid('The range ends before it starts.');
      return json({ summary: await spendSummary(tx, tx.actor.workspaceId, { since, until }) });
    }),
  });
}
