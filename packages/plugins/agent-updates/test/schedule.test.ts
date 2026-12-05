import { describe, expect, it } from 'vitest';
import { CATCH_UP_MS, dueSlot, latestSlot, nextSlot } from '../src/schedule.ts';

// 2026-12-05 is a Saturday (6). Sunday = 0.
const at = (iso: string): Date => new Date(iso);
const iso = (d: Date | null): string | null => d?.toISOString() ?? null;

describe('latestSlot and nextSlot', () => {
  it('finds the newest slot among several weekdays, and the next one', () => {
    const days = [1, 3, 5]; // Monday, Wednesday, Friday
    expect(iso(latestSlot(at('2026-12-05T10:00:00Z'), days, 4))).toBe('2026-12-04T04:00:00.000Z'); // Friday
    expect(iso(nextSlot(at('2026-12-05T10:00:00Z'), days, 4))).toBe('2026-12-07T04:00:00.000Z'); // Monday
  });

  it('counts a slot that is exactly now as the latest, and the next as a week or a day later', () => {
    expect(iso(latestSlot(at('2026-12-06T04:00:00Z'), [0], 4))).toBe('2026-12-06T04:00:00.000Z');
    expect(iso(nextSlot(at('2026-12-06T04:00:00Z'), [0], 4))).toBe('2026-12-13T04:00:00.000Z');
  });

  it('goes back a whole week for a single weekday that has just passed, and across a month end', () => {
    expect(iso(latestSlot(at('2026-12-06T03:59:00Z'), [0], 4))).toBe('2026-11-29T04:00:00.000Z');
    expect(iso(nextSlot(at('2026-11-30T12:00:00Z'), [2], 1))).toBe('2026-12-01T01:00:00.000Z');
  });

  it('has no slot for no weekday', () => {
    expect(latestSlot(at('2026-12-05T10:00:00Z'), [], 4)).toBeNull();
    expect(nextSlot(at('2026-12-05T10:00:00Z'), [], 4)).toBeNull();
  });
});

describe('dueSlot', () => {
  const base = { enabled: true, weekdays: [0, 3], hour: 4, baselineAt: at('2026-11-01T00:00:00Z') };

  it('is due from the slot until the catch-up window ends', () => {
    expect(iso(dueSlot(at('2026-12-06T04:00:00Z'), base))).toBe('2026-12-06T04:00:00.000Z');
    expect(iso(dueSlot(at('2026-12-06T09:59:00Z'), base))).toBe('2026-12-06T04:00:00.000Z');
    expect(dueSlot(new Date(at('2026-12-06T04:00:00Z').getTime() + CATCH_UP_MS + 60_000), base)).toBeNull();
  });

  it('is not due before the slot, when switched off, or for a slot at or before the baseline', () => {
    expect(dueSlot(at('2026-12-05T10:00:00Z'), base)).toBeNull();
    expect(dueSlot(at('2026-12-06T04:30:00Z'), { ...base, enabled: false })).toBeNull();
    expect(dueSlot(at('2026-12-06T04:30:00Z'), { ...base, baselineAt: at('2026-12-06T04:00:00Z') })).toBeNull();
    expect(iso(dueSlot(at('2026-12-06T04:30:00Z'), { ...base, baselineAt: at('2026-12-06T03:59:59Z') }))).toBe('2026-12-06T04:00:00.000Z');
  });
});
