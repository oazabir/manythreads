import { z } from 'zod';
import {
  MAINTENANCE_DAYS,
  MaintenanceDaysTask,
  MaintenanceHour,
  MaintenanceSettings,
  MaintenanceTaskId,
  MaintenanceWeekday,
} from '../../entities/maintenance.ts';
import type { ApiRoute } from '../client/route.ts';

// Settings → Maintenance (PLAN P43-01). Workspace owners and admins only.

/** What to change about one task: on or off, and for the delivered-events task, the days. (The jobs task has no days of its own: see Job history.) */
export const MaintenanceTaskChange = z
  .strictObject({
    id: MaintenanceTaskId,
    enabled: z.boolean().optional(),
    days: z.number().int().optional(),
  })
  .superRefine((task, ctx) => {
    if (task.days === undefined) return;
    // One number of days for jobs, on one page (P56-01): the weekly task uses the one Settings → Job history keeps.
    if (task.id === 'jobs') {
      ctx.addIssue({ code: 'custom', path: ['days'], message: 'The days for finished and failed jobs are set on the Job history page.' });
      return;
    }
    const bounds = MaintenanceDaysTask.safeParse(task.id).success ? MAINTENANCE_DAYS[task.id as MaintenanceDaysTask] : null;
    if (!bounds) ctx.addIssue({ code: 'custom', path: ['days'], message: `The ${task.id} task has no number of days.` });
    else if (task.days < bounds.min || task.days > bounds.max) ctx.addIssue({ code: 'custom', path: ['days'], message: `Days must be from ${bounds.min} to ${bounds.max}.` });
  });
export type MaintenanceTaskChange = z.infer<typeof MaintenanceTaskChange>;

/** Only what is sent changes. A value outside the bounds is refused, never clamped. */
export const SetMaintenanceSettingsRequest = z.strictObject({
  enabled: z.boolean().optional(),
  weekday: MaintenanceWeekday.optional(),
  hour: MaintenanceHour.optional(),
  tasks: z.array(MaintenanceTaskChange).max(8).optional(),
});
export type SetMaintenanceSettingsRequest = z.infer<typeof SetMaintenanceSettingsRequest>;

export const MaintenanceSettingsResponse = z.object({ settings: MaintenanceSettings });
export type MaintenanceSettingsResponse = z.infer<typeof MaintenanceSettingsResponse>;

export const getMaintenanceSettingsRoute = { method: 'GET', path: '/api/workspace/maintenance' } as const satisfies ApiRoute;
export const setMaintenanceSettingsRoute = { method: 'PUT', path: '/api/workspace/maintenance' } as const satisfies ApiRoute;

/** "Run now" (`dryRun: false`) or "Preview" (`dryRun: true`): queues the same chain the weekly timer starts. 409 while one is running or the deployment has maintenance off. */
export const RunMaintenanceRequest = z.strictObject({ dryRun: z.boolean() });
export type RunMaintenanceRequest = z.infer<typeof RunMaintenanceRequest>;
export const RunMaintenanceResponse = z.object({ queued: z.literal(true) });
export type RunMaintenanceResponse = z.infer<typeof RunMaintenanceResponse>;
export const runMaintenanceRoute = { method: 'POST', path: '/api/workspace/maintenance/run' } as const satisfies ApiRoute;
