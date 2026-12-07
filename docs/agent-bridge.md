# Agent bridge

The agent bridge is a small program you run on your own machine (a laptop, a build server, a workstation). It lets a manythreads bot do its
work with the **Claude Code** command-line tool (`claude`), the **Codex** command-line tool (`codex`) or **Hermes over ACP** (`hermes acp`) or **OpenCode** (`opencode acp`) instead of a
Hermes gateway, the agent runtime the platform ships. The bridge can drive each through its own command line or through the Agent Client Protocol (ACP, below);
ACP is what lets a person watch the run as a card in the thread. The bridge speaks the same run protocol as a Hermes gateway (start a run, follow its events, stop it), so the manythreads
server needs no extra protocol: a workspace admin adds the bridge under Runners (as a Hermes gateway runner that says what runs the bot) and a bot is placed on it.

You need: Node 22, the command-line tool you want to use installed and already signed in on that machine, and the code of this repository
(`tools/agent-bridge`). The bridge starts one process of the tool for each run, in a working folder you choose, and nothing else.

## Install and run

```
pnpm install
export AGENT_BRIDGE_API_KEY="$(openssl rand -hex 24)"      # or put the key in ~/.manythreads-bridge/api-key and chmod 600 it
pnpm exec tsx tools/agent-bridge/src/main.ts --config ~/bridge.json --listen 127.0.0.1:8650
```

Options: `--config <file>` (required), `--listen <host:port>` (default `127.0.0.1:8650`), `--state-dir <dir>` (default `~/.manythreads-bridge`,
holds `sessions.json` and the optional `api-key` file), `--key-file <file>`.

The key comes from `AGENT_BRIDGE_API_KEY` or from a file that only you can read (mode 0600; the bridge refuses a file others can read). Without a
key it does not start. Every request, including `GET /health`, must carry `Authorization: Bearer <key>`; keys are compared in constant time.

## The config file

```json
{
  "profiles": {
    "default": { "agent": "claude-code", "workdir": "/home/me/work/manythreads", "model": "sonnet" },
    "reviewer": {
      "agent": "claude-code",
      "workdir": "/home/me/work/review",
      "modelAliases": { "smart": "opus" },
      "extraAllowedTools": ["Bash(git status)", "Bash(git diff *)"]
    },
    "scripts": { "agent": "codex", "workdir": "/home/me/work/scripts", "model": "gpt-5" }
  },
  "maxConcurrentRuns": 4,
  "killGraceSeconds": 5,
  "budgetGraceSeconds": 10,
  "defaultBudgetSeconds": 600,
  "keepFinishedSeconds": 3600,
  "bin": { "claude": "claude", "codex": "codex" },
  "mcpTokenInFile": false
}
```

