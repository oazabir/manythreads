import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { createLockout, guardRedemption, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  AcceptInvitationRequest,
  AcceptInvitationResponse,
  CreateInvitationRequest,
  CreateInvitationResponse,
  CreateTeamInvitationResponse,
  GetInvitationResponse,
  ListPendingInvitationsResponse,
  RevokeInvitationResponse,
  InviteTeamMemberRequest,
  ListTeamInvitationsResponse,
  TOKEN_FAILURE_LOCK,
  abuseLimit,
  addressKey,
  acceptInvitationRoute,
  createInvitationRoute,
  createTeamInvitationRoute,
  getInvitationRoute,
  listPendingInvitationsRoute,
  listTeamInvitationsRoute,
  resendInvitationRoute,
  revokeInvitationRoute,
} from '@manythreads/shared';
import { conflict, forbidden, gone, HttpError as TeamsHttpError, json, notFound, route, SlugParam, TokenParam } from './http.ts';
import { rosterRows } from './routes-roster.ts';
import { INVITATION_COLUMNS, toInvitation, type InvitationRow } from './rows.ts';
import {
  callerPersonId,
  isWorkspaceAdmin,
  requireActive,
  requireManage,
  requireTeam,
  type Deps,
} from './teams.ts';

/** A fresh token (shown once) and the sha256 that is stored. */
const newToken = (): { token: string; hash: Buffer } => {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
};
const hashToken = (token: string): Buffer => createHash('sha256').update(token).digest();

const InvitationParam = z.object({ id: z.uuid() });

interface PendingRow extends Record<string, unknown> {
  id: string;
  email: string;
  role: string;
  team_slug: string | null;
  team_name: string | null;
  invited_by_name: string | null;
  created_at: Date;
  expires_at: Date;
}

interface InsertInvitation {
  teamId: string | null;
  email: string;
  role: 'admin' | 'member' | 'guest';
  grant: Record<string, unknown>;
}

async function insertInvitation(tx: PluginTx, input: InsertInvitation): Promise<{ row: InvitationRow; token: string }> {
  const { token, hash } = newToken();
  const invitedBy = await callerPersonId(tx);
  const res = await tx.query<InvitationRow>(
    `INSERT INTO app.invitations (workspace_id, team_id, email, role, grant_spec, token_hash, invited_by)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7) RETURNING ${INVITATION_COLUMNS}`,
    [tx.actor.workspaceId, input.teamId, input.email, input.role, JSON.stringify(input.grant), hash, invitedBy],
  );
  const row = res.rows[0];
  if (!row) throw new Error('invitation insert returned no row');
  return { row, token };
}

/** The invitation mail. Best effort: a mail failure never fails the invitation (the creator still has the token). */
async function sendInviteMail(ctx: PluginContext, tx: PluginTx, input: { email: string; token: string; teamName: string | null }): Promise<void> {
  try {
    const who = await tx.query<{ inviter: string | null; workspace: string | null }>(
      `SELECT (SELECT p.display_name FROM app.people p WHERE p.id = app.person_id()) AS inviter,
              (SELECT w.name FROM app.workspaces w WHERE w.id = app.workspace_id()) AS workspace`,
    );
    await ctx.mail.send({
      template: 'invite',
      to: input.email,
      inviterName: who.rows[0]?.inviter ?? 'Someone',
      workspaceName: who.rows[0]?.workspace ?? 'your workspace',
      teamName: input.teamName,
      url: `${ctx.runtime.publicUrl}/invite/${input.token}`,
    });
  } catch {
    // Delivery is retried by the person re-inviting; nothing to roll back.
  }
}

