import type { LlmAliasTest } from '@manythreads/shared';
import type { StatusTone } from '../../../components/StatusBadge';

/*
 * The one state an alias row shows (P56-01): Unbound, Bound (not tested yet), Answers, Failing, or Changed since the last test. Before, the page drew three kinds of mark
 * (a blue pill, a green outline, a red box) and put the failure sentence into a narrow column; now every state is a dot and a word, and a failure gets a full-width line under the row.
 */

export interface AliasStateView {
  tone: StatusTone;
  label: string;
  /** Short words beside the badge (how long the answer took). */
  note: string | null;
  /** A sentence that gets its own full-width line under the row: why a test failed, or what to do about a stale result. */
  detail: string | null;
  /** The old `data-test-state` word, kept so a script that reads it keeps working. */
  testState: 'unbound' | 'untested' | 'stale' | 'ok' | 'failed' | 'bound';
}

const seconds = (ms: number): string => (ms < 950 ? `${Math.max(1, Math.round(ms / 100) / 10)} s` : `${(ms / 1000).toFixed(1)} s`);

export function aliasState(bound: boolean, testable: boolean, test: LlmAliasTest | undefined): AliasStateView {
  if (!bound) return { tone: 'off', label: 'Unbound', note: null, detail: null, testState: 'unbound' };
  if (!testable) return { tone: 'info', label: 'Bound', note: null, detail: null, testState: 'bound' };
  if (!test) return { tone: 'info', label: 'Bound, not tested', note: null, detail: null, testState: 'untested' };
  if (!test.current) return { tone: 'warn', label: 'Changed since the last test', note: null, detail: 'Test it again to know it still works.', testState: 'stale' };
  if (test.outcome === 'ok') return { tone: 'ok', label: 'Answers', note: `${test.model ?? 'The model'} replied in ${seconds(test.latencyMs)}.`, detail: null, testState: 'ok' };
  return { tone: 'bad', label: 'Failing', note: null, detail: test.message, testState: 'failed' };
}
