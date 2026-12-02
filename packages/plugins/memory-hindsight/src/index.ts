import { definePlugin, forbidden, json, route } from '@manythreads/sdk';
import { MemoryRecallStatsResponse, getMemoryRecallStatsRoute } from '@manythreads/shared';
import { hindsightFromEnv, type HindsightClient } from './hindsight.ts';
import { createMemoryProvider } from './provider.ts';
import { recallStats } from './stats.ts';
import { registerMemoryTools } from './tools.ts';

export { createHindsightClient, hindsightFromEnv, HindsightError } from './hindsight.ts';
export type { HindsightClient, HindsightFact, HindsightRetainItem, HindsightTransport } from './hindsight.ts';
export { bankIdFor, bankIdForPerson, createMemoryProvider } from './provider.ts';
export { refuseBankFields, RecallArgs, RetainArgs } from './schemas.ts';
export { registerMemoryTools } from './tools.ts';

/**
 * memory-hindsight: team memory on Hindsight (SPEC 12.1, PLAN P5-12). One bank per team, `team:<workspace slug>:<team slug>`, and the bank is derived — from the
 * run's team (found by the pairing token that opened the run) or, for the platform, from a team id in a system transaction — never from an
 * argument. It registers the `memory` provider (retain / recall / forget, `MemoryProvider` in the SDK) and the two tools a bot's run has,
 * `memory.recall` and `memory.retain`. The engine runs in the `hindsight` compose service (profile `memory`) on a network only the server
 * shares; `MANYTHREADS_HINDSIGHT_URL` (and `MANYTHREADS_HINDSIGHT_API_KEY`) tell this plugin where. With no URL the tools answer
 * `not_configured` and nothing else changes. docs/plugins/memory-hindsight.md.
 */
export default definePlugin({
  manifest: {
    name: 'memory-hindsight',
    version: '0.1.0',
    kind: 'server',
    extends: ['provider.memory'],
    capabilities: [
      { name: 'memory.recall', destructive: false },
      { name: 'memory.retain', destructive: false },
    ],
    // app.memory_run_scope() reads app.bot_runs and app.run_source_log (bots migrates first) and asks `app.run_retain_verdict` — the narrowest-source rule —
    // and logs into `memory_retain_log`, both of the `memory` plugin (P5-13), which therefore migrates first. The engine is this plugin's; the
    // retention rule and the log are the platform's, so another `provider.memory` plugin gets them too.
    dependsOn: ['bots', 'memory'],
    migrations: 'migrations',
  },
  register(ctx) {
    // One client per (URL, key) pair, so the bank cache survives calls; looked up per call because a test sets the environment late.
    let cached: { key: string; client: HindsightClient } | null = null;
    const client = (): HindsightClient => {
      const key = `${process.env['MANYTHREADS_HINDSIGHT_URL'] ?? ''}|${process.env['MANYTHREADS_HINDSIGHT_API_KEY'] ?? ''}`;
      if (!cached || cached.key !== key) cached = { key, client: hindsightFromEnv() };
      return cached.client;
    };
    const provider = createMemoryProvider({ client });
    ctx.providers.register('memory', provider);
    registerMemoryTools(ctx, provider);
    // How the recalls have gone, for the Health page: workspace owners and admins only (P42-07).
    ctx.http.route({
      ...getMemoryRecallStatsRoute,
      schema: { response: MemoryRecallStatsResponse },
      handler: route(async (_req, tx) => {
        const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
        if (role !== 'owner' && role !== 'admin') throw forbidden('Only workspace admins can see how team memory is doing.');
        const limit = Number(process.env['MANYTHREADS_HINDSIGHT_RECALL_TIMEOUT_MS']);
        return json(MemoryRecallStatsResponse.parse({ enabled: client().enabled, ...recallStats.view(), limitMs: Number.isFinite(limit) && limit >= 2000 && limit <= 120_000 ? Math.round(limit) : 15_000 }));
      }),
    });
  },
});
