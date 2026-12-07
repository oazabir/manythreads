import { boot, mcpServer, prompt, textOf, WORK, MCP_TOKEN, SPIKE } from './lib.mjs';
const BIN = new URL('../../bin/', import.meta.url).pathname;
const tools = process.argv[2];
const mcp = await mcpServer();
const { a } = await boot('pi', 'ext', { extraEnv: { PI_ACP_PI_COMMAND: `${BIN}pi-for-bridge.sh`, MT_PI_BIN: `${SPIKE}/node_modules/.bin/pi`, MT_PI_EXTENSION: `${BIN}pi-manythreads-mcp.ts`, MT_PI_TOOLS: tools, MANYTHREADS_MCP_URL: mcp.url, MANYTHREADS_RUN_TOKEN: MCP_TOKEN } });
const n = await a.request('session/new', { cwd: WORK, mcpServers: [] }, { timeoutMs: 60000 });
const p = await prompt(a, n.result.sessionId, 'List the exact names of every tool you can call, comma separated. Then call the mt_note tool of the manythreads MCP server with text "hi-ext" and say what it returned.', { timeoutMs: 120000 });
console.log('text:', textOf(p.notes).slice(0, 400), '|', p.resp.result?.stopReason ?? JSON.stringify(p.resp.error), 'mcp calls', JSON.stringify(mcp.seen.calls), 'authOk', mcp.seen.authOk, 'bad', mcp.seen.authBad);
await a.stop(); await mcp.close();
