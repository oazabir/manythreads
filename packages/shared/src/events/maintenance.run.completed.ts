import { z } from 'zod';
import { MaintenanceTaskResult, MaintenanceTrigger } from '../entities/maintenance.ts';
import { WorkspaceId } from '../ids.ts';

/**
 * A weekly maintenance run finished for a workspace (PLAN P43-01): which tasks ran and how many rows each removed (or, in a preview, would have).
 * Carries counts only, never an id or a line of what was removed. It is an audit event like any other: the answer to "what did maintenance remove,
 * and when" outlives what it removed.
 */
export const MaintenanceRunCompletedEvent = z.object({
  type: z.literal('maintenance.run.completed'),
  schemaVersion: z.literal(1),
  workspaceId: WorkspaceId,
  runId: z.uuid(),
  dryRun: z.boolean(),
  trigger: MaintenanceTrigger,
  tasks: z.array(MaintenanceTaskResult).max(8),
  durationMs: z.number().int().nonnegative(),
});
export type MaintenanceRunCompletedEvent = z.infer<typeof MaintenanceRunCompletedEvent>;
