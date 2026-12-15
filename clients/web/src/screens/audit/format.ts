import { formatStamp } from '../../components/when';
import { AUDIT_ACTIONS, auditActionLabel, type AuditCategory, type AuditEntry, type AuditOutcome, type ExportAuditRequest, type ListAuditQuery } from '@manythreads/shared';

// Words and request-building for the Audit screen. No React here, so it is unit tested.

export interface AuditFilters {
  actor: string;
  category: '' | AuditCategory;
  action: string;
  team: string;
  outcome: '' | AuditOutcome;
  /** The search words (the server looks in names, targets, reasons and the action's plain words). */
  q: string;
  /** A ready-made time range ("the last 7 days"), `custom` when `from` and `to` are used, empty for all time. */
  range: AuditRange;
  /** `YYYY-MM-DD` as a date input gives it, read as a day in UTC (the zone the table shows); empty for no bound. Used with `range: 'custom'`. */
  from: string;
  to: string;
}

export type AuditRange = '' | '24h' | '7d' | '30d' | 'custom';

export const NO_FILTERS: AuditFilters = { actor: '', category: '', action: '', team: '', outcome: '', q: '', range: '', from: '', to: '' };

export const RANGE_LABELS: Record<Exclude<AuditRange, ''>, string> = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days', custom: 'Custom' };
const RANGE_HOURS = { '24h': 24, '7d': 7 * 24, '30d': 30 * 24 } as const;

/** How many filters are set (the number on the phone's Filters button); the range counts once, the Who chip and the rest one each. */
export function filterCount(f: AuditFilters): number {
  return [f.actor, f.category, f.action, f.team, f.outcome, f.q.trim(), f.range].filter((v) => v !== '').length;
}

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  sign_in: 'Sign-in',
  people: 'People and teams',
  content: 'Content',
  bots: 'Bots',
  approvals: 'Approvals',
  guardrails: 'Guardrails',
  memory: 'Memory',
  access: 'Access',
  settings: 'Settings',
  system: 'System',
};

export const OUTCOME_LABELS: Record<AuditOutcome, string> = { ok: 'Done', denied: 'Refused', failed: 'Failed', withheld: 'Withheld' };

/**
 * A calendar day (plus `plusDays`) in UTC, as an instant: the table shows every time in UTC, so a day filter is a UTC day too. Undefined when it is not a
 * day the server takes (a year before 0001 or after 9999, which a date input lets a person type, or a day that does not exist). `Date.UTC(99, ...)`
 * would mean 1999, so the year is set apart.
 */
function dayInstant(day: string, plusDays: number): string | undefined {
  const m = /^(\d{4,6})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return undefined;
  const year = Number(m[1]);
  const d = new Date(Date.UTC(2000, Number(m[2]) - 1, Number(m[3]) + plusDays));
  d.setUTCFullYear(year + (d.getUTCFullYear() - 2000));
  if (Number.isNaN(d.getTime()) || year < 1) return undefined;
  const iso = d.toISOString();
  return /^\d{4}-/.test(iso) && !iso.startsWith('0000') ? iso : undefined;
}

/** The start of a calendar day (UTC), as an instant. */
export const startOfDay = (day: string): string | undefined => dayInstant(day, 0);

/** The start of the day after `day`: the "to" bound is exclusive, so choosing a last day includes all of it. */
export const startOfNextDay = (day: string): string | undefined => dayInstant(day, 1);

/** The filters as the API's query (only what is set). `now` is for tests: a ready-made range counts back from it. */
export function toQuery(f: AuditFilters, now: Date = new Date()): Partial<ListAuditQuery> {
  const q: Partial<ListAuditQuery> = {};
  if (f.q.trim()) q.q = f.q.trim().slice(0, 80);
  if (f.actor) q.actor = f.actor;
  if (f.category) q.category = f.category;
  if (f.action) q.action = f.action;
  if (f.team) q.team = f.team;
  if (f.outcome) q.outcome = f.outcome;
  if (f.range === '24h' || f.range === '7d' || f.range === '30d') {
    q.from = new Date(now.getTime() - RANGE_HOURS[f.range] * 3_600_000).toISOString();
  } else if (f.range === 'custom') {
    const from = startOfDay(f.from);
    const to = startOfNextDay(f.to);
    if (from) q.from = from;
    if (to) q.to = to;
  }
  return q;
}

