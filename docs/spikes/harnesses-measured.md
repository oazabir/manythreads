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
