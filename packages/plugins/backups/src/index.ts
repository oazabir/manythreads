import { definePlugin, type PluginContext } from '@manythreads/sdk';
import { registerRoutes } from './routes.ts';
import { registerTick } from './tick.ts';

export { TICK_QUEUE } from './tick.ts';
export { CATCH_UP_MS, dueSlot, latestSlot, nextSlot } from './schedule.ts';

/**
 * backups (PLAN P45-01, P45-02): the schedule, the number kept, the destination (a volume in the cluster or an S3-compatible bucket) and the history of the install's backups.
 * An admin chooses them in Settings → Backups; this plugin queues a run when a slot comes and hands it to the backup job in the cluster (the chart's CronJob, which asks every
 * five minutes), which takes the backup with files/backup.sh, copies it to the bucket when that is the destination, and reports back. docs/plugins/backups.md.
 */
export default definePlugin({
  manifest: {
    name: 'backups',
    version: '0.1.0',
    kind: 'server',
    extends: ['event.emit', 'job.register', 'secret.seal'],
    events: { emits: ['backups.run.finished', 'backups.settings.changed'], consumes: [] },
    dependsOn: [],
    migrations: 'migrations',
  },
  register(ctx: PluginContext) {
    registerRoutes(ctx);
    registerTick(ctx);
  },
});
