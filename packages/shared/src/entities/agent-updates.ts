import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';

// Overnight updates of the agent programs (PLAN P44-01; docs/plugins/agent-updates.md): an admin chooses, for each of Claude Code, Codex and Hermes, the days and
// the hour (UTC) the platform looks for a newer release, builds it, tests it and rolls the pods over to it. The platform keeps the schedule and the history; a small
// program on the machine that builds the images (tools/agent-updater) does the work and reports back.

/** The three agent programs, in the order they are shown. */
export const UPDATE_AGENTS = ['claude', 'codex', 'hermes'] as const;
export const UpdateAgent = z.enum(UPDATE_AGENTS);
export type UpdateAgent = z.infer<typeof UpdateAgent>;

export const UPDATE_AGENT_LABELS: Record<UpdateAgent, string> = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes' };

/** Sunday 04:00 UTC, an hour after the weekly maintenance. `weekdays` count from Sunday = 0, in UTC, like the platform's other timers. A new schedule starts switched off. */
export const AGENT_UPDATE_DEFAULT = { enabled: false, weekdays: [0], hour: 4 } as const;

export const UpdateWeekdays = z
  .array(z.number().int().min(0).max(6))
  .min(1)
  .max(7)
  .refine((days) => new Set(days).size === days.length, 'Each day can be chosen once.');
export const UpdateHour = z.number().int().min(0).max(23);

export const AgentUpdateSetting = z.object({
  agent: UpdateAgent,
  enabled: z.boolean(),
  /** Sorted, UTC. */
  weekdays: UpdateWeekdays,
  hour: UpdateHour,
  /** The next scheduled run; null while switched off. */
  nextRunAt: IsoDateTime.nullable(),
});
export type AgentUpdateSetting = z.infer<typeof AgentUpdateSetting>;

/**
 * How a run ended. `updated`: a newer release was built, passed its test and the pods now run it. `current`: already the newest. `failed`: the new release did not build or did
 * not pass its test (or the rollout was undone), and the old one is still running. `held`: not started because the machine was busy, and tried again at the next check.
 */
export const AgentUpdateResult = z.enum(['updated', 'current', 'failed', 'held']);
export type AgentUpdateResult = z.infer<typeof AgentUpdateResult>;

export const AgentUpdateState = z.enum(['queued', 'running', 'done']);
export type AgentUpdateState = z.infer<typeof AgentUpdateState>;

export const AgentUpdateTrigger = z.enum(['scheduled', 'manual']);
export type AgentUpdateTrigger = z.infer<typeof AgentUpdateTrigger>;

/** A version as the program prints it (`2.1.334`, `v0.22.6`); short, and never a path or a command line. */
export const AgentVersion = z.string().trim().min(1).max(80);

export const AgentUpdateRun = z.object({
  id: z.uuid(),
  agent: UpdateAgent,
  trigger: AgentUpdateTrigger,
  /** Only look for a newer release and say which; change nothing. */
  checkOnly: z.boolean(),
  state: AgentUpdateState,
  result: AgentUpdateResult.nullable(),
  fromVersion: AgentVersion.nullable(),
  toVersion: AgentVersion.nullable(),
  /** One plain sentence the updater wrote: what happened, or why it did not. */
  message: z.string().max(400).nullable(),
  queuedAt: IsoDateTime,
  startedAt: IsoDateTime.nullable(),
  finishedAt: IsoDateTime.nullable(),
});
export type AgentUpdateRun = z.infer<typeof AgentUpdateRun>;

/** What runs now and what is newest, as the updater last saw them. Null where the updater has not looked yet. */
export const AgentVersions = z.object({
  agent: UpdateAgent,
  /** In the pods. */
  pods: AgentVersion.nullable(),
  /** On the machine the updater runs on (the host agent): null when that agent is not installed there. */
  host: AgentVersion.nullable(),
  newest: AgentVersion.nullable(),
  checkedAt: IsoDateTime.nullable(),
});
export type AgentVersions = z.infer<typeof AgentVersions>;

export const AgentUpdater = z.object({
  /** An updater key exists. */
  keySet: z.boolean(),
  /** When the current key was made (a new key replaces the old one); null while no key exists. */
  keyCreatedAt: IsoDateTime.nullable(),
  /** The updater asked for work in the last half hour. */
  connected: z.boolean(),
  lastSeenAt: IsoDateTime.nullable(),
});
export type AgentUpdater = z.infer<typeof AgentUpdater>;

export const AgentUpdatesState = z.object({
  settings: z.array(AgentUpdateSetting).length(3),
  versions: z.array(AgentVersions).length(3),
  updater: AgentUpdater,
  /** Newest first. */
  runs: z.array(AgentUpdateRun).max(30),
  updatedAt: IsoDateTime.nullable(),
});
export type AgentUpdatesState = z.infer<typeof AgentUpdatesState>;
