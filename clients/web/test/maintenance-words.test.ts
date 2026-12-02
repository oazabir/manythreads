import type { MaintenanceRunSummary, MaintenanceSettings, RetentionSweepSummary } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { daysError, nextRunText, retentionModeText, sizeText, summaryText, sweepText, timeText, windowError } from '../src/screens/admin/maintenance/words';

const settings = (over: Partial<MaintenanceSettings> = {}): MaintenanceSettings => ({
  enabled: true,
  weekday: 0,
  hour: 3,
  tasks: [],
  deploymentOn: true,
  nextRunAt: '2026-12-06T03:00:00.000Z',
  running: false,
  lastRun: null,
  lastPreview: null,
  updatedAt: null,
  ...over,
});
const summary = (over: Partial<MaintenanceRunSummary> = {}): MaintenanceRunSummary => ({
  runId: '11111111-1111-4111-8111-111111111111',
  dryRun: false,
  trigger: 'weekly',
  startedAt: '2026-11-29T03:15:00.000Z',
  finishedAt: '2026-11-29T03:16:00.000Z',
  tasks: [{ id: 'outbox', count: 1200 }, { id: 'jobs', count: 1 }, { id: 'links', count: 0 }, { id: 'statistics', count: 3 }],
  report: null,
  ...over,
});

describe('days', () => {
  it('takes a whole number inside the task’s bounds and says what is wrong otherwise', () => {
    expect(daysError('outbox', '14')).toBeNull();
    expect(daysError('outbox', '7')).toBeNull();
    expect(daysError('outbox', '365')).toBeNull();
    expect(daysError('outbox', '6')).toBe('Enter a whole number from 7 to 365.');
    expect(daysError('jobs', '366')).toBe('Enter a whole number from 7 to 365.');
    expect(daysError('jobs', '')).not.toBeNull();
    expect(daysError('jobs', '1.5')).not.toBeNull();
    expect(daysError('jobs', 'abc')).not.toBeNull();
  });
  it('holds the log windows to their own bounds', () => {
    expect(windowError('run', '30')).toBeNull();
    expect(windowError('run', '29')).toBe('Enter a whole number from 30 to 3650.');
    expect(windowError('memory', '89')).toBe('Enter a whole number from 90 to 3650.');
    expect(windowError('memory', '3650')).toBeNull();
  });
});

describe('when', () => {
  it('names the day and the hour in UTC', () => {
    expect(timeText(0, 3)).toBe('Sunday at 03:00 UTC');
    expect(timeText(6, 23)).toBe('Saturday at 23:00 UTC');
  });
  it('says what is happening to the next run', () => {
    const now = new Date('2026-12-02T10:00:00Z');
    expect(nextRunText(settings(), now)).toMatch(/^Next run: Sunday 6 December at 03:00 UTC \(/);
    expect(nextRunText(settings({ deploymentOn: false }), now)).toMatch(/Switched off for this installation/);
    expect(nextRunText(settings({ enabled: false, nextRunAt: null }), now)).toMatch(/weekly maintenance is off/);
    expect(nextRunText(settings({ running: true }), now)).toBe('Running now.');
    expect(nextRunText(settings({ nextRunAt: '2026-12-01T03:00:00.000Z' }), now)).toMatch(/Due now/);
  });
});

describe('what a run did', () => {
  it('reads a run in words, with the right singular and plural', () => {
    const text = summaryText(summary(), 'run');
    expect(text).toContain('Weekly run');
    expect(text).toContain('removed 1,200 delivered event notes');
    expect(text).toContain('removed 1 old job;');
    expect(text).toContain('removed 0 used links');
    expect(text).toContain('refreshed the statistics of 3 tables');
  });
  it('says "would" for a preview and names who started it', () => {
    const text = summaryText(summary({ dryRun: true, trigger: 'manual' }), 'preview');
    expect(text).toContain('Preview');
    expect(text).toContain('would remove 1,200 delivered event notes');
    expect(text).toContain('would refresh the statistics of 3 tables');
    expect(summaryText(summary({ trigger: 'manual' }), 'run')).toContain('Run now');
  });
  it('has something to say before the first run', () => {
    expect(summaryText(null, 'run')).toBe('No weekly run yet.');
    expect(summaryText(null, 'preview')).toBe('No preview yet.');
    expect(summaryText(summary({ tasks: [] }), 'run')).toContain('no task was on');
  });
  it('writes sizes the way the health page does', () => {
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(5 * 1024 * 1024 * 1024)).toBe('5.0 GB');
  });
});

describe('logs and memory notes', () => {
  it('explains a deployment that only counts, or is off, and stays quiet when it deletes', () => {
    expect(retentionModeText('on')).toBeNull();
    expect(retentionModeText('dry-run')).toMatch(/only counts/);
    expect(retentionModeText('off')).toMatch(/switched off/);
  });
  it('reads a clean-up and a preview', () => {
    const sweep = (dryRun: boolean): RetentionSweepSummary => ({
      sweepId: '22222222-2222-4222-8222-222222222222',
      dryRun,
      startedAt: '2026-12-01T03:07:00.000Z',
      finishedAt: '2026-12-01T03:08:00.000Z',
      runLogCutoff: '2026-09-02T03:07:00.000Z',
      memoryLogCutoff: '2025-12-01T03:07:00.000Z',
      counts: { runs: 1, runsSkipped: 0, runSourceLines: 5, runTokens: 2, runMemos: 0, memoryLogLines: 40, memosRemoved: 0 },
    });
    expect(sweepText(sweep(false), 'sweep')).toContain('removed 1 run log and 40 memory notes');
    expect(sweepText(sweep(true), 'preview')).toContain('would remove 1 run log and 40 memory notes');
    expect(sweepText(null, 'sweep')).toMatch(/No clean-up/);
  });
});
