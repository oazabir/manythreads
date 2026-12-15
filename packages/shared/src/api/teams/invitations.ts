import { z } from 'zod';
import { Invitation, InvitationRole } from '../../entities/auth.ts';
import { TeamRole } from '../../entities/team.ts';
import { WorkspaceRole } from '../../entities/workspace.ts';
import { IsoDateTime } from '../../common/time.ts';
import { InvitationId, PersonId, TeamId, WorkspaceId } from '../../ids.ts';
import { GuestChannelGrant } from './common.ts';

const InviteeEmail = z.string().trim().toLowerCase().pipe(z.email());

/** Invite a person to a team (workspace role `member`). The token is shown once; only its hash is stored. */
export const InviteTeamMemberRequest = z.strictObject({ email: InviteeEmail, teamRole: TeamRole.default('member') });
export type InviteTeamMemberRequest = z.infer<typeof InviteTeamMemberRequest>;
export const CreateTeamInvitationResponse = z.object({ invitation: Invitation, token: z.string().min(20) });
export type CreateTeamInvitationResponse = z.infer<typeof CreateTeamInvitationResponse>;
export const createTeamInvitationRoute = { method: 'POST', path: '/api/teams/:slug/invitations' } as const;

export const ListTeamInvitationsResponse = z.object({ invitations: z.array(Invitation) });
export type ListTeamInvitationsResponse = z.infer<typeof ListTeamInvitationsResponse>;
export const listTeamInvitationsRoute = { method: 'GET', path: '/api/teams/:slug/invitations' } as const;

/**
 * A workspace-level invitation (admins only): `admin`, `member`, or a `guest` with the channels they will read.
 * A guest invitation carries no team; its channel grants are recorded in `grant.channels` and applied once the
 * channel exists.
 */
export const CreateInvitationRequest = z
  .strictObject({
    email: InviteeEmail,
    role: InvitationRole,
    channels: z.array(GuestChannelGrant).max(50).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.role === 'guest' && (v.channels?.length ?? 0) === 0) {
      ctx.addIssue({ code: 'custom', path: ['channels'], message: 'a guest invitation names at least one channel' });
    }
    if (v.role !== 'guest' && v.channels !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['channels'], message: 'only a guest invitation carries channels' });
    }
  });
export type CreateInvitationRequest = z.infer<typeof CreateInvitationRequest>;
export const CreateInvitationResponse = z.object({ invitation: Invitation, token: z.string().min(20) });
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponse>;
export const createInvitationRoute = { method: 'POST', path: '/api/invitations' } as const;

/** What the accept screen shows before the person accepts. Public: the token is the credential. */
export const GetInvitationResponse = z.object({
  workspaceName: z.string(),
  teamName: z.string().nullable(),
  email: z.string(),
  role: InvitationRole,
  invitedBy: z.string().nullable(),
  expiresAt: IsoDateTime,
});
export type GetInvitationResponse = z.infer<typeof GetInvitationResponse>;
export const getInvitationRoute = { method: 'GET', path: '/api/invitations/:token' } as const;

/** Accepting creates the person if the email is new and adds the workspace and team memberships; a used or expired token is 410. */
export const AcceptInvitationRequest = z.strictObject({ name: z.string().trim().min(1).max(120).optional() });
export type AcceptInvitationRequest = z.infer<typeof AcceptInvitationRequest>;
export const AcceptInvitationResponse = z.object({
  workspaceId: WorkspaceId,
  personId: PersonId,
  email: z.string(),
  workspaceRole: WorkspaceRole,
  teamId: TeamId.nullable(),
  teamRole: TeamRole.nullable(),
  createdPerson: z.boolean(),
});
export type AcceptInvitationResponse = z.infer<typeof AcceptInvitationResponse>;
export const acceptInvitationRoute = { method: 'POST', path: '/api/invitations/:token/accept' } as const;

/** One invitation nobody has accepted yet, as an admin sees it on Members. The link itself is never listed (only its hash is stored). */
export const PendingInvitation = z.object({
  id: InvitationId,
  email: z.string(),
  role: InvitationRole,
  /** The team the invitation is for; null for a workspace-level or guest invitation. */
  teamSlug: z.string().nullable(),
  teamName: z.string().nullable(),
  invitedByName: z.string().nullable(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type PendingInvitation = z.infer<typeof PendingInvitation>;

/** Workspace admins only (everyone else gets 404, like the other workspace settings). Open invitations that have not run out, newest first. */
export const ListPendingInvitationsResponse = z.object({ invitations: z.array(PendingInvitation) });
export type ListPendingInvitationsResponse = z.infer<typeof ListPendingInvitationsResponse>;
export const listPendingInvitationsRoute = { method: 'GET', path: '/api/workspace/invitations' } as const;

/** Revoking deletes the open invitation; its link stops working at once. */
export const RevokeInvitationResponse = z.object({ revoked: z.literal(true) });
export type RevokeInvitationResponse = z.infer<typeof RevokeInvitationResponse>;
export const revokeInvitationRoute = { method: 'DELETE', path: '/api/workspace/invitations/:id' } as const;

/** Sending again replaces the open invitation with a fresh one (new link, new expiry, same email, role and grants) and mails it. The old link stops working. */
export const resendInvitationRoute = { method: 'POST', path: '/api/workspace/invitations/:id/resend' } as const;
