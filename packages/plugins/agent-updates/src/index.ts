import { definePlugin, type PluginContext } from '@manythreads/sdk';
import { registerRoutes } from './routes.ts';
import { registerTick } from './tick.ts';

export { TICK_QUEUE } from './tick.ts';
export { CATCH_UP_MS, dueSlot, latestSlot, nextSlot } from './schedule.ts';

/**
 * agent-updates (PLAN P44-01): the schedule and the history of the overnight updates of Claude Code, Codex and Hermes. An admin chooses, in Settings → Agent updates, the days
 * and the hour for each; this plugin queues a run when a slot comes and hands it to the updater (tools/agent-updater), the program on the machine that builds the images, which
 * looks for a newer release, builds it, tests it, rolls the pods over and reports back. docs/plugins/agent-updates.md.
 */
export default definePlugin({
  manifest: {
    name: 'agent-updates',
    version: '0.1.0',
    kind: 'server',
    extends: ['event.emit', 'job.register'],
    events: { emits: ['agent_updates.run.finished', 'agent_updates.settings.changed'], consumes: [] },
    dependsOn: [],
    migrations: 'migrations',
  },
  register(ctx: PluginContext) {
    registerRoutes(ctx);
    registerTick(ctx);
  },
});