export function toExportRequest(f: AuditFilters, now: Date = new Date()): ExportAuditRequest {
  const rest: Record<string, unknown> = { ...toQuery(f, now) };
  delete rest['limit'];
  delete rest['cursor'];
  return rest as ExportAuditRequest;
}

/** The actions a category holds, in the order of the catalog, for the Action select. */
export function actionsIn(category: '' | AuditCategory): Array<{ value: string; label: string }> {
  return Object.entries(AUDIT_ACTIONS)
    .filter(([, a]) => category === '' || a.category === category)
    .map(([value, a]) => ({ value, label: a.label }));
}

export const actionWords = (e: Pick<AuditEntry, 'action'>): string => auditActionLabel(e.action);

/** "proposal TEAM.md", "person Nadia"; "-" when the row has no target. */
export function targetWords(e: Pick<AuditEntry, 'target'>): string {
  const { kind, label } = e.target;
  if (!kind) return '—';
  const noun = kind.replace(/_/g, ' ');
  return label ? `${noun}: ${label}` : noun;
}

export const outcomeWord = (o: AuditOutcome): string => OUTCOME_LABELS[o];

/** The file name for a download, from the day it was made. */
export const exportFileName = (now: Date): string => `manythreads-audit-${now.toISOString().slice(0, 10)}.ndjson`;

/** The shell commands that check a downloaded export, shown beside the Export button. */
export function verifyCommands(file: string): string[] {
  return [`base64 -d < ${file}.sig > ${file}.sig.bin`, `openssl pkeyutl -verify -pubin -inkey audit-key.pem -rawin -in ${file} -sigfile ${file}.sig.bin`];
}

// ---- folding: a run of the same thing by the same person ("Omar signed in ×7")

/** Consecutive rows with the same actor, action and outcome fold when each is within this long of the one before it. */
export const FOLD_WINDOW_MS = 10 * 60_000;

/**
 * A check that runs on a timer (the hourly check of a model key) writes the same row again and again, an hour apart, as the system. System rows that agree
 * in everything (what, to what, how it ended, the reason, the team) fold when each is within this long of the one before it, which is longer than an hourly timer.
 */
export const REPEAT_WINDOW_MS = 100 * 60_000;

export interface AuditGroup {
  /** The id of the newest row, which stays the same as older rows are loaded after it. */
  key: string;
  /** Newest first, as the server sends them; one row when nothing folded into it. */
  rows: AuditEntry[];
}

const actorKey = (e: Pick<AuditEntry, 'actor'>): string => `${e.actor.kind}|${e.actor.id ?? ''}|${e.actor.id ? '' : e.actor.name}`;
const thingKey = (e: Pick<AuditEntry, 'target' | 'reason' | 'team'>): string => `${e.target.kind ?? ''}|${e.target.id ?? ''}|${e.target.label ?? ''}|${e.reason ?? ''}|${e.team?.id ?? ''}`;

/**
 * Folds the rows (newest first) into groups: neighbours with the same actor, action and outcome, each within `windowMs` of the one next to it, make
 * one group; so do the system's neighbours that also agree on the target, the reason and the team, each within `repeatMs` (a timer's row, an hour apart). Rows that
 * differ in anything else stay apart, and the order is never changed.
 */
export function foldAudit(rows: readonly AuditEntry[], windowMs: number = FOLD_WINDOW_MS, repeatMs: number = REPEAT_WINDOW_MS): AuditGroup[] {
  const groups: AuditGroup[] = [];
  for (const row of rows) {
    const g = groups[groups.length - 1];
    const prev = g?.rows[g.rows.length - 1];
    const gap = prev ? Math.abs(Date.parse(prev.occurredAt) - Date.parse(row.occurredAt)) : Infinity;
    const same = prev !== undefined && actorKey(prev) === actorKey(row) && prev.action === row.action && prev.outcome === row.outcome;
    if (g && prev && same && (gap <= windowMs || (prev.actor.kind === 'system' && gap <= repeatMs && thingKey(prev) === thingKey(row)))) {
      g.rows.push(row);
    } else {
      groups.push({ key: row.id, rows: [row] });
    }
  }
  return groups;
}

