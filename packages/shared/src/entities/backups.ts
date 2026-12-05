import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';

// Backups of the install (PLAN P45-01; docs/plugins/backups.md): an admin chooses, in Settings → Backups, the days and the time (UTC) a backup is taken, how many to keep, and where
// they go: a volume in the cluster, or an S3-compatible bucket. The platform keeps the schedule and the history; the backup job in the cluster (deploy/helm/manythreads/templates/backup.yaml)
// asks every five minutes whether a backup is due, takes it with files/backup.sh, copies it to the bucket when that is the destination, and reports back.

export const BACKUP_DESTINATIONS = ['pvc', 's3'] as const;
export const BackupDestination = z.enum(BACKUP_DESTINATIONS);
export type BackupDestination = z.infer<typeof BackupDestination>;

export const BACKUP_DESTINATION_LABELS: Record<BackupDestination, string> = { pvc: 'A volume in the cluster', s3: 'S3-compatible storage' };

/** What an install that never opened this page gets: a backup every night at 02:15 UTC, the newest seven kept, on the cluster's backup volume (the schedule the chart always ran). */
export const BACKUP_DEFAULT = { enabled: true, weekdays: [0, 1, 2, 3, 4, 5, 6], hour: 2, minute: 15, retention: 7, destination: 'pvc' } as const;

export const BackupWeekdays = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Each day can be chosen once.');
export const BackupHour = z.number().int().min(0).max(23);
export const BackupMinute = z.number().int().min(0).max(59);
/** How many backups are kept. A backup holds the whole database, so the ceiling is a plain guard against typing a year's worth by mistake. */
export const BackupRetention = z.number().int().min(1).max(60);

/** The bucket's address, key folder and access key as the page shows them. The secret key is never sent back: `secretSet` says whether one is stored. */
export const BackupS3 = z.object({
  /** Empty for Amazon S3; the address of MinIO, Cloudflare R2, Backblaze B2, Ceph, … */
  endpoint: z.string().max(300),
  region: z.string().max(60),
  bucket: z.string().max(80),
  /** A folder inside the bucket; empty or ending in `/`. */
  prefix: z.string().max(120),
  /** `https://host/bucket/…` instead of `https://bucket.host/…`: MinIO and most self-hosted stores need it. */
  pathStyle: z.boolean(),
  accessKeyId: z.string().max(200),
  secretSet: z.boolean(),
});
export type BackupS3 = z.infer<typeof BackupS3>;

export const BackupSettings = z.object({
  enabled: z.boolean(),
  /** Sorted, UTC, Sunday = 0. */
  weekdays: BackupWeekdays,
  hour: BackupHour,
  minute: BackupMinute,
  retention: BackupRetention,
  destination: BackupDestination,
  s3: BackupS3,
  /** The next scheduled backup; null while switched off. */
  nextRunAt: IsoDateTime.nullable(),
});
export type BackupSettings = z.infer<typeof BackupSettings>;

export const BackupTrigger = z.enum(['scheduled', 'manual']);
export type BackupTrigger = z.infer<typeof BackupTrigger>;
export const BackupRunState = z.enum(['queued', 'running', 'done']);
export type BackupRunState = z.infer<typeof BackupRunState>;
export const BackupResult = z.enum(['ok', 'failed']);
export type BackupResult = z.infer<typeof BackupResult>;

export const BackupRun = z.object({
  id: z.uuid(),
  trigger: BackupTrigger,
  state: BackupRunState,
  result: BackupResult.nullable(),
  /** Where this run was told to put the backup (the setting at the time it was handed out). */
  destination: BackupDestination.nullable(),
  /** The folder name of the backup, its UTC time: `20261205T021500Z`. */
  setName: z.string().regex(/^[0-9]{8}T[0-9]{6}Z$/).nullable(),
  bytes: z.number().int().min(0).nullable(),
  /** One plain sentence: what happened, or why it did not. */
  message: z.string().max(400).nullable(),
  queuedAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
});
export type BackupRun = z.infer<typeof BackupRun>;

export const BackupJob = z.object({
  /** The backup job asked for work in the last half hour. False on an install that has not switched the job on (`backup.enabled` in the chart). */
  connected: z.boolean(),
  lastSeenAt: IsoDateTime.nullable(),
});
export type BackupJob = z.infer<typeof BackupJob>;

export const BackupsState = z.object({
  settings: BackupSettings,
  job: BackupJob,
  /** Newest first. */
  runs: z.array(BackupRun).max(30),
  updatedAt: IsoDateTime.nullable(),
});
export type BackupsState = z.infer<typeof BackupsState>;
