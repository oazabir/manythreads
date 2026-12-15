/*
 * The spend report's range (PLAN P5-08). A `<input type="date">` gives a calendar day; `llm_spend` is queried by
 * instant, with `until` exclusive. So the day chosen as *from* becomes the instant that starts it, and the day chosen as
 * *to* becomes the instant that starts the day after it — which is what makes "1st to the 31st" include the 31st rather
 * than stopping at its midnight.
 *
 * Kept apart from the component because it is the one part of the page with a rule worth asserting: an off-by-one day
 * would quietly hide a month's last day of spend from the number an admin reads as their budget total.
 */

const DAY_START = 'T00:00:00.000Z';
const ONE_DAY_MS = 86_400_000;

/** The instant a chosen calendar day starts (UTC), or undefined when the field was left empty. */
export const startOfDay = (day: string): string | undefined => (day ? new Date(`${day}${DAY_START}`).toISOString() : undefined);

/** The instant the day after the chosen one starts, so the whole chosen day falls inside the range. */
export const afterDay = (day: string): string | undefined => (day ? new Date(new Date(`${day}${DAY_START}`).getTime() + ONE_DAY_MS).toISOString() : undefined);

/** What the form sends: both days optional, and an empty field is left out rather than sent as an empty string. */
export function spendRange(since: string, until: string): { since?: string; until?: string } {
  const from = startOfDay(since);
  const to = afterDay(until);
  return { ...(from ? { since: from } : {}), ...(to ? { until: to } : {}) };
}

/** A number with thousands separators: 272967 becomes "272,967". */
export const count = (n: number): string => n.toLocaleString('en-US');

const dayString = (d: Date): string => d.toISOString().slice(0, 10);

/** This month so far as two calendar days (UTC): the first of the month and today. What the date boxes show before anyone changes them. */
export function monthToDate(now: Date): { since: string; until: string } {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { since: dayString(first), until: dayString(now) };
}

/**
 * How many days back from today the chosen range is, when the daily chart can draw exactly that range: it must end today (the chart's days always end today) and be 1 to 366 days
 * long. Null for any other range, and the chart then says it shows the last 30 days instead.
 */
export function chartWindow(since: string, until: string, today: string): number | null {
  if (!since || !until || until !== today || since > until) return null;
  const days = Math.round((Date.parse(`${until}T00:00:00.000Z`) - Date.parse(`${since}T00:00:00.000Z`)) / 86_400_000) + 1;
  return days >= 1 && days <= 366 ? days : null;
}
