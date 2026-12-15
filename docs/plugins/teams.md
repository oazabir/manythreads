# teams

Team templates, teams, roster, team roles, role tags and invitations (SPEC section 5, PLAN P2-08 and P2-09).
Code: `packages/plugins/teams`. Request and response schemas: `packages/shared/src/api/teams`. Events:
`packages/shared/src/events/{team,workspace}.*`.

## Who may do what

| Action | Who | Otherwise |
|---|---|---|
| List teams | anyone signed in; row level security returns only the teams the caller sees (members, and workspace admins see all) | empty list (a guest) |
| Read a team, roster, tags | members of the team, workspace admins | 403 (never 404, so existence is not revealed); a missing slug is 404 only for an admin |
| Create a team or apply a template | workspace owner or admin; the creator becomes `lead` | 403 |
| Rename, archive, unarchive, add or remove members, set a team role, define or give role tags, invite to the team | team `lead` or workspace admin | 403 |
| Leave a team | the member themself | |
| Invite an admin, a member without a team, or a guest | workspace admin | 403 |
| `GET /api/workspace/members`, `GET/PATCH /api/workspace`, `PATCH /api/workspace/members/:personId` | workspace admin (only an owner grants or changes `owner`: 403) | 404 (workspace settings do not exist for anyone else) |

An archived team is read-only (409 on changes) until unarchived.

## Routes

