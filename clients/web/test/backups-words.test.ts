import { describe, expect, it } from 'vitest';
import type { BackupRun, BackupSettings } from '@manythreads/shared';
import { bucketError, clockText, daysText, jobText, nextText, resultText, runLine, scheduleError, sizeText, whenText } from '../src/screens/admin/backups/words';

const run = (patch: Partial<BackupRun>): BackupRun => ({
  id: '00000000-0000-7000-8000-000000000001',
  trigger: 'scheduled',
  state: 'done',
  result: 'ok',
  destination: 's3',
  setName: '20261206T021500Z',
  bytes: 5_242_880,
  message: 'Backup 20261206T021500Z copied to the bucket "b".',
  queuedAt: '2026-12-06T02:15:10.000Z',
  startedAt: '2026-12-06T02:15:20.000Z',
  finishedAt: '2026-12-06T02:16:30.000Z',
  ...patch,
});

describe('backup words', () => {
  it('writes the time to the minute and lists days in week order', () => {
    expect(clockText(2, 5)).toBe('02:05');
    expect(daysText([3, 0, 1])).toBe('Sunday, Monday, Wednesday');
    expect(daysText([])).toBe('no day');
  });

  it('says when the next backup is, or why there is none', () => {
    const on: BackupSettings = {
      enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour: 2, minute: 15, retention: 7, destination: 'pvc',
      s3: { endpoint: '', region: 'us-east-1', bucket: '', prefix: '', pathStyle: false, accessKeyId: '', secretSet: false },
      nextRunAt: '2026-12-06T02:15:00.000Z',
    };
    expect(nextText(on, true)).toBe('Next backup: Sunday 6 December at 02:15 UTC.');
    expect(nextText(on, false)).toContain('Nothing will happen until the backup job is connected.');
    expect(nextText({ ...on, enabled: false, nextRunAt: null }, true)).toMatch(/off/);
    expect(nextText({ ...on, weekdays: [], nextRunAt: null }, true)).toBe('Not scheduled: choose at least one day.');
  });

  it('says whether the backup job is there', () => {
    expect(jobText({ connected: false, lastSeenAt: null })).toMatch(/No backup job has connected yet/);
    expect(jobText({ connected: true, lastSeenAt: '2026-12-06T02:10:00.000Z' })).toBe('The backup job is connected (last seen Sunday 6 December at 02:10 UTC).');
    expect(jobText({ connected: false, lastSeenAt: '2026-12-06T02:10:00.000Z' })).toMatch(/not been seen since/);
  });

  it('reads sizes the way people do', () => {
    expect(sizeText(null)).toBe('');
    expect(sizeText(900)).toBe('900 B');
    expect(sizeText(5_242_880)).toBe('5 MB');
    expect(sizeText(1_610_612_736)).toBe('1.5 GB');
    expect(sizeText(250 * 1024 * 1024)).toBe('250 MB');
  });

  it('describes a run: where it went, how big, what the job said', () => {
    expect(resultText(run({}))).toBe('Done');
    expect(resultText(run({ result: 'failed' }))).toBe('Failed');
    expect(resultText(run({ state: 'queued', result: null }))).toBe('Waiting for the backup job');
    expect(resultText(run({ state: 'running', result: null }))).toBe('Running');
    expect(runLine(run({}))).toBe('S3-compatible storage, 5 MB · Backup 20261206T021500Z copied to the bucket "b".');
    expect(runLine(run({ destination: 'pvc', bytes: null, message: null }))).toBe('Cluster volume');
    expect(runLine(run({ destination: null, bytes: null, message: null }))).toBe('');
    expect(whenText(run({}))).toBe('Sunday 6 December at 02:16 UTC');
  });

  it('says why the form cannot be saved', () => {
    expect(scheduleError(true, [1], '7')).toBeNull();
    expect(scheduleError(false, [], '7')).toBeNull();
    expect(scheduleError(true, [], '7')).toBe('Choose at least one day.');
    for (const bad of ['', '0', '61', '-1', '1.5', 'abc']) expect(scheduleError(true, [1], bad)).toBe('Keep between 1 and 60 backups.');
  });

  it('says what is missing for a bucket', () => {
    const ok = { bucket: 'b', accessKeyId: 'k', secretAccessKey: 's', secretSet: false };
    expect(bucketError(ok)).toBeNull();
    expect(bucketError({ ...ok, secretAccessKey: '', secretSet: true })).toBeNull();
    expect(bucketError({ ...ok, bucket: ' ' })).toBe('Fill in the bucket name.');
    expect(bucketError({ ...ok, accessKeyId: '' })).toBe('Fill in the access key ID.');
    expect(bucketError({ ...ok, secretAccessKey: '' })).toBe('Fill in the secret access key.');
  });
});
