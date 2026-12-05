import { BOT_SLUG_RE, TeamSlug } from '@manythreads/shared';
import { z } from 'zod';
import { operation } from '../operation.ts';

// Bots and skills (PLAN P46-03). A bot's definition (`bots/<slug>/BOT.md`) and a team's skills (`skills/<slug>/SKILL.md`) are files in the team's repository that change only through a
// PROPOSAL: a lead (or, to add a bot, a workspace admin) looks at the lines that change and applies them. These operations keep that rule. They file the proposal as the person who
// asked, so it carries their name and the route's own checks (the BOT.md parser, the size limits, the 50-open-proposals limit) apply. A plain proposal is the review, so it runs at
// once; asking to apply it at once (`apply: true`, only for someone who may) changes the live bot or skill, so that waits for a second person.

const Team = TeamSlug.optional().describe('The team\'s slug. Leave it out for the team you were asked in.');
const Slug = z.string().trim().min(1).max(100).regex(BOT_SLUG_RE, 'a lowercase slug: letters, digits, ".", "_", "-"');

const NOTE = 'Drafted by a bot in a conversation. Read the lines that change before applying.';

const proposalLine = (body: unknown): unknown => {
  const detail = (body as { proposal?: { proposal?: Record<string, unknown>; canApply?: boolean; cannotApplyReason?: string | null } }).proposal ?? {};
  const p = detail.proposal ?? {};
  // `canApply` is about the person who asked, so a bot can say "a lead has to apply it" instead of promising it will take effect
  return { proposalId: p['id'], status: p['status'], path: p['path'], applied: p['status'] === 'applied', checks: p['checks'], canApplyNow: detail.canApply === true, cannotApplyReason: detail.cannotApplyReason ?? null };
};

const text = (what: string): z.ZodString => z.string().min(1).max(250_000).describe(what);

export const botsList = operation({
  name: 'bots.list',
  description: 'Lists the bots of a team: slug, name, role, whether they are active, and whether their definition has a problem.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/bots',
  request: (i) => ({ params: { slug: i.team as string } }),
  answer: (body) => ({
    bots: ((body as { bots?: Array<Record<string, unknown>> }).bots ?? []).map((b) => ({ slug: b['slug'], name: b['name'], role: b['role'], status: b['status'], invalid: b['invalid'] != null })),
  }),
});

export const botsRead = operation({
  name: 'bots.read',
  description: 'Reads a bot\'s definition (its BOT.md) as it is now. Read it before proposing a change, so the change keeps what is already right.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team, slug: Slug }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/repo/blob',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: `bots/${i.slug}/BOT.md` } }),
  answer: (body) => ({ path: (body as { path?: string }).path, text: (body as { content?: string }).content }),
});

export const botsPropose = operation({
  name: 'bots.propose',
  description:
    'Proposes a new bot, or a change to an existing one, by sending its whole BOT.md (the YAML block between two lines of --- and then the instructions). It is filed as a proposal in the person\'s name; a lead of the team looks at the lines that change and applies them (adding a bot needs a workspace admin). The bot does not exist or change until then. Give apply: true only if the person asked for it to take effect now and may apply it themselves; that waits for a second person to approve, and a copy of the bot as it was is saved under backups/ first.',
  kind: 'write',
  approval: (i) => (i.apply === true ? 'always' : 'never'),
  input: z.strictObject({ team: Team, slug: Slug.describe('The bot\'s folder name.'), text: text('The whole BOT.md.'), summary: z.string().trim().max(200).optional().describe('One line for the reviewer: what changes and why.'), apply: z.boolean().optional() }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/proposals',
  backup: (i) => (i.apply === true ? [`bots/${i.slug}/BOT.md`] : []),
  request: (i) => ({
    params: { slug: i.team as string },
    body: { path: `bots/${i.slug}/BOT.md`, op: 'put', content: i.text, title: i.summary ?? `Bot ${i.slug}`, note: NOTE, ...(i.apply === true ? { applyNow: true } : {}) },
  }),
  card: (i) => ({ summary: `Apply at once the definition of bot ${i.slug} in team ${i.team}`, preview: { team: i.team, bot: i.slug, summary: i.summary ?? null } }),
  answer: proposalLine,
});

export const skillsList = operation({
  name: 'skills.list',
  description: 'Lists the skills of a team: the folders under skills/. A skill is a how-to written for bots, in skills/<slug>/SKILL.md.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/repo/tree',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: 'skills' } }),
  answer: (body) => ({ skills: ((body as { entries?: Array<{ path?: string; kind?: string }> }).entries ?? []).filter((e) => e.kind === 'dir').map((e) => (e.path ?? '').replace(/^skills\//, '')) }),
});

export const skillsRead = operation({
  name: 'skills.read',
  description: 'Reads a skill (its SKILL.md) as it is now.',
  kind: 'read',
  approval: 'never',
  input: z.strictObject({ team: Team, slug: Slug }),
  needsTeam: true,
  method: 'GET',
  route: '/api/teams/:slug/repo/blob',
  request: (i) => ({ params: { slug: i.team as string }, query: { path: `skills/${i.slug}/SKILL.md` } }),
  answer: (body) => ({ path: (body as { path?: string }).path, text: (body as { content?: string }).content }),
});

export const skillsPropose = operation({
  name: 'skills.propose',
  description:
    'Proposes a new skill, or a change to one, by sending its whole SKILL.md: a how-to written for bots (when to use it, the steps, what to check). It is filed as a proposal in the person\'s name; a lead of the team looks at the lines that change and applies them. Read the skill first with skills.read when changing one. Give apply: true only if the person asked for it to take effect now and may apply it themselves; that waits for a second person to approve, and a copy of the skill as it was is saved under backups/ first.',
  kind: 'write',
  approval: (i) => (i.apply === true ? 'always' : 'never'),
  input: z.strictObject({ team: Team, slug: Slug.describe('The skill\'s folder name.'), text: text('The whole SKILL.md.'), summary: z.string().trim().max(200).optional().describe('One line for the reviewer: what changes and why.'), apply: z.boolean().optional() }),
  needsTeam: true,
  method: 'POST',
  route: '/api/teams/:slug/proposals',
  backup: (i) => (i.apply === true ? [`skills/${i.slug}/SKILL.md`] : []),
  request: (i) => ({
    params: { slug: i.team as string },
    body: { path: `skills/${i.slug}/SKILL.md`, op: 'put', content: i.text, title: i.summary ?? `Skill ${i.slug}`, note: NOTE, ...(i.apply === true ? { applyNow: true } : {}) },
  }),
  card: (i) => ({ summary: `Apply at once the skill ${i.slug} in team ${i.team}`, preview: { team: i.team, skill: i.slug, summary: i.summary ?? null } }),
  answer: proposalLine,
});

export const FILE_OPERATIONS = [botsList, botsRead, botsPropose, skillsList, skillsRead, skillsPropose];
