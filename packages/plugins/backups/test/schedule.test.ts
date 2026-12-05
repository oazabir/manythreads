import { describe, expect, it } from 'vitest';
import { dueSlot, latestSlot, nextSlot } from '../src/schedule.ts';

const at = (iso: string): Date => new Date(iso);
const ALL = [0, 1, 2, 3, 4, 5, 6];

describe('backup slots', () => {
  it('finds the slot just passed and the next one, to the minute', () => {
    const now = at('2026-12-05T10:00:00Z'); // a Saturday
    expect(latestSlot(now, ALL, 2, 15)?.toISOString()).toBe('2026-12-05T02:15:00.000Z');
    expect(nextSlot(now, ALL, 2, 15)?.toISOString()).toBe('2026-12-06T02:15:00.000Z');
    expect(latestSlot(at('2026-12-05T02:15:00Z'), ALL, 2, 15)?.toISOString()).toBe('2026-12-05T02:15:00.000Z');
    expect(nextSlot(at('2026-12-05T02:15:00Z'), ALL, 2, 15)?.toISOString()).toBe('2026-12-06T02:15:00.000Z');
  });

  it('keeps to the chosen weekdays and returns null for none', () => {
    const now = at('2026-12-05T10:00:00Z'); // Saturday
    expect(latestSlot(now, [3], 4, 30)?.toISOString()).toBe('2026-12-02T04:30:00.000Z'); // Wednesday
    expect(nextSlot(now, [3], 4, 30)?.toISOString()).toBe('2026-12-09T04:30:00.000Z');
    expect(latestSlot(now, [], 4, 30)).toBeNull();
    expect(nextSlot(now, [], 4, 30)).toBeNull();
  });

  it('is due inside the catch-up window only, never for a slot before the schedule was set, never when off', () => {
    const base = { enabled: true, weekdays: ALL, hour: 2, minute: 15, baselineAt: at('2026-12-01T00:00:00Z') };
    expect(dueSlot(at('2026-12-05T02:16:00Z'), base)?.toISOString()).toBe('2026-12-05T02:15:00.000Z');
    expect(dueSlot(at('2026-12-05T07:00:00Z'), base)?.toISOString()).toBe('2026-12-05T02:15:00.000Z'); // the server was down: it still runs within six hours
    expect(dueSlot(at('2026-12-05T09:00:00Z'), base)).toBeNull(); // too late
    expect(dueSlot(at('2026-12-05T02:16:00Z'), { ...base, baselineAt: at('2026-12-05T02:15:00Z') })).toBeNull(); // set just at the slot
    expect(dueSlot(at('2026-12-05T02:16:00Z'), { ...base, enabled: false })).toBeNull();
  });
});
