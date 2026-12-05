import { TeamSlug } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// Memory management (PLAN P46-03). A team's memory is a folder of concepts (`memory/**.md`). Bots already write it through `memory.write` and `memory.retain`; these let a person's
// request review it: see what is there, confirm a concept that is right, deprecate one that is wrong. The routes are the Memory screen's own.

const Path = z.string().trim().min(1).max(500).describe('The concept\'s path, as memory.concepts gave it, for example "memory/decisions/release-process.md".');

export const memoryConcepts = operation({
  name: 'memory.concepts',
  description: 'Lists the concepts in a team\'s memory: path, title, type, status (draft, active, deprecated), a short description. Use it to find the path of a concept for memory.confirm or memory.deprecate.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.') }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/memory/concepts',
  request: (i) => ({ params: { slug: i.team as string } }),
  answer: (body) => ({
    concepts: ((body as { items?: Array<Record<string, unknown>> }).items ?? []).map((c) => ({ path: c['path'], title: c['title'], type: c['type'], status: c['status'], description: c['description'] })),
  }),
});

export const memoryConfirm = operation({
  name: 'memory.confirm',
  description: 'Confirms a concept in a team\'s memory: marks it checked by a person and trusted. Use it only when the person asking has said the concept is right. A copy of the concept as it was is saved under backups/ first.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ team: TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.'), path: Path }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/memory/concepts/:path/confirm',
  backup: (i) => [i.path],
  request: (i) => ({ params: { slug: i.team as string, path: i.path } }),
  answer: (body) => body,
});

export const memoryDeprecate = operation({
  name: 'memory.deprecate',
  description: 'Deprecates a concept in a team\'s memory: it is kept but no longer used to answer. Use it when the person asking says the concept is wrong or out of date. memory.confirm undoes it. A copy of the concept as it was is saved under backups/ first.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ team: TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.'), path: Path }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/memory/concepts/:path/deprecate',
  backup: (i) => [i.path],
  request: (i) => ({ params: { slug: i.team as string, path: i.path } }),
  answer: (body) => body,
});

export const MEMORY_OPERATIONS = [memoryConcepts, memoryConfirm, memoryDeprecate];
