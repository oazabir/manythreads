# P47-01: OpenCode, pi and FreeHand measured (started 2026-12-07)

Texts, field names, versions and yes/no answers only; no key, no token. Device: the devbox, a scratch folder with its own HOME (no sign-in, no network
call to a model), `npm i opencode-ai @mariozechner/pi-coding-agent pi-acp`. Probe: `initialize` (protocol 1, `auth.terminal: true`), then `session/new` with one HTTP MCP server and an
`Authorization` header.

| | OpenCode 1.19.6 | pi 0.73.1 + pi-acp 0.0.35 |
|---|---|---|
| `initialize` | answered at once; `loadSession`; `mcpCapabilities` http and sse true; `sessionCapabilities` close, fork, list, resume; `promptCapabilities` image and embeddedContext | answered at once; `loadSession`; `mcpCapabilities` **http false, sse false**; `sessionCapabilities` list, delete; image prompts |
| auth methods | `opencode-login` ("Run `opencode auth login` in the terminal") | `pi_terminal_login` (type `terminal`, `pi-acp --terminal-login`) |
| `session/new` with no sign-in | no answer within 15 s (not yet explained: waiting on a model list, or on the unreachable MCP address; to be measured with a reachable one) | error -32000 "Authentication required: Configure an API key or log in with an OAuth provider." with the auth methods in `data` |

**Not yet measured (the rest of P47-01):** the tools each harness lists under each grant, permission requests and option ids, cancel, resume, token in logs, a run through our LLM
gateway, FreeHand (needs `uv` or `pip`, not on the devbox). Until then no run starts on any of them (`OPENCODE_REFUSAL` stays).


## OpenCode 1.19.6 through our model gateway (2026-12-07, P47-03)

Same scratch folder and HOME, a custom provider (`@ai-sdk/openai-compatible`, base URL and key from the environment) pointing at the platform's own LiteLLM, model `free`. Raw lines are
the fixtures `tools/agent-bridge/test/fixtures/acp/opencode-*.jsonl` (the key and the run token are redacted); the probes are `tools/agent-bridge/spike/scenarios/opencode-*.mjs`.

| Question | Answer |
|---|---|
| `session/new` with the run's HTTP MCP server and the `Authorization` header | answered in about 1 s; the model called `manythreads_mt_note` and the stand-in server saw the call with the bearer token; no permission request |
| tools with no config | `bash, edit, glob, grep, manythreads_mt_note, read, skill, task, todowrite, webfetch, write` |
| tools with `permission` `deny` for `edit`, `bash`, `webfetch` | `glob, grep, manythreads_mt_note, read, skill, task, todowrite`: **a denied tool is not offered** |
| the generated config for files / shell+web / no grants | `edit, glob, grep, read, write` / `bash, webfetch` / none of them (only `manythreads_mt_note, skill, task, todowrite`) |
| a subagent (`task`) asked to run a shell command and read `/etc/hostname` under a deny config | "no Bash tool" and the read was refused by the `external_directory` rule: the denial is inherited |
| permission requests | none under an allow/deny config (OpenCode would send `session/request_permission`; the bridge never lets it get that far) |
| `session/resume` in a new process | the conversation survives ("PINEAPPLE-42"); `loadSession` and `resume` are both advertised |
| an unknown session id | `-32603` "Internal error: OpenCode service failure", `data.service: "session"` (for both `resume` and `load`): the bridge reads exactly that as a lost session |
| through a real bridge (`opencode-bridge.mts`) | a run with the `files` grant: the platform tool ran, `echo hi` was reported unavailable; two runs of one thread kept their session ("KIWI-7") |
| environment switches used | `OPENCODE_CONFIG_CONTENT`, `OPENCODE_DISABLE_PROJECT_CONFIG`, `OPENCODE_DISABLE_CLAUDE_CODE`, `OPENCODE_DISABLE_EXTERNAL_SKILLS`, `OPENCODE_DISABLE_AUTOUPDATE` |
| cost | about 2,200 input tokens per short run on the gateway's `free` model |

Not yet measured for OpenCode: `session/cancel` during a tool call (the bridge ends the process group after any cancel, as for every ACP agent), and the permission option ids (never reached).
OpenCode downloads its provider package (`@ai-sdk/openai-compatible`) from npm the first time a provider is used, so a pod needs the npm destination (P47-10) or that package in its tools volume (P47-09).


## pi 1.8.0 with pi-acp 0.0.35 (2026-12-07, P47-05) — corrects the first table

