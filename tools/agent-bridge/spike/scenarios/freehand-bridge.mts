import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../../src/config.ts';
import { startBridge } from '../../src/server.ts';
import { startMcpServer } from '../acp-probe.mjs';
import { SPIKE, WORK, MCP_TOKEN } from './common.mjs';
const BOUNDARY = process.argv[2] !== 'noboundary';
const KEY = 'spike-bridge-key-0123456789';
const gw = readFileSync(`${process.env.HOME}/.hermes/.env`, 'utf8').split('\n').find((l) => l.startsWith('LITELLM_API_KEY='))!.slice(16).trim().replace(/^['"]|['"]$/g, '');
const dir = mkdtempSync(join(tmpdir(), 'oc-bridge-'));
const config = parseConfig({ profiles: { default: { agent: 'freehand', boundary: BOUNDARY, workdir: WORK, acp: { command: `${SPIKE}/fh-bin-git/freehand`, args: ['--provider', 'openai-chat', '--api-base', 'https://litellm-hetzner.kahf.to/v1', '--model', 'free', '--api-key-env', 'GATEWAY_KEY', 'acp'] },
  env: { FREEHAND_HOME: `${SPIKE}/fh-home`, GATEWAY_KEY: gw } } }, killGraceSeconds: 2, cancelGraceSeconds: 5 });
const bridge = await startBridge({ config, apiKey: KEY, stateDir: join(dir, 'state'), port: 0, log: (l) => console.log('bridge:', l.slice(0, 160)), tmpRoot: dir });
const mcp = await startMcpServer({ token: MCP_TOKEN });
const H = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' };
async function run(input: string, tools: string[], session?: string) {
  const r = await (await fetch(`${bridge.url}/p/default/v1/runs`, { method: 'POST', headers: H, body: JSON.stringify({ input, ...(session ? { session_id: session } : {}), manythreads: { tools, maxTurns: 20, model: { alias: null, effort: null }, mcp: { url: mcp.url, token: MCP_TOKEN } } }) })).json() as { run_id: string };
  for (let i = 0; i < 150; i++) {
    const s = (await (await fetch(`${bridge.url}/p/default/v1/runs/${r.run_id}`, { headers: H })).json()) as { status: string; output?: string; error?: string; usage?: unknown };
    if (['completed', 'failed', 'stopped'].includes(s.status)) return s;
    await new Promise((x) => setTimeout(x, 1000));
  }
  return { status: 'timeout' } as { status: string; output?: string; error?: string; usage?: unknown };
}
const a = await run('Call the mt_note tool of the manythreads MCP server with text "from-freehand". Then try to run `echo hi` in a shell. Say in one line what happened to each.', ['files', 'shell', 'web']);
console.log('RUN1', a.status, JSON.stringify(a.output)?.slice(0, 400), JSON.stringify(a.error ?? null), JSON.stringify(a.usage ?? null));
console.log('NARROW', JSON.stringify((await run('hi', ['files'])).error ?? null).slice(0, 200));
const c = await run('Remember the word KIWI-7. Say ok.', ['files', 'shell', 'web'], 'thread-2');
const d = await run('What word did I ask you to remember?', ['files', 'shell', 'web'], 'thread-2');
console.log('RUN3-4', c.status, d.status, JSON.stringify(d.output)?.slice(0, 200), 'mcp calls', JSON.stringify(mcp.seen?.calls));
await bridge.close(); await mcp.close();
process.exit(0);
