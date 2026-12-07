import { describe, expect, it } from 'vitest';
import { agentWords } from '../src/attention.ts';

// The tool a runner signs in to, in the words a person knows (every agent a server or a bridge connection may have).

describe('agentWords', () => {
  it('names each agent, including OpenCode on a server, and falls back to plain words for one it does not know', () => {
    expect(agentWords({ kind: 'server_agent', agent: 'claude-code' })).toBe('Claude Code');
    expect(agentWords({ kind: 'server_agent', agent: 'codex' })).toBe('Codex');
    expect(agentWords({ kind: 'server_agent', agent: 'hermes-acp' })).toBe('Hermes');
    expect(agentWords({ kind: 'server_agent', agent: 'opencode' })).toBe('OpenCode');
    expect(agentWords({ kind: 'claude_cli', agent: null })).toBe('Claude Code');
    expect(agentWords({ kind: 'server_agent', agent: 'pi' })).toBe('its agent');
  });
});
