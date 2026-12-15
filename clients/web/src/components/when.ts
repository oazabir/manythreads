/**
 * One way to write a moment in Settings (P56-01): "9 Dec 2026, 20:15 UTC" for a stamp, "2 days ago" beside it for how long ago.
 * Always UTC and always with the zone, so two pages never read as two different times.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const two = (n: number): string => String(n).padStart(2, '0');

export function formatStamp(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC`;
}

/** The day only: "9 Dec 2026". */
export function formatDay(value: string | number | Date | null | undefined): string {
  const s = formatStamp(value);
  return s ? s.slice(0, s.indexOf(',')) : '';
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago"; after 30 days the day itself. `now` is for tests. */
export function ago(value: string | number | Date | null | undefined, now: number = Date.now()): string {
  if (value === null || value === undefined || value === '') return '';
  const t = (value instanceof Date ? value : new Date(value)).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d <= 30) return `${d} day${d === 1 ? '' : 's'} ago`;
  return formatDay(t);
}
