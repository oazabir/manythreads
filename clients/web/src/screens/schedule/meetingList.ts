import type { MeetingSummary } from '@manythreads/shared';

/*
 * The list of meeting threads beside the calendar (Schedule): every call of the person's teams, the live ones first and then the ended ones, newest first, in groups by
 * day. Pure, so a test can read it.
 */

export interface MeetingRow {
  id: string;
  title: string;
  teamId: string | null;
  startedAt: string;
  endedAt: string | null;
  live: boolean;
  kind: 'audio' | 'video';
  /** People in the room now (live), or null for an ended call. */
  presentCount: number | null;
}

export function rowOf(s: MeetingSummary): MeetingRow {
  const m = s.meeting;
  return {
    id: m.id,
    title: m.title,
    teamId: m.teamId,
    startedAt: m.startedAt,
    endedAt: m.endedAt,
    live: m.state === 'live',
    kind: m.kind,
    presentCount: m.state === 'live' ? s.present.length : null,
  };
}

/** Live first, then by start, newest first; the same call listed twice (a live one that ended between two reads) is kept once. */
export function orderMeetings(rows: readonly MeetingRow[]): MeetingRow[] {
  const seen = new Map<string, MeetingRow>();
  for (const r of rows) {
    const had = seen.get(r.id);
    if (!had || (had.live && !r.live)) seen.set(r.id, r);
  }
  return [...seen.values()].sort((a, b) => Number(b.live) - Number(a.live) || Date.parse(b.startedAt) - Date.parse(a.startedAt) || (a.id < b.id ? 1 : -1));
}

/** Rows that match the words typed (title, case-insensitive); an empty box keeps all. */
export function filterMeetings(rows: readonly MeetingRow[], query: string, teamHidden: (teamId: string | null) => boolean = () => false): MeetingRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((r) => !teamHidden(r.teamId) && (q === '' || r.title.toLowerCase().includes(q)));
}

/** "Live now", "Today", "Yesterday", or the date. `now` is a time in ms. */
export function dayHeading(iso: string, now: number): string {
  const d = new Date(iso);
  const today = new Date(now);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

export interface MeetingGroup {
  heading: string;
  rows: MeetingRow[];
}

export function groupMeetings(rows: readonly MeetingRow[], now: number): MeetingGroup[] {
  const groups: MeetingGroup[] = [];
  for (const r of rows) {
    const heading = r.live ? 'Live now' : dayHeading(r.startedAt, now);
    const last = groups[groups.length - 1];
    if (last && last.heading === heading) last.rows.push(r);
    else groups.push({ heading, rows: [r] });
  }
  return groups;
}
