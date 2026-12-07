// A pi extension the bridge loads for every pi run (P47-05): it gives pi the platform's tools of the run. pi 1.8 speaks MCP itself; this only says which server. The address and the
// run's token come from the environment the bridge starts pi with (`MANYTHREADS_MCP_URL`, `MANYTHREADS_RUN_TOKEN`), so the file holds no secret and nothing is written to the operator's own
// pi folder. The tools reach the model by name (`mcp__manythreads__<tool>`).
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function (pi: ExtensionAPI): void {
  const url = process.env['MANYTHREADS_MCP_URL'];
  const token = process.env['MANYTHREADS_RUN_TOKEN'];
  if (url === undefined || url === '' || token === undefined || token === '') return;
  pi.registerMcpServer('manythreads', { url, headers: { Authorization: `Bearer ${token}` }, exposure: 'direct' });
}
