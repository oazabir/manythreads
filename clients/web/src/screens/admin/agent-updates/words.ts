import { UPDATE_AGENT_LABELS, type AgentUpdateRun, type AgentUpdateSetting, type AgentUpdatesState, type AgentVersions, type UpdateAgent } from '@manythreads/shared';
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

const stamp = (iso: string): string => {
  const d = new Date(iso);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${d.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} at ${hourText(d.getUTCHours())} UTC`;
};

/** When the next scheduled run is, or why there is none. */
export function nextText(s: AgentUpdateSetting, updaterConnected: boolean): string {
  if (!s.enabled) return 'Not scheduled. Switch it on to update overnight.';
  if (s.nextRunAt === null) return 'Not scheduled: choose at least one day.';
  return `Next update: ${stamp(s.nextRunAt)}.${updaterConnected ? '' : ' Nothing will happen until an updater is connected.'}`;
}

/** What runs now, in the pods and on this machine, and what the newest release is. */
export function versionsText(v: AgentVersions): string {
  const part = (label: string, value: string | null): string => `${label}: ${value ?? 'not known'}`;
  const newest = v.newest === null ? 'newest: not checked yet' : `newest: ${v.newest}`;
  return [part('Pods', v.pods), part('This machine', v.host), newest].join(' · ');
}

export const resultText = (r: AgentUpdateRun): string => {
  if (r.state === 'queued') return 'Waiting for the updater';
  if (r.state === 'running') return 'Running';
  if (r.result === 'updated') return r.checkOnly ? 'Newer release found' : 'Updated';
  if (r.result === 'current') return 'Already the newest';
  if (r.result === 'held') return 'Held back';
  return 'Failed, old version kept';
};

/** One line for the history: the versions, then what the updater said. */
export function runLine(r: AgentUpdateRun): string {
  const versions = r.fromVersion && r.toVersion && r.fromVersion !== r.toVersion ? `${r.fromVersion} → ${r.toVersion}` : (r.fromVersion ?? r.toVersion ?? '');
  return [versions, r.message ?? ''].filter((x) => x !== '').join(' · ');
}

export const whenText = (r: AgentUpdateRun): string => stamp(r.finishedAt ?? r.startedAt ?? r.queuedAt);

/** Who is connected, in one sentence. */
export function updaterText(u: AgentUpdatesState['updater']): string {
  if (!u.keySet) return 'No updater has been set up. Make a key and give it to the updater program on the machine that builds the images.';
  if (u.connected && u.lastSeenAt) return `The updater is connected (last seen ${stamp(u.lastSeenAt)}).`;
  return u.lastSeenAt ? `The updater has not been seen since ${stamp(u.lastSeenAt)}, so nothing will update.` : 'A key exists, but the updater has not connected yet.';
}

/** Why a schedule cannot be saved, or null. */
export const scheduleError = (enabled: boolean, weekdays: readonly number[]): string | null => (enabled && weekdays.length === 0 ? 'Choose at least one day.' : null);
