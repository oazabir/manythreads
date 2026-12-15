import { UPDATE_AGENT_LABELS, type AgentUpdateRun, type AgentUpdateSetting, type AgentUpdatesState, type AgentVersions, type UpdateAgent } from '@manythreads/shared';
import { ago, formatStamp } from '../../../components/when';
import type { StatusTone } from '../../../components/StatusBadge';
import { WEEKDAYS, hourText } from '../maintenance/words';

// The words of Settings → Agent updates (P44-01), kept apart from the page so they are tested on their own. Plain language: a person reads what is running, what is newest
// and what the last overnight run did, never a command line.

export { WEEKDAYS, hourText };

export const AGENT_TEXT: Record<UpdateAgent, { title: string; what: string }> = {
  claude: { title: UPDATE_AGENT_LABELS.claude, what: 'The Claude Code programs that run Claude bots, in the team pods and on this machine.' },
  codex: { title: UPDATE_AGENT_LABELS.codex, what: 'The Codex programs that run Codex bots, in the team pods and on this machine.' },
  hermes: { title: UPDATE_AGENT_LABELS.hermes, what: 'Hermes, the agent that runs Hermes bots, in the team pods and on this machine.' },
};

/** "Sunday, Wednesday" for the chosen days; "no day" for none. */
export const daysText = (days: readonly number[]): string => (days.length === 0 ? 'no day' : [...days].sort((a, b) => a - b).map((d) => WEEKDAYS[d]).join(', '));

const stamp = (iso: string): string => `${WEEKDAYS[new Date(iso).getUTCDay()]}, ${formatStamp(iso)}`;

/** When the next scheduled run is, or why there is none. */
export function nextText(s: AgentUpdateSetting, updaterConnected: boolean): string {
  if (!s.enabled) return 'Not scheduled. Switch it on to update overnight.';
  if (s.nextRunAt === null) return 'Not scheduled: choose at least one day.';
  return `Next update: ${stamp(s.nextRunAt)}.${updaterConnected ? '' : ' Nothing will happen until an updater is connected.'}`;
}

/** The same, short enough for a table cell (the "no updater" warning is said once, on the updater box). */
export function nextShort(s: AgentUpdateSetting): string {
  if (!s.enabled) return 'Not scheduled';
  if (s.nextRunAt === null) return 'Not scheduled: choose a day';
  return `Next: ${stamp(s.nextRunAt)}`;
}

/** "v0.22.6" and "0.22.6" are the same version: show and compare without the leading v. */
export const cleanVersion = (v: string | null): string | null => (v === null ? null : v.trim().replace(/^v(?=\d)/i, ''));

/** -1, 0 or 1 by the dotted numbers (2.1.9 < 2.1.10); a part that is not a number is compared as text. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/);
  const pb = b.split(/[.-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] ?? '0';
    const y = pb[i] ?? '0';
    const nx = Number(x);
    const ny = Number(y);
    if (Number.isInteger(nx) && Number.isInteger(ny)) {
      if (nx !== ny) return nx < ny ? -1 : 1;
    } else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * The one badge for an agent. "Pods" are the team pods that run the bots; "newest" is the newest release the updater found that the pods can be given (it looks at
 * the last check). The build machine's own copy is a separate thing and may be ahead (it updates itself), so it never decides this badge.
 */
export function versionStatus(v: AgentVersions): { tone: StatusTone; label: string } {
  const pods = cleanVersion(v.pods);
  const newest = cleanVersion(v.newest);
  if (pods === null && newest === null) return { tone: 'off', label: 'Not checked yet' };
  if (pods === null) return { tone: 'off', label: `Pods not known yet (newest ${newest})` };
  if (newest === null) return { tone: 'info', label: `Pods run ${pods}; newest not checked yet` };
  if (compareVersions(pods, newest) < 0) return { tone: 'warn', label: `Update available (pods ${pods} → ${newest})` };
  return { tone: 'ok', label: `Up to date (pods ${pods})` };
}