- **The package moved and the first measurement is out of date.** pi is now `@earendil-works/pi-coding-agent` (1.8.0, MIT); `@mariozechner/pi-coding-agent` 0.73.1 is the old name. pi-acp 0.0.35
  sends `get_available_thinking_levels`, which 0.73.1 does not know (pi answers without an id and pi-acp waits for ever: `session/new` hangs). Use pi 1.8.0 or newer with pi-acp 0.0.35.
- **pi has MCP of its own (1.8.0)**: streamable HTTP with `headers` (`${ENV}` interpolation), reading `mcp.json` or a server an extension registers with `pi.registerMcpServer`. The support is an
  extension: `--no-extensions` switches it off, `--offline` did not stop it. pi-acp still advertises `mcpCapabilities.http: false` and ignores a session's `mcpServers`, so the bridge gives pi the
  run's server through a small extension of its own (`tools/agent-bridge/bin/pi-manythreads-mcp.ts`: address and token from the environment, `exposure: "direct"` so the tools reach the model by name,
  `mcp__manythreads__<tool>`). The stand-in server saw `initialize`, `tools/list`, `tools/call` all with the bearer header.
- **Tools by grant:** `pi --tools <list>` is an allowlist across built-in, extension and MCP tools (`mcp__manythreads__*` is accepted as a glob): with `read,grep,find,ls` the model listed exactly those four and no shell; with `bash`
  added it ran `echo hi`. pi has no web tool and no subagent. The bridge sets the list per run (`MT_PI_TOOLS`) and pi-acp starts `PI_ACP_PI_COMMAND`, which is `bin/pi-for-bridge.sh` (skills, prompt templates and AGENTS.md
  or CLAUDE.md off).
- **No sandbox and no folder limit** (design): `read` and `bash` reach anywhere the user can. So the bridge starts pi only when the profile says the machine is the boundary (`boundary: true`; an agent pod sets it);
  otherwise the run fails with that sentence.
- **Model:** a custom provider in `models.json` (`baseUrl`, `api: openai-completions`, `apiKey: "$GATEWAY_KEY"`, `compat.supportsDeveloperRole: false`) and `defaultProvider`/`defaultModel` in `settings.json`; the key is read from the
  environment (in 1.8.0 a bare name is taken literally, `$NAME` is interpolated).
- **Session:** pi-acp keeps its sessions in the agent folder (`PI_CODING_AGENT_DIR`) and resumes with `session/load`; through a real bridge two runs of one thread kept the conversation ("KIWI-7"). No usage figures
  come back.
- Through a real bridge (`tools/agent-bridge/spike/scenarios/pi-bridge.mts`): without `boundary` the run is refused in words; with it the platform tool ran and `echo hi` was reported unavailable.


## FreeHand 0.1.3 (microsoft/FreeHand, 2026-12-08, P47-06)

- **Install:** from the repository's guide: `uv tool install --python 3.12 freehand-ai` (PyPI) or `uv tool install --python 3.12 git+https://github.com/microsoft/FreeHand`. **`freehand acp` is only in the git main, not in the 0.1.3 release on PyPI**
  (the PyPI build has no `acp` command and starts the terminal screen instead), so the bridge's pin is the git commit `67dfee3a8c7e3b4bb0359d8b9a77fc909db0c3e9` until a release has it. uv is downloaded as one binary; no system package is needed.
- **ACP:** `initialize` says `loadSession: true`, `promptCapabilities.image/embeddedContext`, `mcpCapabilities.http: true`, `sse: false`. `session/new` takes the run's MCP server with its `Authorization` header (HTTP). It never asks for a permission.
- **One tool, a shell.** FreeHand has no tool list to narrow: its one model-facing tool is `bash`, which runs with the user's full rights, with no sandbox and no question before a command. MCP servers are not tools: the model reaches them
  by running `freehand mcp tools|call` in that shell (measured: the stand-in saw `initialize`, `tools/list`, `tools/call`, all with the bearer header). So no grant can hold it.
- **Rule:** the bridge runs FreeHand only where the profile says the machine is the boundary (`boundary: true`; an agent pod sets it), and only for a bot allowed `files`, `shell` and `web` (what a shell can do); a narrower bot is
  refused in words, proved through a real bridge. Model: `freehand --provider openai-chat --api-base <gateway>/v1 --model <id> --api-key-env <NAME> acp` (flags go before `acp`; or the same keys in `$FREEHAND_HOME/config.json`).
- **Resume:** `session/load` kept the conversation across two runs of one thread (KIWI-7). No usage figures.
