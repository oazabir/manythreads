import type { PluginContext } from '@manythreads/sdk';
import { describe, expect, it } from 'vitest';
import { resolveRunnerTarget } from '../src/connections.ts';

// A run placed on one agent of an enrolled server (`<server>-claude`, `-codex`, `-hermes`, `-opencode`): the gateway target names the bridge's profile with the team's slug in it, and
// only Claude Code and Codex are counted against a plan (`claudeRunner`): Hermes and OpenCode have no plan of the platform's to pause.

const serverTarget = (agent: string) => ({
  ok: true,
  target: { runner: `box-${agent}`, label: 'Box', kind: 'server_agent', address: 'http://server.invalid', key: 'tunnel', agent, guard: false, profileRule: `${agent}--{team}--{bot}`, status: 'ready', modelAlias: null, fetch: (() => Promise.resolve(new Response('{}'))) as typeof fetch },
});

const ctxFor = (agent: string): PluginContext =>
  ({
    providers: { get: () => ({ resolveRunner: async () => serverTarget(agent) }) },
    db: {
      system: async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ query: async (sql: string) => ({ rows: sql.includes('FROM app.bots') ? [{ id: 'bot-1', workspace_id: 'w', team_id: 't' }] : [{ slug: 'eng' }] }) }),
    },
  }) as unknown as PluginContext;

describe('a run placed on an agent of an enrolled server', () => {
  it.each([
    ['claude-code', true],
    ['codex', true],
    ['hermes-acp', false],
    ['opencode', false],
  ] as const)('%s: the profile names the team; its usage is counted against a plan: %s', async (agent, counted) => {
    const target = await resolveRunnerTarget(ctxFor(agent), { teamId: 't', botId: 'bot-1', runner: `box-${agent}` });
    expect(target).toMatchObject({ kind: 'external', agent, profileRule: `${agent}--eng--{bot}`, guarded: false });
    expect(target?.claudeRunner !== undefined).toBe(counted);
  });
});
