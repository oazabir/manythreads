import { boot, mcpServer, prompt, textOf, WORK, MCP_TOKEN } from './lib.mjs';
// FreeHand (0.1.3) over ACP: one `bash` tool, no permission requests; the run's platform server is passed in session/new (HTTP with a header) and the model reaches it through `freehand mcp`.
const mcp = await mcpServer();
const { a, init } = await boot('freehand', 'probe', {});
console.log('init', JSON.stringify(init?.result?.agentCapabilities ?? init?.error ?? null).slice(0, 400));
const n = await a.request('session/new', { cwd: WORK, mcpServers: [{ type: 'http', name: 'manythreads', url: mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${MCP_TOKEN}` }] }] }, { timeoutMs: 60000 });
console.log('new', JSON.stringify(n.result ?? n.error).slice(0, 300));
const p = await prompt(a, n.result.sessionId, 'First run `echo hi-shell` in the shell. Then call the mt_note tool of the manythreads MCP server with text "hi-fh" and say what it returned. Reply in two short lines.', { timeoutMs: 180000 });
console.log('text:', textOf(p.notes).slice(0, 500), '|', p.resp.result?.stopReason ?? JSON.stringify(p.resp.error), 'mcp calls', JSON.stringify(mcp.seen.calls), 'authOk', mcp.seen.authOk, 'bad', mcp.seen.authBad);
console.log('permission requests seen:', JSON.stringify(p.notes.filter((n2) => n2.method === 'session/request_permission').length));
await a.stop(); await mcp.close();
