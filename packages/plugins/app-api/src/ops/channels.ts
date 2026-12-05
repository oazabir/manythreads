import { ChannelId, ChannelNameInput, ChannelPurpose, PersonId, TeamSlug } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// Channel management (PLAN P46-02). The routes are the channels' own: who may create, rename or archive a channel, and who may add a member, is decided there.

const channelLine = (c: unknown): unknown => {
  const x = c as Record<string, unknown>;
  return { channelId: x['id'], name: x['name'], purpose: x['purpose'], private: x['private'], archived: x['archivedAt'] != null };
};

export const channelsList = operation({
  name: 'channels.list',
  description: 'Lists the channels of one team that the person asking may see: id, name, purpose, whether it is private. Needs the team\'s slug. Use it to find a channelId.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: TeamSlug.optional().describe('The team\'s slug, for example "engineering". Leave it out for the team you were asked in.') }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/channels',
  request: (i) => ({ params: { slug: i.team as string } }),
  answer: (body) => {
    const b = body as { channels?: unknown[]; groups?: Array<{ channels?: unknown[] }> };
    const flat = b.channels ?? (b.groups ?? []).flatMap((g) => g.channels ?? []);
    return { channels: flat.map(channelLine) };
  },
});

export const channelsCreate = operation({
  name: 'channels.create',
  description: 'Creates a channel in a team. Public unless private is true. The person asking becomes its first member. It can be archived again with channels.archive.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({
    team: TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.'),
    name: ChannelNameInput.describe('Lowercase words, digits and dashes.'),
    purpose: ChannelPurpose.optional().describe('One line about what the channel is for.'),
    private: z.boolean().optional().describe('True for a private channel.'),
  }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/channels',
  request: (i) => ({ params: { slug: i.team as string }, body: { name: i.name, ...(i.purpose !== undefined ? { purpose: i.purpose } : {}), ...(i.private !== undefined ? { private: i.private } : {}) } }),
  answer: (body) => channelLine((body as { channel?: unknown }).channel),
});

export const channelsUpdate = operation({
  name: 'channels.update',
  description: 'Renames a channel or changes its purpose. Give only what changes.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ channelId: ChannelId, name: ChannelNameInput.optional(), purpose: ChannelPurpose.optional() }).refine((v) => v.name !== undefined || v.purpose !== undefined, { message: 'give a new name or a new purpose' }),
  method: 'PATCH',
  route: '/api/channels/:channelId',
  request: (i) => ({ params: { channelId: i.channelId }, body: { ...(i.name !== undefined ? { name: i.name } : {}), ...(i.purpose !== undefined ? { purpose: i.purpose } : {}) } }),
  answer: (body) => ({ ...(channelLine((body as { channel?: unknown }).channel) as object), changed: (body as { changed?: boolean }).changed }),
});

export const channelsArchive = operation({
  name: 'channels.archive',
  description: 'Archives a channel: it leaves the sidebar and nobody can post, but everything in it is kept. channels.unarchive brings it back.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ channelId: ChannelId }),
  method: 'POST',
  route: '/api/channels/:channelId/archive',
  request: (i) => ({ params: { channelId: i.channelId } }),
  answer: (body) => ({ ...(channelLine((body as { channel?: unknown }).channel) as object), changed: (body as { changed?: boolean }).changed }),
});

export const channelsUnarchive = operation({
  name: 'channels.unarchive',
  description: 'Brings an archived channel back.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ channelId: ChannelId }),
  method: 'POST',
  route: '/api/channels/:channelId/unarchive',
  request: (i) => ({ params: { channelId: i.channelId } }),
  answer: (body) => ({ ...(channelLine((body as { channel?: unknown }).channel) as object), changed: (body as { changed?: boolean }).changed }),
});

export const channelsAddMember = operation({
  name: 'channels.add_member',
  description: 'Adds a person to a channel. Use people.list to find the id of the person.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ channelId: ChannelId, person: PersonId.describe('The person\'s id, from people.list.') }),
  method: 'POST',
  route: '/api/channels/:channelId/members',
  request: (i) => ({ params: { channelId: i.channelId }, body: { personId: i.person } }),
  answer: (body) => body,
});

export const channelsRemoveMember = operation({
  name: 'channels.remove_member',
  description: 'Removes a person from a channel. They can be added again with channels.add_member.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ channelId: ChannelId, person: PersonId.describe('The person\'s id, from people.list.') }),
  method: 'DELETE',
  route: '/api/channels/:channelId/members/:personId',
  request: (i) => ({ params: { channelId: i.channelId, personId: i.person } }),
  answer: (body) => body,
});

export const CHANNEL_OPERATIONS = [channelsList, channelsCreate, channelsUpdate, channelsArchive, channelsUnarchive, channelsAddMember, channelsRemoveMember];
