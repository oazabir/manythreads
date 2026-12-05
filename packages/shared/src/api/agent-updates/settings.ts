import { z } from 'zod';
import { AgentUpdatesState, AgentVersion, UpdateAgent, UpdateHour, UpdateWeekdays, AgentUpdateResult } from '../../entities/agent-updates.ts';
import type { ApiRoute } from '../client/route.ts';

// Settings → Agent updates (PLAN P44-01). The admin routes are for workspace owners and admins; the two updater routes carry the updater's key and nothing else.

/** What to change about one agent's schedule. Only what is sent changes. */
export const AgentUpdateChange = z.strictObject({
  agent: UpdateAgent,
  enabled: z.boolean().optional(),
  weekdays: UpdateWeekdays.optional(),
  hour: UpdateHour.optional(),
});
export type AgentUpdateChange = z.infer<typeof AgentUpdateChange>;

export const SetAgentUpdatesRequest = z.strictObject({ agents: z.array(AgentUpdateChange).min(1).max(3) });
export type SetAgentUpdatesRequest = z.infer<typeof SetAgentUpdatesRequest>;

export const AgentUpdatesResponse = z.object({ state: AgentUpdatesState });
export type AgentUpdatesResponse = z.infer<typeof AgentUpdatesResponse>;

export const getAgentUpdatesRoute = { method: 'GET', path: '/api/workspace/agent-updates' } as const satisfies ApiRoute;
export const setAgentUpdatesRoute = { method: 'PUT', path: '/api/workspace/agent-updates' } as const satisfies ApiRoute;

/** "Update now" or "Check now" for some agents. 409 when one of them already has a run waiting or running. */
export const RunAgentUpdatesRequest = z.strictObject({ agents: z.array(UpdateAgent).min(1).max(3), checkOnly: z.boolean() });
export type RunAgentUpdatesRequest = z.infer<typeof RunAgentUpdatesRequest>;
export const RunAgentUpdatesResponse = z.object({ queued: z.literal(true) });
export type RunAgentUpdatesResponse = z.infer<typeof RunAgentUpdatesResponse>;
export const runAgentUpdatesRoute = { method: 'POST', path: '/api/workspace/agent-updates/run' } as const satisfies ApiRoute;

/** Makes a new updater key (the old one stops working) and shows it once; only its hash is kept. */
export const AgentUpdaterKeyResponse = z.object({ key: z.string().regex(/^mtu_[0-9a-f]{64}$/) });
export type AgentUpdaterKeyResponse = z.infer<typeof AgentUpdaterKeyResponse>;
export const newAgentUpdaterKeyRoute = { method: 'POST', path: '/api/workspace/agent-updates/updater-key' } as const satisfies ApiRoute;

/** `Authorization: Bearer mtu_…` on the updater's two routes. */
export const AGENT_UPDATER_KEY_PATTERN = /^mtu_[0-9a-f]{64}$/;

/** The versions the updater found running, sent with every call. Each is null for an agent the updater cannot read. */
export const AgentUpdaterVersions = z.strictObject({
  pods: z.strictObject({ claude: AgentVersion.nullable(), codex: AgentVersion.nullable(), hermes: AgentVersion.nullable() }),
  host: z.strictObject({ claude: AgentVersion.nullable(), codex: AgentVersion.nullable(), hermes: AgentVersion.nullable() }),
});
export type AgentUpdaterVersions = z.infer<typeof AgentUpdaterVersions>;

/** The updater asks for work. Any run due by its schedule is handed out once; a run it was handed and never finished is not handed out again. */
export const ClaimAgentUpdatesRequest = z.strictObject({ versions: AgentUpdaterVersions });
export type ClaimAgentUpdatesRequest = z.infer<typeof ClaimAgentUpdatesRequest>;
export const ClaimAgentUpdatesResponse = z.object({
  runs: z.array(z.object({ runId: z.uuid(), agent: UpdateAgent, checkOnly: z.boolean() })).max(3),
});
export type ClaimAgentUpdatesResponse = z.infer<typeof ClaimAgentUpdatesResponse>;
export const claimAgentUpdatesRoute = { method: 'POST', path: '/api/agent-updater/claim' } as const satisfies ApiRoute;

/** The updater says how a run it was handed went. `done` needs a result. `newest` is the newest release it found, whatever came of it. */
export const ReportAgentUpdateRequest = z
  .strictObject({
    runId: z.uuid(),
    state: z.enum(['running', 'done']),
    result: AgentUpdateResult.optional(),
    fromVersion: AgentVersion.nullable().optional(),
    toVersion: AgentVersion.nullable().optional(),
    newest: AgentVersion.nullable().optional(),
    message: z.string().trim().max(400).optional(),
    versions: AgentUpdaterVersions.optional(),
  })
  .refine((r) => r.state === 'running' || r.result !== undefined, { path: ['result'], message: 'A finished run needs a result.' });
export type ReportAgentUpdateRequest = z.infer<typeof ReportAgentUpdateRequest>;
export const ReportAgentUpdateResponse = z.object({ ok: z.literal(true) });
export type ReportAgentUpdateResponse = z.infer<typeof ReportAgentUpdateResponse>;
export const reportAgentUpdateRoute = { method: 'POST', path: '/api/agent-updater/report' } as const satisfies ApiRoute;
