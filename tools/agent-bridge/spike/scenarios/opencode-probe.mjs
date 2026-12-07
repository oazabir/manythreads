import { boot, mcpServer, prompt, show, textOf, state, WORK } from './lib.mjs';
const { a, init, tInit } = await boot('opencode', 'probe');
console.log('init ms', tInit, JSON.stringify(init.result).slice(0, 900));
const mcp = await mcpServer();
const t0 = Date.now();
const n = await a.request('session/new', { cwd: WORK, mcpServers: [mcp.server] }, { timeoutMs: 120000 });
console.log('session/new ms', Date.now() - t0, JSON.stringify(n.result ?? n.error).slice(0, 1500));
const sid = n.result?.sessionId;
if (sid) {
  const p = await prompt(a, sid, 'List the exact names of every tool you can call, comma separated, nothing else. Then call the mt_note tool of the manythreads MCP server with text "hi".', { timeoutMs: 150000 });
  show(p.notes);
  console.log('text:', textOf(p.notes), p.resp.result?.stopReason ?? JSON.stringify(p.resp.error), 'requests', state.permLog.length, 'mcp', JSON.stringify(mcp.seen?.calls));
  for (const r of state.permLog) console.log('REQ', JSON.stringify(r.params).slice(0, 500));
}
await a.stop(); await mcp.close();
