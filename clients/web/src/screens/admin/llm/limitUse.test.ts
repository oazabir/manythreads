import { describe, expect, it } from 'vitest';
import { budgetUse } from './limitUse';

const limit = (over: Record<string, unknown>) => ({ scope: 'workspace' as const, window: 'month' as const, limitUsd: 25, spentUsd: 0.15, ...over });

describe('how much of a budget is used', () => {
  it('says "$0.15 of $25.00 this month" with a small bar', () => {
    const use = budgetUse(limit({}));
    expect(use?.text).toBe('$0.15 of $25.00 this month');
    expect(use?.tone).toBe('ok');
    expect(use?.fraction).toBeCloseTo(0.006, 3);
    expect(use?.percent).toBe(1);
  });

  it('turns amber at 80 percent and red when it is used up', () => {
    expect(budgetUse(limit({ spentUsd: 19.99 }))?.tone).toBe('ok');
    expect(budgetUse(limit({ spentUsd: 20 }))?.tone).toBe('warn');
    expect(budgetUse(limit({ spentUsd: 25 }))?.tone).toBe('bad');
    expect(budgetUse(limit({ spentUsd: 40 }))).toMatchObject({ tone: 'bad', fraction: 1, percent: 100 });
  });

  it('words a daily window as "today"', () => {
    expect(budgetUse(limit({ window: 'day', spentUsd: 1 }))?.text).toBe('$1.00 of $25.00 today');
  });

  it('shows only the cap when the spend is not known (a session budget, or an older server)', () => {
    expect(budgetUse(limit({ spentUsd: null }))).toMatchObject({ text: '$25.00 a month', fraction: null });
    expect(budgetUse(limit({ spentUsd: undefined, window: 'day' }))?.text).toBe('$25.00 a day');
    expect(budgetUse(limit({ scope: 'session', spentUsd: null }))?.text).toBe('$25.00 for the session');
  });

  it('has nothing to draw for a row with no budget', () => {
    expect(budgetUse(limit({ limitUsd: null }))).toBeNull();
  });

  it('treats a zero budget as used up as soon as anything is spent', () => {
    expect(budgetUse(limit({ limitUsd: 0, spentUsd: 0 }))?.tone).toBe('ok');
    expect(budgetUse(limit({ limitUsd: 0, spentUsd: 0.01 }))?.tone).toBe('bad');
  });
});