A **profile** is the name that appears in the bridge's URL (`/p/<profile>/v1`). A bot placed on a connection without a profile name, or with a name
that is not listed, uses `default`. Per profile: `agent` (`claude-code`, `codex`, `hermes-acp` or `opencode`), `workdir` (created when missing; the tool runs there),
`model` (passed to the tool), `modelAliases` (the alias a bot's definition names, mapped to the tool's own model name; aliases not listed are ignored), `effort` (`low`, `medium`, `high`, `xhigh` or `max`: the reasoning effort of every run, winning over the bot's own `model.effort`; P35-11),
`extraAllowedTools` (Claude Code only: extra tools pre-approved for every run of the profile). `instructions` (a note about this machine, appended after the bot's BOT.md under "Where you run" in every run: where the
repositories are, what is installed, what the bot must leave alone — the bot's definition says who it is, this says where it runs).

Two more per-profile keys control the tool's environment (see Security): `env` (`{"NAME": "value"}`, set in the tool's environment for every run of the
profile, for example `KUBECONFIG` for a bot that deploys) and `passEnv` (a list of names of the bridge's own variables to hand on as they are). The names
`AGENT_BRIDGE_API_KEY` and `MANYTHREADS_RUN_TOKEN` are refused in both.

Other keys: `maxConcurrentRuns` (over it, a start gets 429 with `Retry-After`; the server waits and tries again), `killGraceSeconds` (between
SIGTERM and SIGKILL), `budgetGraceSeconds` and `defaultBudgetSeconds` (a run is killed at its budget plus the grace and ends as failed with "budget
exceeded"), `keepFinishedSeconds` (how long a finished run stays readable, default one hour), `bin` (where the tools are), `mcpTokenInFile` (see
Security).

### Agents driven through ACP (Phase 25)

A profile can run its agent through the Agent Client Protocol instead of the tool's own command line: `"driver": "acp"` (the default is `cli` for `claude-code`
and `codex`; `hermes-acp` and `opencode` are only driven this way). One adapter process runs per run, in the profile's folder, and ends with the run. The
adapter is the operator's to install and pin; the bridge does not fetch it. `acp` names it: `{"command": "claude-agent-acp", "args": []}`. The defaults are
`claude-agent-acp`, `codex-acp`, `hermes acp` and `opencode acp`. With `bin.claude` or `bin.codex` set to a path, the adapter runs that same tool (one version, one
sign-in). Two more keys: `cancelGraceSeconds` (default 10: how long an adapter has to end after a stop before its process group is ended) and
`approvalWaitSeconds` (default 2100: how long a run waits for a person to answer a permission request before it is refused; the run's time budget is held
meanwhile).

What the adapter does is shown live: the stream carries `tool.started`/`step.update`/`tool.completed` (each with a `step_id`, a kind, a short title and the paths
inside the project; a diff is counts of lines only), `agent.update` for helpers, `plan.update`, `thinking`, and `run.completed` with `stop_reason` and `cost`.
What an adapter leaks (the command, the arguments, the output, the text of a file) is never read. A permission request is an `approval.request` frame
(`request_id`, `command` (the step's title), `choices`: `once` and `deny`); `POST /runs/<id>/approval {choice, request_id?}` answers it (`session` is one Yes, never
a standing rule; 404 when nothing waits), and `POST /runs/<id>/steer {input}` puts a note to the agent while it works (409 when the adapter cannot take one).

### Signing the agent in and out (P25-09)

An agent driven through ACP can be signed in from the Runners page, so nobody has to log in on the machine by hand. The bridge asks the adapter which ways it
offers and says, in plain fields, what the person must do. These routes need the bridge key like every other; they are also under `/p/<profile>/`.

- `GET /v1/auth/status` answers `{ profile, home, state, kind, can_logout, methods: [{id, name, description, how}], attempt, note }`. `profile` is the profile the answer is about and `home` is
  `dedicated` (the profile has its own sign-in folder: `authHome`, or its own `CLAUDE_CONFIG_DIR` / `CODEX_HOME` in `env`) or `shared` (the tool's folder of this user on the machine, which every
  profile and every terminal session of that user also uses); it is null for an agent with no sign-in of its own. `state` is `signed_in`, `signed_out`, `unknown`
  or `not_needed`. While a sign-in is under way and the answer is not known yet (for example after the bridge restarted), the state is `unknown` with a note that says so. It carries no account e-mail and no organization: the adapter reports them and the bridge drops them. The answer is kept for 15 seconds.
- `POST /v1/auth/login {methodId}` starts a sign-in and answers the attempt `{id, methodId, how, state, action, message}` (`how` is `device_code`, `paste_code` or `api_key`). `action` is `enter_code {url, code}` (Codex device
  code: open the page and type the code), `paste_code {url}` (Claude: open the page, sign in, paste the code it shows), `open_url {url}` or `give_key` (an API key). A
  second login while one is under way is `409`. An unknown method is `400`.
- `POST /v1/auth/login/answer {attemptId, code | apiKey}` gives the code or the key. It goes to the agent and nowhere else: not to a log, not to a frame, and the
  answer does not echo it. At most five answers per attempt: a wrong Codex key goes back to asking for another one (with a sentence), and the fifth ends the attempt. A wrong Claude
  code ends the attempt at once (the program takes one try). A code or key that is not accepted within 60 seconds ends it as failed (`checking` timeout).
- `POST /v1/auth/login/cancel {attemptId?}` ends the attempt.
- `POST /v1/auth/logout` signs the agent out. An adapter with no logout answers `409` with a plain sentence (Hermes has none; a Claude adapter that does not offer it falls
  back to the login program's own `auth logout`).

**Claude** has only a terminal login: the bridge runs the adapter's `--cli auth login --claudeai` under a pseudo-terminal made by `script` (util-linux or BSD, on every common
server image; no native module is added), reads the page address from what it prints and types the pasted code into it. **Codex** starts `authenticate` with the device
code method: the adapter asks to open a page, the code is in its message, and the sign-in ends when the person has finished there. An API key is offered on the host
only; in a pod (`MANYTHREADS_BRIDGE_IN_POD=1`) it is hidden, because the pod's own sign-in file is the way. The sign-in always uses the profile's own configuration
folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`), so a test never touches the machine's real one.

**One sign-in folder per profile (recommended).** Without `authHome`, a profile uses the tool's folder of the service user (`~/.claude`, `~/.codex`). Signing in or out from the Runners
page then changes that one account for every profile that uses the same folder, and for anyone who uses the tool in a terminal on that machine. Give each profile its own folder:

```json
"office": { "agent": "claude-code", "workdir": "/srv/work/office", "authHome": "/var/lib/manythreads-bridge/auth/office" }
```

`authHome` is an absolute path (claude-code and codex only; the bridge creates it with mode 0700). It sets `CLAUDE_CONFIG_DIR` or `CODEX_HOME` for the agent's runs and for the sign-in, and
an `env` entry of the same name still wins. Sign-in state, attempts and the 15-second cache are kept per tool and per folder, so two profiles with their own folders sign in and out
independently, and two profiles that share a folder share one sign-in (a second login while one runs is `409`). The Runners page says which of the two a runner has, and names the
machine in the confirm for a sign-out ("signs out every user of that tool on that machine") and for a new sign-in over an account that is in place ("replaces the account").

**Failure texts never reach the page.** What the program or adapter prints or throws when a sign-in fails can hold the code, an e-mail or a token. The bridge reads it only to choose one of a
fixed list of sentences (refused, expired, network, the program did not start, the address was unusable, the check timed out, and so on). The page address must be `https://` and at most
2000 characters; it is taken from the program's output only after something ends it (a space, a quote or a line end), so a half-printed address is never shown, and an address that is too
long or too short is a failed attempt with its own sentence.

**Time limits.** The adapter steps (start, key check, sign-out) wait 20 seconds each, so one request answers within 60 seconds at the most (a sign-out may start the adapter, ask it, then
fall back to the program); a Codex device code lives 15 minutes, a Claude paste 10 minutes. The server's waits for the bridge are longer than that (70 seconds for a status or a start).

**The pseudo-terminal.** `script -q -e -f -c` on Linux (`-e` so the program's own exit code comes back: without it a wrong code or a failed sign-out looks like success), `script -q /dev/null` on
macOS. The program runs in the same session as its own shell, so a cancel ends the whole process group, not only `script`. The pasted line is the text, a 100 ms pause and a carriage return
(measured against the real login, docs/spikes/acp-measured.md).

### Set up an ACP runner on the host, step by step (P25-15)

This is the order that was used on the devbox. Do one agent at a time and look at the Runners page after each. Everything runs as the unprivileged service user that
owns the agent's sign-in (see "Security notes"); none of it needs root except the unit file.

**Versions this was measured with** (`docs/spikes/acp-measured.md`; a change of any version means recording the fixtures again):

| Part | Version | Where it comes from |
| --- | --- | --- |
| Node | 22 or later | the adapters need it (`engines.node >= 22`) |
| `@agentclientprotocol/claude-agent-acp` | **0.107.0** | npm, installed by you, exact version |
| `@agentclientprotocol/codex-acp` | **2.6.0** | npm, installed by you, exact version |
| `@agentclientprotocol/sdk` | 2.7.0 | already a dependency of the bridge (`tools/agent-bridge/package.json`) |
| `claude` (Claude Code) | 2.1.323 | already on the host, signed in |
| `codex` (Codex) | 0.166.0 | already on the host, signed in with ChatGPT |
| `hermes` | 0.21.5 | already on the host |
| `opencode` (`opencode-ai`) | **1.19.6** | npm, installed by you, exact version; measured 2026-12-07 (step 7) |

**1. Install the two adapters, once, in a folder of their own** (not in the repository, and never with a range such as `^0.107`):

```bash
sudo install -d -o bridge -g bridge /opt/manythreads-acp
cd /opt/manythreads-acp
npm init -y >/dev/null
npm install --save-exact @agentclientprotocol/claude-agent-acp@0.107.0 @agentclientprotocol/codex-acp@2.6.0
ls node_modules/.bin/claude-agent-acp node_modules/.bin/codex-acp     # both must exist
```

The bridge never fetches an adapter. To change a version, install the new one here, run the bridge's tests, and record the fixtures again
(`tools/agent-bridge/spike`, `docs/spikes/acp-measured.md`).

**2. Check the programs the adapters sit on.** The bridge points an adapter at the host's own tool when `bin.claude` or `bin.codex` is a path, so there is one version
and one sign-in per tool:

```bash
command -v claude codex hermes       # note the three paths
claude --version; codex --version; hermes --version
```

**3. Write the config.** One profile per bot name (the runner's rule `{bot}`), or one profile per agent. Each profile has its own folder, its own `authHome`
(Claude and Codex) and `"driver": "acp"`:

```json
{
  "profiles": {
    "claude": {
      "agent": "claude-code", "driver": "acp",
      "workdir": "/srv/work/claude",
      "authHome": "/var/lib/manythreads-bridge/auth/claude",
      "acp": { "command": "/opt/manythreads-acp/node_modules/.bin/claude-agent-acp" }
    },
    "codex": {
      "agent": "codex", "driver": "acp",
      "workdir": "/srv/work/codex",
      "authHome": "/var/lib/manythreads-bridge/auth/codex",
      "acp": { "command": "/opt/manythreads-acp/node_modules/.bin/codex-acp" }
    },
    "hermes": {
      "agent": "hermes-acp",
      "workdir": "/srv/work/hermes",
      "env": { "HERMES_HOME": "/home/bridge/.hermes" },
      "acp": { "command": "/home/bridge/.local/bin/hermes", "args": ["acp"], "gives": ["files", "shell", "web"] }
    }
  },
  "bin": { "claude": "/home/bridge/.local/bin/claude", "codex": "/home/bridge/.local/bin/codex" },
  "maxConcurrentRuns": 4
}
```

- `hermes-acp` has no `driver` line: it is only driven through ACP. `acp.gives` lists what that Hermes can do (`files`, `shell`, `web`, `browser`, `vision`; the default is all five).
  Hermes cannot be held to less per run, so a run is **refused in plain words** unless the bot is allowed everything its profile gives: narrow `gives` to what the Hermes home
  really offers, or give the bot those tools.
- A new `HERMES_HOME` takes about a minute to start the first time (Hermes installs its Python parts, 1.6 GB), and a Hermes home cannot be copied to another path. Use the
  one the host's Hermes already works in, and make sure its model setting is the one you want (Hermes has no per-run model).
- An enrolled server's Codex template is written with `"model": "gpt-6.2-sol", "effort": "low"` (owner 2026-11-20, P35-11); the installer's `--codex-model` and `--codex-effort` change it (an empty value leaves it out). The model is pinned: a sign-in whose plan does not list `gpt-6.2-sol` fails every Codex run at session start ("The agent did not take the model …"), so for such a sign-in run `--update --codex-model ''` (pods: `MANYTHREADS_CLAUDE_PODS_CODEX_MODEL=''`).
- Leave out `model` and `modelAliases` to use each agent's own default, or set them (`"model": "sonnet"`; a model the adapter does not know fails the run with a plain sentence).

**4. Make the key and the unit.** The key is at least 24 random bytes in hex, in a file only the service user can read (`chmod 600`), and the same key goes into the Runners form.
Use the unit under "Run it as a service" below, with `--listen 10.42.0.1:8650` for a cluster on the same machine, and make sure the unit's `PATH` holds the folders of `claude`,
`codex` and `hermes`. `ReadWritePaths` must list every `workdir`, every `authHome` and the Hermes home.

**5. Start it and look.**

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now manythreads-bridge
journalctl -u manythreads-bridge -n 20 --no-pager
curl -s -H "Authorization: Bearer $(sudo cat /etc/manythreads-bridge/api-key)" http://10.42.0.1:8650/health
```

`/health` must answer `{"status":"ok"}`. A config error is printed once and the unit stops.

**6. Add one runner per agent, then sign in.** As a workspace admin: Settings > Workspace > Runners > Add a runner > Hermes gateway, with the address, the key, the profile rule
(the profile's name, for example `claude`, or `{bot}`), and **What runs the bot**:

| Agent | Choose |
| --- | --- |
| Claude Code | Claude Code on the bridge |
| Codex | Codex on the bridge |
| Hermes | Hermes over ACP on the bridge |

Press **Test** (it asks `/health`). Then open the runner's **Sign-in** button:

- **Claude Code**: press the Claude method; open the page it shows, sign in with the account meant for the bridge, copy the code the page gives, paste it into the dialog. It takes one
  try: a wrong code ends the attempt and you start again. Use a login made for the bridge, not the one you work in (two copies of one login can sign each other out).
- **Codex**: press the device-code method; open the page, type the code shown, and wait: the dialog says when it is done. Sign in with ChatGPT; an API key is offered on the host only.
- **Hermes**: nothing to sign in; the model key is in its home. The dialog says so.

With an `authHome` per profile, signing in or out changes only that profile. Without it the tool's folder of the service user is shared by every profile and every terminal session
of that user, and the confirm names the machine.

**7. OpenCode (P47-03, measured 2026-12-07 on 1.19.6, `docs/spikes/harnesses-measured.md`).** A profile `{"agent": "opencode"}` runs `opencode acp`, one process per run. Its tools are held to the bot's
grants by the config the bridge puts in `OPENCODE_CONFIG_CONTENT` (the highest layer OpenCode reads): every gated tool (`read`, `edit`, `glob`, `grep`, `list` for files; `bash` for shell; `webfetch`,
`websearch`, `codesearch` for web) is `allow` when the bot holds that grant and `deny` otherwise, and a denied tool is **not offered to the model at all** (checked against the real program, by the tools it
lists under each grant, and in a subagent started with `task`, which inherits the denial). Nothing outside the work folder unless the run has full access; no question is ever asked. The project's own
config, Claude Code's files, other tools' skills and the self-update are switched off for the run. The model is the profile's `model` (`provider/model`, from the machine's own OpenCode config, where
the provider and its key live); the platform's tools come over HTTP MCP with the bearer header; a thread's session is resumed in a new process with `session/resume`. OpenCode's own sign-in
(`opencode auth login`) is done on the machine; the Sign-in button still answers that sign-in has not been checked here.

**7b. pi (P47-05, measured 2026-12-07 on pi 1.8.0 and pi-acp 0.0.35).** Install `@earendil-works/pi-coding-agent` (1.8.0 or newer; pi-acp 0.0.35 hangs on 0.73) and `pi-acp`, exact versions, and give the model a provider in
pi's own `models.json`/`settings.json` (see `docs/spikes/harnesses-measured.md`). A profile `{"agent": "pi", "boundary": true, "acp": {"command": "pi-acp"}}` runs `pi-acp`, which starts `bin/pi-for-bridge.sh`:
the bot's grants become pi's `--tools` allowlist (files: `read, edit, write, grep, find, ls`; shell: `bash`; pi has no web tool) and the run's platform tools come through the extension `bin/pi-manythreads-mcp.ts`
(address and token from the environment, written to no file). **pi has no sandbox**: it runs only where the machine is the boundary. `boundary` is `true` for an agent pod; on your own machine it means you accept that a pi
bot can read and run anything the bridge's user can, and without it every pi run is refused in words. Your own pi extensions in its folder still load (pi's MCP support is itself an extension, so they cannot be switched off).

**On an enrolled server (P47-02, P47-03).** `opencode` is a server agent like `hermes`: a template `server.agents.opencode` (`acp`, `env`, `passEnv`, `model`; no `authHome`, no `fullAccess`, no `hermesHome`) makes the profile `opencode--<team>--<bot>`, the hello lists `{agent: "opencode", version}` (what `opencode --version` prints; null when it does not answer), and the site makes the runner `<server>-opencode`. OpenCode has no platform sign-in (its login and provider keys stay on the machine), so the runner is `ready` as soon as the server is connected and its row has no Sign-in button. The installer finds `opencode` next to Hermes and never installs it (below). The run's grants reach it through `OPENCODE_CONFIG_CONTENT`, which the helper's environment allowlist passes for a team's run (without it a team's OpenCode run would start without the bot's limits). **Not done yet:** on a server with team users the run is the team user, whose home has no OpenCode login and receives no provider key from the template (the helper's allowlist drops it), so until a login or a key is put in the team's home (OpenCode's usual place under that home, `<root>/work/<team>/.local/share/opencode/auth.json`; not tried here) the model call fails; the platform's model gateway for OpenCode is P47-04's work.

**8. Place a bot and read the card.** In the bot's definition set `placement.runs_on` to the runner's short name, mention the bot in a thread, and watch the run card
([Watching a bot work](guide/watching-a-bot-work.md)). One run with a file edit and one with a question to a person (a command the grants do not cover) prove the live steps and the Yes
or No card.

**9. Stop and sign-out checks.** Press **Stop** on a long run: the card says "Stopping…", then "Stopped by <you> after <time>", and `ps` shows no adapter process of that run afterwards.
Sign-out is on the same dialog and asks before it signs out.

**If it does not work.** A run that fails at once usually means a program is missing: the adapter path in `acp.command`, or `claude`, `codex` or `hermes` not on the unit's `PATH`. Run the same command by hand as the service user.
`journalctl -u manythreads-bridge` shows one line per run (id, profile, status, seconds, event count) and never a prompt or a token.

To go back, set `"driver": "cli"` on a Claude Code or Codex profile (the stream-json drivers stay until P25-17), restart the unit, and press **Test** again.

## Add it in manythreads

1. A workspace admin adds it, not a team lead: Settings > Workspace > Runners > Add a runner > **Hermes gateway** (the runner catalog, `docs/plugins/bot-runners.md`). The Claude Code and Codex cards on that page are for pods inside the cluster; a bridge on your own machine is a Hermes gateway runner with a different answer to **What runs the bot**:
   - **Address**: where the bridge answers, for example `http://10.42.0.1:8650` for a bridge on the machine that runs the cluster (see [Run it on the machine that runs the cluster](runbooks/runners-live.md#host-bridge)), or `https://bridge.example.com:8650`. The address passes the same outbound guard as any gateway: loopback and link-local addresses are refused.
   - **Key**: the bridge's API key. It is stored encrypted and never shown again.
   - **What runs the bot**: **Claude Code on the bridge**, **Codex on the bridge**, **Hermes over ACP on the bridge** or **OpenCode on the bridge** (stored as `agent` `claude-code`, `codex`, `hermes-acp` or `opencode`; the default **Hermes** is a Hermes gateway). Which program drives it, the command line or ACP, is the profile's `driver`, not a choice on the page. OpenCode is refused at run time until it is measured. This is what makes the server send each run the run's own token and the address of its tools; with **Hermes** chosen the bridge would answer as plain chat with no platform tools. It changes nothing about what a token can do.
   - **Profile name rule**: the profile name in the bridge's config file. Include `{bot}` for the bot's short name; for example, `claude-{bot}` makes the bot `coder` use `claude-coder`. Each generated name must match a profile in the config file.
   - Then choose the teams that may use it, and press **Test**. For a bridge, Test asks `GET /health` with the key (it needs no `default` profile); the answer is one of three fixed sentences.
2. In the bot's `BOT.md`, set `placement.runs_on` to the runner's short name (for example `host-claude`). The old way, a team lead's connection with `placement.gateway.connection`, still runs for a connection made before runners existed; nobody can make a new one.

The server then sends each run to the bridge. Several bots can share one bridge; use profiles to give them separate working folders.

## What the bot can do

The tools come from `capabilities.runtime` in `BOT.md`.

| Grant | Claude Code tools made available and pre-approved | Codex sandbox |
| --- | --- | --- |
| none | none (`--tools ""`) | `read-only` |
| `files` | Read, Edit, Write, Glob, Grep, NotebookEdit | `workspace-write` |
| `shell` | Bash | `workspace-write` |
| `web` (or `web-search`) | WebFetch, WebSearch | no change (web search is not switched on) |
| `browser`, `vision` | nothing extra | no change |

Whatever the grants, the bot can call the platform's own tools (post a message, read a thread, write to memory) through MCP: the run's address
and a token that opens only that run travel in the request, and the bridge hands them to the tool as an MCP server named `manythreads`. Claude
Code gets it through a per-run config file (`--mcp-config`, with `--strict-mcp-config` so no other MCP server is loaded); Codex through `-c
mcp_servers.manythreads.*` settings. The platform checks every call against the bot's permissions, as for any bot.

`BOT.md` (its body) arrives as `instructions` and is **appended** to the tool's system prompt (Claude Code: `--append-system-prompt-file`; Codex:
`developer_instructions`). Claude Code records the system prompt when a conversation starts and reuses the record when it resumes, so a changed
`BOT.md` applies to new threads, not to threads already running.

Sessions: the server's `session_id` (one per bot and thread) maps to one conversation of the tool, so the bot remembers the thread. For Claude Code the
bridge derives a stable UUID from the profile and session id, starts with `--session-id` and later runs use `--resume` (if the tool has lost the
session, the bridge starts it again once). For Codex the bridge keeps the thread id the tool reports and uses `codex exec resume <id>`. Runs of the
same session wait for each other. The record is `sessions.json` in the state dir.

`maxTurns` from the definition: Claude Code 2.1.310 has no `--max-turns` flag, so the bridge counts the model's turns itself and stops the run
("turn limit exceeded"). Codex: not enforced.

## Security notes

- **No permission bypass, unless the run has full access.** Without full access the bridge never passes `--dangerously-skip-permissions` or a bypass permission mode; a tool
  that is not pre-approved is refused (stream-json) or asked about (ACP: an approval card), because nobody else is there to answer. **Full access (P35-01, on by default; an admin
  switches it off per runner)** needs both keys: the profile's `fullAccess` (`true` in a pod, written by the controller; `"allowed"` on an enrolled server, written by the installer
  unless `--no-full-access`) and a run that does not say `manythreads.fullAccess: false` (`"allowed"` needs it to say `true`), and the bot must have a files or shell grant. Then
  Claude Code runs in `bypassPermissions` with `allowDangerouslySkipPermissions: true` and **without `--restricted`** (the CLI refuses a bypass with it; file tools may then leave
  the work folder and the agent may write its own settings and git config), and Codex in `agent-full-access` (stream-json: `--dangerously-bypass-approvals-and-sandbox`).
  `settingSources: []`, `--strict-mcp-config` and the `--tools` list stay. The boundary is the pod or the team's Unix user. Claude Code refuses a bypass as root unless
  `IS_SANDBOX` is set; the bridge never sets it (a profile may not set or pass it either), so a root adapter that leaves the mode out fails the run with a plain sentence. A server
  without team users never gets full access: the run goes on without it and the thread says why.
- **Run tokens stay out of argv and logs.** The prompt goes to the tool's standard input. The run token is given only in the tool's environment
  (`MANYTHREADS_RUN_TOKEN`). Claude Code's MCP file (mode 0600, in a private per-run folder deleted afterwards) holds `Bearer ${MANYTHREADS_RUN_TOKEN}`
  and Claude Code fills it in from the environment. If your Claude Code version does not expand that, set `"mcpTokenInFile": true`: the token is then
  written into the 0600 file instead (still never in argv). The bridge's own API key is removed from the tool's environment. The bridge logs one
  line per run (id, profile, status, seconds, event count), with no prompt, output or token.
- **The tool gets a short list of variables, not the bridge's whole environment.** Passed on: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`, `LC_*`, `TERM`,
  `TMPDIR`, `TZ`, `XDG_*`, `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE`, and the tool's own sign-in settings (Claude Code: `CLAUDE_CONFIG_DIR`,
  `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_API_KEY` when set; Codex: `CODEX_HOME`, `OPENAI_API_KEY`). Anything else (a `GITHUB_TOKEN`, cloud keys) stays behind
  unless the profile lists it in `passEnv` or sets it in `env`. Give a profile only what its bots need.
- **The final answer is scrubbed.** The run token, and anything shaped like a bearer token, is replaced by `[hidden]` in the final output as well as in the
  streamed text.
- **Nothing outlives a run.** When a run ends, normally or not, the bridge sends SIGKILL to the run's whole process group. A bot cannot leave a server or a
  watcher running on the bridge machine; to keep something running it must deploy it (to the platform), not start it on the bridge host.
- **Codex's `read-only` sandbox does not confine reads, and Claude's `shell` grant is a full shell.** A Codex run can read any file the bridge's user can read;
  a Claude Code run with the `shell` grant runs commands as the bridge's user with no further limit. So run the bridge as a dedicated, unprivileged user whose
  home holds only the tool's sign-in (and the working folders), and never as root in production.
- **Requests are bounded.** Request headers must arrive within 10 seconds and an ordinary request body within 30 (408 otherwise); event streams stay open. More
  than 30 failed sign-ins a minute from one address are answered 429 until the minute passes. Codex gets BOT.md instructions longer than 4 KB on standard
  input, in front of the prompt, instead of in an argument.
- **Bind to a private address.** The default is `127.0.0.1`. To reach it from the platform, put it behind a private network or a reverse proxy
  with TLS; do not expose a plain-HTTP port to the internet. Anyone with the key can make the machine run the tool in your working folders.
- **Process groups.** Each run is its own process group; a stop (or the budget) sends SIGTERM to the group, then SIGKILL after the grace, so the
  tool's child processes go too.
- **Limits.** Request bodies over 1 MB are refused; event buffers are bounded per run; finished runs are dropped after an hour.
- **Subscription terms.** If the Claude Code or Codex tool on that machine is signed in with a personal subscription, check that subscription's
  terms before letting a team's bots use it; many personal plans do not allow shared or automated use. An API key or a business plan is the safer base.

## Run it as a service (example, not installed by anything here)

```
# /etc/systemd/system/manythreads-bridge.service
[Unit]
Description=manythreads agent bridge
After=network-online.target

[Service]
User=bridge
WorkingDirectory=/opt/manythreads
EnvironmentFile=/etc/manythreads-bridge.env     # AGENT_BRIDGE_API_KEY=..., mode 0600, owned by root
ExecStart=/usr/bin/pnpm exec tsx tools/agent-bridge/src/main.ts --config /etc/manythreads-bridge.json --listen 127.0.0.1:8650 --state-dir /var/lib/manythreads-bridge
Restart=on-failure
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/manythreads-bridge /home/bridge/work

[Install]
WantedBy=multi-user.target
```

The service user must have the tool signed in (its own home folder holds the sign-in) and write access to every profile's working folder.

## An enrolled server: one command, no open port (Phase 26)

Instead of running the bridge by hand, an admin can put it on any Linux machine (systemd, x64 or arm64, root through `sudo`) with one command, and the machine then
dials **out** to the site. It needs no open port and no address the site can reach. Plan: `docs/plans/agents-anywhere.md` section 5; guide: `docs/guide/add-a-server.md`.

**What the admin does.** Runners page, "Add a server": a display name and a short name (lower case, never changes). The page shows

```
curl -fsSL https://<site>/install/bridge.sh | sudo bash -s -- --enrol <code>
```

The code works once and for 15 minutes; the site keeps only its hash. `--enrol -` makes the script read the code from `/dev/tty`, and `--code-file <path>` reads it from the first line of a file, so it is in neither the shell
history nor `ps` (a code given as `--enrol <code>` still works and the script warns that `ps` shows it for the length of the run). The script checks that its site address is `https://` before it
looks at anything else on the machine (`--insecure-for-tests` is the only way round it); the key and the code travel to that address. The careful way (download, read, check the SHA-256 shown on the page, run) is on the page too; the hash comes from the same site, so it guards
against a broken download, not against a site that was taken over.

**What the script does** (`tools/agent-bridge/install/bridge.sh`, one function `main`, shellchecked): checks root, systemd, architecture, 3 GB free; uses the
host's Node 22 or later, otherwise a pinned Node with a pinned checksum under `/opt/manythreads-bridge/node`; downloads the bridge bundle `bridge-<version>.tgz` and
checks it against the SHA-256 in the manifest; runs `npm ci --omit=dev --ignore-scripts` from a lock file for the pinned agent programs (claude-agent-acp, codex-acp,
`codex`, Playwright; `claude` comes from the SDK's platform package); creates the user `manythreads-bridge` with its home under `/var/lib/manythreads-bridge`;
installs Chromium with its libraries; looks for Hermes and uses it only when the team users can run it (it never installs Hermes; below); writes the config, detects the
agents, calls `POST /api/bridge/enrol` once, keeps the answer's key in `/etc/manythreads-bridge/key` (mode 0600, passed to the service as a systemd credential),
writes `manythreads-bridge.service` (hardened) and waits up to 90 seconds for the site to say it is connected. Also: `--update` (same command, new bundle),
`--uninstall [--purge]`, `--no-full-access` (refuses the machine's half of the full-access rule for Claude Code and Codex, which is allowed by default from P35-01; remembered in
`/etc/manythreads-bridge/no-full-access` so a later `--update` keeps refusing, and a plain `--uninstall` keeps that file (only `--purge` removes it); an `--update` that turns a machine from not allowed to allowed prints one line saying so; the old `--allow-full-access` is accepted and ignored), `--hermes-bin <path>`, `--no-hermes`, `--opencode-bin <path>`, `--no-opencode`, `--no-claude`, `--no-codex`, `--no-browser`,
`--no-publisher`. It also installs the helper and the sudo rule of the per-team users (below). It also writes the two commands a bot runs, `mt-git` and `mt-publish` (small scripts that name this machine's Node, in `/opt/manythreads-bridge/current/tools`),
and a second hardened service, `manythreads-publisher.service` (below). It warns when `git` or `jq` is missing: the repository sync needs both. The bridge's unit has a `PATH`
that starts with the folder of the Node the installer chose, so a bot's shell finds `node` and `npm`. A container test runs the real script (Debian image, a stand-in site, `systemctl`
replaced by a recorder): `bash tools/agent-bridge/install/container-test/run.sh` (about two minutes; needs docker and a network that reaches nodejs.org and the npm registry).

**Hermes on a server is found, never installed (owner decision 2026-11-16: "Hermes installation should not be in the server install script").** The script has no Hermes download, no pinned
Hermes installer checksum and no `hermes-install` folder; the admin installs Hermes system-wide first (for example under `/opt/hermes`; `docs/guide/add-a-server.md` says what each agent needs).
The script looks, in this order, at `--hermes-bin <path>` (alone, when given), `hermes` on root's `PATH`, `/usr/local/bin`, `/usr/bin`, `/opt/*/bin`, the program an earlier run recorded in the
table, and, only to name them as unusable, `/root/.local/bin/hermes` and the sudo user's `~/.local/bin/hermes` (a test that the file exists; no home is read or listed). A program counts as **usable**
only when it is not under `/root`, `/home`, `/run/user` or `/tmp` (the bridge's unit has `ProtectHome=true` and a private `/tmp`, so the service and the helper it starts cannot see them) and when
`<program> --version` succeeds as the user `nobody` with the group `mt-agents`, in a throwaway folder that is its `HOME` and `HERMES_HOME` (removed afterwards): nobody's real home, root's and a
team's are never read or changed. The report line is `Hermes: found at <path> (<version>)`, `Hermes: not found ...` or `Hermes: found but not usable ...` plus, for the last, one warning sentence
that gives the fix ("install Hermes system-wide, for example under /opt/hermes, or pass --hermes-bin <path>"); the script then goes on without Hermes. A usable path is written to the root-owned
`team-agents.json` (`agents.hermes = {command, args: ["acp"]}`) and to the config, so the helper starts it per team with that team's own `HERMES_HOME` (`<root>/work/<team>/hermes/<bot>`, as below).
The site knows only found or not found: a Hermes that is not usable is not reported, so the server card shows no Hermes and the sentence is in the installer's output. `--update` looks again, so a
Hermes installed afterwards is added (its runner `<server>-hermes` appears when the bridge reconnects); an older install that had Hermes in `/var/lib/manythreads-bridge/hermes-install` keeps
that folder (delete it, and install Hermes system-wide). The container test installs a stub `hermes`, shows it found in `/usr/local/bin` and `/opt/*/bin` and by `--hermes-bin`, started as a team user
with that team's `HERMES_HOME`, a stub under `/root` or in a folder the team users cannot enter reported as not usable, and that no address of Hermes' download host is asked.

**OpenCode on a server is found, never installed (P47-03).** The same rule as Hermes, by `find_opencode` in the script (the usable check is the same function): `--opencode-bin <path>` alone when given, else `opencode` on root's `PATH`, `/usr/local/bin`, `/usr/bin`, `/opt/*/bin`, the program an earlier run recorded in the table, and `/root/.local/bin/opencode` or `/root/.opencode/bin/opencode` only to say they cannot be used; `--no-opencode` leaves it out. The report line is `OpenCode: found at <path> (<version>)`, `OpenCode: not found ...` or `OpenCode: found but not usable ...` with one sentence for the fix (`npm install -g opencode-ai@1.19.6`, the version measured, or `--opencode-bin <path>`). A usable path is written to `team-agents.json` (`agents.opencode = {command, args: ["acp"]}`) and to the config (`server.agents.opencode`); a machine with OpenCode and neither Claude Code nor Codex is set up with a placeholder profile, as one with only Hermes is. `--update` looks again, so an OpenCode installed afterwards is added (its runner `<server>-opencode` appears when the bridge reconnects).

**The publisher (P26-15).** A bot that may publish (its definition grants `tasks.pull_request`) runs `mt-publish check|publish <project> ...`, exactly as in a pod. On a server the command
talks to `manythreads-publisher.service`, which runs as its own user `manythreads-publisher` on the Unix socket `/run/manythreads-publisher/publisher.sock` (folder 0750, socket 0660, group
`manythreads-bridge`: only the bots' user can open it). The publisher is the pod's own `publisher.mjs` and `mt-publish.sh`, unchanged, in a mode where the push document is **asked of the
site per publish**: `GET /api/runs/self/push-credential?project=<name>` with the run's own token (`MANYTHREADS_RUN_TOKEN`). It checks who the run is (`GET /api/runs/self`: team, bot, whether
it may publish), finds the bot's clone at `<root>/work/<team>/<bot>/<project>`, writes the push document to a private temporary folder for that one call, runs the script and scrubs the
token from the answer. The push token is therefore never on the machine's disk and never in a bot's environment; the publisher's user cannot read the bridge's key, state, sign-ins or
Hermes homes (those folders are 0700 for the bridge's user). Without `--no-publisher` it is always installed; with it, no bot on the machine is told it may publish.

**One Unix user per team (P26-22).** Teams that share a server (and its one agent sign-in) must not read each other's repositories, deploy logins or tokens, so the bridge does not run a team's
programs as its own user. Every run of team `<slug>` is started as the Unix user `mt-team-<slug>` (a slug longer than 24 characters is cut and given an 8-character hash, because a user name has 32 characters at most).
How it works, in the order of what is trusted:
- **The helper** (`/opt/manythreads-bridge/helper/mt-team-helper`, a small wrapper around `helper/team-helper.mjs`; root's, mode 0755, in a folder only root can change; built from `src/team-helper.ts`) is the only
  thing that runs as root. It makes the user (`useradd --system --home-dir <root>/work/<team> --shell nologin`, member of the group `mt-agents`), and starts a fixed program as that user with `setpriv`.
  Which program is decided by `/etc/manythreads-bridge/team-agents.json`, a table root wrote at install (adapter paths for `claude`, `codex`, `hermes`, `opencode`, the repository sync script): the bridge names a *kind*, never a program.
- **The sudo rule** (`/etc/sudoers.d/manythreads-bridge`, written next to a new file and checked with `visudo -cf` before it is put in place; an installer that cannot make a valid rule stops and changes nothing in sudo)
  lets the user `manythreads-bridge` run exactly `mt-team-helper ensure-user *` and `mt-team-helper run *`, as root, with no password. A sudoers wildcard cannot check words, so the helper does: `ensure-user <slug>` or `run <slug> <kind>`
  (kind: `claude`, `codex`, `hermes`, `opencode`, `sync`, `clean-kube`, `clean-codex`, and for a team's own sign-in `claude-login`, `claude-logout`, `codex-key`, `codex-logout`, `clean-signin`, `signin-facts`) and nothing else, never a word like "all" after it; a slug is lower case, digits and single `-`; anything else is refused before a user is made.
- **What the bridge sends.** `sudo -n -- <helper> run <team> <kind>`; the first line of its standard input is one JSON header with the working folder, the run's environment, the files the run needs (the deployer's kubeconfig,
  Hermes' `config.yaml`) and the folders to remove when the run ends; the rest of standard input is the adapter's own protocol, so the ACP conversation is unchanged. Nothing secret is in an argument (`ps` shows none). The helper
  takes only the environment names on an allowlist (`PATH`, `LANG`, `MANYTHREADS_*`, the sign-in folders, `KUBECONFIG`, `HERMES_HOME`, OpenCode's config and switches (`OPENCODE_CONFIG_CONTENT`, `OPENCODE_DISABLE_*`), ...; the sync's own `REPO_SYNC_*` only for the sync), requires the working folder, the files, `KUBECONFIG` and `HERMES_HOME` to be inside the team's home
  and Claude's sign-in folder to be the machine's own (`CODEX_HOME` only for a Codex run, and only that team's own Codex home, below), and sets `HOME`, `USER`, `LOGNAME`, `SHELL` and `TMPDIR` itself. The bridge's key and its own variables never go. A file is written, and a folder removed, **as the team user** by fixed `sh` snippets (the header's text is never program text), so root never follows a link that a team could plant.
- **The team's home** `<root>/work/<team>` belongs to its user, mode 2750, group `manythreads-publisher` (so the publisher can read a clone to push it; no one else can enter). It holds the team's work folders, repositories of record, `kube/<bot>/<run>/config`
  (0600, removed after the run) and `hermes/<bot>`. Everything the agents create has umask 0007 (the repository sync 0027). `<root>/work` itself is root's, mode 0711: the bridge's user cannot make or swap a team's folder (an older install's
  `work` is moved to `work-before-teams` and is yours to delete; the sync clones again).
- **Claude's sign-in is shared.** One agent sign-in per server is the point (one subscription), so `<root>/auth/claude` belongs to the bridge's user, group `mt-agents`, setgid, 2770 (files 0660), and every team user is in that group. Claude renews its tokens in place there. The helper
  gives the group its bits back on every file below that folder (through open descriptors and `/proc/self/fd`, never through a path a team could redirect; not followed through links; files with several names are skipped) when a run starts, every 15 seconds, and when it ends, because a CLI that remakes a file with 0600 would
  lock the other teams out. Two limits, said plainly: a file made 0600 stays unreadable to the other teams for up to 15 seconds, and **Claude's sign-in folder also holds Claude's session transcripts, which every team on the server can read** (the same is true of a pod runner's one sign-in volume). Put teams that must not read each other's conversations on different servers.
- **Codex has one sign-in and a Codex home per team (P31-01).** A shared Codex folder cannot work: Codex `chmod`s files it did not make (EPERM for the next team, P26-19 proof 5), and it showed every team the others' Codex sessions. So:
  - the **main copy** `<root>/auth/codex` is the bridge user's alone (0700, files 0600, no group). It is where the Runners page signs Codex in and out. **On purpose** (review correction 9, decided, not an open item): the bridge's own sign-in adapter keeps this folder as its `CODEX_HOME`, because a login and a logout must write `auth.json` exactly there; Codex therefore also keeps that adapter's own small state beside it. No team can read any of it, and no team run uses it. The sign-in gate (below) reads it. `--update` makes `auth.json` a file of one name of the bridge user's: one with a second name or another owner is copied, as the bridge user, into a new 0600 file that takes its name (one the bridge user cannot read is only unlinked, and Codex must be signed in again);
  - each team's **Codex home** is `<root>/work/<team>/.codex` (the team user's, 0700; Codex's own default `$HOME/.codex`). The bridge sets `CODEX_HOME` to it for a team's Codex run; the helper refuses any other value, and `CODEX_HOME` on any other kind. It holds the team's `installation_id`, sessions and state, and, only while a Codex run lasts, the team's copy of `auth.json` (0600);
  - **copy in:** before a Codex run starts the helper reads the main copy **as the bridge user** and writes it into the team's Codex home **as the team user** (`setpriv`, fixed `sh` snippets): root itself opens neither file. A main copy that is not a ChatGPT sign-in (all three tokens, no API key, the same account in `tokens.account_id` and in the id token) is not copied, and Codex says it is not signed in;
  - **during the run, every 15 seconds, and once at its end** (after the program's group is killed): when the team's copy changed, it goes back to the main copy only if `acceptRenewed` (`src/codex-token.ts`, no side effect) says so: a ChatGPT sign-in, the same account, a `last_refresh` that is later than what was copied in and not more than five minutes in the future (a date of 9999 would otherwise win every later comparison and spread to every team; a main copy dated in the future is not "newer" and is repaired by the next real renewal), another refresh token, and the main copy still the one the run was given (else "two runs renewed the Codex sign-in at once" is logged and the main copy keeps the first). What is written is never the team's bytes: `rebuildRenewed` makes a new file from the four tokens and `last_refresh` of the team's copy and `login_owner_id` and `oauth_provenance` (`issuer`, `client_id`) of the main copy (the field set of a real Codex 0.166 sign-in file; key names read on the devbox, no value), so a team cannot add a key or point the next renewal at another sign-in server; the team's copy is given the same file. A refused copy goes nowhere; one plain line, never a token. When another team's run renewed the main copy meanwhile, the newer main copy is put into this team's copy, because Codex reads `auth.json` again before it renews (measured below). When the main copy is missing (a sign-out) or names another account (a new sign-in), the team's copy is removed and nothing is copied back; a main copy that could not be read (a timeout, a failed start) or is half written decides nothing, and the next look tries again. Every read is `[ -e ] || exit 3` (missing) and then `timeout 2 head -c 65537`, so a FIFO or a huge file planted in place of `auth.json` cannot hold the helper;
  - **the locks and markers** live in `<root>/auth/.locks` (root's, 0700), taken with `flock(1)` (held by a small process whose standard input is the helper's, so a dead helper never leaves one held). `codex-token.lock` is shared by every team and held only while the main copy is read, compared and written; the team's copy is read before it and written or removed after it, under `codex-team-<team>.lock`, which also covers the team's markers and the one-time removal of its old Codex home. So a slow or hostile team folder (a FIFO at `auth.json.new`, a huge tree) makes only that team wait, never another team's start; `codex-live/<team>/<pid>.<start time>` marks a live Codex run, and a team's copy is removed at the end only when no other live run of that team still uses it; `codex-moved/<team>` marks that a Codex home made before P31-01 (one made by a run without `CODEX_HOME`, 2755, files 0644) was removed, once, because from then on that folder is the team's real Codex home;
  - **`clean-codex`** (start nothing) removes a team's copy of `auth.json` as the team user and the markers of runs that are gone; the team's sessions and state stay. The bridge asks it for every team, one call per team, when it starts (no run survives a restart). Sign-out from the Runners page will do the same and stop live Codex runs (P31-01b);
  - **measured 2026-11-20 on Codex 0.166.0 (the pinned version) with made-up tokens and a local stand-in for the sign-in server** (`CODEX_REFRESH_TOKEN_URL_OVERRIDE`, `chatgpt_base_url`): Codex was started with sign-in A, the stand-in wrote sign-in B into `auth.json` and answered 401; Codex's next request carried B's access token, and its refresh then presented B's refresh token, not A's. Its own words in the program say the same ("Reloading auth for account", "Skipping token refresh because auth changed after guarded reload"). So a long run is handed a renewal made by another team instead of spending a refresh token that was already used (review correction 2);
  - **documented limits:** a program of the run that calls `setsid` leaves the run's process group, so the helper's kill at the end of the run does not reach it; it lives on as the team's user (with whatever it read of the team's copy) until the bridge's unit stops, whose `KillMode=control-group` kills everything in the unit's cgroup. A bridge killed by systemd (`SIGKILL` at stop, or an out-of-memory kill of the helper) ends no run's copy step: the team's copy and its live marker stay until the next bridge start, when `clean-codex` removes the copy and the marker of a helper that is gone;
  - **what is still shared, said plainly:** every team runs with a working copy of the one Codex sign-in. With full access a team can read its copy, so it could use or leak the account, or sign every team out by renewing on its own; no check stops that (owner decision 2026-11-20: accepted for now; one sign-in per team on a shared server is a later row, P35-10). Teams that do not trust each other should not share a server's sign-in.
- **Each team signs in on its own, as a choice (P35-10b, `docs/plans/per-team-sign-in.md` sections 4, 7 and 8).** The Runners page's *Who signs in* can switch a server's Claude Code or Codex runner
  from one sign-in for all teams (above) to one per team, only on a server with team users (the bridge's hello says `teamUsers`; the site refuses the choice on a one-user server, where one user
  could read every folder). The bridge keeps the choice per agent in `<state>/signin-scope.json` (written before it takes effect; a file it cannot read refuses Claude and Codex runs until a
  switch writes it again), set by `POST /v1/signin/scope?agent=… {scope, teams}` through the tunnel, and says it in its hello; the site shows a runner whose choice differs and runs nothing on it.
  A run never carries the choice; its header says `signIn: per_team` for a per-team run. Per team:
  - each team's sign-in lives in `<root>/work/<team>/.signin/claude` or `.signin/codex`, made by the helper **as the team user**, 0700 and no setgid bit (a team home is 2750, so a folder made there would take the publisher's group);
    the bridge never makes a folder inside a team home. Nothing is copied in, back or removed for a Codex run whose `CODEX_HOME` is `.signin/codex`: the `auth.json` there is the team's own;
  - every program of a team's sign-in runs as the team user: the adapter (status, Codex's device code, sign-out) through the `claude`/`codex` kinds as a run does; Claude's terminal sign-in and sign-out through
    `claude-login`/`claude-logout`, where the **helper** starts `script` as the team user after it has read the header from the plain pipe, so the header never reaches a terminal; an API key through `codex-key`
    (`codex login --with-api-key`, the key on the pipe after the header, never in an environment or an argument); Codex's own sign-out through `codex-logout`. The programs are fixed by the helper's table and the kind
    (the table names Codex's own program as `cli`; an older table refuses the two Codex kinds until `bridge.sh --update`);
  - the header rule: with `signIn: per_team` a run names the team's own folder and the shared ones are refused; without it the reverse (a leftover `.signin` never blocks a shared run); no file of the header is written into
    `.signin` and nothing of it is removed at the end of a run; `clean-signin` removes one named own folder (never through a link), then `.signin` if it is empty;
  - a run of a team that has not signed in ends at once with "Team <team> has not signed in to <Claude Code/Codex> on this server yet. An admin can sign it in on the Runners page."; each team's folder has a gate
    of its own, which learns the file's dates through the helper (`signin-facts`, as the team user, dates only) and, when it cannot, lets that team's runs go one at a time so two never both renew;
  - switching signs out for real first: to per team, the one shared sign-in (today's sign-out, which for Codex also removes every team's copy); to one sign-in, each listed team's own and every team this
    bridge signed in on its own (only teams that have a user here), then `clean-signin` for every team with a user. A team that could not be signed out or cleaned keeps the old choice, and the answer says
    which teams were signed out. The agent's runs under way stop;
  - **the limit, said plainly:** per team protects teams from each other, not from the bridge's user or root on that machine: the bridge's user can still start a team's programs through the helper.
- **The sign-in gates on a server.** The bridge's gates (one renewing run at a time in the 20 minutes before a renewal is due, and the memory of a refused sign-in or a plan limit) read the main copies `<root>/auth/claude` and `<root>/auth/codex`; before P31-01 an enrolled server started without either.
- **What a team user cannot reach:** the bridge's key (`/etc/manythreads-bridge/key`, 0600 root) and state (`<root>/state`, 0700), the Hermes template folder, the publisher's socket folder, the sudo rule (it has no sudo), and every other team's home (0750 and not in their group) and the `/proc` entries of their processes. The container test checks each of these from inside a running adapter.
- **Lifetime.** `sudo` passes on `SIGTERM`, `SIGINT`, `SIGHUP` and `SIGQUIT`; if `sudo` is killed with `SIGKILL` the helper sees its parent change and ends the program's group; `setpriv --pdeathsig` is a second safeguard. At the end of a run the helper kills what is left in the group, fixes the sign-in files and removes the folders named in the header.
  When the bridge starts it asks the helper (`clean-kube`, `clean-codex`) to empty each team's `kube` folder and remove each team's copy of the Codex sign-in.
- **Out of memory (P31-04).** When the machine runs short of memory, the kernel's out-of-memory killer stops one process, chosen by its score, `oom_score_adj` (-1000 never, 1000 first). Right before it starts the program, the helper (as root) sets its own score to 1000. Because root makes that write, it also fixes the program's lowest allowed score at 1000. The program inherits both, so a team's program, even one with full access, cannot lower its score and push the kernel towards the site's database (984) or the bridge (0). The helper then puts its own score back. All of this was measured on the devbox on 2026-11-20 under the unit's hardening. The bridge's unit has `OOMPolicy=continue`: systemd's default, `stop`, stopped the whole bridge, and every team's runs, when the kernel killed one bot command inside it. Now the command fails, and the run goes on. There is no memory limit per run yet (P31-04b).
- **The bridge's unit is looser for this.** `sudo` and `useradd` cannot work under `NoNewPrivileges` or `RestrictSUIDSGID`, so the unit of a server with team users drops those two, sets `UMask=0007` and lets the bridge write `/etc` and `/var/log` (for the account tools), keeping `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp` and the kernel protections. The only way up from the bridge's user is the two sudo commands above; that
  the relaxed unit really lets `sudo` and `useradd` work under systemd is checked live (P26-19), not in the container (which has no systemd).
- **Full access is per team user.** A Claude Code or Codex run with full access (no sandbox, no questions) is bounded by its Unix user, so it can read its own team's files, its Codex home (with the run's copy of the sign-in) and Claude's shared sign-in folder, and nothing of another team's: not another team's home or Codex home, not the main Codex copy, not root's lock folder. The two keys of "Full access for Claude Code and Codex" are unchanged.
- The publisher keeps checking the run token (`/api/runs/self`), so a team user cannot publish another team's clone.
Uninstall: `--uninstall` removes the helper, the table and the sudo rule at once (so nothing can start a program as a team user); `--uninstall --purge` also removes the `mt-team-*` users and the group `mt-agents`. `--update` writes the helper, table and rule again (the users stay). The first `--update` after P31-01 stops the bridge, deletes everything in `<root>/auth/codex` but `auth.json` (the teams' old shared Codex sessions and state; a thread with an old Codex session starts a new one), makes the folder the bridge user's 0700 and writes `bridgeUser` into the helper's table; a marker in `<root>/auth/.locks` keeps a later `--update` from deleting again.
`sudo`, `visudo`, `setpriv` and `flock` (util-linux), `timeout` (coreutils), `useradd`, `usermod`, `groupadd` and `getent` must be on the machine, and `/etc/sudoers` must read `/etc/sudoers.d` (the installer says so and stops otherwise).
The container test (`install/container-test/run.sh`, helpers `as-team.sh` and `probe.sh`) makes two teams and proves each run is its own user, one team cannot read another's home, kubeconfig, token or `/proc/<pid>/environ`, both use and renew the shared sign-in, the bridge's key and state are out of reach,
`sudo -l` shows the two commands only and the helper refuses a bad slug, kind or extra word, the real Claude adapter answers `initialize` as a team user, and the uninstall removes the users, group, rule and helper.
For Codex (P31-01; a stand-in adapter, `fake-codex-auth.mjs` makes made-up sign-in files) it proves: `--update` turns an old shared Codex folder into the bridge user's 0700 folder holding only `auth.json` (byte for byte) and removes an old 2755 team Codex home once; no team user or the publisher reads the main copy or the lock folder; each team's Codex home is its own (0700) and Codex may `chmod` its files there; beta cannot read acme's Codex home, copy or `/proc/<pid>/environ`; a renewal made in a run reaches the main copy; a copy of another account, an old or unrenewed one, a link to `/etc/shadow` or to the main copy, or a FIFO leaves the main copy byte for byte; two teams renewing at once leave one valid copy and say so; a running team is given a renewal another team made meanwhile; `clean-codex` removes a copy and keeps the sessions, and `--all` is refused; the sudo rule is unchanged word for word.

**What a run gets on a server (P26-15).** Before every run the bridge asks the site, with the run's own token, the same questions a pod's containers ask, and builds a copy of the bot's profile
for that run (`tools/agent-bridge/src/server-run.ts`):
- the "Where you run" text from the same function the pod renderer uses (`whereYouRun` in `@manythreads/shared`, place `server`): the working folder, the repository of record, `mt-git record-push`
  and `record-fetch` after each commit, whether the bot may publish, the deployer's login, the browser. It goes before the bot's own instructions; the config's `server.instructions` key is gone
  (a config that still has it keeps working: it is appended after this text).
- the folder of `mt-git` and `mt-publish` first on `PATH` (`server.toolsDir`), and for Claude Code the git and record commands pre-approved (and `mt-publish` for a bot that may publish).
- `MT_PUBLISH_SOCKET` and `MANYTHREADS_RUN_TOKEN` in the run's environment for a bot that may publish and for Hermes only (the ACP adapters are started without the token; the platform's tools
  get it in the session's MCP header).
- **The deployer's kubeconfig:** `GET /api/runs/self/kubeconfig` answers the team's deployer login only to the team's deployer bot (404 for any other bot). The bridge writes it to
  `<root>/work/<team>/kube/<bot>/<runId>/config` (one folder per run, file 0600, written and removed as the team's own user by the helper; the bridge's user cannot read it) and sets `KUBECONFIG` in that bot's run only. The folder is deleted when the run ends, whatever way it ends, and
  the bridge has every team's `kube` folder emptied when it starts, so a login never outlives its run on the disk. The run token is never written to a file. The route answers only a run placed on a server runner (404 for a pod, a run with no runner or an unknown runner).
- **Hermes:** its own home per bot, `<root>/work/<team>/hermes/<bot>` inside the team's home (`<root>/hermes/<team>--<bot>` on a server installed before the per-team users; never `~/.hermes`), with one static `config.yaml` written when it differs. The file names the model's address, key and name as
  `${MANYTHREADS_LLM_URL}`, `${MANYTHREADS_RUN_TOKEN}` and `${MANYTHREADS_LLM_MODEL}`; each run sets them to the site's run proxy (`/api/llm/runs/<runId>/v1`), the run's token and the model from
  `/v1/models` (the bot's alias when its key may call it, else the first listed). The spend is on the workspace ledger and the server holds no model key.
- **The repository sync (P26-15):** `GET /api/bridge/repos` (bridge key) lists the projects of the teams placed on this server's runners, each with an https address. The bridge's
  poller (`server-repos.ts`) keeps the pod's `repo-sync.sh` running, one copy per team **as that team's user** through the helper (kind `sync`), each given only its own team's list lines; it clones the repository of record to
  `<root>/work/<team>/repos/<project>.git` and each bot's clone beside it, and `mt-git record-push` / `record-fetch` move work between a bot's clone and the record. Addresses other than https are refused.
- **Full access:** the site sends `manythreads.fullAccess` for a Claude Code or Codex run on a server (the runner's switch, on by default); the bridge applies it only when its config
  allows it (the installer's default, unless `--no-full-access`) and the server has team users (`conventions.md`, "Full access for Claude Code and Codex"). The hello's
  `allowFullAccess` is true only then. Note: `--update` rewrites the config from the flags it is given, which is why a server installed with the old opt-in `--allow-full-access`
  lost it at its next `--update` without the flag (seen on the devbox, 2026-11-20); the refusal is now a file, so it survives an update.

**What the site then shows.** One runner per agent found, named `<server>-claude`, `<server>-codex`, `<server>-hermes`, `<server>-opencode`, kind `server_agent`, shared with teams like any
runner. Each agent with its own sign-in has a Sign-in button; the sign-in goes through the tunnel and lands in `/var/lib/manythreads-bridge/auth/<agent>`, never in a
person's own home. Rotate key sends a new key down the open connection (the old key keeps opening the server until the bridge answers `rotated` or connects with the new one; a second Rotate while the first waits is refused with 409, and a first one that was never answered is replaced after 15 minutes; the site keeps `pending_key_at` for that); Remove server closes the connection, refuses the key from then on and deletes the runners
(refused while a bot is placed on one of them).

**Server mode of the bridge.** The config has a `server` section (`root`, a template per agent, `toolsDir`, `publisherSocket`, `teamUsers.helper`) and the bridge answers a profile name of the form
`<agent>--<team>--<bot>` by making the profile from the template: workdir `<root>/work/<team>/<bot>`, the team's repositories in `<root>/work/<team>/repos`, a
Hermes home per bot. `<agent>` is `claude`, `codex`, `hermes` or `opencode` (the table of agents is `src/harnesses.ts`: id, label, ACP program, how a host is checked and its version read, HTTP MCP, sandbox, platform sign-in, the pinned install source; the config, the adapter's start, the hello and the installer read it). Each part of the name is a slug (lower case, digits, single `-`; no `..`, `/` or `--`; at most 63 characters); anything else is 404. There is
no `default` profile in server mode. The bridge listens on a Unix socket (`<state>/bridge.sock`, mode 0600) with a random in-process key, not on a port.

**The tunnel.** One WebSocket from the bridge to `GET /api/bridge/connect` (https only; `--insecure-for-tests` allows `ws://` in tests), `Authorization: Bearer <key>`.
Frames are JSON text: `hello`, `welcome`, `beat`, `beat_ack`, `request`, `head`, `data` (base64, at most 64 KiB of bytes: about 87 KB of text, so the socket's frame limit on the site is 128 KiB, `TUNNEL_MAX_FRAME_BYTES`, set for this one route by `wsMaxPayload`; every other socket of the site keeps 64 KiB), `end`, `error`, `cancel`, `rotate`, `rotated`. The site
turns a call to a server runner into a `request` frame; the bridge hands it to its own socket and answers with `head`, `data` and `end`. A beat every 20 seconds, and
three silent beats end the connection. A dropped connection has a 60 second grace before its running streams fail with "disconnected"; the bridge reconnects with
exponential back-off (1 s doubling to 60 s, up to a quarter of jitter on each pause, one short log line per retry). It retries for ever, whatever the failure: a 5xx to the upgrade (the site is restarting
for a deploy), a refused or dropped connection, a timeout, a socket that opens and is never welcomed within 30 seconds. Only a definite refusal of the key (HTTP 401/403 to the upgrade, or close 1008) slows it down:
one try every 10 minutes, logged as "the site does not accept this key", with whatever key is stored then (a rotation may have just landed). The systemd unit has `Restart=always`, `RestartSec=5` as the last net if the process ever exits. Limits: 64 open streams, 1 MiB request body, 8 MiB unread per connection. A new connection from the same server replaces the old one. A refused key
closes with code 1008 and the bridge then waits ten minutes before trying again. The key is read from `<state>/key` first (a rotation writes it there), then the installer's `/etc/manythreads-bridge/key`; the installer's status check and `--uninstall` use the same order, and `--uninstall` removes `<state>/key` even without `--purge`. The enrolment and key lockouts (10 wrong in 15 minutes per address) are kept in memory in one site process: with more than one site replica the allowance multiplies by the number of replicas. Bodies, keys and codes are never logged; the audit has `bot_server.changed` events
(code_minted, enrolled, connected, disconnected, key_rotated, removed).

**What a bot on the server can reach.** The bot runs as its team's Unix user (P26-22): its own team's folders and the shared agent sign-in (with the session transcripts of every team in it), the machine's network, and what the machine's other users let everyone read (`/etc`, `/usr`, world-readable files). It cannot read the bridge's key, other teams' folders or tokens. Anything on the machine that is world-readable is reachable, so do not put a server on a network or beside data the bots must not see. A server whose bridge was installed before the per-team users still runs every bot as `manythreads-bridge`: run the installer with `--update` to switch.

## The protocol

All paths are under `/p/<profile>/v1`, plus `GET /health`.

- `POST /runs` with `{ input, session_id?, instructions?, manythreads?: { bot, runId, mcp: {url, token}, tools, model?: {alias?, effort?}, budgetSeconds?, maxTurns? } }`
  and an `Idempotency-Key` header: the same key and body answer the same `run_id`; the same key with another body is 409. Answers 202 `{ run_id, status }`.
- `GET /runs/<id>/events`: server-sent events; each frame is `id: <seq>` and `data: {"event", "run_id", "seq", ...}`. Resume with `?last_seq=` or
  `Last-Event-ID`. Events: `message.delta {delta}`, `tool.started {tool, preview}`, `tool.completed {tool, duration, error}`, and one of
  `run.completed {output, usage}`, `run.failed {error}`, `run.cancelled`.
- `GET /runs/<id>`: `{ run_id, status, output, usage, error }` with status `running`, `completed`, `failed` or `cancelled`.
- `POST /runs/<id>/stop`.

## What was checked, and what was not

Checked against Claude Code 2.1.310's `--help`: `-p`, `--output-format stream-json`, `--verbose`, `--strict-mcp-config`, `--mcp-config`, `--tools`,
`--allowedTools`, `--model`, `--effort`, `--session-id`, `--resume`, `--no-session-persistence`. Taken from the help text but not listed as their own
flag: `--append-system-prompt-file`. Not verified by running the real tool (an automated check blocks launching it with tools): the `${VAR}`
expansion in the MCP config headers, the exact stream-json record shapes (written from the documented format), the `mcp__manythreads__*` pattern.

**The Codex driver has not been tested against a real Codex install.** Its flags and config keys (`exec --json --skip-git-repo-check -C`,
`exec resume`, `sandbox_mode`, `approval_policy`, `developer_instructions`, `mcp_servers.<id>.url`, `bearer_token_env_var`) and its JSON line shapes
come from OpenAI's published documentation, and the tests use a fake `codex`. Expect to adjust it on first real use.

## The sign-in gate (Claude Code in a pod, P19-06)
Used when the bridge runs in a Claude pod (`CLAUDE_CONFIG_DIR` is set). `SigninGate` (`src/signin.ts`) wraps the Claude driver.
- Within 20 minutes before the access token's expiry (read from the file), one run goes at a time, so one process asks for a renewal and the others do not
  race it with the same refresh token.
- A run that ends with a refused sign-in or the plan's limit is classified by the table `FAILURE_PATTERNS` (the one place where error texts are matched). The
  failed frame carries `reason` (`needs_sign_in` or `plan_limit`) and, for a limit, `resets_at`. While the failure stands, later runs fail at once without a
  process: a refused sign-in until the file changes, a limit until `resets_at`.
- `GET /health` includes the sign-in state; `POST /v1/signin/check` answers `ok|rejected|expired|no_scope|limit` from the file's shape and the remembered failure.
The patterns hold the stand-in's words and a guess at the real ones; the real texts are not measured yet.

### The pod, in short
In a runner's pod the bridge is the only thing the server talks to (port 8650, the bridge key on every call except the probes). Differences from a bridge on a person's own machine:
- `CLAUDE_CONFIG_DIR` (Claude) or `CODEX_HOME` (Codex) points into the pod's `state` volume, which holds the sign-in file. The bridge reads that file only for its expiry and
  never prints it; the final-answer scrub (`redact`) removes anything shaped like a token.
- `MANYTHREADS_BRIDGE_IN_POD=1` makes the Codex child's environment drop `OPENAI_API_KEY`: an API key would go around the platform's model gateway.
- Runs ask for the platform's tools through the run's MCP address with a per-run token (`MANYTHREADS_RUN_TOKEN`), never through a stored key.
- A Codex run is never retried after an account failure (a refused sign-in or the plan's limit): a retry would only spend another renewal.
- The renewed sign-in file is copied back into its Kubernetes Secret by the keeper container, not by the bridge. The permissions that pod holds are listed in
  [claude-pods](plugins/claude-pods.md#every-permission-the-runners-add).

### A fresh process per run
Every run starts a new `claude` or `codex` process; the bridge keeps the session id, not the process. So a change to a bot's `BOT.md` (its instructions or its tool list)
is seen by the **next** run of the same conversation: the bridge builds the command line again from the definition it is given, and passes `--resume` so the
conversation goes on. Nothing is cached between runs. `tools/agent-bridge/test/fake-cli.test.ts` ("a changed BOT.md and tool list") runs the same session twice with
different instructions and tools and checks that the second command line carries the new ones and `--resume`.

### Stand-in commands
`deploy/images/claude-pod-fake` holds a stand-in `claude` and a stand-in `codex` that print the real tools' JSON lines, call the run's MCP address, and fail on the words
`FAKE401` and `FAKELIMIT` (see [claude-pods](plugins/claude-pods.md#stand-in-commands-and-the-seed)). `tools/agent-bridge/test/fake-cli.test.ts` runs them under the real
bridge with a local MCP stand-in and a made-up home folder, so the sign-in gate is tested against what a process really prints. The failure texts they print are guesses until the
real tools are measured, and `FAILURE_PATTERNS` (`src/signin.ts`) matches them case-sensitively, so a real text that differs only in case is not classified.

