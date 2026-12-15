import { describe, expect, it } from 'vitest';
import { maintenanceBatch, maintenanceOn } from '../src/config.ts';
import { isRunning, STALE_RUN_MS, toSettings, type SettingsRow } from '../src/rows.ts';
import { dueSlot, latestSlot, nextSlot, type DueInput } from '../src/schedule.ts';

// The weekly slot is judged by the clock it is given, so every case here names its own "now" (2026-12-02 is a Wednesday).
const at = (iso: string): Date => new Date(iso);
const base: DueInput = { enabled: true, weekday: 0, hour: 3, baselineAt: at('2026-11-01T00:00:00Z'), lastRunStartedAt: null, running: false };

describe('latestSlot', () => {
  it('is the Sunday 03:00 UTC just gone, from a Wednesday', () => {
    expect(latestSlot(at('2026-12-02T10:00:00Z'), 0, 3).toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });
  it('is today when the hour has come, and a week ago when it has not', () => {
    expect(latestSlot(at('2026-12-06T03:00:00Z'), 0, 3).toISOString()).toBe('2026-12-06T03:00:00.000Z');
    expect(latestSlot(at('2026-12-06T02:59:59Z'), 0, 3).toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });
  it('crosses a month and a year', () => {
    expect(latestSlot(at('2027-01-02T00:00:00Z'), 5, 23).toISOString()).toBe('2027-01-01T23:00:00.000Z');
    expect(latestSlot(at('2027-01-01T22:00:00Z'), 5, 23).toISOString()).toBe('2026-12-25T23:00:00.000Z');
  });
});

describe('dueSlot', () => {
  it('is due when a slot has passed since the schedule was set and nothing ran after it', () => {
    expect(dueSlot(at('2026-12-02T10:00:00Z'), base)?.toISOString()).toBe('2026-11-29T03:00:00.000Z');
  });
  it('waits for the next slot when the schedule was only just set', () => {
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, baselineAt: at('2026-12-02T09:00:00Z') })).toBeNull();
  });
  it('is not due again after the run that belongs to that slot, however long it took', () => {
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, lastRunStartedAt: at('2026-11-29T03:16:00Z') })).toBeNull();
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, lastRunStartedAt: at('2026-11-22T03:16:00Z') })).not.toBeNull();
  });
  it('treats a run now, after the slot, as that week’s run', () => {
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, lastRunStartedAt: at('2026-12-01T12:00:00Z') })).toBeNull();
  });
  it('catches up once after a long stop, not once per missed week', () => {
    expect(dueSlot(at('2026-12-30T10:00:00Z'), { ...base, lastRunStartedAt: at('2026-11-08T03:16:00Z') })?.toISOString()).toBe('2026-12-27T03:00:00.000Z');
  });
  it('is never due when it is off or while a run is going', () => {
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, enabled: false })).toBeNull();
    expect(dueSlot(at('2026-12-02T10:00:00Z'), { ...base, running: true })).toBeNull();
  });
});

describe('nextSlot', () => {
  it('is the overdue slot while it has not run, and next week’s once it has', () => {
    expect(nextSlot(at('2026-12-02T10:00:00Z'), base).toISOString()).toBe('2026-11-29T03:00:00.000Z');
    expect(nextSlot(at('2026-12-02T10:00:00Z'), { ...base, lastRunStartedAt: at('2026-11-29T03:16:00Z') }).toISOString()).toBe('2026-12-06T03:00:00.000Z');
    expect(nextSlot(at('2026-12-02T10:00:00Z'), { ...base, baselineAt: at('2026-12-02T09:00:00Z') }).toISOString()).toBe('2026-12-06T03:00:00.000Z');
  });
});

describe('the settings mapper', () => {
  const now = at('2026-12-02T10:00:00Z');
  it('gives the defaults for a workspace nobody has changed', () => {
    const s = toSettings(undefined, now, true);
    expect(s).toMatchObject({ enabled: true, weekday: 0, hour: 3, deploymentOn: true, running: false, lastRun: null, lastPreview: null, updatedAt: null });
    expect(s.tasks).toEqual([
      { id: 'outbox', enabled: true, days: 14 },
      { id: 'jobs', enabled: true, days: 7 },
      { id: 'links', enabled: true, days: null },
      { id: 'statistics', enabled: true, days: null },
    ]);
    expect(s.nextRunAt).toBe('2026-12-06T03:00:00.000Z');
  });
  it('has no next run when it is off here or in the deployment', () => {
    expect(toSettings(undefined, now, false).nextRunAt).toBeNull();
    expect(toSettings({ enabled: false } as SettingsRow, now, true).nextRunAt).toBeNull();
  });
  it('drops a task name it does not know and ignores a result it cannot read', () => {
    const row = { enabled: true, weekday: 1, hour: 4, disabled_tasks: ['jobs', 'nonsense'], outbox_days: 20, jobs_days: 40, baseline_at: at('2026-11-01T00:00:00Z'), last_run: { nope: 1 }, last_preview: null, running_run_id: null, running_since: null, updated_at: null } as SettingsRow;
    const s = toSettings(row, now, true, 12);
    // the days of the jobs task are the Job history page's number, not a column of this table
    expect(s.tasks.find((t) => t.id === 'jobs')).toEqual({ id: 'jobs', enabled: false, days: 12 });
    expect(s.lastRun).toBeNull();
  });
  it('takes a run that stopped answering two hours ago as dead', () => {
    const row = { running_run_id: 'r', running_since: new Date(now.getTime() - STALE_RUN_MS + 1000) };
    expect(isRunning(row, now)).toBe(true);
    expect(isRunning({ ...row, running_since: new Date(now.getTime() - STALE_RUN_MS - 1000) }, now)).toBe(false);
    expect(isRunning({ running_run_id: null, running_since: null }, now)).toBe(false);
  });
});

describe('the deployment’s say', () => {
  it('is on unless the word is off', () => {
    expect(maintenanceOn({})).toBe(true);
    expect(maintenanceOn({ MANYTHREADS_MAINTENANCE: 'off' })).toBe(false);
    expect(maintenanceOn({ MANYTHREADS_MAINTENANCE: ' OFF ' })).toBe(false);
    expect(maintenanceOn({ MANYTHREADS_MAINTENANCE: 'nonsense' })).toBe(true);
  });
  it('keeps the batch within its bounds', () => {
    expect(maintenanceBatch({})).toBe(5000);
    expect(maintenanceBatch({ MANYTHREADS_MAINTENANCE_BATCH: '250' })).toBe(250);
    expect(maintenanceBatch({ MANYTHREADS_MAINTENANCE_BATCH: '5' })).toBe(5000);
    expect(maintenanceBatch({ MANYTHREADS_MAINTENANCE_BATCH: '99999' })).toBe(5000);
  });
});
