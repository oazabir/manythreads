import { describe, expect, it } from 'vitest';
import type { AgentUpdateRun, AgentUpdateSetting, AgentVersions } from '@manythreads/shared';
import { daysText, nextText, resultText, runLine, scheduleError, updaterText, versionsText, whenText } from '../src/screens/admin/agent-updates/words';

const run = (patch: Partial<AgentUpdateRun>): AgentUpdateRun => ({
  id: '00000000-0000-7000-8000-000000000001',
  agent: 'claude',
  trigger: 'scheduled',
  checkOnly: false,
  state: 'done',
  result: 'updated',
  fromVersion: '2.1.323',
  toVersion: '2.1.340',
  message: 'Pods now run 2.1.340.',
  queuedAt: '2026-12-06T04:00:00.000Z',
  startedAt: '2026-12-06T04:01:00.000Z',
  finishedAt: '2026-12-06T04:25:00.000Z',
  ...patch,
});

describe('agent update words', () => {
  it('lists the chosen days in week order', () => {
    expect(daysText([3, 0, 1])).toBe('Sunday, Monday, Wednesday');
    expect(daysText([])).toBe('no day');
  });

  it('says when the next update is, or why there is none', () => {
    const on: AgentUpdateSetting = { agent: 'codex', enabled: true, weekdays: [0], hour: 4, nextRunAt: '2026-12-06T04:00:00.000Z' };
    expect(nextText(on, true)).toBe('Next update: Sunday 6 December at 04:00 UTC.');
    expect(nextText(on, false)).toContain('Nothing will happen until an updater is connected.');
    expect(nextText({ ...on, enabled: false, nextRunAt: null }, true)).toMatch(/Not scheduled/);
    expect(nextText({ ...on, nextRunAt: null }, true)).toMatch(/choose at least one day/);
  });

  it('shows what runs and what is newest, with "not known" for what was never read', () => {
    const v: AgentVersions = { agent: 'hermes', pods: 'v0.22.6', host: null, newest: null, checkedAt: null };
    expect(versionsText(v)).toBe('Pods: v0.22.6 · This machine: not known · newest: not checked yet');
    expect(versionsText({ ...v, host: 'v0.21.5', newest: 'v0.23.0' })).toBe('Pods: v0.22.6 · This machine: v0.21.5 · newest: v0.23.0');
  });

  it('names each way a run can stand or end', () => {
    expect(resultText(run({ state: 'queued', result: null }))).toBe('Waiting for the updater');
    expect(resultText(run({ state: 'running', result: null }))).toBe('Running');
    expect(resultText(run({}))).toBe('Updated');
    expect(resultText(run({ checkOnly: true }))).toBe('Newer release found');
    expect(resultText(run({ result: 'current' }))).toBe('Already the newest');
    expect(resultText(run({ result: 'held' }))).toBe('Held back');
    expect(resultText(run({ result: 'failed' }))).toBe('Failed, old version kept');
  });

  it('writes one line per run, and a time', () => {
    expect(runLine(run({}))).toBe('2.1.323 → 2.1.340 · Pods now run 2.1.340.');
    expect(runLine(run({ result: 'current', toVersion: '2.1.323', message: null }))).toBe('2.1.323');
    expect(runLine(run({ fromVersion: null, toVersion: null, message: null }))).toBe('');
    expect(whenText(run({}))).toBe('Sunday 6 December at 04:00 UTC');
  });

  it('describes the updater, and refuses a schedule with no day', () => {
    expect(updaterText({ keySet: false, connected: false, lastSeenAt: null })).toMatch(/Make a key/);
    expect(updaterText({ keySet: true, connected: false, lastSeenAt: null })).toMatch(/has not connected yet/);
    expect(updaterText({ keySet: true, connected: true, lastSeenAt: '2026-12-06T04:10:00.000Z' })).toBe('The updater is connected (last seen Sunday 6 December at 04:00 UTC).');
    expect(scheduleError(true, [])).toBe('Choose at least one day.');
    expect(scheduleError(false, [])).toBeNull();
    expect(scheduleError(true, [2])).toBeNull();
  });
});
