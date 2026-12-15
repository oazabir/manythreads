import { definePlugin } from '@manythreads/sdk';
import { registerInvitationRoutes } from './routes-invitations.ts';
import { registerRosterRoutes } from './routes-roster.ts';
import { registerTagRoutes } from './routes-tags.ts';
import { registerTeamRoutes } from './routes-teams.ts';
import { registerTemplateRoutes } from './routes-templates.ts';
import { registerWorkspaceRoutes } from './routes-workspace.ts';
import { registerHttpsRoutes } from './routes-https.ts';
import { createRoleGroupProvider } from './role-groups.ts';

/**
 * Teams: templates, teams, roster, team roles, role tags and invitations (SPEC section 5, templates and the teams API).
 * Every mutation emits a registry event as the caller; docs/plugins/teams.md lists them.
 */
export default definePlugin({
  manifest: {
    name: 'teams',
    version: '0.1.0',
    kind: 'server',
    extends: ['event.emit', 'provider.role.groups'],
    events: {
      emits: [
        'workspace.team.created',
        'workspace.team.renamed',
        'workspace.team.archived',
        'workspace.team.unarchived',
        'team.template.applied',
        'team.member.added',
        'team.member.removed',
        'team.role.changed',
        'team.tag.created',
        'team.tag.handle_closed',
        'team.tag.deleted',
        'team.tag.assigned',
        'team.tag.removed',
        'workspace.invitation.created',
        'workspace.invitation.accepted',
        'workspace.invitation.revoked',
        'workspace.settings.updated',
        'workspace.member.role_changed',
        'workspace.member.status_changed',
      ],
      consumes: [],
    },
    migrations: 'migrations',
  },
  async register(ctx) {
    // Templates are read (and validated) at start-up so a broken template file stops the server, not the first request.
    await ctx.templates.list();
    const deps = { templates: ctx.templates, db: ctx.db, emit: ctx.audit.emit };
    registerTemplateRoutes(ctx, deps);
    registerTeamRoutes(ctx, deps);
    registerRosterRoutes(ctx, deps);
    registerTagRoutes(ctx, deps);
    registerInvitationRoutes(ctx, deps);
    registerWorkspaceRoutes(ctx, deps);
    registerHttpsRoutes(ctx);
    // P14-03: a team's role tags as mention groups; channels (mentions, the picker) and tasks (handover.toPerson) read them through this.
    ctx.providers.register('role.groups', createRoleGroupProvider());
  },
});
