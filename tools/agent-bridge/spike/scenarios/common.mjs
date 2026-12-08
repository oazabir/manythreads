import { readFileSync } from 'node:fs';
import { AcpAgent, Recorder, makeSanitiser } from '../acp-probe.mjs';
// The scratch folder: the adapters are installed in it (npm i --save-exact, see docs/spikes/acp-measured.md), and so are the Hermes home and the work folder.
export const SPIKE = process.env.ACP_SPIKE_DIR ?? '/tmp/claude-0/acp-spike';
export const WORK = `${SPIKE}/work`;
export const FIX = new URL('../../test/fixtures/acp', import.meta.url).pathname;
const secrets = [];
try {
  for (const l of readFileSync(`${SPIKE}/hermes-home/.env`, 'utf8').split('\n')) if (l.startsWith('LITELLM_API_KEY=')) secrets.push(l.split('=', 2)[1].trim());
} catch {
  // no Hermes home yet: nothing to redact
}
export const MCP_TOKEN = 'spike-fake-token-0123456789abcdef';
secrets.push(MCP_TOKEN);
export const sanitise = makeSanitiser({
  secrets,
  replacements: [
    [WORK, '<cwd>'],
    [SPIKE, '<spike>'],
    [`${process.env.HOME}/.local/bin`, '<bin>'],
    [process.env.HOME, '<home>'],
  ],
});
/** The platform's own model gateway key (read from the Hermes host's env file, never printed or written to a fixture: it is in `secrets`). */
const gatewayKey = () => {
  try {
    for (const l of readFileSync(`${process.env.HOME}/.hermes/.env`, 'utf8').split('\n')) if (l.startsWith('LITELLM_API_KEY=')) return l.slice(16).trim().replace(/^['"]|['"]$/g, '');
  } catch {
    // none: the probe fails at the model
  }
  return '';
};
secrets.push(gatewayKey());
const baseEnv = () => {
  const e = {};
  for (const k of ['PATH', 'HOME', 'LANG', 'TERM', 'TMPDIR', 'USER', 'SHELL']) if (process.env[k]) e[k] = process.env[k];
  return e;
};
export const AGENTS = {
  hermes: { cmd: 'hermes', args: ['acp'], env: () => ({ ...baseEnv(), HERMES_HOME: `${SPIKE}/hermes-home` }) },
  claude: {
    cmd: process.execPath,
    args: [`${SPIKE}/node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js`],
    env: () => ({ ...baseEnv(), CLAUDE_CODE_EXECUTABLE: process.env.CLAUDE_CODE_EXECUTABLE ?? `${process.env.HOME}/.local/bin/claude` }),
  },
  opencode: {
    cmd: `${SPIKE}/node_modules/.bin/opencode`,
    args: ['acp'],
    env: () => ({ ...baseEnv(), HOME: `${SPIKE}/home`, XDG_CONFIG_HOME: `${SPIKE}/home/.config`, XDG_DATA_HOME: `${SPIKE}/home/.local/share`, XDG_CACHE_HOME: `${SPIKE}/home/.cache`, GATEWAY_KEY: gatewayKey() }),
  },
  pi: {
    cmd: process.execPath,
    args: [`${SPIKE}/node_modules/pi-acp/dist/index.js`],
    env: () => ({ ...baseEnv(), HOME: `${SPIKE}/home`, PI_CODING_AGENT_DIR: `${SPIKE}/home/.pi/agent`, GATEWAY_KEY: gatewayKey() }),
  },
  freehand: {
    cmd: `${SPIKE}/fh-bin-git/freehand`,
    args: ['--provider', 'openai-chat', '--api-base', 'https://litellm-hetzner.kahf.to/v1', '--model', 'free', '--api-key-env', 'GATEWAY_KEY', 'acp'],
    env: () => ({ ...baseEnv(), FREEHAND_HOME: `${SPIKE}/fh-home`, GATEWAY_KEY: gatewayKey() }),
  },
  codex: {
    cmd: process.execPath,
    args: [`${SPIKE}/node_modules/@agentclientprotocol/codex-acp/dist/index.js`],
    env: () => ({ ...baseEnv(), CODEX_PATH: process.env.CODEX_PATH ?? `${process.env.HOME}/.local/bin/codex` }),
  },
};
export function open(agent, scenario, { onRequest, cwd = WORK, extraEnv = {} } = {}) {
  const a = AGENTS[agent];
  const rec = new Recorder(`${FIX}/${agent}-${scenario}.jsonl`, sanitise);
  return new AcpAgent({ name: agent, cmd: a.cmd, args: a.args, env: { ...a.env(), ...extraEnv }, cwd, recorder: rec, onRequest });
}
