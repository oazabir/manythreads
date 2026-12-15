import { describe, expect, it } from 'vitest';
import { chartWindow, count, monthToDate, spendRange } from './spendRange';

describe('the spend report range', () => {
  it('the date boxes start on this month so far, in UTC', () => {
    expect(monthToDate(new Date('2026-12-15T23:30:00.000Z'))).toEqual({ since: '2026-12-01', until: '2026-12-15' });
    expect(monthToDate(new Date('2027-01-01T00:00:00.000Z'))).toEqual({ since: '2027-01-01', until: '2027-01-01' });
  });

  it('the last day chosen is inside the range', () => {
    expect(spendRange('2026-12-01', '2026-12-31')).toEqual({ since: '2026-12-01T00:00:00.000Z', until: '2027-01-01T00:00:00.000Z' });
    expect(spendRange('', '')).toEqual({});
  });

  it('numbers get thousands separators', () => {
    expect(count(272967)).toBe('272,967');
    expect(count(0)).toBe('0');
  });
});

describe('the days the daily chart can draw', () => {
  it('counts a range that ends today, first day included', () => {
    expect(chartWindow('2026-12-01', '2026-12-15', '2026-12-15')).toBe(15);
    expect(chartWindow('2026-12-15', '2026-12-15', '2026-12-15')).toBe(1);
  });

  it('gives nothing for a range that does not end today or is too long', () => {
    expect(chartWindow('2026-11-01', '2026-11-30', '2026-12-15')).toBeNull();
    expect(chartWindow('2025-01-01', '2026-12-15', '2026-12-15')).toBeNull();
    expect(chartWindow('', '2026-12-15', '2026-12-15')).toBeNull();
  });
});
