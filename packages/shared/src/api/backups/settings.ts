import { z } from 'zod';
import { BackupDestination, BackupHour, BackupMinute, BackupResult, BackupRetention, BackupWeekdays, BackupsState } from '../../entities/backups.ts';
import type { ApiRoute } from '../client/route.ts';

// Settings → Backups (PLAN P45-01). The admin routes are for workspace owners and admins; the two job routes carry the backup job's token and nothing else.

/** The bucket fields a change may carry. Only what is sent changes; `secretAccessKey` is written and never read back. */
export const BackupS3Change = z.strictObject({
  endpoint: z.string().trim().max(300).optional(),
  region: z.string().trim().max(60).optional(),
  bucket: z.string().trim().max(80).optional(),
  prefix: z.string().trim().max(120).optional(),
  pathStyle: z.boolean().optional(),
  accessKeyId: z.string().trim().max(200).optional(),
  secretAccessKey: z.string().max(400).optional(),
});
export type BackupS3Change = z.infer<typeof BackupS3Change>;

export const SetBackupsRequest = z.strictObject({
  enabled: z.boolean().optional(),
  weekdays: BackupWeekdays.optional(),
  hour: BackupHour.optional(),
  minute: BackupMinute.optional(),
  retention: BackupRetention.optional(),
  destination: BackupDestination.optional(),
  s3: BackupS3Change.optional(),
});
export type SetBackupsRequest = z.infer<typeof SetBackupsRequest>;

export const BackupsResponse = z.object({ state: BackupsState });
export type BackupsResponse = z.infer<typeof BackupsResponse>;

export const getBackupsRoute = { method: 'GET', path: '/api/workspace/backups' } as const satisfies ApiRoute;
export const setBackupsRoute = { method: 'PUT', path: '/api/workspace/backups' } as const satisfies ApiRoute;

/** "Back up now". 409 when a backup is already waiting or running. */
export const RunBackupResponse = z.object({ queued: z.literal(true) });
export type RunBackupResponse = z.infer<typeof RunBackupResponse>;
export const runBackupRoute = { method: 'POST', path: '/api/workspace/backups/run' } as const satisfies ApiRoute;

/**
 * "Test the connection": writes a small file to the bucket, reads it back and deletes it, with the fields the page shows now (what is left blank is taken from what is saved,
 * the secret key included). A failure is an answer, not an error: `ok` is false and `message` says what the bucket said, in a sentence.
 */
export const TestBackupS3Request = z.strictObject({ s3: BackupS3Change });
export type TestBackupS3Request = z.infer<typeof TestBackupS3Request>;
export const TestBackupS3Response = z.object({ ok: z.boolean(), message: z.string().max(400) });
export type TestBackupS3Response = z.infer<typeof TestBackupS3Response>;
export const testBackupS3Route = { method: 'POST', path: '/api/workspace/backups/test-s3' } as const satisfies ApiRoute;

/** `Authorization: Bearer mtb_…` on the job's two routes: the token in the chart's Secret `manythreads-backup-token`. */
export const BACKUP_JOB_TOKEN_PATTERN = /^mtb_[0-9a-f]{64}$/;

/** What the job needs to take one backup and put it where the admin said. `s3` is present only for an S3 destination, secret key included: the job's pod is the one place it is used. */
export const BackupJobAssignment = z.object({
  runId: z.uuid(),
  retention: BackupRetention,
  destination: BackupDestination,
  s3: z
    .object({ endpoint: z.string(), region: z.string(), bucket: z.string(), prefix: z.string(), pathStyle: z.boolean(), accessKeyId: z.string(), secretAccessKey: z.string() })
    .nullable(),
});
export type BackupJobAssignment = z.infer<typeof BackupJobAssignment>;
export const ClaimBackupRequest = z.strictObject({});
export const ClaimBackupResponse = z.object({ run: BackupJobAssignment.nullable() });
export type ClaimBackupResponse = z.infer<typeof ClaimBackupResponse>;
export const claimBackupRoute = { method: 'POST', path: '/api/backup-job/claim' } as const satisfies ApiRoute;

export const ReportBackupRequest = z
  .strictObject({
    runId: z.uuid(),
    result: BackupResult,
    setName: z.string().regex(/^[0-9]{8}T[0-9]{6}Z$/).optional(),
    bytes: z.number().int().min(0).optional(),
    message: z.string().trim().max(400).optional(),
  });
export type ReportBackupRequest = z.infer<typeof ReportBackupRequest>;
export const ReportBackupResponse = z.object({ ok: z.literal(true) });
export type ReportBackupResponse = z.infer<typeof ReportBackupResponse>;
export const reportBackupRoute = { method: 'POST', path: '/api/backup-job/report' } as const satisfies ApiRoute;
