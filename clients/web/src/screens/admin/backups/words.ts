import { BACKUP_DESTINATION_LABELS, type BackupDestination, type BackupRun, type BackupSettings, type BackupsState } from '@manythreads/shared';
import { ago, formatStamp } from '../../../components/when';
import type { StatusTone } from '../../../components/StatusBadge';
import { WEEKDAYS } from '../maintenance/words';

// The words of Settings → Backups (P45-01), kept apart from the page so they are tested on their own. Plain language: a person reads where the backups go, when the next one is
// and what the last one did, never a command line.

export { WEEKDAYS };

export const MINUTES = [0, 15, 30, 45] as const;

/** Every quarter hour of the day, as one list for the one time select: `{ value: '02:15', hour: 2, minute: 15 }`. A time saved earlier that is not on a quarter hour is added so it can still be shown. */
export function timeOptions(current: { hour: number; minute: number }): Array<{ value: string; hour: number; minute: number }> {
  const all = Array.from({ length: 24 }, (_, hour) => MINUTES.map((minute) => ({ value: clockText(hour, minute), hour, minute }))).flat();
  const here = clockText(current.hour, current.minute);
  return all.some((o) => o.value === here) ? all : [...all, { value: here, hour: current.hour, minute: current.minute }].sort((a, b) => a.value.localeCompare(b.value));
}

export const clockText = (hour: number, minute: number): string => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** "Sunday, Wednesday" for the chosen days; "no day" for none. */
export const daysText = (days: readonly number[]): string => (days.length === 0 ? 'no day' : [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(', '));

export const stamp = (iso: string): string => `${WEEKDAYS[new Date(iso).getUTCDay()]}, ${formatStamp(iso)}`;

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
  if (job.connected && job.lastSeenAt) return `The backup job is connected (last seen ${formatStamp(job.lastSeenAt)}, ${ago(job.lastSeenAt)}).`;
  if (job.lastSeenAt) return `The backup job has not been seen since ${formatStamp(job.lastSeenAt)}, so nothing will be backed up.`;
  return 'No backup job has connected yet. On Kubernetes, switch it on in the chart (backup.enabled) and give it a few minutes.';
}

export const resultText = (r: BackupRun): string => {
  if (r.state === 'queued') return 'Waiting for the backup job';
  if (r.state === 'running') return 'Running';
  return r.result === 'ok' ? 'Done' : 'Failed';
};

/** A space that never breaks a line, so "63.4 MB" is never split from its unit. */
export const nb = (text: string): string => text.replace(/ /g, '\u00a0');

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

export const whereText = (destination: BackupDestination | null): string => (destination === null ? '' : destination === 's3' ? 'S3-compatible storage' : 'Cluster volume');

/** One line for the history: where it went and how big, then what the job said. */
export function runLine(r: BackupRun): string {
  return [[whereText(r.destination), sizeText(r.bytes)].filter((x) => x !== '').join(', '), r.message ?? ''].filter((x) => x !== '').join(' · ');
}

export const whenText = (r: BackupRun): string => formatStamp(r.finishedAt ?? r.startedAt ?? r.queuedAt);
export const whenAgo = (r: BackupRun): string => ago(r.finishedAt ?? r.startedAt ?? r.queuedAt);
export const kindText = (r: BackupRun): string => (r.trigger === 'manual' ? 'Asked for' : 'Scheduled');

export function resultTone(r: BackupRun): StatusTone {
  if (r.state !== 'done') return 'info';
  return r.result === 'ok' ? 'ok' : 'bad';
}

/**
 * Which finished backups should still exist. After a good backup the job removes the oldest beyond the number kept, separately for the volume and for the bucket,
 * so the newest `retention` good backups of each destination are kept and older ones are gone. (It is worked out here from the history and the saved number;
 * the job does not report removals, and lowering the number takes effect at the next good backup.)
 */
export function keptRunIds(runs: readonly BackupRun[], retention: number): Set<string> {
  const kept = new Set<string>();
  for (const destination of ['pvc', 's3'] as const) {
    runs
      .filter((r) => r.state === 'done' && r.result === 'ok' && r.setName !== null && r.destination === destination)
      .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
      .slice(0, retention)
      .forEach((r) => kept.add(r.id));
  }
  return kept;
}

/** The newest good backup and, in one line, how things stand. */
export function lastGood(runs: readonly BackupRun[]): BackupRun | null {
  return [...runs].filter((r) => r.state === 'done' && r.result === 'ok').sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0] ?? null;
}

export function summaryText(runs: readonly BackupRun[], now: number = Date.now()): string {
  const good = lastGood(runs);
  if (!good) return 'No good backup yet.';
  const where = [whereText(good.destination), nb(sizeText(good.bytes))].filter((x) => x !== '').join(', ');
  return `Last good backup: ${ago(good.finishedAt, now)} (${formatStamp(good.finishedAt)})${where ? `, ${where}` : ''}.`;
}

/** The badge beside the summary: how the newest finished backup ended. */
export function summaryStatus(runs: readonly BackupRun[]): { tone: StatusTone; label: string } {
  const open = runs.find((r) => r.state !== 'done');
  if (open) return { tone: 'info', label: open.state === 'queued' ? 'Waiting for the backup job' : 'Backing up' };
  const newest = [...runs].filter((r) => r.state === 'done').sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))[0];
  if (!newest) return { tone: 'off', label: 'No backup yet' };
  return newest.result === 'ok' ? { tone: 'ok', label: 'Last backup worked' } : { tone: 'bad', label: 'Last backup failed' };
}

/** The commands that bring one backup back, for the page's "How to restore". `<namespace>` is the Kubernetes namespace of the install. */
export function restoreCommands(r: BackupRun): string[] {
  const set = r.setName ?? '<backup>';
  if (r.destination === 's3') {
    return [
      '# bring the backup from the bucket onto the cluster volume (needs the MANYTHREADS_S3_* settings from docs/deploy/backup.md)',
      `tools/backup/fetch-s3.sh --set ${set} --target-ns <namespace>`,
      '# check it, changing nothing',
      `tools/backup/restore.sh --set ${set} --target-ns <namespace> --check-only`,
      '# restore it (replaces the database and files of that namespace)',
      `tools/backup/restore.sh --set ${set} --target-ns <namespace>`,
    ];
  }
  return [
    '# check it, changing nothing',
    `tools/backup/restore.sh --set ${set} --target-ns <namespace> --check-only`,
    '# restore it (replaces the database and files of that namespace)',
    `tools/backup/restore.sh --set ${set} --target-ns <namespace>`,
  ];
}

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
