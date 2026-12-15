import type { UsageBudget, UsageDay, UsageRange, UsageTotals } from '@manythreads/shared';
import { formatDay } from '../../components/when';

/** How far back the usage pages can look, in the words a person picks from. */
export const RANGES: ReadonlyArray<{ days: number; label: string }> = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: 365, label: 'A year' },
];

/** Dollars the way a bill reads: cents, and "under 1 cent" instead of a misleading $0.00. */
export function usd(n: number): string {
  if (n > 0 && n < 0.01) return 'under $0.01';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** A money figure for a reader who may not have it (the server sends null): say so instead of drawing a zero. */
export const usdOrHidden = (n: number | null): string => (n === null ? 'Admins only' : usd(n));

export const count = (n: number): string => n.toLocaleString('en-US');

export function percent(share: number | null): string {
  if (share === null) return 'none yet';
  const p = share * 100;
  return `${p < 10 && p > 0 ? p.toFixed(1) : Math.round(p)}%`;
}

export function perAnswer(n: number | null): string {
  return n === null ? 'none yet' : n.toFixed(1);
}

/** How long an approval waited, in the biggest unit that reads naturally. */
export function waitText(seconds: number | null): string {
  if (seconds === null) return 'none yet';
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

/** A bar's height as a share of the tallest bar, in whole percent; a non-zero value always shows at least a sliver. */
export function barHeight(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(100, Math.max(3, Math.round((value / max) * 100)));
}

/** The failed part of a bar, as a share of the bar. */
export function failedShare(failed: number, total: number): number {
  return total <= 0 ? 0 : Math.min(100, Math.round((failed / total) * 100));
}

export interface BudgetView {
  /** 0 to 100, for the bar. */
  fill: number;
  tone: 'ok' | 'warn' | 'alert';
  text: string;
}

/** The first day of the month after `iso` (an ISO instant), as an ISO day: when a monthly budget starts over. */
export function nextMonthStart(iso: string): string {
  const d = new Date(iso);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
}

/**
 * The budget bar: how full the window is, a colour for the state, and a sentence that says which days it counts. A month budget counts from the first of the month,
 * so it is never the same period as the range the page is showing: the sentence says so with the dates.
 */
export function budgetView(b: UsageBudget): BudgetView {
  const share = b.limitUsd > 0 ? b.spentUsd / b.limitUsd : b.spentUsd > 0 ? 1 : 0;
  const tone = share >= 1 ? 'alert' : share >= 0.8 ? 'warn' : 'ok';
  const per = b.window === 'month' ? `since ${formatDay(b.since)}` : 'today';
  const text =
    share >= 1
      ? `${usd(b.spentUsd)} of ${usd(b.limitUsd)} ${per}: the limit is used up, so model calls are refused until the window resets.`
      : `${usd(b.spentUsd)} of ${usd(b.limitUsd)} ${per} (${percent(share)}).`;
  const resets = b.window === 'month' ? ` This budget counts the calendar month, in UTC, and starts over on ${formatDay(nextMonthStart(b.since))}.` : ' This budget counts the day, in UTC, and starts over at midnight.';
  return { fill: Math.min(100, Math.round(share * 100)), tone, text: text + resets };
}

/** "Last 30 days" for the picked range, and the dates it covers: "16 Nov 2026 to 15 Dec 2026". */
export function rangeWords(range: UsageRange): { name: string; dates: string } {
  const name = range.days === 1 ? 'today' : `the last ${range.days} days`;
  return { name, dates: range.days === 1 ? formatDay(range.until) : `${formatDay(range.since)} to ${formatDay(range.until)}` };
}

/** Approvals asked that no person decided inside the range: still waiting, expired (nobody answered), or decided on a day outside the range. Never below 0. */
export function undecidedApprovals(t: Pick<UsageTotals, 'approvalsAsked' | 'approvalsApproved' | 'approvalsDenied'>): number {
  return Math.max(0, t.approvalsAsked - t.approvalsApproved - t.approvalsDenied);
}

/**
 * When one day is far above all the others, a bar chart draws every other day as a sliver. Returns the height to cut the bars off at (a little above the second
 * tallest day) when the tallest day is more than three times the second, else null. Needs at least three days with something in them.
 */
export function outlierCap(values: readonly number[]): number | null {
  const up = values.filter((v) => v > 0).sort((a, b) => b - a);
  if (up.length < 3) return null;
  const [top, second] = [up[0]!, up[1]!];
  if (top <= second * 3) return null;
  return second * 1.15;
}

const daysWords = (n: number): string => `${n} ${n === 1 ? 'day' : 'days'}`;

/** A one-line text for a chart, for people who cannot see it. */
export function chartSummary(days: readonly UsageDay[], pick: (d: UsageDay) => number, unit: string): string {
  const total = days.reduce((n, d) => n + pick(d), 0);
  const busiest = days.reduce<UsageDay | null>((best, d) => (best === null || pick(d) > pick(best) ? d : best), null);
  if (days.length === 0 || total === 0) return `No ${unit} in this range.`;
  return `${count(Math.round(total))} ${unit} over ${daysWords(days.length)}; the busiest day was ${dayMonth(busiest!.day)}.`;
}

/** "3 Nov" for a UTC day: the day first, as the chart's bar labels read it. */
export function dayMonth(iso: string): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

const DAY_MS = 86_400_000;
const isoOf = (t: number): string => new Date(t).toISOString().slice(0, 10);

/**
 * The days a chart draws: exactly `rangeDays` of them, oldest first, ending on `until` (or on the last day given). A day the server left out
 * is a day with nothing in it, drawn as 0; a day outside the range is dropped.
 */
export function fillDays(days: readonly UsageDay[], rangeDays: number, until?: string): UsageDay[] {
  const end = until ?? days[days.length - 1]?.day ?? isoOf(Date.now());
  const parsed = new Date(`${end}T00:00:00.000Z`).getTime();
  const last = Number.isNaN(parsed) ? Date.parse(`${isoOf(Date.now())}T00:00:00.000Z`) : parsed; // a malformed day must not throw while drawing
  const byDay = new Map(days.map((d) => [d.day, d]));
  const moneyHidden = days.length > 0 && days.every((d) => d.spendUsd === null);
  const out: UsageDay[] = [];
  for (let i = rangeDays - 1; i >= 0; i -= 1) {
    const day = isoOf(last - i * DAY_MS);
    out.push(byDay.get(day) ?? { day, runs: 0, failedRuns: 0, toolCalls: 0, answers: 0, spendUsd: moneyHidden ? null : 0 });
  }
  return out;
}

/** What a bar says when it is focused or hovered, and what a screen reader reads: "3 Nov: 18 runs". */
export function barLabel(day: string, value: string, unit: string, failed = 0): string {
  return `${dayMonth(day)}: ${[value, unit].filter(Boolean).join(' ')}${failed > 0 ? ` (${count(failed)} failed)` : ''}`;
}

/** One CSV cell. A text that starts with `=`, `+`, `-`, `@`, a tab or a return gets a quote mark in front, so a spreadsheet never runs a bot's name as a formula. */
export function csvCell(v: string | number | null): string {
  if (v === null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(head: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number | null>>): string {
  return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export type SortDir = 'asc' | 'desc';

/** The rows in the order a column header asks for; a missing value (null) goes last either way, and equal rows keep their order. */
export function sortRows<T>(rows: readonly T[], value: (row: T) => string | number | null, dir: SortDir): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, v: value(row) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null) return a.v === b.v ? a.i - b.i : a.v === null ? 1 : -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v));
      return c !== 0 ? c * sign : a.i - b.i;
    })
    .map((x) => x.row);
}
