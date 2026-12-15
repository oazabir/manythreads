import type { LlmLimit } from '@manythreads/shared';

/*
 * How much of a budget has been used (P56-01): "$0.15 of $25.00 this month", a bar, and a warning from 80 percent. The server fills `spentUsd` on the list of limits (what the
 * scope has spent in its current window); a session limit has no calendar window, so it shows the cap only.
 */

export const WARN_AT = 0.8;

export interface BudgetUse {
  /** "$0.15 of $25.00 this month", or "$25.00 a month" when the spend is not known. */
  text: string;
  /** 0 to 1, for the bar; null when there is nothing to draw. */
  fraction: number | null;
  tone: 'ok' | 'warn' | 'bad';
  /** The percent as a whole number, for the screen reader. */
  percent: number | null;
}

export const usd = (n: number): string => `$${n.toFixed(2)}`;

const windowWords = (l: Pick<LlmLimit, 'scope' | 'window'>): string => (l.scope === 'session' ? 'for the session' : l.window === 'month' ? 'this month' : 'today');

export function budgetUse(l: Pick<LlmLimit, 'scope' | 'window' | 'limitUsd' | 'spentUsd'>): BudgetUse | null {
  if (l.limitUsd === null) return null;
  const spent = l.spentUsd;
  if (spent === null || spent === undefined) {
    const per = l.scope === 'session' ? 'for the session' : l.window === 'month' ? 'a month' : 'a day';
    return { text: `${usd(l.limitUsd)} ${per}`, fraction: null, tone: 'ok', percent: null };
  }
  const fraction = l.limitUsd === 0 ? (spent > 0 ? 1 : 0) : Math.min(1, spent / l.limitUsd);
  const tone = fraction >= 1 ? 'bad' : fraction >= WARN_AT ? 'warn' : 'ok';
  return { text: `${usd(spent)} of ${usd(l.limitUsd)} ${windowWords(l)}`, fraction, tone, percent: Math.round(fraction * 100) };
}
