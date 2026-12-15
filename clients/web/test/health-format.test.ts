import { describe, expect, it } from 'vitest';
import type { OpsHealthCheck, OpsVolume } from '@manythreads/shared';
import { checkStatus, diskGroups, healthLines, linesSummary, updatedText, formatBytes, formatCheckValue, formatLimit, formatMs, formatSeconds, recallText, replicaText } from '../src/screens/health/format';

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

const GB = 1024 ** 3;
const vol = (name: string, over: Partial<OpsVolume> = {}): OpsVolume => ({ name, totalBytes: 95.8 * GB, freeBytes: 11.5 * GB, usedPercent: 88, ...over });
const volCheck = (name: string, value: number): OpsHealthCheck => named(`volume_${name}`, { label: `${name} used`, unit: 'percent', value, threshold: 85, breached: value > 85 });
const jobs = (dead: number) => ({ ready: 0, running: 0, dead, oldestReadyAgeSeconds: 0, queues: [] });
const proc = (uptimeSeconds: number) => ({ residentBytes: 1, heapUsedBytes: 1, eventLoopLagP99Seconds: 0, uptimeSeconds });

const named = (name: string, over: Partial<OpsHealthCheck> = {}): OpsHealthCheck => check({ name, label: name, ...over });

describe('one disk is counted once', () => {
  it('joins two folders that report the same disk id', () => {
    const g = diskGroups([vol('blobs', { device: '64769' }), vol('repos', { device: '64769' })]);
    expect(g).toHaveLength(1);
    expect(g[0]!.title).toBe('Disk for attachments and repositories');
    expect(g[0]!.names).toEqual(['blobs', 'repos']);
  });

  it('keeps two disks apart when their ids differ, even with the same size and free space', () => {
    expect(diskGroups([vol('blobs', { device: '1' }), vol('repos', { device: '2' })])).toHaveLength(2);
  });

  it('without disk ids (an older server), joins volumes of the same size and nearly the same free space only', () => {
    expect(diskGroups([vol('blobs'), vol('repos', { freeBytes: 11.5 * GB + 4096 })])).toHaveLength(1);
    expect(diskGroups([vol('blobs'), vol('repos', { freeBytes: 40 * GB, usedPercent: 50 })])).toHaveLength(2);
    expect(diskGroups([vol('blobs')])[0]!.title).toBe('Attachment store');
  });
});

describe('the lines of the Checks card', () => {
  const snap = (over: { volumes?: OpsVolume[]; dead?: number; uptime?: number } = {}) => ({
    jobs: jobs(over.dead ?? 0),
    process: proc(over.uptime ?? 100_000),
    volumes: over.volumes ?? [],
  });

  it('shows one shared disk as one problem, with the free space and a way to act', () => {
    const lines = healthLines(
      [volCheck('blobs', 88), volCheck('repos', 88), named('outbox_lag')],
      snap({ volumes: [vol('blobs', { device: '7' }), vol('repos', { device: '7' })] }),
    );
    const disk = lines.filter((l) => l.key.includes('volume_'));
    expect(disk).toHaveLength(1);
    expect(disk[0]).toMatchObject({ tone: 'warn', word: 'Over limit', title: 'Disk for attachments and repositories' });
    expect(disk[0]!.detail).toContain('88 %');
    expect(disk[0]!.detail).toContain('11.5 GB free of 95.8 GB');
    expect(disk[0]!.todo?.link?.to).toBe('/settings/workspace/maintenance');
    expect(linesSummary(lines)).toEqual({ problems: 1, text: '1 problem' });
  });

  it('flags jobs that were given up on as a warning with a link, and not when there are none', () => {
    const bad = healthLines([], snap({ dead: 108 })).find((l) => l.key === 'jobs_dead')!;
    expect(bad).toMatchObject({ tone: 'warn', title: 'Background jobs given up on' });
    expect(bad.detail).toContain('108 jobs');
    expect(bad.todo?.link?.to).toBe('/settings/workspace/jobs');
    expect(healthLines([], snap({ dead: 0 })).find((l) => l.key === 'jobs_dead')!.tone).toBe('ok');
    expect(healthLines([], { jobs: null, process: proc(5000), volumes: [] }).some((l) => l.key === 'jobs_dead')).toBe(false);
  });

  it('notes a restart in the last quarter of an hour, which is not counted as a problem', () => {
    const lines = healthLines([], snap({ uptime: 180 }));
    const up = lines.find((l) => l.key === 'uptime')!;
    expect(up).toMatchObject({ tone: 'note', word: 'Restarted' });
    expect(up.detail).toBe('Running for 3 min');
    expect(linesSummary(lines).problems).toBe(0);
    expect(healthLines([], snap({ uptime: 3 * 86_400 })).find((l) => l.key === 'uptime')!.tone).toBe('ok');
  });

  it('puts the worst first and keeps the server order inside a group', () => {
    const lines = healthLines([named('a'), named('b', { value: 90, breached: true }), named('c', { value: null })], snap({ dead: 2, uptime: 60 }));
    expect(lines.map((l) => l.key)).toEqual(['c', 'b', 'jobs_dead', 'uptime', 'a']);
  });

  it('writes the time the numbers were taken the way the Audit page writes times', () => {
    expect(updatedText('2026-12-09T20:15:12.000Z')).toBe('Updated 20:15 UTC');
    expect(updatedText('nonsense')).toBe('');
  });
});
