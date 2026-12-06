import { NavContribution, sortNav } from '@manythreads/shared';

/*
 * The sidebar contract (SPEC section 3), in the order a person reaches for things (owner, 2026-12-06: most used first): Summaries (2) · Threads (5) · Drafts (6, only
 * while a draft exists) · Chat (8) · Approvals (10) · Channels (20) · Direct messages (25) · Files (30) · Schedule (33) · Boards (36) · Projects (40) · Bots (43) ·
 * Deliveries (46) · Org chart (50) · Jobs (53). The entries are a declarative `surface.nav` contribution list sorted by `order`; a plugin adds its own entry the same
 * way. Entries whose plugin is not loaded yet show their empty state.
 */
export const CORE_NAV: NavContribution[] = [
  // the daily digest (P37-06): what needs the person today; first in the list, for members (a guest has no digest)
  { id: 'summaries', order: 2, label: 'Summaries', kind: 'item', path: '/summaries', icon: 'summaries' },
  // the inbox of threads: where a person lands, and what they open most
  { id: 'threads', order: 5, label: 'Threads', kind: 'item', path: '/threads', icon: 'threads', badge: { source: 'threads.unread', tone: 'unread' } },
  // the messages not sent yet, from every box (owner, 2026-11-23); shown only while there is one
  { id: 'drafts', order: 6, label: 'Drafts', kind: 'item', path: '/drafts', icon: 'drafts' },
  { id: 'chat', order: 8, label: 'Chat', kind: 'item', path: '/chat', icon: 'chat', badge: { source: 'chat.unread', tone: 'unread' } },
  // Bookmarks is not a sidebar entry: its button sits at the top right, next to the bell (owner, 2026-11-25; bookmarks/BookmarksLink.tsx)
  { id: 'approvals', order: 10, label: 'Approvals', kind: 'item', path: '/approvals', icon: 'approvals', badge: { source: 'approvals.waiting', tone: 'quiet' } },
  { id: 'channels', order: 20, label: 'Channels', kind: 'group-list', guests: true },
  { id: 'direct-messages', order: 25, label: 'Direct messages', kind: 'header', emptyState: 'No conversations yet' },
  { id: 'files', order: 30, label: 'Files', kind: 'item', path: '/files', icon: 'files' },
  // the team schedule (P36-05): every team's appointments in one calendar
  { id: 'schedule', order: 33, label: 'Schedule', kind: 'item', path: '/schedule', icon: 'schedule' },
  { id: 'boards', order: 36, label: 'Boards', kind: 'item', path: '/boards', icon: 'boards' },
  { id: 'projects', order: 40, label: 'Projects', kind: 'header', path: '/projects', emptyState: 'No projects yet' },
  { id: 'bots', order: 43, label: 'Bots', kind: 'header', path: '/bots', emptyState: 'No bots yet' },
  // P35-05: the delivery dashboard
  { id: 'deliveries', order: 46, label: 'Deliveries', kind: 'item', path: '/deliveries', icon: 'deliveries' },
  { id: 'org', order: 50, label: 'Org chart', kind: 'item', path: '/org', icon: 'org' },
  { id: 'jobs', order: 53, label: 'Jobs', kind: 'item', path: '/jobs', icon: 'jobs' },
].map((c) => NavContribution.parse(c));

/** The entries the main list draws now: all of them, and Drafts only while there is a draft (or its page is open). */
export function mainNav(items: readonly NavContribution[], opts: { drafts: number; path: string }): NavContribution[] {
  return items.filter((i) => (i.id === 'drafts' ? opts.drafts > 0 || /\/drafts(\/|$)/.test(opts.path) : true));
}

/**
 * What the sidebar shows this person: sorted by order; a guest keeps only the entries that allow guests; an entry with `showWhen` only while that count is
 * above 0 (no core entry uses it now; a plugin's may).
 */
