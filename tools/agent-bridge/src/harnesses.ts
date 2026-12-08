// The harness table (docs/plans/more-harnesses.md section 3): one row per agent program the bridge can drive, so that a new harness is a row here and not a new branch in ten
// files. Everything that is only a fact about the program lives here: its id, how it is started over ACP, how a host is checked for it, how its version is read, whether it takes the run's
// HTTP MCP server, whether it brings a sandbox of its own, and where it is installed from. What is a decision of the bridge (how a harness is held to a bot's grants, how a run is resumed)
// stays in `acp/adapter.ts`, keyed by the `flavor` named here.
//
// pi (P47-05) is a row without a server key: it is not offered on an enrolled server yet. Later tasks add rows for FreeHand (P47-06) and dsh (P47-07); `AgentKind` and the switches that read this table grow with them. They are not listed here until they have
// been measured (docs/spikes/harnesses-measured.md) and have a grant rule: a row without one would be a promise nobody has checked.

export type AgentKind = 'claude-code' | 'codex' | 'hermes-acp' | 'opencode' | 'pi' | 'freehand';
/** The word the adapter code switches on (permission option ids, how a session is resumed, how the grants are written). */
export type Flavor = 'claude' | 'codex' | 'hermes' | 'opencode' | 'pi' | 'freehand';
/** The key a harness has in a server's `agents` table, in a server-mode profile name (`opencode--team--bot`) and in the installer's table. */
export type ServerAgentKey = 'claude' | 'codex' | 'hermes' | 'opencode';

export type InstallSource =
  /** An npm package at a pinned version; `bin` is the program it puts on the PATH. */
  | { kind: 'npm'; package: string; version: string; bin: string }
  /** A Python program installed with uv from a git address at one commit (`uv tool install --python 3.12 git+<url>@<commit>`); `bin` is the program it puts on the PATH. */
  | { kind: 'uv'; url: string; commit: string; bin: string }
  /** Not installed by this bridge: the operator installs it system-wide (Hermes: owner decision 2026-11-16). */
  | { kind: 'operator'; hint: string };

export interface Harness {
  id: AgentKind;
  /** The name a person reads (the Runners page says the same). */
  label: string;
  flavor: Flavor;
  /** Null: the harness is not offered on an enrolled server (yet). */
  serverKey: ServerAgentKey | null;
  /** The ACP program and its arguments, when the profile's `acp` block names none. Pinned versions are installed by the operator, never fetched by a run. */
  acp: { command: string; args: readonly string[] };
  /** What a host is searched for: the program name (`command -v`). The ACP adapter of Claude and Codex is a separate program, so this is the tool itself, not `acp.command`. */
  detect: string;
  /** The words that print the program's version (after the program found by `detect`). */
  versionArgs: readonly string[];
  /** Whether the program takes the run's platform tools as an HTTP MCP server with a header (`mcpCapabilities.http`, measured). */
  httpMcp: boolean;
  /** Whether the harness brings a sandbox of its own that the bridge relies on. OpenCode and Hermes do not: their tools are held to the grants by their configuration only. */
  sandbox: boolean;
  /** Whether the platform signs the harness in (the Runners page shows a Sign-in button). A harness without it keeps its own login or keys on the machine, and its runner is `ready` when the server is connected. */
  platformSignin: boolean;
  /** Whether a profile of this agent may also be driven by the tool's own CLI (`driver: "cli"`); the others are driven through ACP only. */
  cliDriver: boolean;
  install: InstallSource;
}

