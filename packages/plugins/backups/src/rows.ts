import { BACKUP_DEFAULT, type BackupDestination, type BackupRun, type BackupSettings, type BackupsState } from '@manythreads/shared';
import { nextSlot } from './schedule.ts';

/** The job counts as connected when it asked for work within this long (it asks every five minutes). */
export const JOB_ONLINE_MS = 30 * 60_000;

export type SettingRow = {
  enabled: boolean;
  weekdays: number[];
  hour: number;
  minute: number;
  retention: number;
  destination: BackupDestination;
  s3_endpoint: string;
  s3_region: string;
  s3_bucket: string;
  s3_prefix: string;
  s3_path_style: boolean;
  s3_access_key: string;
  secret_id: string | null;
  baseline_at: Date;
  updated_at: Date | null;
};
export const SETTING_COLUMNS =
  'enabled, weekdays::int[] AS weekdays, hour::int AS hour, minute::int AS minute, retention::int AS retention, destination, s3_endpoint, s3_region, s3_bucket, s3_prefix, s3_path_style, s3_access_key, secret_id, baseline_at, updated_at';

export type RunRow = {
  id: string;
  trigger: 'scheduled' | 'manual';
  state: 'queued' | 'running' | 'done';
  result: 'ok' | 'failed' | null;
  destination: BackupDestination | null;
  set_name: string | null;
  bytes: string | number | null;
  message: string | null;
  queued_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};
export const RUN_COLUMNS = 'id, trigger, state, result, destination, set_name, bytes, message, queued_at, started_at, finished_at';

export const toRun = (r: RunRow): BackupRun => ({
  id: r.id,
  trigger: r.trigger,
  state: r.state,
  result: r.result,
  destination: r.destination,
  setName: r.set_name,
  bytes: r.bytes === null ? null : Number(r.bytes),
  message: r.message,
  queuedAt: r.queued_at.toISOString(),
  startedAt: r.started_at?.toISOString() ?? null,
  finishedAt: r.finished_at?.toISOString() ?? null,
});

/** The row as the page shows it, or the defaults when nobody has saved the page yet. The secret key is not in it: only whether there is one. */
export function toSettings(row: SettingRow | undefined, now: Date): BackupSettings {
  const enabled = row?.enabled ?? BACKUP_DEFAULT.enabled;
  const weekdays = [...(row?.weekdays ?? BACKUP_DEFAULT.weekdays)].sort((a, b) => a - b);
  const hour = row?.hour ?? BACKUP_DEFAULT.hour;
  const minute = row?.minute ?? BACKUP_DEFAULT.minute;
  return {
    enabled,
    weekdays,
    hour,
    minute,
    retention: row?.retention ?? BACKUP_DEFAULT.retention,
    destination: row?.destination ?? BACKUP_DEFAULT.destination,
    s3: {
      endpoint: row?.s3_endpoint ?? '',
      region: row?.s3_region ?? 'us-east-1',
      bucket: row?.s3_bucket ?? '',
      prefix: row?.s3_prefix ?? 'manythreads-backups/',
      pathStyle: row?.s3_path_style ?? false,
      accessKeyId: row?.s3_access_key ?? '',
      secretSet: row?.secret_id != null,
    },
    nextRunAt: enabled ? (nextSlot(now, weekdays, hour, minute)?.toISOString() ?? null) : null,
  };
}

export function toState(setting: SettingRow | undefined, runs: RunRow[], seenAt: Date | null, now: Date): BackupsState {
  return {
    settings: toSettings(setting, now),
    job: { connected: seenAt !== null && now.getTime() - seenAt.getTime() <= JOB_ONLINE_MS, lastSeenAt: seenAt?.toISOString() ?? null },
    runs: runs.map(toRun),
    updatedAt: setting?.updated_at?.toISOString() ?? null,
  };
}
