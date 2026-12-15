import { describe, expect, it } from 'vitest';
import type { LlmAliasTest } from '@manythreads/shared';
import { aliasState } from './aliasState';

const test = (over: Partial<LlmAliasTest> = {}): LlmAliasTest =>
  ({ alias: 'smart', outcome: 'ok', cause: null, message: 'It answered.', model: 'claude-sonnet', latencyMs: 1200, testedAt: '2026-12-01T00:00:00.000Z', testedBy: null, current: true, ...over }) as LlmAliasTest;

describe('the one state an alias row shows', () => {
  it('an alias with no model is Unbound', () => {
    expect(aliasState(false, true, undefined)).toMatchObject({ tone: 'off', label: 'Unbound', detail: null });
  });

  it('a bound alias that was never tested says so, and one that cannot be tested is just Bound', () => {
    expect(aliasState(true, true, undefined)).toMatchObject({ tone: 'info', label: 'Bound, not tested' });
    expect(aliasState(true, false, undefined)).toMatchObject({ tone: 'info', label: 'Bound' });
  });

  it('a test that answered reads Answers, with how long it took', () => {
    const s = aliasState(true, true, test());
    expect(s).toMatchObject({ tone: 'ok', label: 'Answers', detail: null, testState: 'ok' });
    expect(s.note).toBe('claude-sonnet replied in 1.2 s.');
  });

  it('a failed test reads Failing and puts the reason on a full-width line', () => {
    const s = aliasState(true, true, test({ outcome: 'failed', message: 'The provider refused the key.' } as Partial<LlmAliasTest>));
    expect(s).toMatchObject({ tone: 'bad', label: 'Failing', detail: 'The provider refused the key.', testState: 'failed' });
  });

  it('an old result is never green', () => {
    expect(aliasState(true, true, test({ current: false }))).toMatchObject({ tone: 'warn', label: 'Changed since the last test', testState: 'stale' });
  });
});
