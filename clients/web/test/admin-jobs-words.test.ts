import { describe, expect, it } from 'vitest';
import { daysError, lastCleanupText } from '../src/screens/admin/jobs/words';

describe('Settings → Jobs wording', () => {
  it('takes whole numbers of days within the bounds and says what to type otherwise', () => {
    for (const ok of ['1', '7', '365']) expect(daysError(ok), ok).toBeNull();
    for (const bad of ['', ' ', '0', '366', '2.5', '-1', 'seven']) expect(daysError(bad), bad).toBe('Enter a whole number from 1 to 365.');
  });

  it('says what the last cleanup did, or that there was none', () => {
    expect(lastCleanupText(null)).toBe('No cleanup has run yet.');
    expect(lastCleanupText({ finishedAt: '2026-11-29T10:23:00.000Z', removed: 1, keepDays: 1 })).toMatch(/removed 1 finished job older than 1 day\.$/);
    expect(lastCleanupText({ finishedAt: '2026-11-29T10:23:00.000Z', removed: 12_000, keepDays: 7 })).toMatch(/removed 12,000 finished jobs older than 7 days\.$/);
  });
});
