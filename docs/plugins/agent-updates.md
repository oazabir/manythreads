# agent-updates (PLAN P44-01, P44-02)

Overnight updates of the three agent programs the platform runs bots on: **Claude Code**, **Codex** and **Hermes**. An admin chooses, for each, whether it updates, on
which weekdays and at which hour (UTC) in **Settings → Workspace → Agent updates**. A newer release is built and tested first; the pods switch to it only when it
passes, and keep the old one when it does not.

Two parts, because the platform's server cannot build images:

| Part | Where | Does |
|---|---|---|
| `packages/plugins/agent-updates` | the server | the schedule, the history, the updater's key, the page's API; queues a run when a slot comes |
| `tools/agent-updater` | the machine that builds the images (the devbox) | asks the server for work every ten minutes, builds, tests, rolls out, reports |

## What an admin sees

- **Updater** box: whether an updater is connected (it asked for work in the last half hour), when the current key was made, and "Make a new key" (asks first; the old key stops working; shown once; the server keeps only its SHA-256).
- One box per agent: *Update overnight*, the days, the hour (UTC), the next update, **what runs now** (in the pods; on this machine) and **what is newest**, and
  *Check now* / *Update now*.
- **History**: the last 30 runs, with the versions and a sentence from the updater. A "(check)" run only looked.

A new workspace starts with every update **off**, Sundays 04:00 UTC once switched on. A schedule only just set waits for its next slot (`baseline_at`). A server that was
down through a slot starts the run when it comes back, up to 12 hours late; after that the slot is skipped.

## The tables (migration `0001_agent_updates.sql`)

`agent_update_settings` (per workspace and agent: enabled, weekdays `smallint[]`, hour, baseline), `agent_update_runs` (one row per run; a scheduled slot makes at most one,
and an agent has at most one open run) and `agent_updater` (the key hash, when it last asked, the versions it saw, the newest release it found). The key's hash can be
written by an admin's session but never read back.

## Routes

Admin (owner or admin only): `GET`/`PUT /api/workspace/agent-updates`, `POST …/run` (`{agents, checkOnly}`; 409 when one of them already has a run open),
`POST …/updater-key`. The updater (public routes; `Authorization: Bearer mtu_…` is the credential; ten refused keys per address lock it for fifteen minutes):
`POST /api/agent-updater/claim` (hands out each queued run once and records the versions the updater saw), `POST /api/agent-updater/report` (`running` or `done` with
a result; a repeated report changes nothing). Events: `agent_updates.settings.changed` and `agent_updates.run.finished`, both in the audit console.

A run the updater was handed and never reported is closed as failed after 4 hours; one nobody asked for (no updater) after 12 hours, as "held".

## One update of one agent (`tools/agent-updater/lib/run.mjs`)

1. **Look up** the newest release: Claude Code = the build the newest `@agentclientprotocol/claude-agent-acp` ships (its SDK's `claudeCodeVersion`); Codex = the newest
   `@openai/codex` the newest `@agentclientprotocol/codex-acp` allows; Hermes = the highest plain `vX.Y.Z` tag of `nousresearch/hermes-agent` (never a canary or desktop
   build), by digest. A failed look-up ends the run.
2. **Guards**: a working tree with no uncommitted tracked changes (an update deploys it) and 15 GB of free disk. Otherwise the run **waits** and is tried again at every
   check for up to three hours, then ends as "held".
3. **Candidate**: `tools/devbox/deploy.sh --pod-images-only` builds the pod images in Docker only, from a candidate pins file.
4. **Test** (`lib/smoke.mjs`): the agent pod image must print the asked-for Claude Code and Codex versions, both adapters must answer the protocol's first message
   (`initialize`), and the bridge must load; the Hermes pod image must start, answer `/health`, refuse `/v1/models` without the key and serve it with it. A failure ends
   the run, **the old pods keep running**.
5. **Roll out**: the pins file is written and the normal `deploy.sh` imports the images and rolls the pods.
6. **Check**: every pod in `manythreads-bots` is ready and `/healthz` answers within ten minutes; otherwise the old pins are restored and the deploy runs again
   ("rolled back").
7. Whatever the pods did, **this machine's own copy** is updated with the program's own command (`claude update`, `codex update`, `hermes update --yes`; Hermes restarts
   its gateway), and the versions before and after are in the message.

A check (`checkOnly`) stops after step 1 and says whether a newer release exists.

## The pins file

`/var/lib/manythreads/agent-pins.env` (`MANYTHREADS_AGENT_PINS` names another) holds only what differs from the Dockerfiles' own pins, as `KEY=VALUE` lines for
`CLAUDE_VERSION`, `CLAUDE_ACP_VERSION`, `CODEX_VERSION`, `CODEX_ACP_VERSION`, `HERMES_IMAGE`. `deploy.sh` reads only those keys and values of safe characters, passes
them as `--build-arg` to the agent pod image and uses `HERMES_IMAGE` for the Hermes base (tagged `manythreads/hermes:p<hash>`). The pins are part of the image tags, so a
Hermes update restarts only Hermes pods. Delete the file to go back to the Dockerfiles' versions.

## Setting it up

1. Settings → Agent updates → **Make a key**; save it as `/etc/manythreads/agent-updater.key` (mode 600) on the devbox.
2. `bash tools/agent-updater/install.sh --site https://<the site> --key-file /etc/manythreads/agent-updater.key` (a systemd timer, every ten minutes;
   `--uninstall` removes it). Logs: `journalctl -u manythreads-agent-updater`.
3. Switch on the agents and days wanted. `node tools/agent-updater/updater.mjs check` prints the newest releases next to what runs, with no key.

## Limits

- A bot run in progress when the pods restart is cut off: choose quiet hours.
- Enrolled servers' own copies of Claude Code and Codex are the owner of the machine's to update (`bridge.sh --update`); only the machine that builds the images is updated here.
- A new release can change behaviour the smoke test does not reach. The Dockerfiles pin versions on purpose (a new `claude` or `codex` can change what it writes to its sign-in
  folder); switching an update on accepts that risk, and the history shows exactly when each version arrived.
