import type { PluginContext, PluginTx } from '@manythreads/sdk';
import {
  ApprovalsApprovalDecidedEvent,
  CHANNEL_APPROVALS_MAX,
  ChannelApprovalsPathParams,
  ChannelApprovalsResponse,
  DecideApprovalPathParams,
  DecideApprovalRequest,
  DecideApprovalResponse,
  GetApprovalArgsResponse,
  GetApprovalsSummaryResponse,
  APPROVAL_OVERDUE_HOURS,
  ListApprovalsPathParams,
  ListApprovalsQuery,
  ListApprovalsResponse,
  ListThreadApprovalsPathParams,
  ListThreadApprovalsResponse,
  approveApprovalRoute,
  denyApprovalRoute,
  fullArgs,
  getApprovalArgsRoute,
  getApprovalsSummaryRoute,
  listApprovalsRoute,
  listChannelApprovalsRoute,
  listThreadBatchApprovalsRoute,
  ThreadBatchQuery,
  THREAD_BATCH_MAX,
  idList,
  listThreadApprovalsRoute,
} from '@manythreads/shared';
import { conflict, forbidden, json, notFound, requireTeam, route } from '@manythreads/sdk';
import { factsOf, pushChanged } from './notify.ts';
import { APPROVAL_SELECT, OWN_TEXT_TOOLS, blockReasonsOf, toApproval, waitingForOf, type ApprovalRow } from './rows.ts';
import { RESUME_QUEUE } from './resume.ts';

/** The approval of this team, as the caller sees it; 404 for one of another team (or one they cannot see), so an id reveals nothing. */
async function approvalOf(tx: PluginTx, teamId: string, approvalId: string) {
  const row = (await tx.query<ApprovalRow>(`${APPROVAL_SELECT} WHERE a.id = $1::uuid AND a.team_id = $2::uuid`, [approvalId, teamId])).rows[0];
  if (!row) throw notFound('No such approval');
  const reason = (await blockReasonsOf(tx, [row.id])).get(row.id);
  return toApproval(row, reason, reason ? (await waitingForOf(tx, [row.id])).get(row.id) : undefined);
}

/** Rows to the shared shape, with the caller's may-I-decide answer for the whole list computed once. */
async function approvalsOf(tx: PluginTx, rows: readonly ApprovalRow[]) {
  const reasons = await blockReasonsOf(tx, rows.map((r) => r.id));
  // the names of who may decide are read only for the ones the caller may not decide: those are the rows that say who they wait for
  const waiting = await waitingForOf(tx, rows.filter((r) => r.status === 'pending' && reasons.get(r.id)).map((r) => r.id));
  return rows.map((r) => toApproval(r, reasons.get(r.id), waiting.get(r.id)));
}