| Method and path | What it does |
|---|---|
| `GET /api/templates`, `GET /api/templates/:id` | The five shipped templates (summaries, then one with its `TEAM.md` and the bot files it ships under `files`). Read through `ctx.templates` (the kernel loads and validates `templates/` at the repo root, or `MANYTHREADS_TEMPLATES_DIR`; the plugin keeps no loader of its own). What a template ships: [docs/templates.md](../templates.md). |
| `POST /api/teams/from-template` `{templateId, name?, slug?}` | Creates the team (template id and its definition stored **without the bot files**, creator `lead`, role tags defined, `TEAM.md` and the template's `bots/<slug>/BOT.md` and `evals/<set>.yaml` held with `app.put_team_pending_files`, to be the repository's first commit, where the bots loader picks the bots up; `memberCount` counts people, not the bots seated on the team) and emits `workspace.team.created` and `team.template.applied`. 201 `created: true`. **Idempotent:** the same template for the same slug again returns the existing team (200, `created: false`) and writes nothing; a slug taken by another template or a hand-made team is 409. The get-or-create is `ctx.db.getOneOrCreate`, one `INSERT ... ON CONFLICT (workspace_id, slug) DO SELECT`. |
| `POST /api/teams` `{name, slug?}` | A blank team. 409 when the slug exists. |
| `GET /api/teams?includeArchived=true`, `GET /api/teams/:slug` | List (team without its definition, caller's `myRole`, `memberCount`) and detail (with the stored definition). |
| `PATCH /api/teams/:slug` `{name}`, `POST .../archive`, `POST .../unarchive` | Rename (the slug never changes), archive, restore. |
| `GET /api/teams/:slug/roster` | People with team role, workspace role and the team's role tags they hold. |
| `POST /api/teams/:slug/members` `{personId, role?}`, `PATCH .../members/:personId` `{role}`, `DELETE .../members/:personId` | Add (a guest is refused, 409), set `lead` or `member`, remove. Removing a member also removes the tags that team gave them, unless another team of theirs defines the same tag. A team always keeps one `lead`: removing or demoting the last one is **409** (trigger `team_last_lead_guard`, kernel `0012`) unless the caller is a workspace owner or admin (or the system role). |
| `GET/POST /api/teams/:slug/tags`, `DELETE .../tags/:tag` | The team's role tags (`role:on-call`): list with holders, define, delete (removes it from every holder on the team, and the workspace role when no other team defines it). |
| `PUT/DELETE /api/teams/:slug/members/:personId/tags/:tag` | Give or take a tag. Giving a tag the team never defined defines it first. |
| `POST /api/teams/:slug/invitations` `{email, teamRole?}`, `GET` the same path | Invite to the team (workspace role `member`). The response carries the one-time `token`; only its sha256 is stored. Also mailed with the `invite` template (best effort). |
| `POST /api/invitations` `{email, role, channels?}` | Admin only. `admin` or `member` without a team, or `guest` with `channels: [{teamSlug, channel}]`, which are recorded in `grant.channels` (`{teamId, teamSlug, channel, permission?}`, `permission` is `read` or `post`) and applied on accept (below); a guest invitation never has a team. |
| `GET /api/workspace/invitations`, `DELETE /api/workspace/invitations/:id`, `POST /api/workspace/invitations/:id/resend` | Admin only (404 for anyone else). The list is the open, unexpired invitations (email, role, team, who invited, dates; never the link) for the Members page. Revoke deletes an open invitation, so its link stops working. Resend replaces it with a fresh one (new link, new expiry, same email, role and grants), mails it, and answers like `POST /api/invitations` with the new one-time `token`; the resend route has a limit of 30 a minute per person (`docs/deploy/rate-limits.md`). |
| `GET /api/invitations/:token`, `POST /api/invitations/:token/accept` `{name?}` | Public (the token is the credential; rate limited). Accept finds or creates the person and their actor, grants the workspace role (never lowers one; a guest invited as a member is promoted), seats them on the team, and marks the invitation used. **A guest invitation's channel grants are applied here** (migration `0004`, PLAN criterion 3): for each channel of the named team that exists, an `acl_entries` row `(channel, the new person, read)`, plus `post` when the grant says so; the guest then sees exactly those channels (the channels directory of a guest lists only granted channels). Only when the inviter is still an owner or admin at accept time, and a channel that does not exist yet (or a team template whose channels were never created) is skipped, not an error. A used or expired token is **410** `gone`, an unknown one 404, a suspended person 403. Raising a workspace role (a new admin, a guest becoming member or admin) needs an inviter who is still an admin: a team lead's invitation for a guest's address is 403, and a team invitation whose lead was demoted or removed is 410. A team lead may define a new role tag but only a workspace admin may attach an existing workspace role (one an admin made or another team defines) to a team; removing a tag only touches tags the team defines. Setting a password and starting a session is the sign-in plugin's step after accepting. |
| `GET /api/workspace/members` | Admin only: everyone with workspace role, all role tags they hold, and `lastActiveAt` (the newest `last_seen_at` of their sessions here; `null` if they never signed in). |
| `GET /api/workspace`, `PATCH /api/workspace` `{name?, selfSignup?, passwordForMembers?}` | Admin only: the General settings. `passwordForMembers` lives in `workspaces.settings` and is the single source of truth for break-glass (off refuses the password form to plain members and hides it from the sign-in page; admins and owners keep it; turning it off needs an enabled single sign-on provider, else 409). A change that alters nothing writes nothing; otherwise emits `workspace.settings.updated`. |
| `PATCH /api/workspace/members/:personId` `{role?, status?}` (at least one) | Admin only: set `owner`, `admin`, `member` or `guest`, and/or deactivate (`status: 'suspended'`) or reactivate (`'active'`) the member. Demoting the last owner is **409** (trigger `workspace_owner_guard`, migration kernel `0009`, binds every writer including the system role); a team member becoming a guest is 409. Deactivating: your own account is **400**, an owner by a non-owner admin **403** (the people guard), the last active owner **409** (owners take turns on an advisory lock, so two cannot deactivate each other at once). A deactivated person cannot sign in and the next request of every session of theirs ends (the session service treats a non-active person as signed out); `people.suspended_at` is stamped by the database, and 30 days later the retention sweep deletes their Personal space (see [retention](./retention.md)). The answer is `{personId, role, status}`; the members list carries `status` and `suspendedAt`. Emits `workspace.member.role_changed` and/or `workspace.member.status_changed`. |

## Role tags

`roles` and `role_members` stay workspace-wide because an ACL entry may name a role. The plugin adds `team_role_tags`
(which team defines which tag, the mirror of `TEAM.md` `roleTags`). A roster shows the tags a person holds that the team
defines. Assigning a tag someone already holds elsewhere still counts as an assignment for the roster and emits the event.

## Role groups (P14-03)

A role tag is also a **user group**: the people of the team who hold it, answering to the mention handle `@<tag without role:>` (`role:on-call` is `@on-call`). There is no second table: the group is the tag
(`team_role_tags` and `roles`) joined to who holds it (`role_members`) and to the team's roster. The plugin registers it as the `role.groups` provider (`provider.role.groups`,
`ctx.providers.get<RoleGroupProvider>('role.groups')`, type in `packages/sdk/src/role-groups.ts`, implementation `src/role-groups.ts`); `list(tx, teamId)` returns every tag a member of the team holds as
`{ tag, handle, personIds, mentionable }` (the roster function answers a bot of the team too, where the `roles` table is hidden from bots, so a tag nobody holds is simply no group: it would reach nobody). Readers of the one definition:

