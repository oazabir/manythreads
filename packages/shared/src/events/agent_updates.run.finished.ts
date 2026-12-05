import { z } from 'zod';
import { IsoDateTime } from '../common/time.ts';
import { AgentUpdateResult, AgentUpdateTrigger, AgentVersion, UpdateAgent } from '../entities/agent-updates.ts';
import { WorkspaceId } from '../ids.ts';

/**
 * An update run for one agent program finished (PLAN P44-01): which agent, whether a newer release was rolled out, and from which version to which. Versions and a result
 * word only, never a line of what the updater printed: the answer to "when did Claude Code change, and was it us" outlives the pods that ran each version.
 */
export const AgentUpdatesRunFinishedEvent = z.object({
  type: z.literal('agent_updates.run.finished'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  runId: z.uuid(),
  agent: UpdateAgent,
  trigger: AgentUpdateTrigger,
  checkOnly: z.boolean(),
  result: AgentUpdateResult,
  fromVersion: AgentVersion.nullable(),
  toVersion: AgentVersion.nullable(),
  finishedAt: IsoDateTime,
});
export type AgentUpdatesRunFinishedEvent = z.infer<typeof AgentUpdatesRunFinishedEvent>;
