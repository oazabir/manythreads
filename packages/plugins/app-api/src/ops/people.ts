import { InvitationRole, PersonId, PersonStatus, WorkspaceRole } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// User management (PLAN P46-02). The routes are the workspace settings' own, so only an owner or admin can use them: a member who asks gets the route's own refusal.

const NonGuest = InvitationRole.exclude(['guest']);

const memberLine = (m: unknown): unknown => {
  const x = m as Record<string, unknown>;
  return { personId: x['personId'], name: x['displayName'], email: x['email'], role: x['role'], status: x['status'], lastActiveAt: x['lastActiveAt'] };
};

export const peopleList = operation({
  name: 'people.list',
  description: 'Lists the people of the workspace: id, name, email, role (owner, admin, member) and whether they are active or locked. Use it first to find the id of a person for the other people tools. Only a workspace owner or admin may ask.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({}),
  method: 'GET',
  route: '/api/workspace/members',
  request: () => ({}),
  answer: (body) => ({ people: ((body as { members?: unknown[] }).members ?? []).map(memberLine) }),
});

export const peopleInvite = operation({
  name: 'people.invite',
  description:
    'Invites a person to the workspace by email, as a member or an admin. The person gets an invitation to accept; nothing happens to them until they do. Waits for a person to approve it. Guests are not invited with this tool.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ email: z.string().trim().max(254).describe('Their email address.'), role: NonGuest.default('member').describe('member (default) or admin.') }),
  method: 'POST',
  route: '/api/invitations',
  request: (i) => ({ body: { email: i.email, role: i.role } }),
  card: (i) => ({ summary: `Invite ${i.email} to the workspace as ${i.role}`, preview: { email: i.email, role: i.role } }),
  answer: (body) => {
    const inv = (body as { invitation?: Record<string, unknown> }).invitation ?? {};
    // the one-time link is never given to a model: the invitation goes to the person by email, and an admin can read the link on the Members page
    return { invited: true, email: inv['email'], role: inv['role'], expiresAt: inv['expiresAt'] };
  },
});

export const peopleSetRole = operation({
  name: 'people.set_role',
  description: 'Changes a person\'s workspace role to member, admin or owner. Waits for a person to approve it. Use people.list to find the id of the person.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ person: PersonId.describe('The person\'s id, from people.list.'), role: WorkspaceRole.describe('The new role.') }),
  method: 'PATCH',
  route: '/api/workspace/members/:personId',
  request: (i) => ({ params: { personId: i.person }, body: { role: i.role } }),
  card: (i) => ({ summary: `Change the workspace role of person ${i.person} to ${i.role}`, preview: { person: i.person, role: i.role } }),
  answer: (body) => body,
});

export const peopleLock = operation({
  name: 'people.lock',
  description: 'Locks a person: they are signed out and cannot sign in until someone unlocks them. Nothing of theirs is deleted. Use people.unlock to undo it. Use people.list to find the id of the person.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ person: PersonId.describe('The person\'s id, from people.list.') }),
  method: 'PATCH',
  route: '/api/workspace/members/:personId',
  request: (i) => ({ params: { personId: i.person }, body: { status: PersonStatus.enum.suspended } }),
  answer: (body) => body,
});

export const peopleUnlock = operation({
  name: 'people.unlock',
  description: 'Unlocks a person who was locked, so they can sign in again. Use people.list to find the id of the person.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ person: PersonId.describe('The person\'s id, from people.list.') }),
  method: 'PATCH',
  route: '/api/workspace/members/:personId',
  request: (i) => ({ params: { personId: i.person }, body: { status: PersonStatus.enum.active } }),
  answer: (body) => body,
});

export const PEOPLE_OPERATIONS = [peopleList, peopleInvite, peopleSetRole, peopleLock, peopleUnlock];
