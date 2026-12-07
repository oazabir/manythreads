import { BotServerAgentName } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { allRunnerNamesOf, hasPlatformSignin, runnerNameOf, SERVER_AGENTS, serverProfileRule } from '../src/servers.ts';

// The agents a server can have, as the site names them: one runner each, called `<server>-<suffix>`, answered by the bridge's profile `<suffix>--<team>--<bot>`.

describe('the agents of an enrolled server', () => {
  it('has a runner suffix, a title and a profile rule for every agent the bridge may report', () => {
    expect(Object.keys(SERVER_AGENTS).sort()).toEqual([...BotServerAgentName.options].sort());
    expect(SERVER_AGENTS['opencode']).toEqual({ suffix: 'opencode', title: 'OpenCode' });
    expect(runnerNameOf('devbox', 'opencode')).toBe('devbox-opencode');
    expect(serverProfileRule('opencode')).toBe('opencode--{team}--{bot}');
    expect(allRunnerNamesOf('devbox')).toEqual(['devbox-claude', 'devbox-codex', 'devbox-hermes', 'devbox-opencode']);
  });

  it('keeps the longest server name and the longest suffix inside a runner name', () => {
    const longest = 'a'.repeat(31);
    for (const name of allRunnerNamesOf(longest)) expect(name).toMatch(/^[a-z0-9][a-z0-9._-]{0,62}$/);
  });

  it('signs in only Claude Code and Codex; Hermes and OpenCode keep their own login and keys on the machine', () => {
    expect(BotServerAgentName.options.filter((a) => hasPlatformSignin(a))).toEqual(['claude-code', 'codex']);
  });
});
