# Phase 47 · More agent harnesses: OpenCode, pi, FreeHand and "dsh" on pods or on a host you already have

Owner request, 2026-12-07: "Add support for more harness. Deepseek harness dsh, open code, pi.dev, Microsoft FreeHand. User should be able to deploy these harness on pods or
connect with existing host running them." The owner named FreeHand as https://microsoft.github.io/FreeHand/ and chose to build **OpenCode and pi first**.
"dsh" is DeepSeek Harness, https://github.com/deepseek-ai/deepseek-harness (command `dsh`, npm `@deepseek-ai/dsh`, MIT, "developer preview: compatibility-breaking changes expected").

Owner decisions, 2026-12-07 (answers to the first draft's three questions):
1. dsh is the repository above.
2. A team may share one person's own sign-in (subscription) on a harness runner, as it does for Claude and Codex.
3. **No harness is part of an image.** Claude Code, Codex, OpenCode, pi, FreeHand, dsh and Hermes' agent programs are downloaded and installed from their original location (npm, PyPI, GitHub
   releases) when a pod or a host needs them. The pod image holds the bridge, the repository sync and the publisher only (section 3, "Installed where it runs").

Status: OpenCode and pi are measured and run on the bridge (P47-03 and P47-05, 2026-12-07: `docs/spikes/harnesses-measured.md`; pi 1.8 has MCP of its own, which changes §2 item 2: no pi extension that speaks MCP is needed, only one that names the run's server); the harness table (`tools/agent-bridge/src/harnesses.ts`, six rows) and OpenCode as an enrolled-server agent (`<server>-opencode`) are built, not deployed; FreeHand is measured and runs on the bridge (P47-06, 2026-12-08; one shell tool, so boundary machines and fully-granted bots only); dsh is not built; PLAN rows P47-01 to P47-10 carry the work.

## 1. What exists today (read before changing anything)

- **A host you already have.** `tools/agent-bridge` runs on the machine and drives an agent over ACP (the Agent Client Protocol, JSON-RPC on the agent's stdin and stdout; docs/plans/acp.md).
  Its `AgentKind` already lists `claude-code`, `codex`, `hermes-acp` and `opencode`; `src/acp/adapter.ts` holds the program each one starts (`opencode acp`). An enrolled
  server (docs/plans/agents-anywhere.md §5) shows each agent it finds as a runner called `<server>-<agent>` (`BotServerAgentName` is only `claude-code | codex | hermes-acp`).
  A `hermes_gateway` runner may also front the bridge (`agent` column, the same five words as a Hermes connection's `agent`).
- **A pod.** `claude-pods` renders one Deployment per runner and team from one image (`deploy/images/agent-pod`), whose `bridge` container drives Claude Code or Codex over ACP. The runner kinds
  are `claude_cli` and `codex_cli`, a CHECK of bot-runners migration `0001_bot_runners.sql`.
- **OpenCode is wired but refused.** `OPENCODE_REFUSAL` in `adapter.ts`: "it has not been checked that its tools can be limited to what the bot may do." Every harness below needs the
  same check, because a bot's grants (files, shell, web, browser) are the platform's promise and the proof is the tools the agent lists and refuses, never the config written
  (MISTAKES P6-06). That check is the first task, not the last.

## 2. What was measured (2026-12-07, devbox, no sign-in, isolated HOME)

| | OpenCode 1.19.6 (`opencode-ai`, MIT) | pi 0.73.1 (`@mariozechner/pi-coding-agent`, MIT) with `pi-acp` 0.0.35 (MIT) | FreeHand (`freehand-ai`, MIT; from its docs, **not run yet**) |
|---|---|---|---|
| ACP program | `opencode acp` | `pi-acp` (a separate adapter that starts `pi`) | `freehand acp` |
| ACP version and stdio | v1, newline JSON-RPC, answered `initialize` at once | v1, same | v1, same (docs/acp.md) |
| `session/load`, `resume`, `fork`, `close`, `list` | all five advertised | `loadSession`, `list`, `delete`; no `resume` | `session/load`, no `resume` documented |
| MCP servers (the run's platform tools) | `http: true`, `sse: true` | **`http: false`, `sse: false`**; pi has no MCP of its own by design | accepts `mcpServers` per session (stdio and Streamable HTTP with headers) but gives the model **one tool, `bash`**, and reaches MCP through `freehand mcp call` |
| Sign-in | method `opencode-login` (`opencode auth login`); also provider keys by environment | terminal method (`pi-acp --terminal-login`); `session/new` answers -32000 "Authentication required" until a key or login exists | `freehand login`, or `OPENAI_API_KEY`/`ANTHROPIC_API_KEY`; `--provider openai-chat --api-base <url>` for any OpenAI-compatible gateway |
| Our model gateway | custom provider in its config with our LiteLLM address and the run token | custom provider (`models.json`) with the same | `--provider openai-chat --api-base <our proxy>` |
| Install | npm `opencode-ai` (a small package that fetches a platform binary) | npm, 11 MB plus dependencies | `uv tool install freehand-ai` or `pip install freehand-ai`, Python 3.10+ |
| Sandbox | its own permission prompts (`session/request_permission`) | **none by design** (the tools are read, bash, edit, write, run as the user) | **none** ("no sandbox: commands run with your permissions and nothing asks first") |

**dsh (from its README and CLI README, 2026-12-07; not run yet):** `dsh --profile acp` serves ACP over stdio; `dsh --profile headless "job"` runs one job; `dsh --profile sdk` is a JSON-RPC stdio server. Models:
a custom provider in `$DSH_HOME/profiles/<profile>/cordis.patch.yml` (`baseURL`, `apiKeyEnv`, `api: openai-completions | openai-responses | anthropic-messages`), which takes our model gateway; keys live in
`$DSH_HOME/.credentials.yaml`. Tools: read and edit files, run commands, delegate, keep a plan; approvals follow "the active permission policy" (format not found). **MCP with HTTP headers is not confirmed**, there is
no published release list, and the project says its interface will break: the version is pinned and each bump is measured. Install: `npx @deepseek-ai/dsh` (Node), or the Python wheel the CLI README mentions.

What follows from the table:

1. **OpenCode is the straightforward one**: ACP with HTTP MCP and permission requests, the same shape as Claude and Codex. The work is the grant check and a sign-in flow.
2. **pi cannot receive the platform's tools over MCP.** A pi bot would not see `messages.post`, `tasks.*`, memory or approvals unless something gives them to it: either a
   small pi extension that speaks to the run's MCP endpoint (pi extensions are TypeScript modules it loads), or the platform's `mt` command line in the pod, called from pi's bash tool. The
   plan takes the extension, because a tool the model sees by name is what the other harnesses give.
3. **pi and FreeHand have no per-run sandbox**, so the pod or the team's Unix user is the only boundary. They run only where that boundary is real: in a pod (read-only root, no service
   account token, network policy) or on a server with team users. On a bare host without team users they are refused with a sentence, as full access is today
   (`NO_TEAM_USERS_FULL_ACCESS`). A bot with a narrower grant than "files and shell" is refused on them, in words (the Hermes rule, `hermesGrantProblem`).
4. **FreeHand's one `bash` tool** means a grant of "files" or "shell" is the same thing there; "web" and "browser" are not separable. Same refusal rule as pi.

## 3. Design

One idea: **a harness is a row in a table, not a new branch of code in ten files.**

- **`AgentKind` becomes the list `claude-code | codex | hermes-acp | opencode | pi | freehand`** in the bridge, the shared enums (`BotServerAgentName`, `HermesConnectionAgent`,
  `BotRunnerAgent`) and the database CHECKs (one migration each in bot-runners and hermes connections). A schema-enums test already compares the TypeScript to the CHECKs.
- **A harness table** (`tools/agent-bridge/src/harnesses.ts`, shared types in `packages/shared`): label, ACP program and arguments, how to detect it on a host (`command -v`), version
  command, install command for the pod image, sign-in methods (the adapter's own words), whether it takes HTTP MCP, whether it has a sandbox, and the grant rule (§4).
  The installer, the enrolled-server screen, the Runners page and the pod renderer read it.
- **Host:** `bridge.sh` detects `opencode`, `pi` (and `pi-acp`) and `freehand` next to `claude`, `codex` and `hermes`; each found agent becomes a runner `<server>-opencode`, `<server>-pi`,
  `<server>-freehand` with the server's usual rules (teams, default, enable). A gateway runner may name any of them in `agent`.
- **Pod:** new runner kinds `opencode_pod`, `pi_pod`, `freehand_pod` (CHECK in `0001`, widened by a new migration), rendered by `claude-pods` with the harness table: the same bridge,
  repo-sync and publisher containers, the same state and work volumes, the same NetworkPolicy. The image gains the three programs (size is measured and recorded; the base is shared).
  `claude-pods` keeps its name and its docs gain a "harnesses" section; renaming the plugin is not worth a migration.
- **Models:** every harness reaches models through the platform's LLM gateway (`/api/llm/runs/<runId>/v1`, docs/plugins/runners.md), with the run token as the key, written into the
  harness's own config for the run (OpenCode `opencode.json` provider block, pi `models.json`, FreeHand `--provider openai-chat --api-base`). No provider key is stored in a pod. A harness
  signed in with its own account (OpenCode login, pi OAuth) is allowed as a **subscription runner** only where the harness's terms allow it; the Runners page says so, as it does for Claude and Codex.
- **Sign-in:** the admin presses Sign-in on the Runners page; the page shows the adapter's own methods (`authMethods`) through the existing `agent-auth` routes. A harness that needs only a key
  gets "give key", which the bridge keeps in the pod's Secret, never in a column.

## 4. The grant check (P47-01, before any run starts on a harness)

For each harness, on the devbox with a cheap model through our gateway, record in `docs/spikes/harnesses-measured.md` (raw ACP lines kept as fixtures under `tools/agent-bridge/test/fixtures/acp/`):

1. `initialize` and `session/new` with the run's HTTP MCP endpoint and an `Authorization` header: does the harness list the platform's tools, and does the token appear in any log.
2. The tools it lists with each grant (none, files, shell, files and shell, web): which tools exist, and which a refused call is blocked by.
3. Permission requests: which it sends, the option ids and kinds (the bridge answers with the id of the option whose kind it wants), and what happens when no answer comes.
4. `session/cancel` during a tool call: time to `cancelled`, and whether the command stops.
5. `session/resume` or `load` in a new process: does the conversation survive.
6. A subagent or plan, if the harness has one (OpenCode `task` tool, pi none, FreeHand a child process).

A harness whose grants cannot be held to the bot's is allowed only for bots that hold **every** tool the harness has (the Hermes rule), and the refusal says which grants are missing.

## 5. Tasks

| id | task | done when |
|---|---|---|
| P47-01 | **Measure** OpenCode, pi (with pi-acp) and FreeHand as §4 says; fixtures; `docs/spikes/harnesses-measured.md` | the page and fixtures exist, with a cost line per step |
| P47-02 | **Harness table and enums:** `harnesses.ts`, `AgentKind`, shared enums, the two migrations, schema-enums test | `pnpm typecheck`, area tests, schema tests green |
| P47-03 | **Host, OpenCode:** installer detection, enrolled-server runner `<server>-opencode`, grant rule from P47-01, sign-in through `agent-auth`; the Runners page names the harness | a bot runs on OpenCode on this devbox through a real bridge, in a thread, with a cited answer |
| P47-04 | **Pod, OpenCode:** image layer, kind `opencode_pod`, renderer, creation on the Runners page ("Deploy on a pod" and "Connect a host" as the two ways) | a pod runner starts, signs in, and a bot answers in a thread (live, screenshot) |
| P47-05 | **pi:** the extension that gives pi the run's platform tools; host and pod as P47-03 and P47-04; refused without a real boundary | a pi bot posts a reply and creates a card through the platform's tools |
| P47-06 | **FreeHand:** host and pod; its one `bash` tool and the refusal rule | as above |
| P47-07 | **dsh (DeepSeek Harness):** measure `dsh --profile acp` (MCP with headers, permission policy, tools per grant), then host and pod as P47-03 and P47-04 | as above |
| P47-09 | **Install where it runs:** the harness table's install source and pin, the pod `tools` volume and install init container, the `installOnly` network mode, the bridge installer reading the same table; Claude Code and Codex move out of the image; the updater changes pins instead of building images | the image no longer contains an agent program; a pod installs its harness at start and a run passes on it |
| P47-10 | **Pod network access, set by the admin (owner, 2026-12-07):** a pod has either **open internet** or **closed internet with allowed sites only**; the admin picks it per runner (and a workspace default) in Settings; Settings offers **predefined destinations** (Microsoft services, Google services, npm, PyPI, GitHub, plus the hosts of each harness's own service) to switch on, and lets the admin add their own host names. A NetworkPolicy cannot name a host, so closed mode sends a pod's web traffic through a small allow-list proxy that the platform runs in the pod namespace and reads its list from what Settings saved | a pod set to closed reaches an allowed host and is refused every other, shown in a live check; the install step of P47-09 uses the npm, PyPI and GitHub destinations instead of a mode of its own |
| P47-08 | **Docs and onboarding:** docs/agent-bridge.md, claude-pods.md, runners.md, the onboarding Runners step lists the harnesses; STATUS.md | pages read end to end |

## 6. Installed where it runs (owner decision 3)

Today the agent pod image holds Claude Code, Codex and their adapters (about 1.15 GB of the image), and the agent updater rebuilds the image to change a version. That ends:

- **The harness table carries, for each harness, where it comes from and which version is pinned:** an npm package and version, a PyPI package and version, or a GitHub release asset with its
  SHA-256. Claude Code and Codex are the adapters' own dependencies today (`@agentclientprotocol/claude-agent-acp` brings the Claude Code build, `@agentclientprotocol/codex-acp` the Codex one); the table
  names them the same way.
- **A pod** gets a `tools` volume (shared by the runner's team pods, like the state volume) and an `install` init container: the bridge image plus Node and `uv`, which runs the table's install
  command for the runner's harness into `/tools/<harness>/<version>` when that version is not there yet, checks the integrity hash, and writes `current`. The bridge starts the adapter from `/tools/<harness>/current`.
  A pod with no network to the source stays `starting` with the reason in words ("could not download opencode-ai 1.19.6: …"), never half installed (install into a new folder, move into place).
- **A host** is installed by `bridge.sh`, which already installs from the original location; it gains the same table (and the same version pins) instead of its own list.
- **Network:** the install needs the registries. It uses the pod's network setting of P47-10: open internet, or closed with the npm, PyPI and GitHub destinations switched on (registry.npmjs.org,
  pypi.org and files.pythonhosted.org, github.com and objects.githubusercontent.com); a pod set to closed with none of them says in words that it cannot download.
- **Updates** (agent-updates plugin): the updater no longer builds an image. For a harness it looks up the newest release, installs it into a **candidate** folder on the devbox, runs the smoke test
  (`initialize` answers, the version prints), and only then changes the pin the server hands to the pods; the pods install the new version at their next start and keep the old folder until a run
  has passed on the new one. The smoke test is the same one that exists today, run on the folder instead of the image.
- **The image** is built from the bridge, repo-sync, publisher, Node, `uv`, git and the browser the pod already needs; it loses the two agent programs. Its size is measured before and after and written here.

## 7. What the owner decides (open)

1. ~~The registries and hosts the install may reach~~ — answered 2026-12-07: the admin decides in Settings (P47-10), from predefined destinations and their own list.
2. **Whether a harness pinned as "developer preview" (dsh) may be updated by the nightly updater**, or only by an admin pressing Update now.