export function registerRoutes(ctx: PluginContext): void {
  ctx.http.route({
    ...listApprovalsRoute,
    schema: { query: ListApprovalsQuery, response: ListApprovalsResponse },
    handler: route(async (req, tx) => {
      const { slug } = ListApprovalsPathParams.parse(req.params);
      const q = ListApprovalsQuery.parse(req.query);
      const team = await requireTeam(tx, slug);
      // what waits is read oldest first (the one that has waited longest is on top); what was settled, newest first
      const rows = (
        await tx.query<ApprovalRow>(
          q.status === 'pending'
            ? `${APPROVAL_SELECT} WHERE a.team_id = $1::uuid AND a.status = 'pending' ORDER BY a.id ASC LIMIT $2`
            : `${APPROVAL_SELECT} WHERE a.team_id = $1::uuid AND a.status <> 'pending' ORDER BY a.decided_at DESC, a.id DESC LIMIT $2`,
          [team.id, q.limit],
        )
      ).rows;
      const waiting = (await tx.query<{ n: number }>("SELECT count(*)::int AS n FROM app.approvals WHERE team_id = $1::uuid AND status = 'pending'", [team.id])).rows[0]?.n ?? 0;
      return json({ items: await approvalsOf(tx, rows), waiting });
    }),
  });

  ctx.http.route({
    ...getApprovalsSummaryRoute,
    schema: { response: GetApprovalsSummaryResponse },
    handler: route(async (req, tx) => {
      const { slug } = ListApprovalsPathParams.parse(req.params);
      const team = await requireTeam(tx, slug);
      const row = (
        await tx.query<{ waiting: number; mine: number; overdue: number; mine_overdue: number }>(
          `SELECT count(*)::int AS waiting, count(*) FILTER (WHERE r.o_reason IS NULL)::int AS mine,
                  count(*) FILTER (WHERE a.created_at < now() - make_interval(hours => $2::int))::int AS overdue,
                  count(*) FILTER (WHERE r.o_reason IS NULL AND a.created_at < now() - make_interval(hours => $2::int))::int AS mine_overdue
             FROM app.approvals a
             JOIN app.approvals_block_reasons(ARRAY(SELECT p.id FROM app.approvals p WHERE p.team_id = $1::uuid AND p.status = 'pending')) r ON r.o_id = a.id`,
          [team.id, APPROVAL_OVERDUE_HOURS],
        )
      ).rows[0];
      return json({ waiting: row?.waiting ?? 0, mine: row?.mine ?? 0, overdue: row?.overdue ?? 0, mineOverdue: row?.mine_overdue ?? 0 });
    }),
  });

  // GET /api/channels/:channelId/approvals/pending (P29): the questions waiting under the roots of a channel's threads, in one read. The table's policy decides what the caller sees
  // (a guest with a channel grant but no team seat reads none; a private channel's question only its members). Only approvals that came from a thread (the page draws them under
  // that root); the oldest first, at most CHANNEL_APPROVALS_MAX.
  ctx.http.route({
    ...listChannelApprovalsRoute,
    readOnly: true,
    schema: { response: ChannelApprovalsResponse },
    handler: route(async (req, tx) => {
      const { channelId } = ChannelApprovalsPathParams.parse(req.params);
      const rows = (
        await tx.query<ApprovalRow>(
          `${APPROVAL_SELECT} WHERE a.channel_id = $1::uuid AND a.thread_root_id IS NOT NULL AND a.status = 'pending' ORDER BY a.id ASC LIMIT $2`,
          [channelId, CHANNEL_APPROVALS_MAX],
        )
      ).rows;
      return json(ChannelApprovalsResponse.parse({ items: await approvalsOf(tx, rows) }));
    }),
  });

  // GET /api/thread-batch/approvals?roots=a,b (P29): the questions waiting in the threads the Threads view lists, in one read for the page; the table's policy decides what the caller sees.
  ctx.http.route({
    ...listThreadBatchApprovalsRoute,
    readOnly: true,
    schema: { query: ThreadBatchQuery, response: ChannelApprovalsResponse },
    handler: route(async (req, tx) => {
      const roots = idList(ThreadBatchQuery.parse(req.query).roots, THREAD_BATCH_MAX);
      const rows = (
        await tx.query<ApprovalRow>(`${APPROVAL_SELECT} WHERE a.thread_root_id = ANY ($1::uuid[]) AND a.status = 'pending' ORDER BY a.id ASC LIMIT $2`, [roots, CHANNEL_APPROVALS_MAX])
      ).rows;
      return json(ChannelApprovalsResponse.parse({ items: await approvalsOf(tx, rows) }));
    }),
  });

  ctx.http.route({
    ...listThreadApprovalsRoute,
    schema: { response: ListThreadApprovalsResponse },
    handler: route(async (req, tx) => {
      const { rootId } = ListThreadApprovalsPathParams.parse(req.params);
      // RLS limits this to the teams the caller reads; a thread of another team answers an empty list
      const rows = (await tx.query<ApprovalRow>(`${APPROVAL_SELECT} WHERE a.thread_root_id = $1::uuid ORDER BY a.id ASC LIMIT 50`, [rootId])).rows;
      return json({ items: await approvalsOf(tx, rows) });
    }),
  });

  ctx.http.route({
    ...getApprovalArgsRoute,
    rateLimit: { limit: 120, windowMs: 60_000 },
    schema: { response: GetApprovalArgsResponse },
    handler: route(async (req, tx) => {
      const { slug, approvalId } = DecideApprovalPathParams.parse(req.params);
      const team = await requireTeam(tx, slug);
      const shown = await approvalOf(tx, team.id, approvalId); // 404 for one of another team or one the caller cannot see
      // A bot's own ask or command stores no call: its whole text is the stored preview, which anyone who can read the approval may read (the lists carry only its first 300 characters).
      if (OWN_TEXT_TOOLS.has(shown.tool)) {
        const stored = (await tx.query<{ p: Record<string, unknown> }>('SELECT args_preview AS p FROM app.approvals WHERE id = $1::uuid', [approvalId])).rows[0]?.p ?? null;
        return json({ args: stored === null ? null : fullArgs(stored) });
      }
      // Only the people who may decide it (the database answers 42501 to everyone else, the requester included).
      const args = (await tx.query<{ args: Record<string, unknown> | null }>('SELECT app.approvals_full_args($1::uuid) AS args', [approvalId])).rows[0]?.args ?? null;
      return json({ args: args === null ? null : fullArgs(args) });
    }),
  });

  for (const [def, decision] of [[approveApprovalRoute, 'approved'], [denyApprovalRoute, 'denied']] as const) {
    ctx.http.route({
      ...def,
      rateLimit: { limit: 120, windowMs: 60_000 },
      schema: { body: DecideApprovalRequest, response: DecideApprovalResponse },
      handler: route(async (req, tx) => {
        const { slug, approvalId } = DecideApprovalPathParams.parse(req.params);
        const { note } = DecideApprovalRequest.parse(req.body ?? {});
        const team = await requireTeam(tx, slug);
        const before = await approvalOf(tx, team.id, approvalId);
        // The reasons come from the database's own check (the same function the decide door runs), so the answer and the rule cannot differ.
        if (before.blockReason === 'requester') throw forbidden('You asked for this, so someone else has to decide it');
        if (before.blockReason === 'not_approver') throw forbidden('You are not one of the people who can decide this');
        if (before.status !== 'pending') throw conflict('This approval was already decided');
        try {
          await tx.query('SELECT app.approvals_decide($1::uuid, $2, $3)', [approvalId, decision, note]);
        } catch (err) {
          if ((err as { code?: string }).code === '55000') throw conflict('This approval was already decided');
          throw err;
        }
        const facts = await factsOf(tx, approvalId);
        await ctx.audit.emit(
          tx,
          ApprovalsApprovalDecidedEvent.parse({
            type: 'approvals.approval.decided',
            schemaVersion: 1,
            workspaceId: facts.workspace_id,
            teamId: facts.team_id,
            approvalId,
            source: facts.source,
            tool: facts.tool,
            botId: facts.bot_id,
            requesterId: facts.requester_id,
            deciderId: tx.actor.id,
            decision,
          }),
        );
        // An approved tool call is re-run by the approvals plugin's own job; a handed-back one (the DLP hold) is taken back by the plugin that
        // asked, which listens to the event above. The job is queued in this transaction: committed with the decision, or not at all.
        if (decision === 'approved') {
          const kind = (await tx.query<{ resume_kind: string }>('SELECT resume_kind FROM app.approvals WHERE id = $1::uuid', [approvalId])).rows[0]?.resume_kind;
          if (kind === 'tool') await ctx.jobs.enqueue(tx, RESUME_QUEUE, { approvalId }, { dedupeKey: `approvals:${approvalId}` });
        }
        await pushChanged(ctx, tx, approvalId);
        return json({ approval: await approvalOf(tx, team.id, approvalId) });
      }),
    });
  }
}

