import { TeamSlug } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// Knowledge management (PLAN P46-03). A knowledge base is a set of documents and sources a team's bots search (`knowledge.search`). Creating a base or adding a source costs
// storage and reading time, and a source decides what a bot will quote, so each waits for a second person. A base itself is never deleted from here.

const Team = TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.');
const Base = z.string().trim().min(1).max(80).describe('The knowledge base\'s slug, from knowledge.list.');

export const knowledgeList = operation({
  name: 'knowledge.list',
  description: 'Lists the knowledge bases of a team, with their slug and name.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/knowledge',
  request: (i) => ({ params: { slug: i.team as string } }),
  answer: (body) => body,
});

export const knowledgeCreateBase = operation({
  name: 'knowledge.create_base',
  description: 'Creates an empty knowledge base in a team. Waits for a person to approve it. Add documents or a web page to it afterwards.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ team: Team, slug: z.string().trim().min(1).max(80).describe('Lowercase words, digits and dashes.'), name: z.string().trim().min(1).max(120).optional().describe('The name people see.') }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/knowledge',
  request: (i) => ({ params: { slug: i.team as string }, body: { slug: i.slug, ...(i.name !== undefined ? { name: i.name } : {}) } }),
  card: (i) => ({ summary: `Create the knowledge base “${i.name ?? i.slug}” in team ${i.team}`, preview: { team: i.team, slug: i.slug, ...(i.name !== undefined ? { name: i.name } : {}) } }),
  answer: (body) => body,
});

export const knowledgeAddUrl = operation({
  name: 'knowledge.add_url',
  description: 'Adds a web page to a knowledge base as a source: it is read now and again from time to time, and bots can then quote it. Waits for a person to approve it.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ team: Team, base: Base, url: z.string().trim().min(8).max(2048).describe('The page\'s address, starting with https://.'), label: z.string().trim().min(1).max(120).optional() }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/knowledge/:base/sources',
  request: (i) => ({ params: { slug: i.team as string, base: i.base }, body: { url: i.url, ...(i.label !== undefined ? { label: i.label } : {}) } }),
  card: (i) => ({ summary: `Add ${i.url} as a source of the knowledge base ${i.base} in team ${i.team}`, preview: { team: i.team, base: i.base, url: i.url } }),
  answer: (body) => body,
});

export const knowledgeRemoveSource = operation({
  name: 'knowledge.remove_source',
  description: 'Removes a source from a knowledge base, and with it what was read from that source. Add the page again to get it back. Waits for a person to approve it. Use knowledge.list to find the source\'s id.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ team: Team, base: Base, sourceId: z.string().trim().min(1).max(80).describe('The source\'s id.') }),
  needsTeam: true,
  method: 'DELETE',
  route: '/api/teams/:slug/knowledge/:base/sources/:sourceId',
  request: (i) => ({ params: { slug: i.team as string, base: i.base, sourceId: i.sourceId } }),
  card: (i) => ({ summary: `Remove source ${i.sourceId} from the knowledge base ${i.base} in team ${i.team}`, preview: { team: i.team, base: i.base, sourceId: i.sourceId } }),
  answer: (body) => body,
});

export const KNOWLEDGE_OPERATIONS = [knowledgeList, knowledgeCreateBase, knowledgeAddUrl, knowledgeRemoveSource];
