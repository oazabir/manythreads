import { z } from 'zod';
import { InvitationId, TeamId, WorkspaceId } from '../ids.ts';
import { InvitationRole } from '../entities/auth.ts';

/**
 * An open invitation was withdrawn by an admin or lead, or replaced by a fresh one when it was sent again (`reason`). Its link no longer works.
 * No token and no link is part of the event.
 */
export const WorkspaceInvitationRevokedEvent = z.object({
  type: z.literal('workspace.invitation.revoked'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  teamId: TeamId.nullable(),
  invitationId: InvitationId,
  email: z.string(),
  role: InvitationRole,
  reason: z.enum(['revoked', 'resent']),
});
export type WorkspaceInvitationRevokedEvent = z.infer<typeof WorkspaceInvitationRevokedEvent>;
