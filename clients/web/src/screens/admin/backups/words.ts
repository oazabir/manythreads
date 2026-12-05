import { BACKUP_DESTINATION_LABELS, type BackupDestination, type BackupRun, type BackupSettings, type BackupsState } from '@manythreads/shared';
import { WEEKDAYS } from '../maintenance/words';

// The words of Settings → Backups (P45-01), kept apart from the page so they are tested on their own. Plain language: a person reads where the backups go, when the next one is
// and what the last one did, never a command line.

export { WEEKDAYS };

export const MINUTES = [0, 15, 30, 45] as const;
export const clockText = (hour: number, minute: number): string => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** "Sunday, Wednesday" for the chosen days; "no day" for none. */
export const daysText = (days: readonly number[]): string => (days.length === 0 ? 'no day' : [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(', '));

export const stamp = (iso: string): string => {
  const d = new Date(iso);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} at ${clockText(d.getUTCHours(), d.getUTCMinutes())} UTC`;
};

export const DESTINATION_TEXT: Record<BackupDestination, { title: string; what: string }> = {
  pvc: {
    title: BACKUP_DESTINATION_LABELS.pvc,
    what: 'The backups volume of this cluster. Quick to set up and quick to restore from, but it sits on the same machine as the data: it protects against a mistake, not against losing the machine.',
  },
  s3: {
    title: BACKUP_DESTINATION_LABELS.s3,
    what: 'A bucket at Amazon S3 or any service that speaks the same protocol (MinIO, Cloudflare R2, Backblaze B2, Wasabi, Ceph). Each backup is copied there and checked, so it survives the loss of this machine.',
  },
};

/** When the next scheduled backup is, or why there is none. */
export function nextText(s: BackupSettings, jobConnected: boolean): string {
  if (!s.enabled) return 'Scheduled backups are off. Switch them on to back up automatically.';
  if (s.nextRunAt === null) return 'Not scheduled: choose at least one day.';
  return `Next backup: ${stamp(s.nextRunAt)}.${jobConnected ? '' : ' Nothing will happen until the backup job is connected.'}`;
}

/** Whether the backup job is running, in one sentence. */
export function jobText(job: BackupsState['job']): string {
  if (job.connected && job.lastSeenAt) return `The backup job is connected (last seen ${stamp(job.lastSeenAt)}).`;
  if (job.lastSeenAt) return `The backup job has not been seen since ${stamp(job.lastSeenAt)}, so nothing will be backed up.`;
  return 'No backup job has connected yet. On Kubernetes, switch it on in the chart (backup.enabled) and give it a few minutes.';
}

export const resultText = (r: BackupRun): string => {
  if (r.state === 'queued') return 'Waiting for the backup job';
  if (r.state === 'running') return 'Running';
  return r.result === 'ok' ? 'Done' : 'Failed';
};

/** 4096 → "4 KB"; the size of a backup, as people read it. */
export function sizeText(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${units[i]}`;
}

/** One line for the history: where it went and how big, then what the job said. */
export function runLine(r: BackupRun): string {
  const where = r.destination === null ? '' : r.destination === 's3' ? 'S3-compatible storage' : 'Cluster volume';
  const size = sizeText(r.bytes);
  return [[where, size].filter((x) => x !== '').join(', '), r.message ?? ''].filter((x) => x !== '').join(' · ');
}

export const whenText = (r: BackupRun): string => stamp(r.finishedAt ?? r.startedAt ?? r.queuedAt);

/** Why the schedule cannot be saved, or null. */
export function scheduleError(enabled: boolean, weekdays: readonly number[], retention: string): string | null {
  if (!/^\d+$/.test(retention.trim()) || Number(retention) < 1 || Number(retention) > 60) return 'Keep between 1 and 60 backups.';
  if (enabled && weekdays.length === 0) return 'Choose at least one day.';
  return null;
}

/** What is missing before the bucket can be used, or null. */
export function bucketError(s3: { bucket: string; accessKeyId: string; secretAccessKey: string; secretSet: boolean }): string | null {
  if (s3.bucket.trim() === '') return 'Fill in the bucket name.';
  if (s3.accessKeyId.trim() === '') return 'Fill in the access key ID.';
  if (s3.secretAccessKey === '' && !s3.secretSet) return 'Fill in the secret access key.';
  return null;
}
