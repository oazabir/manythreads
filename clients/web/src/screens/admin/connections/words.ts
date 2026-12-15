import { CONNECTOR_CATALOG, connectorEntry, type ConnectionPersonRow, type ConnectorHealthRow } from '@manythreads/shared';
import type { StatusTone } from '../../../components/StatusBadge';
import { formatDay } from '../../../components/when';

/*
 * The plain words of the admin page for connected apps (PLAN Bundle D, P16-11). Counts, states and service names only: nothing here ever holds an account address or a token.
 * The workspace page is "Connected apps". A person's own sign-ins are on "My connections" (Account), a team's on its own "Connections" page (team settings).
 */

const EXTRA: Readonly<Record<string, string>> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
  slack: 'Slack',
  discord: 'Discord',
  email: 'Email',
  // the services a knowledge source reads (their ids are not catalog connectors)
  google_drive: 'Google Drive',
  onedrive: 'OneDrive',
  sharepoint: 'SharePoint',
  dropbox: 'Dropbox',
  box: 'Box',
  confluence: 'Confluence',
  notion: 'Notion',
};

/** Reasons the server gives that read badly as they are; every other reason is shown as given, with its underscores as spaces. */
const REASON_WORDS: Readonly<Record<string, string>> = { not_everyone_on_team: 'held back, not everyone on the team has access' };

/** The name people know a connector by: the catalog's, else a few chat apps, else its id with a capital. */
export function connectorName(id: string): string {
  const known = connectorEntry(id)?.label ?? EXTRA[id];
  if (known) return known;
  const spaced = id.replace(/[_-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A few service ids that a capital and spaces do not make into a name. */
const SERVICE_WORDS: Readonly<Record<string, string>> = {
  google_drive: 'Google Drive',
  onedrive: 'OneDrive',
  sharepoint: 'SharePoint',
  calendar_write: 'Calendar (add and change events)',
  calendar_free_busy: 'Calendar (free and busy times)',
};

/** `drive` -> `Drive`, `onedrive` -> `OneDrive`: the id with a capital and no underscores, unless it has a name of its own. */
export function serviceName(id: string): string {
  const known = SERVICE_WORDS[id];
  if (known) return known;
  const spaced = id.replace(/[_-]+/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export const servicesLine = (services: readonly string[]): string => (services.length === 0 ? 'No services listed' : services.map(serviceName).join(', '));

export type PersonState = 'ok' | 'needs_reconnect' | 'disabled';
export const stateLook = (state: PersonState): { tone: StatusTone; label: string } =>
  state === 'ok' ? { tone: 'ok', label: 'Working' } : state === 'needs_reconnect' ? { tone: 'warn', label: 'Has to sign in again' } : { tone: 'off', label: 'Switched off' };

/** "Used on 12 Oct 2026", or "Not used yet" for a sign-in no bot has called. The server counts by day, so no time of day is shown. */
export function lastUsedLine(iso: string | null): string {
  if (!iso) return 'Not used yet';
  const day = formatDay(`${iso.slice(0, 10)}T00:00:00Z`);
  return day === '' ? 'Not used yet' : `Used on ${day}`;
}

export type Area = 'connections' | 'webhooks' | 'knowledge' | 'bridges';
/** What each group of rows is called, and what its numbers count. */
export const AREAS: ReadonlyArray<{ area: Area; title: string; people: string; shared: string | null; calls: string; failures: string }> = [
  { area: 'connections', title: 'Apps people and teams connected', people: 'People connected', shared: 'Team connections', calls: 'Calls this week', failures: 'Failed' },
  { area: 'webhooks', title: 'Incoming webhooks', people: 'Endpoints', shared: null, calls: 'Deliveries this week', failures: 'Refused or failed' },
  { area: 'knowledge', title: 'Knowledge sources', people: 'Sources', shared: null, calls: 'Reads this week', failures: 'Failed' },
  { area: 'bridges', title: 'Chat apps', people: 'Accounts', shared: null, calls: 'Messages this week', failures: 'Failed' },
];

/** "3 bad signature, 1 unknown" for the reasons a webhook delivery was refused. Reasons are words from the server, shown as given. */
export function refusedLine(reasons: Readonly<Record<string, number>>): string | null {
  const parts = Object.entries(reasons)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([why, n]) => `${String(n)} ${REASON_WORDS[why] ?? why.replace(/[_-]+/g, ' ')}`);
  return parts.length === 0 ? null : parts.join(', ');
}

/** The lastUsedAt of a health row is a day at midnight UTC; show the day. */
export const lastDayLine = (iso: string | null): string => (iso ? lastUsedLine(iso).replace('Used on ', '') : 'Never');

/** What the admin can do about a problem, in numbers: sign-ins to redo and calls that failed this week, over every row of the connections area. */
export function healthTotals(rows: readonly ConnectorHealthRow[]): { reconnect: number; failed: number; services: string[] } {
  const hit = rows.filter((r) => r.area === 'connections' && (r.needsReconnect > 0 || r.failures7d > 0));
  return {
    reconnect: rows.filter((r) => r.area === 'connections').reduce((n, r) => n + r.needsReconnect, 0),
    failed: rows.reduce((n, r) => n + r.failures7d, 0),
    services: hit.map((r) => connectorName(r.connector)),
  };
}

/** The address of the People tab, narrowed to one service and/or to the sign-ins that have to be redone. */
export function peopleHref(connector?: string, state?: PersonState): string {
  const q = new URLSearchParams({ tab: 'people' });
  if (connector) q.set('q', connectorName(connector));
  if (state) q.set('state', state);
  return `/settings/workspace/connections?${q.toString()}`;
}

/** The People tab's filter: a word in the person's or the service's name, and optionally one state. */
export function filterPeople(rows: readonly ConnectionPersonRow[], term: string, state: PersonState | null): ConnectionPersonRow[] {
  const t = term.trim().toLowerCase();
  return rows.filter((r) => (state === null || r.state === state) && (t === '' || r.personName.toLowerCase().includes(t) || connectorName(r.connector).toLowerCase().includes(t)));
}

/**
 * The apps people could connect (the ones that work today) that no row mentions yet, by name. Servers (SSH, Kubernetes) are not apps, and chat apps are set up on the Chat apps page,
 * so neither is listed.
 */
export function notConnectedYet(rows: readonly ConnectorHealthRow[]): string[] {
  const used = new Set(rows.map((r) => r.connector));
  return CONNECTOR_CATALOG.filter((e) => e.status === 'available' && !used.has(e.id) && e.kind !== 'ssh' && e.kind !== 'kubernetes' && e.categories[0] !== 'chat').map((e) => e.label);
}

/** The state filter of the People tab as it is written in the address; anything else means no filter. */
export const stateFromParam = (v: string | null): PersonState | null => (v === 'needs_reconnect' || v === 'disabled' || v === 'ok' ? v : null);
