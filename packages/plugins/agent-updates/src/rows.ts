import {
  AGENT_UPDATE_DEFAULT,
  UPDATE_AGENTS,
  type AgentUpdateRun,
  type AgentUpdateSetting,
  type AgentUpdatesState,
  type AgentVersions,
  type UpdateAgent,
} from '@manythreads/shared';
import { nextSlot } from './schedule.ts';

export const UPDATER_ONLINE_MS = 30 * 60_000;

export type SettingRow = {
  agent: UpdateAgent;
  enabled: boolean;
  weekdays: number[];
  hour: number;
  baseline_at: Date;
  updated_at: Date | null;
};
export const SETTING_COLUMNS = 'agent, enabled, weekdays::int[] AS weekdays, hour::int AS hour, baseline_at, updated_at';

export type RunRow = {
  id: string;
  agent: UpdateAgent;
  trigger: 'scheduled' | 'manual';
  check_only: boolean;
  state: 'queued' | 'running' | 'done';
  result: 'updated' | 'current' | 'failed' | 'held' | null;
  from_version: string | null;
  to_version: string | null;
  message: string | null;
  queued_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
};
export const RUN_COLUMNS = 'id, agent, trigger, check_only, state, result, from_version, to_version, message, queued_at, started_at, finished_at';

export type UpdaterRow = {
  key_created_at: Date;
  last_seen_at: Date | null;
  seen_versions: { pods?: Partial<Record<UpdateAgent, string | null>>; host?: Partial<Record<UpdateAgent, string | null>> } | null;
  newest: Partial<Record<UpdateAgent, { version: string; at: string }>>;
};
export const UPDATER_COLUMNS = 'key_created_at, last_seen_at, seen_versions, newest';

export const toRun = (r: RunRow): AgentUpdateRun => ({
  id: r.id,
  agent: r.agent,
  trigger: r.trigger,
  checkOnly: r.check_only,
  state: r.state,
  result: r.result,
  fromVersion: r.from_version,
  toVersion: r.to_version,
  message: r.message,
  queuedAt: r.queued_at.toISOString(),
  startedAt: r.started_at?.toISOString() ?? null,
  finishedAt: r.finished_at?.toISOString() ?? null,
});

/** One setting as the page shows it: an agent with no row yet has the defaults (switched off). */
export function toSetting(agent: UpdateAgent, row: SettingRow | undefined, now: Date): AgentUpdateSetting {
  const enabled = row?.enabled ?? AGENT_UPDATE_DEFAULT.enabled;
  const weekdays = [...(row?.weekdays ?? AGENT_UPDATE_DEFAULT.weekdays)].sort((a, b) => a - b);
  const hour = row?.hour ?? AGENT_UPDATE_DEFAULT.hour;
  return { agent, enabled, weekdays, hour, nextRunAt: enabled ? (nextSlot(now, weekdays, hour)?.toISOString() ?? null) : null };
}

export function toState(settings: SettingRow[], runs: RunRow[], updater: UpdaterRow | undefined, now: Date): AgentUpdatesState {
  const lastSeen = updater?.last_seen_at ?? null;
  const versions: AgentVersions[] = UPDATE_AGENTS.map((agent) => ({
    agent,
    pods: updater?.seen_versions?.pods?.[agent] ?? null,
    host: updater?.seen_versions?.host?.[agent] ?? null,
    newest: updater?.newest?.[agent]?.version ?? null,
    checkedAt: updater?.newest?.[agent]?.at ?? null,
  }));
  const updatedAt = settings.map((s) => s.updated_at).filter((d): d is Date => d !== null).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
  return {
    settings: UPDATE_AGENTS.map((agent) => toSetting(agent, settings.find((s) => s.agent === agent), now)),
    versions,
    updater: {
      keySet: updater !== undefined,
      keyCreatedAt: updater?.key_created_at.toISOString() ?? null,
      connected: lastSeen !== null && now.getTime() - lastSeen.getTime() <= UPDATER_ONLINE_MS,
      lastSeenAt: lastSeen?.toISOString() ?? null,
    },
    runs: runs.map(toRun),
    updatedAt: updatedAt?.toISOString() ?? null,
  };
}
