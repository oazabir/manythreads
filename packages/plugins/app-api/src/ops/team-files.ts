import { TeamSlug } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// Files (PLAN P46-05). The team's Files screen is two stores in one list: the repository (text: pages, memory, config) and the attachments people uploaded in channels. These operations work on the
// repository half, through the routes the Files screen itself uses, so what the person may not change (`bots/`, `skills/`, `TEAM.md`, `routines/` go through proposals; a team they cannot post in) the
// bot may not change. Every change is a commit, so the history keeps the earlier text, and before a file is overwritten, deleted or restored, a copy of it is saved under `backups/<time>/` first
// (the `backup` of the operation). Attachments are listed but not read or changed here.

const Team = TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.');

const segments = (p: string): string[] => p.split('/');
/** A path inside the team's files: no leading slash, no empty, "." or ".." part. */
const Path = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((p) => !p.startsWith('/') && segments(p).every((s) => s !== '' && s !== '.' && s !== '..'), 'A path inside the team\'s files, such as "pages/handbook.md": no leading slash, no "." or ".." parts.');
/** The copies are kept as they were saved: nothing writes into the backups folder by hand. */
const Changeable = Path.refine((p) => p !== 'backups' && !p.startsWith('backups/'), 'backups/ holds the copies made before changes and is not written by hand. Read a copy with team_files.read and write it back to its place.');

const Sha = z.string().trim().regex(/^[0-9a-f]{7,64}$/, 'A commit id from team_files.history.');

const committed = (body: unknown): unknown => {
  const b = body as { sha?: string; noop?: boolean; paths?: Array<{ path?: string; op?: string }> };
  return { commit: b.sha, unchanged: b.noop === true, paths: (b.paths ?? []).map((p) => ({ path: p.path, op: p.op })) };
};

export const filesList = operation({
  name: 'team_files.list',
  description: 'Lists a folder of the team\'s files (leave path out for the top): name, kind, size, and whether the person asking may change it. Channel uploads appear under channels/.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team, path: z.string().trim().max(1024).optional().describe('The folder, for example "pages". Leave it out for the top.') }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/files/tree',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: i.path ?? '' } }),
  answer: (body) => {
    const b = body as { path?: string; truncated?: boolean; entries?: Array<Record<string, unknown>> };
    return {
      path: b.path,
      truncated: b.truncated === true,
      entries: (b.entries ?? []).map((e) => ({ path: e['path'], kind: e['kind'], size: e['size'], store: e['source'], readOnly: e['readOnly'], readOnlyReason: e['readOnlyReason'] })),
    };
  },
});

export const filesRead = operation({
  name: 'team_files.read',
  description: 'Reads a text file of the team\'s repository as it is now (pages, memory, config, a saved copy under backups/). Not for channel uploads.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team, path: Path }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/repo/blob',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: i.path } }),
  answer: (body) => {
    const b = body as { path?: string; size?: number; encoding?: string; content?: string; blobSha?: string };
    return b.encoding === 'base64'
      ? { path: b.path, size: b.size, note: 'This file is not text, so it is not shown here.' }
      : { path: b.path, size: b.size, blobSha: b.blobSha, text: b.content };
  },
});

export const filesHistory = operation({
  name: 'team_files.history',
  description: 'Lists the latest changes to a file or folder: the commit id, who made it and what it said. Use a commit id with team_files.restore to bring an earlier text back.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team, path: Path }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/repo/history',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: i.path, limit: '20' } }),
  answer: (body) => ({
    changes: ((body as { commits?: Array<Record<string, unknown>> }).commits ?? []).map((c) => ({ commit: c['sha'], by: c['authorName'], subject: c['subject'], at: c['committedAt'] ?? c['createdAt'] ?? null })),
  }),
});

export const filesWrite = operation({
  name: 'team_files.write',
  description:
    'Saves the whole text of a file in the team\'s repository, creating it (and its folders) when it does not exist. Read it first and send the whole new text. A copy of the file as it was is saved under backups/ before it is overwritten. bots/, skills/, TEAM.md and routines/ are refused here: those change through proposals (bots.propose, skills.propose).',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({
    team: Team,
    path: Changeable,
    text: z.string().max(1_000_000).describe('The whole new text.'),
    baseBlobSha: z.string().trim().regex(/^[0-9a-f]{40,64}$/).optional().describe('The blobSha team_files.read gave. When the file has changed since, the write is refused so nothing is lost.'),
    summary: z.string().trim().max(200).optional().describe('One line for the file\'s history.'),
  }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/repo/commit',
  backup: (i) => [i.path],
  request: (i) => ({
    params: { slug: i.team as string },
    body: { changes: [{ op: 'put', path: i.path, content: i.text, ...(i.baseBlobSha !== undefined ? { baseBlobSha: i.baseBlobSha } : {}) }], message: i.summary ?? `Update ${i.path}` },
  }),
  answer: committed,
});

export const filesDelete = operation({
  name: 'team_files.delete',
  description: 'Deletes a text file from the team\'s repository. Waits for a person to approve it. A copy is saved under backups/ first, and the history keeps the text, so team_files.restore brings it back.',
  kind: 'write',
  approval: 'always',
  input: z.strictObject({ team: Team, path: Changeable }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/repo/commit',
  backup: (i) => [i.path],
  request: (i) => ({ params: { slug: i.team as string }, body: { changes: [{ op: 'delete', path: i.path }], message: `Delete ${i.path}` } }),
  card: (i) => ({ summary: `Delete the file ${i.path} of team ${i.team}`, preview: { team: i.team, path: i.path } }),
  answer: committed,
});

export const filesRestore = operation({
  name: 'team_files.restore',
  description: 'Puts a file back as it was at an earlier change (a commit id from team_files.history). The text it has now is saved under backups/ first, so this can be undone too.',
  kind: 'write',
  approval: 'never',
  input: z.strictObject({ team: Team, path: Changeable, commit: Sha }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/repo/restore',
  backup: (i) => [i.path],
  request: (i) => ({ params: { slug: i.team as string }, body: { path: i.path, sha: i.commit } }),
  answer: committed,
});

export const TEAM_FILE_OPERATIONS = [filesList, filesRead, filesHistory, filesWrite, filesDelete, filesRestore];