/** The three versions, each named for what it is, without a "v" in front: "Pods 2.1.323 · Newest for the pods 2.1.333 (checked 3 days ago) · Build machine's own copy 2.1.347". */
export function versionsText(v: AgentVersions, now: number = Date.now()): string {
  const part = (label: string, value: string | null): string => `${label} ${cleanVersion(value) ?? 'not known'}`;
  const newest = v.newest === null ? 'Newest for the pods: not checked yet' : `${part('Newest for the pods', v.newest)}${v.checkedAt ? ` (checked ${ago(v.checkedAt, now)})` : ''}`;
  return [part('Pods', v.pods), newest, part('Build machine’s own copy', v.host)].join(' · ');
}

export const resultText = (r: AgentUpdateRun): string => {
  if (r.state === 'queued') return 'Waiting for the updater';
  if (r.state === 'running') return 'Running';
  if (r.result === 'updated') return r.checkOnly ? 'Newer release found' : 'Updated';
  if (r.result === 'current') return 'Already the newest';
  if (r.result === 'held') return 'Held back';
  return 'Failed, old version kept';
};

/** The versions of a run: "2.1.323 → 2.1.340", or the one version when nothing changed. */
export function runVersions(r: AgentUpdateRun): string {
  const from = cleanVersion(r.fromVersion);
  const to = cleanVersion(r.toVersion);
  return from && to && from !== to ? `${from} → ${to}` : (from ?? to ?? '');
}

/** What the updater said, unless it only repeats what the Result and Versions columns already say (a check that found a newer release). */
export function runMessage(r: AgentUpdateRun): string {
  const message = r.message ?? '';
  const to = cleanVersion(r.toVersion);
  return r.checkOnly && r.result === 'updated' && to !== null && message.includes(to) ? '' : message;
}

/** One line for the history: the versions, then what the updater said. */
export function runLine(r: AgentUpdateRun): string {
  return [runVersions(r), runMessage(r)].filter((x) => x !== '').join(' · ');
}

/** A release check older than this is flagged: the updater only looks up the newest release when a check or an update runs. */
export const OLD_CHECK_DAYS = 2;
export const checkIsOld = (v: AgentVersions, now: number = Date.now()): boolean =>
  v.checkedAt !== null && now - new Date(v.checkedAt).getTime() > OLD_CHECK_DAYS * 24 * 3_600_000;

/** True when no agent is set to update overnight. */
export const allSchedulesOff = (settings: readonly AgentUpdateSetting[]): boolean => settings.every((s) => !s.enabled);

/** The tone of a run's result badge. */
export function resultTone(r: AgentUpdateRun): StatusTone {
  if (r.state !== 'done') return 'info';
  if (r.result === 'failed') return 'bad';
  if (r.result === 'held') return 'warn';
  return r.result === 'updated' && r.checkOnly ? 'warn' : 'ok';
}

export const whenText = (r: AgentUpdateRun): string => formatStamp(r.finishedAt ?? r.startedAt ?? r.queuedAt);
export const whenAgo = (r: AgentUpdateRun): string => ago(r.finishedAt ?? r.startedAt ?? r.queuedAt);

/** Who is connected, in one sentence. */
export function updaterText(u: AgentUpdatesState['updater']): string {
  if (!u.keySet) return 'No updater has been set up. Make a key and give it to the updater program on the machine that builds the images.';
  if (u.connected && u.lastSeenAt) return `The updater is connected (last seen ${formatStamp(u.lastSeenAt)}, ${ago(u.lastSeenAt)}).`;
  return u.lastSeenAt ? `The updater has not been seen since ${formatStamp(u.lastSeenAt)}, so nothing will update.` : 'A key exists, but the updater has not connected yet.';
}

/** The badge for the updater box: connected, key made but not seen, or no key. */
export function updaterStatus(u: AgentUpdatesState['updater']): { tone: StatusTone; label: string } {
  if (!u.keySet) return { tone: 'off', label: 'No key yet' };
  return u.connected ? { tone: 'ok', label: 'Updater connected' } : { tone: 'warn', label: 'Updater not seen' };
}

/** "Made 4 Dec 2026, 10:00 UTC (11 days ago)", or nothing before a key exists. */
export const keyMadeText = (u: AgentUpdatesState['updater']): string => (u.keyCreatedAt ? `The current key was made ${formatStamp(u.keyCreatedAt)} (${ago(u.keyCreatedAt)}).` : '');

/** Why a schedule cannot be saved, or null. */
export const scheduleError = (enabled: boolean, weekdays: readonly number[]): string | null => (enabled && weekdays.length === 0 ? 'Choose at least one day.' : null);
