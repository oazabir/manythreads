/*
 * The plain words and small rules of the team settings pages (P56-01): the roster, the template, the channels and the connections. Kept apart from the screens so a
 * test can read them. Nothing here touches the network.
 */
import { plural } from '../rosterWords';
import { ago, formatDay, formatStamp } from '../../components/when';

/** The role words, one place: the roster's select, its read-only cell and its help line use them. */
export const ROLE_WORDS: Readonly<Record<'lead' | 'member', string>> = { lead: 'Team lead', member: 'Member' };

export const ROLE_HELP = 'A team lead can add and remove people, set roles and tags, and change the team’s bots. A member can read and post in the team’s channels.';

export const TAG_HELP = 'A tag names a group. Write @on-call in a message to mention everyone who has the tag on-call; a bot can also hand work to them.';

/** The lede of the roster: the real counts, people and bots. */
export function rosterLede(people: number, bots: number | null): string {
  const parts = [plural(people, 'person', 'people')];
  if (bots !== null) parts.push(plural(bots, 'bot', 'bots'));
  return `${parts.join(' and ')}. This team’s memory is kept apart and is not readable from other teams.`;
}

/** The one-line link on the roster. */
export const templateLinkText = (name: string, version: number): string => `Created from the ${name} template (v${String(version)}).`;

