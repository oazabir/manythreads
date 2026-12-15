import { describe, expect, it } from 'vitest';
import { daysError, jobsTableText, lastCleanupText, shortKeepWarning } from '../src/screens/admin/jobs/words';

describe('Settings → Jobs wording', () => {
  it('takes whole numbers of days within the bounds and says what to type otherwise', () => {
    for (const ok of ['1', '7', '365']) expect(daysError(ok), ok).toBeNull();
    for (const bad of ['', ' ', '0', '366', '2.5', '-1', 'seven']) expect(daysError(bad), bad).toBe('Enter a whole number from 1 to 365.');
  });

  it('says what the last cleanup did, in the one date format with how long ago, or that there was none', () => {
    const now = Date.parse('2026-12-15T15:23:00.000Z');
    expect(lastCleanupText(null)).toBe('No cleanup has run yet.');
    expect(lastCleanupText({ finishedAt: '2026-12-15T13:23:00.000Z', removed: 1, keepDays: 1 }, now)).toBe('Last cleanup 15 Dec 2026, 13:23 UTC (2 hours ago): removed 1 finished job older than 1 day.');
    expect(lastCleanupText({ finishedAt: '2026-12-13T13:23:00.000Z', removed: 12_000, keepDays: 7 }, now)).toMatch(/\(2 days ago\): removed 12,000 finished jobs older than 7 days\.$/);
  });

  it('says how big the jobs table is, or nothing when the database cannot tell', () => {
    expect(jobsTableText(null)).toBeNull();
    expect(jobsTableText({ rows: 377_604, bytes: 315 * 1024 * 1024 })).toContain('The jobs table holds about 377,604 rows right now (the database’s own estimate) and takes 315 MB of disk.');
    expect(jobsTableText({ rows: 1, bytes: 8192 })).toContain('about 1 row right now (the database’s own estimate) and takes 8.0 KB');
  });

  it('warns that a failure can vanish when the time is short, and only then', () => {
    expect(shortKeepWarning('3')).toMatch(/Failed jobs are removed after this many days too/);
    expect(shortKeepWarning('7')).toBeNull();
    expect(shortKeepWarning('30')).toBeNull();
    expect(shortKeepWarning('')).toBeNull();
    expect(shortKeepWarning('0')).toBeNull();
  });
});