/** The oldest and the newest time of a group, in that order ("from 12:41 to 18:41"). */
export function foldSpan(g: AuditGroup): { from: string; to: string } {
  return { from: g.rows[g.rows.length - 1]!.occurredAt, to: g.rows[0]!.occurredAt };
}

/** An action's label as the middle of a sentence: "Signed in" becomes "signed in"; a label that opens with a name or acronym is left alone. */
const sentenceCase = (label: string): string => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);

/** "Omar signed in ×7" for a folded group, the plain sentence for a single row. */
export function foldLabel(g: AuditGroup): string {
  const first = g.rows[0]!;
  const base = `${first.actor.name} ${sentenceCase(actionWords(first))}`;
  return g.rows.length > 1 ? `${base} ×${g.rows.length}` : base;
}

/** What a group was done to: the one thing when all the rows agree, else how many different things. */
export function foldTarget(g: AuditGroup): string {
  const words = new Set(g.rows.map(targetWords));
  return words.size === 1 ? [...words][0]! : `${words.size} different things`;
}

export interface ActorChip {
  id: string;
  name: string;
}

/** The people who appear most in these rows, most first (a tie keeps the order of first appearance), for the Who chips. Bots and the system are not chips. */
export function topActors(rows: readonly AuditEntry[], limit = 5): ActorChip[] {
  const seen = new Map<string, { name: string; n: number }>();
  for (const r of rows) {
    if (r.actor.kind !== 'person' || !r.actor.id) continue;
    const have = seen.get(r.actor.id);
    if (have) have.n += 1;
    else seen.set(r.actor.id, { name: r.actor.name, n: 1 });
  }
  return [...seen.entries()]
    .sort((a, b) => b[1].n - a[1].n)
    .slice(0, limit)
    .map(([id, v]) => ({ id, name: v.name }));
}

// ---- the details of one row, and the CSV file

/** What a row's detail holds, as label and value pairs. The log keeps no address or browser of the client (it is content-blind, docs/plugins/audit.md), so those are not here. */
export function rowDetails(e: AuditEntry): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [
    { label: 'Row id', value: e.id },
    { label: 'Action code', value: e.action },
    { label: 'Group', value: CATEGORY_LABELS[e.category] },
    { label: 'Who', value: `${e.actor.name} (${e.actor.kind}${e.actor.id ? `, id ${e.actor.id}` : ''})` },
  ];
  if (e.target.kind) out.push({ label: 'To what', value: [e.target.kind.replace(/_/g, ' '), e.target.label, e.target.id ? `id ${e.target.id}` : null].filter(Boolean).join(' · ') });
  if (e.team) out.push({ label: 'Team', value: `${e.team.name} (id ${e.team.id})` });
  if (e.reason) out.push({ label: 'Reason', value: e.reason });
  out.push({ label: 'Recorded from', value: e.source === 'memory_retain_log' ? 'the memory log' : 'the event log' });
  return out;
}

/** One CSV field: quoted when it holds a comma, a quote or a line break, and a leading `=`, `+`, `-` or `@` is defused so a spreadsheet never runs it as a formula. */
export function csvField(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CSV_HEADER = ['When (UTC)', 'Who', 'Who is', 'Did what', 'To what', 'Team', 'Outcome', 'Reason', 'Row id'] as const;

/** The rows as a CSV file, oldest first (the order a reader follows a story in). */
export function auditCsv(rows: readonly AuditEntry[]): string {
  const lines = [CSV_HEADER.map(csvField).join(',')];
  for (const e of [...rows].reverse()) {
    lines.push(
      [formatStamp(e.occurredAt), e.actor.name, e.actor.kind, actionWords(e), targetWords(e), e.team?.name ?? '', outcomeWord(e.outcome), e.reason ?? '', e.id].map((v) => csvField(String(v))).join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

/** The file name of a CSV download, from the day it was made. */
export const csvFileName = (now: Date): string => `manythreads-audit-${now.toISOString().slice(0, 10)}.csv`;

/** The most rows one CSV download reads (it pages through the log 200 at a time); the signed export goes further. */
export const CSV_MAX_ROWS = 5000;
