import { definePlugin, type PluginContext } from '@manythreads/sdk';
import { registerRoutes } from './routes.ts';
import { registerRun } from './run.ts';

export { maintenanceBatch, maintenanceOn } from './config.ts';
export { STEP_QUEUE, TICK_QUEUE } from './run.ts';
export { dueSlot, latestSlot, nextSlot } from './schedule.ts';

/**
 * maintenance (PLAN P43-01): once a week, at a time a workspace admin chooses in Settings → Maintenance, the platform removes the bookkeeping nothing
 * reads again (delivered outbox rows, old finished and failed jobs, used and expired sign-in links) and keeps the database's statistics fresh, then
 * writes a table health report. It never touches the audit trail, a person's content, or what the retention plugin already looks after.
 * docs/plugins/maintenance.md.
 */
export default definePlugin({
  manifest: {
    name: 'maintenance',
    version: '0.1.0',
    kind: 'server',
    extends: ['event.emit', 'job.register'],
    events: { emits: ['maintenance.run.completed', 'maintenance.settings.changed'], consumes: [] },
    // The jobs task keeps what the Job history page says (retention's `job_history_settings`): one number of days for jobs.
    dependsOn: ['retention'],
    migrations: 'migrations',
  },
  register(ctx: PluginContext) {
    registerRoutes(ctx);
    registerRun(ctx);
  },
});
