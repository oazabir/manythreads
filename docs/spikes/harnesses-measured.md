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
