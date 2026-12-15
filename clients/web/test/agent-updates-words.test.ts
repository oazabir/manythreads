import { describe, expect, it } from 'vitest';
import type { AgentUpdateRun, AgentUpdateSetting, AgentVersions } from '@manythreads/shared';
import { cleanVersion, compareVersions, daysText, keyMadeText, nextShort, nextText, resultText, resultTone, runLine, runMessage, scheduleError, updaterStatus, updaterText, versionStatus, versionsText, whenText } from '../src/screens/admin/agent-updates/words';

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
    expect(nextText(on, true)).toBe('Next update: Sunday, 6 Dec 2026, 04:00 UTC.');
    expect(nextText(on, false)).toContain('Nothing will happen until an updater is connected.');
    expect(nextText({ ...on, enabled: false, nextRunAt: null }, true)).toMatch(/Not scheduled/);
    expect(nextText({ ...on, nextRunAt: null }, true)).toMatch(/choose at least one day/);
  });

  it('writes versions without the "v" and compares them as numbers', () => {
    expect(cleanVersion('v0.22.6')).toBe('0.22.6');
    expect(cleanVersion('2.1.323')).toBe('2.1.323');
    expect(cleanVersion(null)).toBeNull();
    expect(compareVersions('2.1.9', '2.1.10')).toBe(-1);
    expect(compareVersions('2.1.333', '2.1.333')).toBe(0);
    expect(compareVersions('0.23.6', '0.22.6')).toBe(1);
    expect(compareVersions('1.2', '1.2.0')).toBe(0);
  });

  it('says in one badge whether an update is waiting, and never lets the build machine decide it', () => {
    const v: AgentVersions = { agent: 'claude', pods: '2.1.323', host: '2.1.347', newest: '2.1.333', checkedAt: '2026-12-12T04:00:00.000Z' };
    expect(versionStatus(v)).toEqual({ tone: 'warn', label: 'Update available (pods 2.1.323 → 2.1.333)' });
    expect(versionStatus({ ...v, pods: '2.1.333' })).toEqual({ tone: 'ok', label: 'Up to date (pods 2.1.333)' });
    expect(versionStatus({ agent: 'hermes', pods: 'v0.22.6', host: '0.21.5', newest: 'v0.23.6', checkedAt: null })).toEqual({ tone: 'warn', label: 'Update available (pods 0.22.6 → 0.23.6)' });
    expect(versionStatus({ ...v, newest: null })).toEqual({ tone: 'info', label: 'Pods run 2.1.323; newest not checked yet' });
    expect(versionStatus({ ...v, pods: null }).tone).toBe('off');
    expect(versionStatus({ agent: 'codex', pods: null, host: null, newest: null, checkedAt: null })).toEqual({ tone: 'off', label: 'Not checked yet' });
  });

  it('names each version for what it is, with "not known" for what was never read', () => {
    const now = Date.parse('2026-12-15T04:00:00.000Z');
    const v: AgentVersions = { agent: 'hermes', pods: 'v0.22.6', host: null, newest: null, checkedAt: null };
    expect(versionsText(v, now)).toBe('Pods 0.22.6 · Newest for the pods: not checked yet · Build machine’s own copy not known');
    expect(versionsText({ ...v, host: 'v0.21.5', newest: 'v0.23.0', checkedAt: '2026-12-12T04:00:00.000Z' }, now)).toBe('Pods 0.22.6 · Newest for the pods 0.23.0 (checked 3 days ago) · Build machine’s own copy 0.21.5');
  });

  it('keeps the next update short for a table cell', () => {
    const on: AgentUpdateSetting = { agent: 'codex', enabled: true, weekdays: [0], hour: 4, nextRunAt: '2026-12-06T04:00:00.000Z' };
    expect(nextShort(on)).toBe('Next: Sunday, 6 Dec 2026, 04:00 UTC');
    expect(nextShort({ ...on, enabled: false, nextRunAt: null })).toBe('Not scheduled');
    expect(nextShort({ ...on, nextRunAt: null })).toBe('Not scheduled: choose a day');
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

  it('writes one line per run, without repeating what a check already shows, and a time', () => {
    expect(runLine(run({}))).toBe('2.1.323 → 2.1.340 · Pods now run 2.1.340.');
    expect(runLine(run({ result: 'current', toVersion: '2.1.323', message: null }))).toBe('2.1.323');
    expect(runLine(run({ fromVersion: null, toVersion: null, message: null }))).toBe('');
    // a check that found a newer release: the versions are in their own column, the sentence would say them again
    const check = run({ checkOnly: true, fromVersion: '0.166.0', toVersion: '0.172.0', message: 'A newer Codex is available: 0.166.0 → 0.172.0. Nothing was changed.' });
    expect(runMessage(check)).toBe('');
    expect(runMessage(run({ result: 'failed', checkOnly: true, message: 'The build failed.' }))).toBe('The build failed.');
    expect(whenText(run({}))).toBe('6 Dec 2026, 04:25 UTC');
  });

  it('colours a result by what it means', () => {
    expect(resultTone(run({}))).toBe('ok');
    expect(resultTone(run({ checkOnly: true }))).toBe('warn');
    expect(resultTone(run({ result: 'failed' }))).toBe('bad');
    expect(resultTone(run({ result: 'held' }))).toBe('warn');
    expect(resultTone(run({ state: 'queued', result: null }))).toBe('info');
  });

  it('describes the updater, when its key was made, and refuses a schedule with no day', () => {
    const none = { keySet: false, keyCreatedAt: null, connected: false, lastSeenAt: null };
    expect(updaterText(none)).toMatch(/Make a key/);
    expect(updaterStatus(none)).toEqual({ tone: 'off', label: 'No key yet' });
    expect(updaterText({ ...none, keySet: true })).toMatch(/has not connected yet/);
    expect(updaterStatus({ ...none, keySet: true })).toEqual({ tone: 'warn', label: 'Updater not seen' });
    const on = { keySet: true, keyCreatedAt: '2026-12-01T10:00:00.000Z', connected: true, lastSeenAt: '2026-12-06T04:00:00.000Z' };
    expect(updaterText(on)).toMatch(/^The updater is connected \(last seen 6 Dec 2026, 04:00 UTC, /);
    expect(updaterStatus(on).tone).toBe('ok');
    expect(keyMadeText(on)).toMatch(/^The current key was made 1 Dec 2026, 10:00 UTC \(/);
    expect(keyMadeText(none)).toBe('');
    expect(scheduleError(true, [])).toBe('Choose at least one day.');
    expect(scheduleError(false, [])).toBeNull();
    expect(scheduleError(true, [2])).toBeNull();
  });
});
