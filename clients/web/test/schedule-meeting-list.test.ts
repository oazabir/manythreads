import { describe, expect, it } from 'vitest';
import { dayHeading, filterMeetings, groupMeetings, orderMeetings, type MeetingRow } from '../src/screens/schedule/meetingList';

const row = (id: string, startedAt: string, extra: Partial<MeetingRow> = {}): MeetingRow => ({
  id, title: `Meeting ${id}`, teamId: 't1', startedAt, endedAt: extra.live ? null : startedAt, live: false, kind: 'audio', presentCount: null, ...extra,
});

describe('the meeting threads beside the calendar', () => {
  it('lists live calls first, then the rest newest first, each call once', () => {
    const out = orderMeetings([
      row('a', '2026-12-01T10:00:00Z'),
      row('b', '2026-12-03T10:00:00Z'),
      row('c', '2026-12-02T10:00:00Z', { live: true, endedAt: null, presentCount: 2 }),
      row('c', '2026-12-02T10:00:00Z'), // the same call, read again after it ended
    ]);
    expect(out.filter((r) => r.id === 'c')).toHaveLength(1);
    expect(out.find((r) => r.id === 'c')?.live).toBe(false);
    expect(out.map((r) => r.id)).toEqual(['b', 'c', 'a']);
  });

  it('keeps a live call above older ones', () => {
    const out = orderMeetings([row('old', '2026-12-05T10:00:00Z'), row('now', '2026-12-01T10:00:00Z', { live: true, endedAt: null })]);
    expect(out[0]?.id).toBe('now');
  });

  it('filters by title and by hidden team', () => {
    const rows = [row('a', '2026-12-01T10:00:00Z', { title: 'Sprint review' }), row('b', '2026-12-01T11:00:00Z', { title: 'Retro', teamId: 't2' })];
    expect(filterMeetings(rows, ' sprint ').map((r) => r.id)).toEqual(['a']);
    expect(filterMeetings(rows, '', (t) => t === 't2').map((r) => r.id)).toEqual(['a']);
    expect(filterMeetings(rows, '')).toHaveLength(2);
  });

  it('names the days', () => {
    const now = new Date(2026, 11, 6, 15, 0).getTime();
    expect(dayHeading(new Date(2026, 11, 6, 9, 0).toISOString(), now)).toBe('Today');
    expect(dayHeading(new Date(2026, 11, 5, 23, 0).toISOString(), now)).toBe('Yesterday');
  });

  it('groups by day with the live calls under their own heading', () => {
    const now = new Date(2026, 11, 6, 15, 0).getTime();
    const groups = groupMeetings(
      [
        row('l', new Date(2026, 11, 6, 14, 0).toISOString(), { live: true, endedAt: null }),
        row('t', new Date(2026, 11, 6, 9, 0).toISOString()),
        row('y', new Date(2026, 11, 5, 9, 0).toISOString()),
      ],
      now,
    );
    expect(groups.map((g) => g.heading)).toEqual(['Live now', 'Today', 'Yesterday']);
  });
});
