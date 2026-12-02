import { describe, expect, it } from 'vitest';
import type { OpsHealthCheck } from '@manythreads/shared';
import { checkStatus, formatBytes, formatCheckValue, formatLimit, formatMs, formatSeconds, recallText, replicaText } from '../src/screens/health/format';

const check = (over: Partial<OpsHealthCheck> = {}): OpsHealthCheck => ({
  name: 'outbox_lag',
  label: 'Outbox lag',
  unit: 'seconds',
  value: 5,
  threshold: 60,
  breached: false,
  since: null,
  ...over,
});

describe('System health formatting', () => {
  it('writes lengths of time the way a person reads them', () => {
    expect(formatSeconds(45)).toBe('45 s');
    expect(formatSeconds(600)).toBe('10 min');
    expect(formatSeconds(36_000)).toBe('10 h');
    expect(formatSeconds(5 * 86_400)).toBe('5 d');
  });

  it('writes sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(60e9)).toBe('55.9 GB');
  });

  it('reads a check as its value and its limit', () => {
    expect(formatCheckValue(check())).toBe('5 s');
    expect(formatCheckValue(check({ unit: 'percent', value: 91.234, threshold: 85 }))).toBe('91.2 %');
    expect(formatCheckValue(check({ value: null }))).toBe('not measured');
    expect(formatLimit(check({ threshold: 0 }))).toBe('off');
    expect(formatLimit(check({ unit: 'percent', threshold: 85 }))).toBe('85 %');
  });

  it('gives each check one status', () => {
    expect(checkStatus(check()).tone).toBe('ok');
    expect(checkStatus(check({ breached: true })).tone).toBe('warn');
    expect(checkStatus(check({ threshold: 0 })).word).toBe('Off');
    expect(checkStatus(check({ value: null })).word).toBe('Down');
  });
});

describe('replica row', () => {
  it('says "no standby" for a single database', () => {
    expect(replicaText({ standbys: 0, lagSeconds: null })).toMatch(/^no standby/);
  });
  it('gives the lag of the slowest standby, or says it cannot be read', () => {
    expect(replicaText({ standbys: 1, lagSeconds: 12 })).toBe('12 s behind the main database (1 standby)');
    expect(replicaText({ standbys: 2, lagSeconds: null })).toBe('2 standbys, the lag cannot be read');
  });
});

describe('the team memory row (P42-07)', () => {
  const r = { total: 20, ok: 18, timedOut: 2, failed: 0, p50Ms: 820, p95Ms: 4200, slowestMs: 9000, limitMs: 15_000 };
  it('says how many recalls, how many gave up and how long the others took', () => {
    expect(recallText(r)).toBe('20 recalls, 2 timed out (limit 15 s), 0 failed; the ones that answered took 820 ms in the middle and 4.2 s for the slowest 5 %');
  });
  it('says none gave up when none did, and says so when nothing was asked yet', () => {
    expect(recallText({ ...r, timedOut: 0 })).toContain('20 recalls, none gave up');
    expect(recallText({ ...r, total: 0, ok: 0, timedOut: 0, p50Ms: null, p95Ms: null, slowestMs: null })).toBe('No recall has been asked since the server started.');
  });
  it('words a time under a second in milliseconds', () => {
    expect(formatMs(95)).toBe('95 ms');
    expect(formatMs(1500)).toBe('1.5 s');
  });
});
