import { describe, expect, it } from 'vitest';
import type { UsageBudget, UsageDay } from '@manythreads/shared';
import { barHeight, budgetView, chartSummary, csvCell, failedShare, nextMonthStart, outlierCap, percent, perAnswer, rangeWords, sortRows, toCsv, undecidedApprovals, usd, usdOrHidden, waitText } from '../src/screens/usage/format';

const day = (d: string, runs: number): UsageDay => ({ day: d, runs, failedRuns: 0, toolCalls: 0, answers: 0, spendUsd: null });
const budget = (over: Partial<UsageBudget> = {}): UsageBudget => ({ scope: 'workspace', window: 'month', limitUsd: 10, spentUsd: 2, since: '2026-11-01T00:00:00.000Z', ...over });

describe('usage formatting', () => {
  it('writes money like a bill, and says "Admins only" instead of a zero a reader may not have', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(1234.5)).toBe('$1,234.50');
    expect(usd(0.004)).toBe('under $0.01');
    expect(usdOrHidden(null)).toBe('Admins only');
    expect(usdOrHidden(2)).toBe('$2.00');
  });

  it('writes shares and averages, and "none yet" when there is nothing to divide', () => {
    expect(percent(null)).toBe('none yet');
    expect(percent(0.25)).toBe('25%');
    expect(percent(0.034)).toBe('3.4%');
    expect(perAnswer(null)).toBe('none yet');
    expect(perAnswer(2.25)).toBe('2.3');
  });

  it('writes a wait in the unit a person reads', () => {
    expect(waitText(null)).toBe('none yet');
    expect(waitText(45)).toBe('45 s');
    expect(waitText(600)).toBe('10 min');
    expect(waitText(7200)).toBe('2.0 h');
  });

  it('sizes bars against the busiest day, and never hides a day that had something', () => {
    expect(barHeight(0, 10)).toBe(0);
    expect(barHeight(10, 10)).toBe(100);
    expect(barHeight(5, 10)).toBe(50);
    expect(barHeight(1, 1000)).toBe(3);
    expect(barHeight(3, 0)).toBe(0);
    expect(failedShare(1, 4)).toBe(25);
    expect(failedShare(0, 0)).toBe(0);
  });

  it('shows how full a budget is, in a colour and a sentence', () => {
    expect(budgetView(budget())).toMatchObject({ fill: 20, tone: 'ok' });
    expect(budgetView(budget({ spentUsd: 8.5 }))).toMatchObject({ fill: 85, tone: 'warn' });
    const full = budgetView(budget({ spentUsd: 12 }));
    expect(full).toMatchObject({ fill: 100, tone: 'alert' });
    expect(full.text).toContain('used up');
    expect(budgetView(budget({ window: 'day', limitUsd: 0, spentUsd: 0 })).fill).toBe(0);
    expect(budgetView(budget({ window: 'day' })).text).toContain('today');
    // a month budget names the day it counts from and when it starts over, so it is never read as the picked range
    const month = budgetView(budget({ spentUsd: 0.146, limitUsd: 25, since: '2026-12-01T00:00:00.000Z' }));
    expect(month.text).toContain('$0.15 of $25.00 since 1 Dec 2026 (0.6%).');
    expect(month.text).toContain('starts over on 1 Jan 2027');
    expect(nextMonthStart('2026-12-01T00:00:00.000Z')).toBe('2027-01-01T00:00:00.000Z');
  });

  it('describes a one-day chart with singular day wording', () => {
    expect(chartSummary([day('2026-11-01', 1234)], (d) => d.runs, 'bot runs')).toBe('1,234 bot runs over 1 day; the busiest day was 1 Nov.');
  });

  it('describes a two-day chart with plural day wording', () => {
    expect(chartSummary([day('2026-11-01', 2), day('2026-11-02', 5)], (d) => d.runs, 'bot runs')).toBe('7 bot runs over 2 days; the busiest day was 2 Nov.');
  });

  it('describes a chart for people who cannot see it', () => {
    expect(chartSummary([], (d) => d.runs, 'bot runs')).toBe('No bot runs in this range.');
    expect(chartSummary([day('2026-11-01', 0)], (d) => d.runs, 'bot runs')).toBe('No bot runs in this range.');
    expect(chartSummary([day('2026-11-01', 2), day('2026-11-02', 5)], (d) => d.runs, 'bot runs')).toBe('7 bot runs over 2 days; the busiest day was 2 Nov.');
  });

  it.each([1, 3, 7, 30])('counts all %i calendar days, including days with no activity', (length) => {
    const days = Array.from({ length }, (_, i) => day(`2026-11-${String(i + 1).padStart(2, '0')}`, i === 0 ? 1234.4 : 0));
    expect(chartSummary(days, (d) => d.runs, 'tool calls')).toBe(`1,234 tool calls over ${length} ${length === 1 ? 'day' : 'days'}; the busiest day was 1 Nov.`);
  });
});

describe('usage period, outliers, undecided approvals, sorting and CSV', () => {
  it('says the period in words and dates', () => {
    expect(rangeWords({ days: 30, since: '2026-11-16', until: '2026-12-15' })).toEqual({ name: 'the last 30 days', dates: '16 Nov 2026 to 15 Dec 2026' });
    expect(rangeWords({ days: 1, since: '2026-12-15', until: '2026-12-15' })).toEqual({ name: 'today', dates: '15 Dec 2026' });
  });

  it('counts the approvals nobody decided in the range, never below zero', () => {
    expect(undecidedApprovals({ approvalsAsked: 213, approvalsApproved: 208, approvalsDenied: 0 })).toBe(5);
    expect(undecidedApprovals({ approvalsAsked: 2, approvalsApproved: 3, approvalsDenied: 1 })).toBe(0);
  });

  it('finds one day far above the rest and cuts the bars a little above the second tallest', () => {
    expect(outlierCap([11.14, 0.3, 0.09, 0.08, 0, 0])).toBeCloseTo(0.345, 6);
    expect(outlierCap([108, 71, 45, 36, 31])).toBeNull();
    expect(outlierCap([50, 1])).toBeNull(); // two days with something in them is not enough to call one an outlier
    expect(outlierCap([0, 0, 0])).toBeNull();
  });

  it('never draws a bar above the top of the chart', () => {
    expect(barHeight(11.14, 0.345)).toBe(100);
  });

  it('sorts rows both ways, keeps equal rows in their order and puts a missing value last', () => {
    const rows = [{ n: 'b', v: 2 }, { n: 'a', v: 9 }, { n: 'c', v: null }, { n: 'd', v: 2 }];
    expect(sortRows(rows, (r) => r.v, 'desc').map((r) => r.n)).toEqual(['a', 'b', 'd', 'c']);
    expect(sortRows(rows, (r) => r.v, 'asc').map((r) => r.n)).toEqual(['b', 'd', 'a', 'c']);
    expect(sortRows(rows, (r) => r.n, 'asc').map((r) => r.n)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('writes CSV a spreadsheet reads, and never lets a name run as a formula', () => {
    expect(csvCell('Engineer')).toBe('Engineer');
    expect(csvCell('a, "b"')).toBe('"a, ""b"""');
    expect(csvCell('=SUM(1)')).toBe("'=SUM(1)");
    expect(csvCell('-1+2')).toBe("'-1+2");
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(null)).toBe('');
    expect(toCsv(['Bot', 'Runs'], [['Engineer', 143], ['Removed bot', null]])).toBe('Bot,Runs\r\nEngineer,143\r\nRemoved bot,\r\n');
  });
});
