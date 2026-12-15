import { describe, expect, it } from 'vitest';
import { ago, formatDay, formatStamp } from './when';

describe('when', () => {
  it('writes a stamp in UTC with the zone', () => {
    expect(formatStamp('2026-12-09T20:15:30Z')).toBe('9 Dec 2026, 20:15 UTC');
    expect(formatDay('2026-12-09T20:15:30Z')).toBe('9 Dec 2026');
  });
  it('draws nothing for a missing or bad value', () => {
    expect(formatStamp(null)).toBe('');
    expect(formatStamp('nope')).toBe('');
    expect(ago(undefined)).toBe('');
  });
  it('says how long ago', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    expect(ago('2026-12-15T11:59:50Z', now)).toBe('just now');
    expect(ago('2026-12-15T11:55:00Z', now)).toBe('5 minutes ago');
    expect(ago('2026-12-15T09:00:00Z', now)).toBe('3 hours ago');
    expect(ago('2026-12-13T12:00:00Z', now)).toBe('2 days ago');
    expect(ago('2026-10-01T12:00:00Z', now)).toBe('1 Oct 2026');
  });
});
