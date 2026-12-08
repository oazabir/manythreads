import { describe, expect, it } from 'vitest';
import { adapterCommand, flavorOf } from '../src/acp/adapter.ts';
import { parseConfig, parseServerProfileName, profileFor } from '../src/config.ts';
import { AGENT_KINDS, HARNESSES, SERVER_AGENT_KEYS, harnessOf, harnessOfServerKey } from '../src/harnesses.ts';
import { childEnv } from '../src/runs.ts';

// The harness table (docs/plans/more-harnesses.md section 3): what the rest of the bridge reads instead of lists of its own.

describe('the harness table', () => {
  it('has one row for each of the four agents, with their words in the order the platform\'s CHECK has them', () => {
    expect(AGENT_KINDS).toEqual(['claude-code', 'codex', 'hermes-acp', 'opencode', 'pi', 'freehand']);
    expect(SERVER_AGENT_KEYS).toEqual(['claude', 'codex', 'hermes', 'opencode']);
    expect(new Set(HARNESSES.map((h) => h.flavor)).size).toBe(HARNESSES.length);
  });

  it('gives each agent the program the adapter starts and the flavor it is held to the grants by', () => {
    expect(adapterCommand({ agent: 'claude-code' } as never)).toEqual({ command: 'claude-agent-acp', args: [] });
    expect(adapterCommand({ agent: 'codex' } as never)).toEqual({ command: 'codex-acp', args: [] });
    expect(adapterCommand({ agent: 'hermes-acp' } as never)).toEqual({ command: 'hermes', args: ['acp'] });
    expect(adapterCommand({ agent: 'opencode' } as never)).toEqual({ command: 'opencode', args: ['acp'] });
    expect(adapterCommand({ agent: 'opencode', acp: { command: '/opt/o/opencode' } } as never)).toEqual({ command: '/opt/o/opencode', args: ['acp'] });
    expect(AGENT_KINDS.map(flavorOf)).toEqual(['claude', 'codex', 'hermes', 'opencode', 'pi', 'freehand']);
    expect(adapterCommand({ agent: 'freehand' } as never)).toEqual({ command: 'freehand', args: ['acp'] });
    expect(adapterCommand({ agent: 'pi' } as never)).toEqual({ command: 'pi-acp', args: [] });
  });

  it('says which agents the platform signs in, and that every one but pi takes the run\'s HTTP MCP server in its session (pi gets it from the bridge\'s extension)', () => {
    expect(HARNESSES.filter((h) => h.platformSignin).map((h) => h.id)).toEqual(['claude-code', 'codex']);
    expect(HARNESSES.filter((h) => !h.httpMcp).map((h) => h.id)).toEqual(['pi']);
    // OpenCode and Hermes bring no sandbox: their tools are held to the grants by their configuration only
    expect(HARNESSES.filter((h) => !h.sandbox).map((h) => h.id)).toEqual(['hermes-acp', 'opencode', 'pi', 'freehand']);
  });

  it('pins an npm version for what this bridge installs, and leaves Hermes to the operator', () => {
    for (const h of HARNESSES.filter((x) => x.serverKey !== null)) {
      if (h.install.kind === 'npm') expect(h.install.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
    expect(harnessOf('opencode').install).toEqual({ kind: 'npm', package: 'opencode-ai', version: '1.19.6', bin: 'opencode' });
    expect(harnessOf('hermes-acp').install.kind).toBe('operator');
    expect(() => harnessOf('dsh' as never)).toThrow(/no harness/);
    expect(harnessOf('pi').serverKey).toBeNull();
    expect(harnessOfServerKey('opencode').id).toBe('opencode');
  });

  it('is what the config reads: every key has a server template, a profile name and a driver of its own', () => {
    for (const h of HARNESSES.filter((x) => x.serverKey !== null)) {
      const cfg = parseConfig({ profiles: { s: { agent: 'codex', workdir: '/w' } }, server: { root: '/r', agents: { [h.serverKey!]: {} } } });
      const made = profileFor(cfg, `${h.serverKey}--eng--coder`);
      expect(made?.profile.agent).toBe(h.id);
      expect(made?.profile.driver).toBe('acp');
      expect(parseServerProfileName(`${h.serverKey}--eng--coder`)).toEqual({ agentKey: h.serverKey, team: 'eng', bot: 'coder' });
    }
    expect(parseServerProfileName('pi--eng--coder')).toBeNull();
  });

  it('keeps the agents that are only driven through ACP off the CLI driver', () => {
    for (const h of HARNESSES.filter((x) => !x.cliDriver)) {
      expect(() => parseConfig({ profiles: { s: { agent: h.id, driver: 'cli', workdir: '/w' } } })).toThrow(/only driven through ACP/);
      expect(parseConfig({ profiles: { s: { agent: h.id, workdir: '/w' } } }).profiles['s']!.driver).toBe('acp');
    }
    expect(parseConfig({ profiles: { s: { agent: 'codex', workdir: '/w' } } }).profiles['s']!.driver).toBe('cli');
    expect(() => parseConfig({ profiles: { s: { agent: 'gemini', workdir: '/w' } } })).toThrow(/"claude-code", "codex", "hermes-acp", "opencode"/);
  });

  it('lets an OpenCode child keep its own switches and a key the template names, and nothing else of the bridge\'s environment', () => {
    const profile = parseConfig({ profiles: { s: { agent: 'opencode', workdir: '/w', passEnv: ['OPENROUTER_API_KEY'] } } }).profiles['s']!;
    const env = childEnv(profile, { PATH: '/bin', OPENCODE_DISABLE_AUTOUPDATE: '1', OPENROUTER_API_KEY: 'k', GITHUB_TOKEN: 't', HERMES_HOME: '/h' });
    expect(Object.keys(env).sort()).toEqual(['OPENCODE_DISABLE_AUTOUPDATE', 'OPENROUTER_API_KEY', 'PATH']);
  });
});