export const HARNESSES: readonly Harness[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    flavor: 'claude',
    serverKey: 'claude',
    acp: { command: 'claude-agent-acp', args: [] },
    detect: 'claude',
    versionArgs: ['--version'],
    httpMcp: true,
    sandbox: true,
    platformSignin: true,
    cliDriver: true,
    // the adapter brings the Claude Code build (deploy/images/agent-pod/Dockerfile pins the same version)
    install: { kind: 'npm', package: '@agentclientprotocol/claude-agent-acp', version: '0.107.0', bin: 'claude-agent-acp' },
  },
  {
    id: 'codex',
    label: 'Codex',
    flavor: 'codex',
    serverKey: 'codex',
    acp: { command: 'codex-acp', args: [] },
    detect: 'codex',
    versionArgs: ['--version'],
    httpMcp: true,
    sandbox: true,
    platformSignin: true,
    cliDriver: true,
    install: { kind: 'npm', package: '@agentclientprotocol/codex-acp', version: '2.6.0', bin: 'codex-acp' },
  },
  {
    id: 'hermes-acp',
    label: 'Hermes',
    flavor: 'hermes',
    serverKey: 'hermes',
    acp: { command: 'hermes', args: ['acp'] },
    detect: 'hermes',
    versionArgs: ['--version'],
    httpMcp: true,
    sandbox: false,
    platformSignin: false,
    cliDriver: false,
    install: { kind: 'operator', hint: 'install Hermes system-wide, for example under /opt/hermes, or pass --hermes-bin <path>' },
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    flavor: 'opencode',
    serverKey: 'opencode',
    acp: { command: 'opencode', args: ['acp'] },
    detect: 'opencode',
    versionArgs: ['--version'],
    httpMcp: true,
    sandbox: false,
    platformSignin: false,
    cliDriver: false,
    // measured 2026-12-07 (docs/spikes/harnesses-measured.md); a small package that fetches the platform binary
    install: { kind: 'npm', package: 'opencode-ai', version: '1.19.6', bin: 'opencode' },
  },
  {
    id: 'pi',
    label: 'pi',
    flavor: 'pi',
    serverKey: null,
    acp: { command: 'pi-acp', args: [] },
    detect: 'pi',
    versionArgs: ['--version'],
    // pi's own MCP support is reached through the bridge's extension, not through the session (pi-acp ignores a session's servers)
    httpMcp: false,
    sandbox: false,
    platformSignin: false,
    cliDriver: false,
    // measured 2026-12-07: pi 1.8.0 with pi-acp 0.0.35 (pi-acp hangs on the old 0.73 package)
    install: { kind: 'npm', package: '@earendil-works/pi-coding-agent', version: '1.8.0', bin: 'pi' },
  },
  {
    id: 'freehand',
    label: 'FreeHand',
    flavor: 'freehand',
    serverKey: null,
    acp: { command: 'freehand', args: ['acp'] },
    detect: 'freehand',
    versionArgs: ['--version'],
    // measured 2026-12-08: `initialize` says mcpCapabilities.http, and a server passed in session/new with a header was reached (through `freehand mcp` in its one shell tool)
    httpMcp: true,
    sandbox: false,
    platformSignin: false,
    cliDriver: false,
    // `freehand acp` is not in the 0.1.3 release on PyPI (2026-12-06); it is in the git main of that day, so the install is pinned to that commit until a release has it
    install: { kind: 'uv', url: 'https://github.com/microsoft/FreeHand', commit: '67dfee3a8c7e3b4bb0359d8b9a77fc909db0c3e9', bin: 'freehand' },
  },
];

export const AGENT_KINDS: readonly AgentKind[] = HARNESSES.map((h) => h.id);
export const SERVER_AGENT_KEYS: readonly ServerAgentKey[] = HARNESSES.flatMap((h) => (h.serverKey === null ? [] : [h.serverKey]));

const byId = new Map<AgentKind, Harness>(HARNESSES.map((h) => [h.id, h]));
const byServerKey = new Map<ServerAgentKey, Harness>(HARNESSES.flatMap((h) => (h.serverKey === null ? [] : [[h.serverKey, h] as const])));

export function harnessOf(agent: AgentKind): Harness {
  const h = byId.get(agent);
  if (h === undefined) throw new Error(`no harness ${String(agent)}`);
  return h;
}

export function harnessOfServerKey(key: ServerAgentKey): Harness {
  const h = byServerKey.get(key);
  if (h === undefined) throw new Error(`no harness for server agent ${String(key)}`);
  return h;
}
