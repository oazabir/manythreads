import type { OpsHealthCheck, OpsHealthSnapshot, OpsVolume } from '@manythreads/shared';
import { formatStamp } from '../../components/when';

/** `95 s`, `12 min`, `26 h`, `4 d` for a length of time. */
export function formatSeconds(value: number): string {
  if (value < 120) return `${Math.round(value)} s`;
  if (value < 2 * 3600) return `${Math.round(value / 60)} min`;
  if (value < 2 * 86400) return `${Math.round((value / 3600) * 10) / 10} h`;
  return `${Math.round((value / 86400) * 10) / 10} d`;
}

export function formatBytes(value: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 ? n : n.toFixed(n >= 100 ? 0 : 1)} ${units[i]}`;
}

/** A check's reading, or "not measured" when its section could not be read. */
export function formatCheckValue(c: OpsHealthCheck): string {
  if (c.value === null) return 'not measured';
  return c.unit === 'percent' ? `${Math.round(c.value * 10) / 10} %` : formatSeconds(c.value);
}

export function formatLimit(c: OpsHealthCheck): string {
  if (c.threshold === 0) return 'off';
  return c.unit === 'percent' ? `${c.threshold} %` : formatSeconds(c.threshold);
}

export type CheckTone = 'ok' | 'warn' | 'down' | 'off';

/**
 * One status per check: `ok` "Fine" (green), `warn` "Over limit" (amber), `down` "Down" (red: the check is on but the part it reads cannot be
 * measured at all), `off` "Off" (switched off, so it says nothing).
 */
export function checkStatus(c: OpsHealthCheck): { tone: CheckTone; word: string } {
  if (c.threshold === 0) return { tone: 'off', word: 'Off' };
  if (c.value === null) return { tone: 'down', word: 'Down' };
  if (c.breached) return { tone: 'warn', word: 'Over limit' };
  return { tone: 'ok', word: 'Fine' };
}

/** Rank of a tone when the list is sorted: the worst first, a switched-off check last. */
const TONE_RANK: Record<CheckTone, number> = { down: 0, warn: 1, ok: 2, off: 3 };

/** The checks with the problems first (Down, then Over limit), then Fine, then Off; checks of the same tone keep the server's order. */
export function sortChecks(checks: readonly OpsHealthCheck[]): OpsHealthCheck[] {
  return checks
    .map((c, i) => ({ c, i, rank: TONE_RANK[checkStatus(c).tone] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map((x) => x.c);
}

/** The line on top of the page: "All fine", or how many checks have a problem ("1 problem", "3 problems"). */
export function healthSummary(checks: readonly OpsHealthCheck[]): { problems: number; text: string } {
  const problems = checks.filter((c) => {
    const t = checkStatus(c).tone;
    return t === 'down' || t === 'warn';
  }).length;
  return { problems, text: problems === 0 ? 'All fine' : problems === 1 ? '1 problem' : `${problems} problems` };
}

export const volumeTitle = (v: OpsVolume): string => (v.name === 'blobs' ? 'Attachment store' : v.name === 'repos' ? 'Team repositories' : v.name);

/** The replica row of the Numbers box: how far the copies of the database are behind the main one. A single database has none, which is normal, not a problem. */
export function replicaText(r: { standbys: number; lagSeconds: number | null }): string {
  if (r.standbys === 0) return 'no standby (one database, nothing to follow it)';
  const copies = r.standbys === 1 ? '1 standby' : `${r.standbys} standbys`;
  return r.lagSeconds === null ? `${copies}, the lag cannot be read` : `${formatSeconds(r.lagSeconds)} behind the main database (${copies})`;
}

/** A time in milliseconds as a person reads it: "820 ms", "4.2 s". */
export function formatMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : `${Math.round(ms / 100) / 10} s`;
}

/** The Team memory row of the Numbers box: how many recalls, how many gave up, how long the others took; empty text when nothing has been asked yet. */
export function recallText(r: { total: number; ok: number; timedOut: number; failed: number; p50Ms: number | null; p95Ms: number | null; slowestMs: number | null; limitMs: number }): string {
  if (r.total === 0) return 'No recall has been asked since the server started.';
  const gave = r.timedOut + r.failed;
  const took = r.p50Ms === null || r.p95Ms === null ? '' : `; the ones that answered took ${formatMs(r.p50Ms)} in the middle and ${formatMs(r.p95Ms)} for the slowest 5 %`;
  return `${r.total} recalls, ${gave === 0 ? 'none gave up' : `${r.timedOut} timed out (limit ${formatMs(r.limitMs)}), ${r.failed} failed`}${took}`;
}

// ---- one disk is one disk

/** Free space may differ by this much between two reads of the same disk taken a moment apart (an older server sends no disk id). */
const SAME_DISK_SLACK_BYTES = 16 * 1024 * 1024;

export interface DiskGroup {
  /** The names the server gave the folders on this disk (`blobs`, `repos`). */
  names: string[];
  title: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

const FOLDER_WORDS: Record<string, string> = { blobs: 'attachments', repos: 'repositories' };

/** The title of one disk: "Attachment store", or "Disk for attachments and repositories" when two folders share it. */
export function diskTitle(names: readonly string[], volumes: readonly OpsVolume[]): string {
  if (names.length === 1) return volumeTitle(volumes.find((v) => v.name === names[0]) ?? { name: names[0]!, totalBytes: 0, freeBytes: 0, usedPercent: 0 });
  const words = names.map((n) => FOLDER_WORDS[n] ?? n);
  return `Disk for ${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/**
 * The volumes as disks. Two folders on one disk are one disk (the server sends the disk's id; an older server does not, and then two volumes with the same
 * size and the same free space within a few megabytes are taken as one). A disk is counted once, so one full disk is one problem and one thing to clean.
 */
export function diskGroups(volumes: readonly OpsVolume[]): DiskGroup[] {
  const groups: OpsVolume[][] = [];
  for (const v of volumes) {
    const same = groups.find((g) => {
      const o = g[0]!;
      return v.device !== undefined && o.device !== undefined ? v.device === o.device : v.totalBytes > 0 && v.totalBytes === o.totalBytes && Math.abs(v.freeBytes - o.freeBytes) <= SAME_DISK_SLACK_BYTES;
    });
    if (same) same.push(v);
    else groups.push([v]);
  }
  return groups.map((g) => {
    const names = g.map((v) => v.name);
    const first = g[0]!;
    return { names, title: diskTitle(names, volumes), totalBytes: first.totalBytes, freeBytes: first.freeBytes, usedPercent: Math.max(...g.map((v) => v.usedPercent)) };
  });
}

// ---- the lines of the Checks card

export type LineTone = CheckTone | 'note';

/** What an admin can do about a line that is not fine: a plain sentence and, where a page helps, a link to it. */
export interface Todo {
  text: string;
  link: { label: string; to: string } | null;
}

export interface HealthLine {
  /** The check's name (several, joined with a space, when one line stands for two checks on one disk). */
  key: string;
  tone: LineTone;
  word: string;
  title: string;
  detail: string;
  todo: Todo | null;
}

const TODO: Record<string, Todo> = {
  volume: { text: 'Free some space: shorten how long old jobs and logs are kept, or ask whoever runs the server to give the disk more room.', link: { label: 'Open Maintenance', to: '/settings/workspace/maintenance' } },
  outbox_lag: { text: 'Changes are waiting to be passed on. If this stays high for long, ask whoever runs the server to look at the server logs.', link: null },
  job_age: { text: 'A background job is waiting longer than it should. If this stays high, ask whoever runs the server to look at the server logs.', link: null },
  run_slots: { text: 'Bots are asking to run faster than the server can start them. Runs wait their turn; this clears when the busy period ends.', link: null },
  approval_age: { text: 'An approval has been waiting a long time for a person to decide. Open Approvals in a team.', link: null },
  budget_burn: { text: 'A model spending cap is nearly used up. Calls stop at the cap. Raise it or wait for the next period.', link: { label: 'Open model settings', to: '/settings/workspace/llm' } },
  db_connections: { text: 'The database is close to its connection limit. Ask whoever runs the server to raise the limit or reduce the load.', link: null },
  replica_lag: { text: 'The copy of the database is behind the main one. Ask whoever runs the server to check the copy.', link: null },
  jobs_dead: {
    text: 'Each of these jobs failed on all its tries and was given up on, so the work it did not do is still not done. Failed jobs are kept for the number of days set under Job history, then removed.',
    link: { label: 'Open Job history', to: '/settings/workspace/jobs' },
  },
  uptime: { text: 'After an update this is normal. If the server keeps restarting, ask whoever runs the server to look at its logs.', link: null },
};

const todoFor = (name: string): Todo | null => TODO[name.startsWith('volume_') ? 'volume' : name] ?? null;

/** A server uptime shorter than this is flagged as a recent restart. */
export const RESTART_NOTICE_SECONDS = 15 * 60;

function checkDetail(c: OpsHealthCheck, extra = ''): string {
  return `${formatCheckValue(c)} (limit ${formatLimit(c)})${extra}${c.since ? ` · since ${formatStamp(c.since)}` : ''}`;
}

/**
 * The lines of the Checks card: the server's checks (a disk that two folders share is one line), then two checks the page makes itself from the numbers it
 * already has, background jobs that were given up on and a recent restart. Worst first; inside a group the server's order stays.
 */
export function healthLines(checks: readonly OpsHealthCheck[], snapshot: Pick<OpsHealthSnapshot, 'jobs' | 'process' | 'volumes'>): HealthLine[] {
  const disks = diskGroups(snapshot.volumes);
  const lines: HealthLine[] = [];
  const seen = new Set<string>();
  for (const c of checks) {
    if (seen.has(c.name)) continue;
    const disk = c.name.startsWith('volume_') ? disks.find((d) => d.names.includes(c.name.slice('volume_'.length))) : undefined;
    // every check of the disk's folders is one line; its status is the worst of them
    const mine = disk ? checks.filter((x) => x.name.startsWith('volume_') && disk.names.includes(x.name.slice('volume_'.length))) : [c];
    for (const x of mine) seen.add(x.name);
    const worst = [...mine].sort((a, b) => TONE_RANK[checkStatus(a).tone] - TONE_RANK[checkStatus(b).tone])[0]!;
    const st = checkStatus(worst);
    const shown = disk && mine.length > 1 ? { ...worst, value: Math.max(...mine.map((x) => x.value ?? 0)) } : worst;
    lines.push({
      key: mine.map((x) => x.name).join(' '),
      tone: st.tone,
      word: st.word,
      title: disk ? disk.title : c.label,
      detail: disk ? checkDetail(shown, ` · ${formatBytes(disk.freeBytes)} free of ${formatBytes(disk.totalBytes)}`) : checkDetail(c),
      todo: st.tone === 'warn' || st.tone === 'down' ? todoFor(worst.name) : null,
    });
  }
  const dead = snapshot.jobs?.dead ?? null;
  if (dead !== null) {
    lines.push({
      key: 'jobs_dead',
      tone: dead > 0 ? 'warn' : 'ok',
      word: dead > 0 ? 'Needs a look' : 'Fine',
      title: 'Background jobs given up on',
      detail: dead > 0 ? `${dead} ${dead === 1 ? 'job' : 'jobs'} failed on every try` : 'none',
      todo: dead > 0 ? TODO['jobs_dead']! : null,
    });
  }
  const up = snapshot.process.uptimeSeconds;
  lines.push({
    key: 'uptime',
    tone: up < RESTART_NOTICE_SECONDS ? 'note' : 'ok',
    word: up < RESTART_NOTICE_SECONDS ? 'Restarted' : 'Fine',
    title: up < RESTART_NOTICE_SECONDS ? 'The server restarted a moment ago' : 'Time since the server last restarted',
    detail: `Running for ${formatSeconds(up)}`,
    todo: up < RESTART_NOTICE_SECONDS ? TODO['uptime']! : null,
  });
  const rank: Record<LineTone, number> = { down: 0, warn: 1, note: 2, ok: 3, off: 4 };
  return lines.map((l, i) => ({ l, i })).sort((a, b) => rank[a.l.tone] - rank[b.l.tone] || a.i - b.i).map((x) => x.l);
}

/** "All fine", "1 problem", "3 problems": a line that is Down or over its limit counts; a restart note does not. */
export function linesSummary(lines: readonly HealthLine[]): { problems: number; text: string } {
  const problems = lines.filter((l) => l.tone === 'down' || l.tone === 'warn').length;
  return { problems, text: problems === 0 ? 'All fine' : problems === 1 ? '1 problem' : `${problems} problems` };
}

/** "Updated 20:15 UTC", from the time the numbers were taken. */
export function updatedText(takenAt: string): string {
  const stamp = formatStamp(takenAt);
  return stamp ? `Updated ${stamp.slice(stamp.indexOf(',') + 2)}` : '';
}
