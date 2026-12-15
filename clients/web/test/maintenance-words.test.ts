import type { MaintenanceRunSummary, MaintenanceSettings, RetentionSweepSummary } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { codeParts, daysError, nextRunText, previewIsStale, retentionModeText, sizeText, summaryHead, sweepCounts, sweepHead, taskResultText, timeText, windowError } from '../src/screens/admin/maintenance/words';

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
    expect(daysError('outbox', '366')).toBe('Enter a whole number from 7 to 365.');
    expect(daysError('outbox', '')).not.toBeNull();
    expect(daysError('outbox', '1.5')).not.toBeNull();
    expect(daysError('outbox', 'abc')).not.toBeNull();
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
    expect(nextRunText(settings(), now)).toBe('Next run: Sunday, 6 Dec 2026, 03:00 UTC.');
    expect(nextRunText(settings({ deploymentOn: false }), now)).toMatch(/Switched off for this installation/);
    expect(nextRunText(settings({ enabled: false, nextRunAt: null }), now)).toMatch(/weekly maintenance is off/);
    expect(nextRunText(settings({ running: true }), now)).toBe('Running now.');
    expect(nextRunText(settings({ nextRunAt: '2026-12-01T03:00:00.000Z' }), now)).toMatch(/Due now/);
  });
});

describe('what a run did', () => {
  const now = Date.parse('2026-11-30T03:16:00.000Z');
  it('reads each task of a run in words, with the right singular and plural', () => {
    expect(taskResultText(summary(), 'outbox')).toBe('removed 1,200 delivery receipts');
    expect(taskResultText(summary(), 'jobs')).toBe('removed 1 old job');
    expect(taskResultText(summary(), 'links')).toBe('removed 0 used links');
    expect(taskResultText(summary(), 'statistics')).toBe('refreshed 3 tables');
  });
  it('says "would" for a preview, and nothing for a task that was off', () => {
    const preview = summary({ dryRun: true, trigger: 'manual', tasks: [{ id: 'outbox', count: 1200 }, { id: 'statistics', count: 1 }] });
    expect(taskResultText(preview, 'outbox')).toBe('would remove 1,200 delivery receipts');
    expect(taskResultText(preview, 'statistics')).toBe('would refresh 1 table');
    expect(taskResultText(preview, 'jobs')).toBeNull();
    expect(taskResultText(null, 'outbox')).toBeNull();
  });
  it('heads a result column with who started it, the stamp and how long ago', () => {
    expect(summaryHead(summary(), 'run', now)).toBe('Weekly run, 29 Nov 2026, 03:16 UTC (1 day ago)');
    expect(summaryHead(summary({ trigger: 'manual' }), 'run', now)).toMatch(/^Run now, /);
    expect(summaryHead(summary({ dryRun: true, trigger: 'manual' }), 'preview', now)).toMatch(/^Preview, /);
    expect(summaryHead(null, 'run')).toBe('No weekly run yet.');
    expect(summaryHead(null, 'preview')).toBe('No preview yet.');
  });
  it('flags a preview that a later run has made out of date', () => {
    const old = summary({ dryRun: true, finishedAt: '2026-11-20T03:00:00.000Z' });
    expect(previewIsStale(old, summary())).toBe(true);
    expect(previewIsStale(summary({ dryRun: true }), summary({ finishedAt: '2026-11-20T03:00:00.000Z' }))).toBe(false);
    expect(previewIsStale(old, null)).toBe(false);
    expect(previewIsStale(null, summary())).toBe(false);
  });
  it('writes sizes the way the health page does', () => {
    expect(sizeText(512)).toBe('512 B');
    expect(sizeText(1536)).toBe('1.5 KB');
    expect(sizeText(5 * 1024 * 1024 * 1024)).toBe('5.0 GB');
  });
});

describe('logs and memory notes', () => {
  it('explains a deployment that only counts, or is off, names the variable as code, and stays quiet when it deletes', () => {
    expect(retentionModeText('on')).toBeNull();
    expect(retentionModeText('dry-run')).toMatch(/only counts/);
    expect(retentionModeText('off')).toMatch(/switched off/);
    const parts = codeParts(retentionModeText('dry-run')!);
    expect(parts.filter((p) => p.code).map((p) => p.text)).toEqual(['MANYTHREADS_RETENTION=on']);
    expect(parts.map((p) => p.text).join('')).not.toContain('`');
  });
  it('reads a clean-up and a preview as a row of a table', () => {
    const now = Date.parse('2026-12-02T03:08:00.000Z');
    const sweep = (dryRun: boolean): RetentionSweepSummary => ({
      sweepId: '22222222-2222-4222-8222-222222222222',
      dryRun,
      startedAt: '2026-12-01T03:07:00.000Z',
      finishedAt: '2026-12-01T03:08:00.000Z',
      runLogCutoff: '2026-09-02T03:07:00.000Z',
      memoryLogCutoff: '2025-12-01T03:07:00.000Z',
      counts: { runs: 1, runsSkipped: 0, runSourceLines: 5, runTokens: 2, runMemos: 0, memoryLogLines: 40, memosRemoved: 0 },
    });
    expect(sweepHead(sweep(false), 'sweep', now)).toBe('Clean-up, 1 Dec 2026, 03:08 UTC (1 day ago)');
    expect(sweepHead(sweep(true), 'preview', now)).toMatch(/^Preview, /);
    expect(sweepCounts(sweep(false))).toEqual({ runs: 'removed 1 run log', memory: 'removed 40 memory notes' });
    expect(sweepCounts(sweep(true))).toEqual({ runs: 'would remove 1 run log', memory: 'would remove 40 memory notes' });
    expect(sweepHead(null, 'sweep')).toMatch(/No clean-up/);
  });
});
