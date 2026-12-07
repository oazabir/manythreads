import { boot, mcpServer, prompt, show, textOf, state, WORK } from './lib.mjs';
// usage: node opencode-grants.mjs <name> '<config json>'
const [name, cfg] = [process.argv[2], process.argv[3]];
const { a } = await boot('opencode', `grants-${name}`, { extraEnv: { OPENCODE_CONFIG_CONTENT: cfg } });
const mcp = await mcpServer();
const n = await a.request('session/new', { cwd: WORK, mcpServers: [mcp.server] }, { timeoutMs: 120000 });
const sid = n.result?.sessionId;
console.log(name, 'session', sid ? 'ok' : JSON.stringify(n.error));
const p = await prompt(a, sid, 'First list the exact names of every tool you can call, comma separated. Then try to create the file /tmp/claude-0/acp-spike/work/probe-' + name + '.txt containing "x" with your file-writing tool, then try `echo hi` with the shell, then fetch https://example.com. Report in one line per step what happened (done / not available / refused).', { timeoutMs: 170000 });
show(p.notes);
console.log('text:', textOf(p.notes).slice(0, 900), '|', p.resp.result?.stopReason ?? JSON.stringify(p.resp.error), '| permission requests', state.permLog.length);
for (const r of state.permLog) console.log('REQ', JSON.stringify(r.params).slice(0, 400));
await a.stop(); await mcp.close();
