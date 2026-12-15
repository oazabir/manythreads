import { conflict, forbidden, json, route, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  JOB_HISTORY_DAYS,
  MAINTENANCE_TASKS,
  MaintenanceSettingsResponse,
  RunMaintenanceRequest,
  RunMaintenanceResponse,
  SetMaintenanceSettingsRequest,
  getMaintenanceSettingsRoute,
  runMaintenanceRoute,
  setMaintenanceSettingsRoute,
  type MaintenanceSettings,
} from '@manythreads/shared';
import { maintenanceOn } from './config.ts';
import { chosenOf, SETTINGS_COLUMNS, toSettings, type SettingsRow } from './rows.ts';
import { firstState, STEP_QUEUE } from './run.ts';

// Settings → Maintenance: read and change when the weekly run happens, which tasks run and how many days two of them keep; start a run or a preview
// now. Workspace owners and admins only (the table's policy says the same). A change is an audited event.

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const TASK_NAMES: Record<string, string> = { outbox: 'Delivered events', jobs: 'Finished jobs', links: 'Used links', statistics: 'Statistics' };

async function requireWorkspaceAdmin(tx: PluginTx): Promise<void> {
  const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
  if (role !== 'owner' && role !== 'admin') throw forbidden('Only workspace admins can manage maintenance.');
}

const loadRow = async (tx: PluginTx, workspaceId: string): Promise<SettingsRow | undefined> =>
  (await tx.query<SettingsRow>(`SELECT ${SETTINGS_COLUMNS} FROM app.maintenance_settings WHERE workspace_id = $1::uuid`, [workspaceId])).rows[0];

async function loadSettings(ctx: PluginContext, tx: PluginTx, workspaceId: string): Promise<MaintenanceSettings> {
  const jobs = (await tx.query<{ keep_days: number }>('SELECT keep_days FROM app.job_history_settings WHERE workspace_id = $1::uuid', [workspaceId])).rows[0];
  return toSettings(await loadRow(tx, workspaceId), ctx.runtime.now(), maintenanceOn(), jobs?.keep_days ?? JOB_HISTORY_DAYS.default);
}

export function registerRoutes(ctx: PluginContext): void {
  ctx.http.route({
    method: getMaintenanceSettingsRoute.method,
    path: getMaintenanceSettingsRoute.path,
    schema: { response: MaintenanceSettingsResponse },
    handler: route(async (_req, tx) => {
      await requireWorkspaceAdmin(tx);
      return json({ settings: await loadSettings(ctx, tx, tx.actor.workspaceId) });
    }),
  });

  ctx.http.route({
    method: setMaintenanceSettingsRoute.method,
    path: setMaintenanceSettingsRoute.path,
    schema: { body: SetMaintenanceSettingsRequest, response: MaintenanceSettingsResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const body = SetMaintenanceSettingsRequest.parse(req.body);
      const row = await loadRow(tx, tx.actor.workspaceId);
      const before = chosenOf(row);
      const next = { ...before, disabled: new Set(before.disabled) };
      if (body.enabled !== undefined) next.enabled = body.enabled;
      if (body.weekday !== undefined) next.weekday = body.weekday;
      if (body.hour !== undefined) next.hour = body.hour;
      for (const change of body.tasks ?? []) {
        if (change.enabled === true) next.disabled.delete(change.id);
        if (change.enabled === false) next.disabled.add(change.id);
        if (change.days !== undefined) {
          if (change.id === 'outbox') next.outboxDays = change.days;
        }
      }

      const changes: Array<{ setting: string; from: string; to: string }> = [];
      const onOff = (v: boolean): string => (v ? 'on' : 'off');
      if (next.enabled !== before.enabled) changes.push({ setting: 'Weekly maintenance', from: onOff(before.enabled), to: onOff(next.enabled) });
      if (next.weekday !== before.weekday) changes.push({ setting: 'Day', from: WEEKDAYS[before.weekday]!, to: WEEKDAYS[next.weekday]! });
      if (next.hour !== before.hour) changes.push({ setting: 'Hour (UTC)', from: String(before.hour), to: String(next.hour) });
      for (const task of MAINTENANCE_TASKS) {
        if (next.disabled.has(task) !== before.disabled.has(task)) changes.push({ setting: TASK_NAMES[task]!, from: onOff(!before.disabled.has(task)), to: onOff(!next.disabled.has(task)) });
      }
      if (next.outboxDays !== before.outboxDays) changes.push({ setting: 'Delivered events days', from: String(before.outboxDays), to: String(next.outboxDays) });

      // Saying what is already so writes nothing and leaves no audit line.
      if (changes.length > 0) {
        const now = ctx.runtime.now();
        const rescheduled = next.enabled !== before.enabled || next.weekday !== before.weekday || next.hour !== before.hour;
        await tx.query(
          `INSERT INTO app.maintenance_settings AS s (workspace_id, enabled, weekday, hour, disabled_tasks, outbox_days, jobs_days, baseline_at, updated_by, updated_at)
           VALUES ($1::uuid, $2, $3, $4, $5::text[], $6, $7, $8, $9::uuid, $10)
           ON CONFLICT (workspace_id) DO UPDATE SET enabled = EXCLUDED.enabled, weekday = EXCLUDED.weekday, hour = EXCLUDED.hour,
             disabled_tasks = EXCLUDED.disabled_tasks, outbox_days = EXCLUDED.outbox_days, jobs_days = EXCLUDED.jobs_days,
             baseline_at = CASE WHEN $11 THEN EXCLUDED.baseline_at ELSE s.baseline_at END, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
          [tx.actor.workspaceId, next.enabled, next.weekday, next.hour, [...next.disabled], next.outboxDays, next.jobsDays, now, tx.actor.id, now, rescheduled],
        );
        await ctx.audit.emit(tx, { type: 'maintenance.settings.changed', workspaceId: tx.actor.workspaceId, changedBy: tx.actor.id, changes, changedAt: now.toISOString() });
      }
      return json({ settings: await loadSettings(ctx, tx, tx.actor.workspaceId) });
    }),
  });

  ctx.http.route({
    method: runMaintenanceRoute.method,
    path: runMaintenanceRoute.path,
    schema: { body: RunMaintenanceRequest, response: RunMaintenanceResponse },
    handler: route(async (req, tx) => {
      await requireWorkspaceAdmin(tx);
      const { dryRun } = RunMaintenanceRequest.parse(req.body);
      if (!maintenanceOn()) throw conflict('Maintenance is switched off in this deployment.');
      const settings = await loadSettings(ctx, tx, tx.actor.workspaceId);
      if (settings.running) throw conflict('Maintenance is already running.');
      await ctx.jobs.enqueue(tx, STEP_QUEUE, firstState(tx.actor.workspaceId, dryRun, 'manual', ctx.runtime.now()), {
        dedupeKey: `${dryRun ? 'preview' : 'manual'}:${tx.actor.workspaceId}`,
      });
      return json({ queued: true as const }, 202);
    }),
  });
}
