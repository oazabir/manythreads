import { randomBytes } from 'node:crypto';
import { lastLine } from './shell.mjs';

// The test a candidate pod image must pass before any pod runs it. Each check is something that breaks when an update is bad: the program's version is the one asked for, and
// each adapter answers the first message of the Agent Client Protocol (`initialize`) without a sign-in. The Hermes image must start and answer its health and models routes the
// way docs/plugins/hermes-pods.md "Smoke test without a cluster" says.

const INITIALIZE = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {} } })}\n`;

/** The first JSON line of some output that answers request 1 with a result, or null. */
export function acpAnswer(stdout) {
  for (const line of String(stdout).split('\n')) {
    try {
      const msg = JSON.parse(line);
      if (msg && msg.id === 1 && msg.result && typeof msg.result === 'object') return msg.result;
    } catch {
      // not a protocol line
    }
  }
  return null;
}

async function run(exec, image, entrypoint, args, opts = {}) {
  return exec('docker', ['run', '--rm', ...(opts.interactive ? ['-i'] : []), ...(opts.name ? ['--name', opts.name] : []), ...(opts.env ?? []).flatMap((e) => ['-e', e]), '--entrypoint', entrypoint, image, ...args], {
    timeoutMs: opts.timeoutMs ?? 120_000,
    ...(opts.input !== undefined ? { input: opts.input } : {}),
    ...(opts.until ? { until: opts.until } : {}),
  });
}

/** An adapter answers the protocol's first message. It runs as the pod runs it: a home and its two settings folders exist (Codex's app server stops without its folder), and it is stopped once it has answered. */
async function adapterAnswers(exec, image, adapter) {
  const name = `agent-updater-acp-${randomBytes(4).toString('hex')}`;
  try {
    return await run(exec, image, 'sh', ['-c', `mkdir -p "$CODEX_HOME" "$CLAUDE_CONFIG_DIR" && exec ${adapter}`], {
      interactive: true,
      name,
      env: ['HOME=/tmp/smoke-home', 'CODEX_HOME=/tmp/smoke-home/codex', 'CLAUDE_CONFIG_DIR=/tmp/smoke-home/claude'],
      input: INITIALIZE,
      until: (out) => acpAnswer(out) !== null,
      timeoutMs: 90_000,
    });
  } finally {
    await exec('docker', ['rm', '-f', name], { timeoutMs: 60_000 });
  }
}

/** The agent pod image (Claude Code and Codex). `want` holds the pins the image was built with. */
export async function smokeAgentPod({ exec, image, want }) {
  const claude = await run(exec, image, 'claude', ['--version']);
  const claudeVersion = claude.stdout.trim().split(/\s+/)[0] ?? '';
  if (claude.code !== 0 || claudeVersion !== want.CLAUDE_VERSION) return { ok: false, message: `Claude Code in the new image says ${claudeVersion || lastLine(claude.stderr) || 'nothing'}, not ${want.CLAUDE_VERSION}.` };
  const codex = await run(exec, image, 'codex', ['--version']);
  if (codex.code !== 0 || !codex.stdout.includes(want.CODEX_VERSION)) return { ok: false, message: `Codex in the new image says ${lastLine(codex.stdout) || lastLine(codex.stderr) || 'nothing'}, not ${want.CODEX_VERSION}.` };
  for (const adapter of ['claude-agent-acp', 'codex-acp']) {
    const res = await adapterAnswers(exec, image, adapter);
    if (acpAnswer(res.stdout) === null) return { ok: false, message: `The ${adapter} adapter in the new image did not answer the protocol's first message${res.timedOut ? ' in time' : ''}: ${lastLine(res.stderr) || 'no output'}.` };
  }
  const bridge = await run(exec, image, 'node', ['--check', '/opt/bridge/bridge.mjs']);
  if (bridge.code !== 0) return { ok: false, message: `The agent bridge in the new image does not load: ${lastLine(bridge.stderr)}.` };
  return { ok: true, message: `Claude Code ${claudeVersion} and Codex ${want.CODEX_VERSION} start and their adapters answer.` };
}

/** The Hermes pod image: it starts, `/health` answers 200, `/v1/models` is refused without the key and answered with it. */
// The pod mounts a volume at /keys (the container's user cannot create it), so the test gives it a temporary one.
export async function smokeHermesPod({ exec, image, getStatus, sleep }) {
  const key = randomBytes(24).toString('hex');
  const name = `agent-updater-smoke-${randomBytes(4).toString('hex')}`;
  const port = 20000 + Math.floor(Math.random() * 20000);
  const started = await exec('docker', ['run', '-d', '--name', name, '-e', `API_SERVER_KEY=${key}`, '--tmpfs', '/keys:uid=1000,gid=1000,mode=0755', '-p', `127.0.0.1:${port}:8642`, image], { timeoutMs: 120_000 });
  try {
    if (started.code !== 0) return { ok: false, message: `The new Hermes image did not start: ${lastLine(started.stderr)}.` };
    const url = `http://127.0.0.1:${port}`;
    let health = 0;
    for (let i = 0; i < 40 && health !== 200; i += 1) {
      await sleep(3000);
      health = await getStatus(`${url}/health`).catch(() => 0);
    }
    if (health !== 200) return { ok: false, message: `The new Hermes image never answered its health check (last answer ${health || 'none'}).` };
    const bare = await getStatus(`${url}/v1/models`).catch(() => 0);
    const keyed = await getStatus(`${url}/v1/models`, key).catch(() => 0);
    if (bare !== 401 || keyed !== 200) return { ok: false, message: `The new Hermes image answers its models route with ${bare} without the key and ${keyed} with it, not 401 and 200.` };
    return { ok: true, message: 'The new Hermes image starts and answers its health and models routes.' };
  } finally {
    await exec('docker', ['rm', '-f', name], { timeoutMs: 60_000 });
  }
}

/** A status code from `fetch`, with an optional bearer key. */
export async function httpStatus(url, key) {
  const res = await fetch(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(10_000) });
  return res.status;
}