/** How a name is compared between the template ("#general") and the live channel ("general"). */
export const channelKey = (name: string): string => name.replace(/^#/, '').trim().toLowerCase();

export type TemplateShape = {
  channels: ReadonlyArray<{ name: string }>;
  bots: ReadonlyArray<{ slug: string; name: string }>;
  roleTags: readonly string[];
};
export type LiveShape = {
  /** the live (not archived) channel names, with or without the `#` */
  channels: readonly string[];
  /** the live bots' slugs */
  bots: readonly string[];
  /** the tags the team defines, `role:on-call` */
  tags: readonly string[];
};
export type Drift = {
  missingChannels: string[];
  missingBots: Array<{ slug: string; name: string }>;
  missingTags: string[];
  extraChannels: string[];
  extraBots: string[];
  inSync: boolean;
};

/** What the template names that the live team does not have, and what the live team has that the template does not name. Extras are not a fault: they are listed so nothing looks hidden. */
export function templateDrift(def: TemplateShape, live: LiveShape): Drift {
  const liveChannels = new Set(live.channels.map(channelKey));
  const defChannels = new Set(def.channels.map((c) => channelKey(c.name)));
  const liveBots = new Set(live.bots);
  const defBots = new Set(def.bots.map((b) => b.slug));
  const liveTags = new Set(live.tags);
  const missingChannels = def.channels.map((c) => c.name).filter((n) => !liveChannels.has(channelKey(n)));
  const missingBots = def.bots.filter((b) => !liveBots.has(b.slug)).map((b) => ({ slug: b.slug, name: b.name }));
  const missingTags = def.roleTags.filter((t) => !liveTags.has(t));
  const extraChannels = live.channels.filter((n) => !defChannels.has(channelKey(n)));
  const extraBots = live.bots.filter((s) => !defBots.has(s));
  return { missingChannels, missingBots, missingTags, extraChannels, extraBots, inSync: missingChannels.length + missingBots.length + missingTags.length === 0 };
}

export const driftCount = (d: Drift): number => d.missingChannels.length + d.missingBots.length + d.missingTags.length;

/** "Applied to Engineering on 9 Dec 2026, 20:15 UTC, version v1." */
export function appliedLine(teamName: string, appliedAt: string, version: number): string {
  const when = formatStamp(appliedAt);
  return `Applied to ${teamName}${when ? ` on ${when}` : ''}, version v${String(version)}.`;
}

/** What the page says about versions: the team's copy against the newest the server ships. `null` shipped means the server could not say. */
export function versionLine(applied: number, shipped: number | null): { newer: boolean; text: string } {
  if (shipped === null) return { newer: false, text: `This team holds version v${String(applied)} of the template.` };
  if (shipped > applied) return { newer: true, text: `A newer version, v${String(shipped)}, is available. This team holds v${String(applied)}.` };
  return { newer: false, text: `This is the newest version, v${String(applied)}.` };
}

/** The channel row's member words. */
export const memberWords = (n: number): string => plural(n, 'member', 'members');

/** The members column of a channel row: a count, and a reason when nobody is in it. */
export function membersLine(n: number, isPrivate: boolean): string {
  if (n > 0) return memberWords(n);
  return isPrivate ? 'Nobody is in it' : 'Nobody has joined yet';
}

/** How many archived channels are listed at a time. */
export const ARCHIVED_PAGE = 20;

/** The archived channels that match what was typed (part of the name or the purpose, any case); everything for an empty box. */
export function matchChannels<T extends { name: string; purpose: string }>(list: readonly T[], typed: string): T[] {
  const q = typed.trim().toLowerCase().replace(/^#/, '');
  if (q === '') return [...list];
  return list.filter((c) => c.name.toLowerCase().includes(q) || c.purpose.toLowerCase().includes(q));
}

/** A channel's visibility word. */
export const visibilityWord = (isPrivate: boolean): string => (isPrivate ? 'Private' : 'Public');

/** "Last message 2 days ago". */
export const activityWords = (iso: string, now?: number): string => {
  const t = ago(iso, now);
  return t === '' ? '' : `Last message ${t}`;
};

// ---- connections ----

export type BotUse = { slug: string; name: string; tools: readonly string[] };

/** The line that says which bots use a connection. */
export function usedByLine(bots: readonly BotUse[]): string {
  if (bots.length === 0) return 'No bot uses this connection yet.';
  const names = bots.map((b) => b.name);
  if (bots.length <= 3) return `Used by ${names.join(', ')}.`;
  return `Used by ${names.slice(0, 3).join(', ')} and ${plural(bots.length - 3, 'other', 'others')}.`;
}

/** What the confirmation says before a connection is removed or switched off. */
export function loseToolsSentence(bots: readonly BotUse[]): string {
  if (bots.length === 0) return 'No bot uses it now.';
  const tools = new Set(bots.flatMap((b) => b.tools));
  const n = tools.size;
  return `${plural(bots.length, 'bot uses', 'bots use')} this: ${bots.map((b) => b.name).join(', ')}. ${bots.length === 1 ? 'It' : 'They'} will lose ${n === 0 ? 'these tools' : plural(n, 'tool', 'tools')}.`;
}

/** A day (`YYYY-MM-DD`, UTC) as "today", "yesterday" or "3 Dec 2026". */
export function dayWords(day: string, now: number = Date.now()): string {
  const today = new Date(now).toISOString().slice(0, 10);
  if (day === today) return 'today';
  if (day === new Date(now - 86_400_000).toISOString().slice(0, 10)) return 'yesterday';
  return formatDay(`${day}T00:00:00Z`);
}

/** "Stored by Omar on 3 Dec 2026 · last used yesterday". Parts that are not known are left out. */
export function storedLine(use: { ownerName: string | null; credentialStoredAt: string | null; lastUsedOn: string | null } | undefined, now?: number): string {
  if (!use) return '';
  const parts: string[] = [];
  const on = use.credentialStoredAt ? formatDay(use.credentialStoredAt) : '';
  if (use.credentialStoredAt) parts.push(`Stored${use.ownerName ? ` by ${use.ownerName}` : ''} on ${on}`);
  else if (use.ownerName) parts.push(`Set up by ${use.ownerName}`);
  if (use.lastUsedOn) parts.push(`last used ${dayWords(use.lastUsedOn, now)}`);
  else if (use.credentialStoredAt) parts.push('not used yet');
  return parts.join(' · ');
}

/** What the state pill on a connection means, so it is not read as a result of a test. */
export const STATE_TITLE: Readonly<Record<string, string>> = {
  On: 'Switched on, with a credential stored. The server does not test the connection by itself, so this does not say the service answered.',
  Off: 'Switched off. No bot is offered its tools.',
  Expired: 'The end date has passed. No bot is offered its tools until the credential is renewed.',
  'Needs a credential': 'Nothing is stored yet, so it cannot be switched on.',
};