export function registerInvitationRoutes(ctx: PluginContext, { emit }: Deps): void {
  // Public from the invitation routes on: the token is the credential. A token the server refuses (unknown, expired, used) counts against the
  // client address; ten in 15 minutes lock the address for 15 minutes (429 with `retry-after`). In memory, per replica.
  const refusals = createLockout({ now: ctx.runtime.now, ...TOKEN_FAILURE_LOCK });
  const redeem = <T extends { status?: number }>(req: { ip: string }, fn: () => Promise<T>): Promise<T> =>
    guardRedemption(refusals, `invitation\n${addressKey(req.ip)}`, 'attempts with an invitation link', fn, ({ result, error }) =>
      error instanceof TeamsHttpError ? error.statusCode === 404 : result?.status === 410,
    );

  ctx.http.route({
    ...createTeamInvitationRoute,
    rateLimit: abuseLimit(createTeamInvitationRoute.method, createTeamInvitationRoute.path),
    schema: { body: InviteTeamMemberRequest, response: CreateTeamInvitationResponse },
    handler: route(async (req, tx) => {
      const { slug } = SlugParam.parse(req.params);
      const body = InviteTeamMemberRequest.parse(req.body);
      const team = await requireTeam(tx, slug);
      await requireManage(tx, team);
      requireActive(team);
      if ((await rosterRows(tx, team.id)).some((m) => m.email.toLowerCase() === body.email)) {
        throw conflict(`${body.email} is already on this team`);
      }
      const { row, token } = await insertInvitation(tx, {
        teamId: team.id,
        email: body.email,
        role: 'member',
        grant: { teamRole: body.teamRole },
      });
      await emit(tx, {
        type: 'workspace.invitation.created',
        teamId: team.id,
        invitationId: row.id,
        email: row.email,
        role: 'member',
        teamRole: body.teamRole,
      });
      await sendInviteMail(ctx, tx, { email: row.email, token, teamName: team.name });
      return json(CreateTeamInvitationResponse.parse({ invitation: toInvitation(row), token }), 201);
    }),
  });

  ctx.http.route({
    ...listTeamInvitationsRoute,
    schema: { response: ListTeamInvitationsResponse },
    handler: route(async (req, tx) => {
      const team = await requireTeam(tx, SlugParam.parse(req.params).slug);
      await requireManage(tx, team);
      const res = await tx.query<InvitationRow>(
        `SELECT ${INVITATION_COLUMNS} FROM app.invitations
         WHERE team_id = $1 AND accepted_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id`,
        [team.id],
      );
      return json(ListTeamInvitationsResponse.parse({ invitations: res.rows.map(toInvitation) }));
    }),
  });

  // Workspace-level invitations (admins): another admin, a member without a team, or a guest with pending channel grants.
  ctx.http.route({
    ...createInvitationRoute,
    rateLimit: abuseLimit(createInvitationRoute.method, createInvitationRoute.path),
    schema: { body: CreateInvitationRequest, response: CreateInvitationResponse },
    handler: route(async (req, tx) => {
      const body = CreateInvitationRequest.parse(req.body);
      if (!(await isWorkspaceAdmin(tx))) throw forbidden('Only a workspace admin can invite to the workspace');
      let grant: Record<string, unknown> = {};
      if (body.role === 'guest') {
        const channels = body.channels ?? [];
        const slugs = [...new Set(channels.map((c) => c.teamSlug))];
        const teams = await tx.query<{ id: string; slug: string }>('SELECT id, slug FROM app.teams WHERE slug = ANY($1::text[])', [slugs]);
        const byId = new Map(teams.rows.map((t) => [t.slug, t.id]));
        const missing = slugs.find((s) => !byId.has(s));
        if (missing) throw notFound(`No team "${missing}"`);
        // Recorded now, applied when the invitation is accepted (a channel that does not exist by then is skipped).
        grant = {
          channels: channels.map((c) => ({
            teamId: byId.get(c.teamSlug),
            teamSlug: c.teamSlug,
            channel: c.channel,
            ...(c.permission ? { permission: c.permission } : {}),
          })),
        };
      }
      const { row, token } = await insertInvitation(tx, { teamId: null, email: body.email, role: body.role, grant });
      await emit(tx, {
        type: 'workspace.invitation.created',
        teamId: null,
        invitationId: row.id,
        email: row.email,
        role: body.role,
        teamRole: null,
      });
      await sendInviteMail(ctx, tx, { email: row.email, token, teamName: null });
      return json(CreateInvitationResponse.parse({ invitation: toInvitation(row), token }), 201);
    }),
  });

  // Open invitations for the Members page (admins). Read-only; the link is never part of the answer.
  ctx.http.route({
    ...listPendingInvitationsRoute,
    readOnly: true,
    schema: { response: ListPendingInvitationsResponse },
    handler: route(async (_req, tx) => {
      if (!(await isWorkspaceAdmin(tx))) throw notFound('Not found');
      const res = await tx.query<PendingRow>(
        `SELECT i.id, i.email, i.role, t.slug AS team_slug, t.name AS team_name, p.display_name AS invited_by_name, i.created_at, i.expires_at
           FROM app.invitations i
           LEFT JOIN app.teams t ON t.id = i.team_id
           LEFT JOIN app.people p ON p.id = i.invited_by
          WHERE i.accepted_at IS NULL AND i.expires_at > now()
          ORDER BY i.created_at DESC, i.id`,
      );
      return json(
        ListPendingInvitationsResponse.parse({
          invitations: res.rows.map((r) => ({
            id: r.id,
            email: r.email,
            role: r.role,
            teamSlug: r.team_slug,
            teamName: r.team_name,
            invitedByName: r.invited_by_name,
            createdAt: r.created_at.toISOString(),
            expiresAt: r.expires_at.toISOString(),
          })),
        }),
      );
    }),
  });

  ctx.http.route({
    ...revokeInvitationRoute,
    schema: { response: RevokeInvitationResponse },
    handler: route(async (req, tx) => {
      if (!(await isWorkspaceAdmin(tx))) throw notFound('Not found');
      const { id } = InvitationParam.parse(req.params);
      const res = await tx.query<InvitationRow>(
        `DELETE FROM app.invitations WHERE id = $1 AND accepted_at IS NULL RETURNING ${INVITATION_COLUMNS}`,
        [id],
      );
      const row = res.rows[0];
      if (!row) throw notFound('This invitation is no longer open');
      await emit(tx, { type: 'workspace.invitation.revoked', teamId: row.team_id, invitationId: row.id, email: row.email, role: toInvitation(row).role, reason: 'revoked' });
      return json(RevokeInvitationResponse.parse({ revoked: true }));
    }),
  });

  ctx.http.route({
    ...resendInvitationRoute,
    rateLimit: abuseLimit(resendInvitationRoute.method, resendInvitationRoute.path),
    schema: { response: CreateInvitationResponse },
    handler: route(async (req, tx) => {
      if (!(await isWorkspaceAdmin(tx))) throw notFound('Not found');
      const { id } = InvitationParam.parse(req.params);
      const old = await tx.query<InvitationRow>(
        `DELETE FROM app.invitations WHERE id = $1 AND accepted_at IS NULL RETURNING ${INVITATION_COLUMNS}`,
        [id],
      );
      const prev = old.rows[0];
      if (!prev) throw notFound('This invitation is no longer open');
      const before = toInvitation(prev);
      const grant = typeof prev.grant_spec === 'object' && prev.grant_spec !== null ? (prev.grant_spec as Record<string, unknown>) : {};
      const { row, token } = await insertInvitation(tx, { teamId: prev.team_id, email: prev.email, role: before.role as InsertInvitation['role'], grant });
      await emit(tx, { type: 'workspace.invitation.revoked', teamId: prev.team_id, invitationId: prev.id, email: prev.email, role: before.role, reason: 'resent' });
      const teamRole = typeof grant['teamRole'] === 'string' ? grant['teamRole'] : null;
      await emit(tx, { type: 'workspace.invitation.created', teamId: row.team_id, invitationId: row.id, email: row.email, role: before.role, teamRole: teamRole as 'lead' | 'member' | null });
      const team = row.team_id ? (await tx.query<{ name: string }>('SELECT name FROM app.teams WHERE id = $1', [row.team_id])).rows[0] : undefined;
      await sendInviteMail(ctx, tx, { email: row.email, token, teamName: team?.name ?? null });
      return json(CreateInvitationResponse.parse({ invitation: toInvitation(row), token }), 201);
    }),
  });

  ctx.http.route({
    ...getInvitationRoute,
    public: true,
    rateLimit: abuseLimit(getInvitationRoute.method, getInvitationRoute.path),
    rateLimitBy: 'address',
    schema: { response: GetInvitationResponse },
    handler: route((req, tx) => redeem(req, async () => {
      const { token } = TokenParam.parse(req.params);
      const res = await tx.query<{ info: { outcome: string } & Record<string, unknown> }>(
        'SELECT app.teams_invitation_info($1) AS info',
        [hashToken(token)],
      );
      const info = res.rows[0]?.info;
      if (!info || info.outcome === 'not_found') throw notFound('This invitation link is not valid');
      if (info.outcome === 'gone') return gone('This invitation has expired or was already used');
      return json(GetInvitationResponse.parse(info));
    })),
  });

  ctx.http.route({
    ...acceptInvitationRoute,
    public: true,
    rateLimit: abuseLimit(acceptInvitationRoute.method, acceptInvitationRoute.path),
    rateLimitBy: 'address',
    schema: { body: AcceptInvitationRequest, response: AcceptInvitationResponse },
    handler: route((req, tx) => redeem(req, async () => {
      const { token } = TokenParam.parse(req.params);
      const body = AcceptInvitationRequest.parse(req.body ?? {});
      const res = await tx.query<{ result: { outcome: string } & Record<string, unknown> }>(
        'SELECT app.teams_invitation_accept($1, $2) AS result',
        [hashToken(token), body.name ?? null],
      );
      const result = res.rows[0]?.result;
      if (!result || result.outcome === 'not_found') throw notFound('This invitation link is not valid');
      if (result.outcome === 'gone') return gone('This invitation has expired or was already used');
      if (result.outcome === 'forbidden') throw forbidden('This account is suspended');
      if (result.outcome === 'needs_admin') throw forbidden('A workspace admin has to invite this person');
      return json(AcceptInvitationResponse.parse(result));
    })),
  });
}