export function visibleNav(items: readonly NavContribution[], who: { guest: boolean }, counts: Readonly<Record<string, number>> = {}): NavContribution[] {
  return sortNav(items).filter((i) => (!who.guest || i.guests === true) && (i.showWhen === undefined || (counts[i.showWhen] ?? 0) > 0));
}

/** Where an entry leads for a team: `/files` is `/t/<team>/files`, `~/roster` is the team's settings page. */
export function navHref(item: NavContribution, teamSlug: string): string | null {
  if (!item.path) return null;
  if (item.path.startsWith('~/')) return `/settings/team/${teamSlug}/${item.path.slice(2)}`;
  return `/t/${teamSlug}${item.path}`;
}

/** The pill count for an entry, or null when its source has nothing (a count of zero shows nothing). */
export function navCount(item: NavContribution, counts: Readonly<Record<string, number>>): number | null {
  if (!item.badge) return null;
  const n = counts[item.badge.source];
  return typeof n === 'number' && n > 0 ? n : null;
}

/** The tone of an entry's badge: its own, except that Approvals turns `attention` (amber) while anything has waited over a day. */
export function navTone(item: NavContribution, counts: Readonly<Record<string, number>>): 'unread' | 'quiet' | 'attention' | 'mention' {
  if (item.badge?.source === 'approvals.waiting' && (counts['approvals.overdue'] ?? 0) > 0) return 'attention';
  return item.badge?.tone ?? 'unread';
}

export const channelPath = (teamSlug: string, name: string): string => `/t/${teamSlug}/c/${encodeURIComponent(name.replace(/^#/, ''))}`;

const SECTIONS = ['summaries', 'chat', 'threads', 'dms', 'activity', 'files', 'boards', 'org', 'jobs', 'approvals', 'projects', 'bots', 'recipes', 'memory', 'knowledge'] as const;

/* The person's meeting chats are listed in Chat (P37-07); `/t/<team>/meetings` redirects there, so it has no section or title of its own. */

/** Switching teams keeps the section (`/t/a/files` to `/t/b/files`); a channel or DM is a team's own, so it lands on Threads. */
export function teamSwitchPath(pathname: string, toSlug: string): string {
  const m = /^\/t\/[^/]+\/([^/]+)/.exec(pathname);
  const section = SECTIONS.find((s) => s === m?.[1]) ?? 'threads';
  return `/t/${toSlug}/${section}`;
}

const TITLES: Record<string, string> = { summaries: 'Summaries', chat: 'Chat', threads: 'Threads', drafts: 'Drafts', bookmarks: 'Bookmarks', schedule: 'Schedule', files: 'Files', boards: 'Boards', org: 'Org chart', jobs: 'Jobs', deliveries: 'Deliveries', approvals: 'Approvals', bots: 'Bots', recipes: 'Recipes', memory: 'Memory', knowledge: 'Knowledge', agents: 'Agents', projects: 'Projects', proposals: 'Proposals', search: 'Search', dms: 'Messages', activity: 'Activity' };

/** The header title of the shell for a path. */
export function viewTitle(pathname: string): string {
  if (pathname === '/files' || pathname.startsWith('/files/')) return 'Files';
  // a person's own Memory and Knowledge sit outside any team
  if (pathname === '/memory') return 'Memory';
  if (pathname === '/knowledge') return 'Knowledge';
  const m = /^\/t\/[^/]+\/([^/]+)(?:\/([^/]+))?/.exec(pathname);
  if (!m) return 'Home';
  const [, section = '', rest] = m;
  if (section === 'c' && rest) return `# ${decodeURIComponent(rest)}`;
  if (section === 'dm') return 'Direct message';
  if (section === 'chat' && rest) return 'Conversation';
  if (section === 'bots' && /^\/t\/[^/]+\/bots\/[^/]+\/chat\/?$/.test(pathname)) return 'Conversation';
  return TITLES[section] ?? 'Home';
}
