import { describe, expect, it } from 'vitest';
import { checkedWords, stateMark } from './RunnerRow';

const NOW = Date.parse('2026-12-15T12:00:00.000Z');

describe('how long ago a runner was checked', () => {
  it('says how long ago, in plain words', () => {
    expect(checkedWords({ status: 'ready', lastCheckedAt: '2026-12-15T11:58:00.000Z' }, NOW)).toBe('checked 2 minutes ago');
    expect(checkedWords({ status: 'ready', lastCheckedAt: '2026-12-13T12:00:00.000Z' }, NOW)).toBe('checked 2 days ago');
  });

  it('says so when it was never checked, and nothing for a runner that is off', () => {
    expect(checkedWords({ status: 'not_set_up', lastCheckedAt: null }, NOW)).toBe('not checked yet');
    expect(checkedWords({ status: 'off', lastCheckedAt: '2026-12-15T11:58:00.000Z' }, NOW)).toBeNull();
  });
});

describe('the state mark of a row', () => {
  it('shows Ready for a recent check', () => {
    expect(stateMark({ status: 'ready', lastCheckedAt: '2026-12-15T11:00:00.000Z' }, NOW)).toMatchObject({ tone: 'ok', label: 'Ready' });
  });

  it('shows a warning, not Ready, when the last check is more than a day old, and keeps the real state in the title', () => {
    const m = stateMark({ status: 'ready', lastCheckedAt: '2026-11-02T11:00:00.000Z' }, NOW);
    expect(m).toMatchObject({ tone: 'warn', label: 'Not checked recently' });
    expect(m.title).toContain('Ready');
  });

  it('leaves a failed or off runner as it is, however old the check', () => {
    expect(stateMark({ status: 'off', lastCheckedAt: '2026-11-02T11:00:00.000Z' }, NOW).label).toBe('Off');
  });
});