| Reader | Uses it for |
|---|---|
| channels | `@on-call` in a message notifies the holders who can read the channel; the `@` picker lists the groups with a count (see [channels](./channels.md), "Mentions and links") |
| tasks | a bot's `handover.toPerson: [role:on-call]` allows a hand-over to any holder of that tag on the bot's team (see [tasks](./tasks.md)) |

Rules, in one place: the holders are the roster's members who hold the tag (a person in another team who holds the same-named tag is not part of this team's group, a bot never holds a tag); a caller
who cannot read the team gets `[]`; **an exact person handle or a bot wins a word collision**: a tag named like someone's email part or name slug (not their first name), or like a bot's slug, stays a group for
tag-name checks but is not `mentionable` (`closedBy` says `person` or `bot`). The reserved words (`here`, `channel`, `everyone`, `everybody`, `all`, `admin`, `administrator`, `owner`, `team`, `staff`, `security`,
`moderator`, `mod` and plurals; one list, `RESERVED_GROUP_HANDLES`) are never handles and **cannot be defined as a new tag**: `POST /api/teams/:slug/tags`, the first `PUT .../members/:personId/tags/:tag` that would define one,
and a template's `roleTags` answer a plain 400 sentence ("\"admin\" is kept for ... pick another name"). Old tags with such a word keep working for hand-overs and can still be removed.
A group's holders are not secret from the team (the roster and `GET .../tags` already show them to its members); the provider adds no new reader.

For a lead: `GET /api/teams/:slug/tags` and the create/assign answers carry `mentionable` and `closedBy` per tag, so the reason a tag cannot be used as `@word` is shown where tags are listed. When a tag is defined and its word is
already taken by a person or a bot, one audit row is written (`team.tag.handle_closed`: `teamId`, `tag`, `handle`, `reason`). A rename that takes the word later closes the tag without a new row; the list shows it.
`list(tx, teamId, { handles })` takes a hint: when the team defines no role tag, or every handle asked for is a bot slug of the team, the roster is not read. Not built: a group cannot hold a bot; the web
tag editor does not yet show `closedBy` (the API does).

## Events

All schema version 1, registered in `packages/shared/src/events/registry.ts`, written as the acting person in the same
transaction as the change. Names follow `domain.noun.verb`, so team lifecycle and invitations live under `workspace.`.

| Type | Payload (besides `workspaceId`) |
|---|---|
| `workspace.team.created` | `teamId, slug, name, template` |
| `team.template.applied` | `teamId, slug, templateId, templateVersion` (the channels plugin creates channels from it) |
| `workspace.team.renamed` | `teamId, previousName, name` |
| `workspace.team.archived`, `workspace.team.unarchived` | `teamId` |
| `team.member.added` | `teamId, personId, role` |
| `team.member.removed` | `teamId, personId, role, tags` |
| `team.role.changed` | `teamId, personId, previousRole, role` |
| `team.tag.created` | `teamId, tag, roleId` |
| `team.tag.handle_closed` | `teamId, tag, handle, reason` (`person`, `bot` or `reserved`; written when a tag is defined whose `@word` is already taken) |
| `team.tag.deleted` | `teamId, tag, removedFrom` |
| `team.tag.assigned`, `team.tag.removed` | `teamId, personId, tag` |
| `workspace.invitation.created` | `teamId` (null for workspace and guest invitations), `invitationId, email, role, teamRole` |
| `workspace.invitation.accepted` | `teamId, invitationId, personId, role, teamRole, createdPerson` (written by the accept function as the new person) |
| `workspace.invitation.revoked` | `teamId, invitationId, email, role, reason` (`revoked` by hand, or `resent` when a fresh invitation replaced it) |
| `workspace.settings.updated` | `personId, changes` (only the changed fields, with their new values) |
| `workspace.member.role_changed` | `personId, previousRole, role, changedBy` |
| `workspace.member.status_changed` | `personId, previousStatus, status, changedBy` |

Tokens never appear in an event.

## Database

Migration `0001_teams_api.sql`: table `team_role_tags` (`rls: team`; members and admins read, system writes) and
`SECURITY DEFINER` functions owned by `manythreads_system`, each checking the caller itself with `app.lookup_can`:
`teams_roster`, `teams_add_member`, `teams_set_member_role`, `teams_remove_member`, `teams_tag_define|drop|assign|unassign`,
`teams_invitation_info`, `teams_invitation_accept`. They exist because `app.actors` is own-row only (a roster cannot join
it), roles and role members are admin-write, and the person accepting an invitation has no actor yet.

Migration `0004_guest_channel_grants.sql` replaces `teams_invitation_accept` so that accepting also writes the guest's channel grants (`acl_entries` of `resource_type 'channel'`); it reads `app.channels` by name through dynamic SQL guarded by `to_regclass`, so the teams plugin still migrates and runs without the channels plugin.

## Domain & HTTPS status

`GET /api/workspace/https` (workspace admin; 404 for everyone else) reports how the install serves HTTPS and runs live checks, for Settings, Domain & HTTPS and onboarding step 4. It only reads: the mode is chosen when the cluster is deployed (Helm values, `tools/devbox/deploy.sh --tls ...`) and the server has no rights to change it. It reads `MANYTHREADS_TLS_MODE` (`none`, `cloudflare`, `letsencrypt`; absent means `none`), `MANYTHREADS_TLS_ORIGIN` (`strict` or `flexible`, Cloudflare only; missing is reported as strict, the chart always sets it), `MANYTHREADS_TLS_WILDCARD` (`1` or `0`), `MANYTHREADS_TLS_ACME_SERVER` (`production` or `staging`), `MANYTHREADS_PUBLIC_URL` and `MANYTHREADS_HERMES_PODS_APPS_HOST` (the domain apps live under) and `MANYTHREADS_HERMES_PODS_APPS_ROUTING` (`path`, the default, or `host`; reported as `appsRouting`). With `path` routing the wildcard check is always `skipped`: apps are served under `/apps/` on the main domain, so no wildcard certificate is needed.

The response (`GetWorkspaceHttpsResponse`) carries the mode, the domain, the apps domain, `seenAs` (the address the server derived for this request and whether Cloudflare headers were present) and four checks, run in parallel with a five second limit each:

| Check | What it does | Result |
|---|---|---|
| `public-url` | HTTPS GET `<public url>/healthz` with normal certificate verification | ok on 2xx; fail names the cause (certificate, name lookup, timeout, refused, status); skipped when the public address is not https |
| `wildcard` | HTTPS GET of a made-up `mt-check-<hex>-probe.<apps domain>`; any HTTP answer proves the certificate is valid for app hosts | ok, fail (with the hint that Cloudflare's free certificate covers one level below the zone), or skipped when wildcard is off or there is no apps domain |
| `client-ip` | compares the address the server derived (`req.ip`, which honours `MANYTHREADS_TRUST_PROXY`) with `cf-connecting-ip` | warn when Cloudflare headers are present but the two differ (wrong proxy hop count); ok otherwise |
| `proxy-match` | Cloudflare mode without `cf-ray`, or another mode with it | warn on a mismatch |

The answer also carries `certificate` (who issued the public address's certificate, from and to when, and whether this server's own trust list accepts it; read by one TLS handshake with the configured public host, `null` when the address is not `https://` or nothing could be read) and `checkedAt` (when the cached live checks ran). The web client reads the checks through `httpsVerdict` (`clients/web/src/screens/https/verdict.ts`), which the Setup checklist uses too.

The outbound checks (public address, wildcard, certificate) are cached in process memory for 15 s (shared by concurrent callers) because the route holds its request connection while they run; the route is also rate limited. Outbound requests go only to hosts built from server configuration, never from the request, and redirects are not followed, so there is no request-forgery surface. The pure logic is `src/https-checks.ts` (tests with an injected `fetch`: `test/https-checks.test.ts`); the route is `src/routes-https.ts` (`test/https-route.test.ts`).

## Manifest

| Field | Value |
|---|---|
| name / version / kind | `teams` / `0.1.0` / `server` |
| extends | `event.emit`, `provider.role.groups` |
| events | emits the fourteen types above, consumes nothing |
| migrations | `migrations` |

## Tests

`packages/plugins/teams/test/teams-api.test.ts` (apply, idempotency, criterion 6, roster, roles, tags, invitations),
`test/guest-grant.test.ts` (the guest grant on accept: read only, post, several channels, a missing channel, a demoted inviter, a spent token), `test/events/teams-events.test.ts` (`pnpm test:events`, every event parses against its registered schema),
`test/rls/teams-plugin.test.ts` (`pnpm test:rls`), the `role.groups` provider through the channels tests (`packages/plugins/channels/test/role-mentions.test.ts`), the notifications tests (`packages/plugins/notifications/test/role-mentions.test.ts`) and the tasks tests (`packages/plugins/tasks/test/api.test.ts`, "handover.toPerson"), and the pure rule in `packages/shared/test/markup/role-handles.test.ts`, and `e2e/api/identity/rls.spec.ts` and `e2e/api/teams/guest-invite.spec.ts` (`pnpm e2e --project=api`).
