# Testing against a running server

How tests and screenshot runs get an authenticated caller. Real people sign in with a session cookie
(`manythreads_session`, HttpOnly) plus a readable CSRF cookie (`manythreads_csrf`); both get a `__Host-` prefix when cookies are Secure (never in tests, which run on http); tests have three ways in.

## 0. Running the checks as a bot on an enrolled server (P31-06, 2026-11-23)

The Tester (and any bot) on the devbox's enrolled server runs the same checks as a person, as its team's Unix user, with no Docker:

- **Database tests** (`vitest` projects `unit`, `rls`, `events`) reach the devbox's test database, `localhost:55432` (the default of
  `packages/test-utils/src/db.ts`; another server sets `MANYTHREADS_TEST_DATABASE_URL`). Each run makes and drops its own databases.
  Not while the project's CI runs against the same database (`docs/engineering/build-and-test.md`).
- **Browser specs**: the bridge installs Chromium and passes `PLAYWRIGHT_BROWSERS_PATH` to every run. From the clone:
  `cd e2e && timeout 900 ./node_modules/.bin/playwright test <area>/<name>.spec.ts --project=desktop --workers=1 --retries=0 --reporter=line`
  (the spec builds and serves the web client itself; proved 2026-11-23 with `channels/thread-resize.spec.ts` as `mt-team-engineering`: 2 passed).
  One worker only: the server also runs the live site.
- "NOT RUN" is written only with the exact reason the run failed (the command and its last lines), never because a check "needs Docker".

## 1. Sessions through the real routes (preferred)

`packages/test-utils` has a cookie-jar client that behaves like the web client (keeps both cookies, sends `x-csrf-token`
on POST/PUT/PATCH/DELETE):

```ts
const s = await startTestServer({ now: clock.now });        // fresh database, server on a random port
await createPersonas(s.db);                                   // Kahf Software and the seven personas
const nadia = createApiClient(s.url);
await nadia.signIn('nadia@kahf.example', PERSONA_PASSWORD);   // POST /api/auth/password/sign-in
await nadia.get('/api/session');
```

`startTestServer` options: `now` (a clock you move to prove idle, absolute and rotation timing), `session` (lifetimes),
`testAuthToken`, `publicUrl`, `logger`. The server exposes `s.mailer` (every mail sent, in memory), `s.logs` and
`s.bootstrapToken()` (the one-time first-admin token printed at start while no workspace exists).

## 2. The test-only session endpoint (e2e runs)

For a server that is already running (Playwright `api`, `desktop`, `mobile-web` projects) a persona
can get a real session without typing a password. **Never on the live site**: the screenshots workflow does not use it (section 4):

```
POST /api/test/session            x-test-auth: <MANYTHREADS_TEST_AUTH_TOKEN>
{ "email": "nadia@kahf.example" }
-> 200 { sessionId, personId, workspaceId, csrfToken }  + Set-Cookie manythreads_session / manythreads_csrf
```

- It is **mounted only when the environment variable `MANYTHREADS_TEST_AUTH_TOKEN` is set** on the server
  (`startServer({ testAuthToken })` does the same in code). Without it the route does not exist: 404 like any unknown path.
- Even then a request must carry `x-test-auth` equal to that value (constant-time comparison). No header, a wrong header
  or an unknown person all answer the same 404, and the header is checked before the body is parsed.
- It issues exactly what a sign-in issues (a `sessions` row, hashed token, cookies, CSRF), for an existing, active person.
  It creates no people and writes no audit event. It is exempt from the CSRF check (a stale cookie must not block it).
- **Never set `MANYTHREADS_TEST_AUTH_TOKEN` on a real deployment.** The Playwright config sets it for the `api` server
  (`e2e-test-auth-token` by default; override with the same variable). Playwright specs use
  `e2e/api/support/api.ts` (`TEST_AUTH_TOKEN`, `PERSONA_EMAILS`):

```ts
const ctx = await playwright.request.newContext({ baseURL });
await ctx.post('/api/test/session', { data: { email: PERSONA_EMAILS.omar }, headers: { 'x-test-auth': TEST_AUTH_TOKEN } });
// ctx now carries the cookies; for a browser: context.addCookies((await ctx.storageState()).cookies)
```

## 3a. Visual specs (`e2e/visual/<area>/*.visual.spec.ts`, `pnpm vt`)

Each visual spec starts its own web origin + server on a fresh seeded database (`fixtures/stack.ts`; `MANYTHREADS_STACK_SEED=none`
gives an empty one that prints the first-admin link, `stack.bootstrapToken`) and signs the persona in through the real password
route (`visual/support/vt.ts`, `openPage`). Classes (PLAN section 5): **W** is `expectWireframe` (landmark order plus the frame against
its own baseline in `e2e/__baselines__/`, at most 0.2% differing, `[data-vt-mask]` painted over); **P / P-loose** is `comparePlate`:
the content box of the plate's pane (stepper rail and settings nav are not part of the screen) against the live region, both cut
to the same size; it prints `[vt] <class> <spec>: x% differing` and attaches plate, live and diff (`MANYTHREADS_VT_DUMP=<dir>`
also writes the two PNGs and the diff). Plates declare `regions` (landmarks; a selector matching several elements is the box around
all of them) and `copy` (`data-copy` texts, exact under P). Change a baseline only with `pnpm vt:update`, in a PR that says why.

**Masks are painted black on both images.** The live side is every `[data-vt-mask]` element of the region plus `liveMasks`
selectors (avatars, which the wireframe baselines keep unmasked); the plate side is `spec.masks` (times, avatars, the prototype's bot
lanes). The ratio counts only unmasked pixels. A plate that fills a whole frame (the channel and Threads plates of section `app`) is
compared at the plate's own size: `extraWidth` covers its 1 px frame borders and the live window is cut to the plate's 700 px height
(`page.setViewportSize`, so the composer sits where the plate's does). The plate's frame is moved onto the pixel grid before the clip
(a fractional offset shifts every line by a fraction of a pixel, which rounds to a whole pixel of difference on some rows) and a live
region that fits the window is captured without `fullPage` (a full-page capture resizes the viewport, which a virtualised list
answers by jumping to its end).

`e2e/visual/support/story.ts` builds the story of plates 1 and 2 through the real routes on a stack seeded with
`MANYTHREADS_STACK_SEED=content` (a `release-eng` channel in a `Product` group, a goal thread, two attachments, the other rows of the
inbox): the prototype's bots do not exist before phase 5, so the same words are spoken by the seed's people and their live rows are
masked. `scrollToFirstDay` puts the first day label where the plate's stream starts.

## 3. The dev-header actor (NODE_ENV=test only)

`x-manythreads-dev-actor: {"kind":"person"|"bot","id":"<actors.id>","workspaceId":"<uuid>"}` names an actor directly.
It is honoured **only when `NODE_ENV=test`** (vitest and the Playwright `api` server set it); in any other environment it is
ignored, whatever options or variables say. It never makes a request cookie-authenticated, so it skips CSRF. Use it for
bots, personas without a password, or low-level host tests; prefer sessions for anything about sign-in.

## 4. Screenshots of the live site (no bypass)

The live site has `testAuth.enabled: false`, so `/api/test/session` does not exist there. `e2e/screens/live.shots.ts` signs in through
the sign-in form with a password the screenshots workflow sets first, with the server's admin CLI:

```
printf '%s\n' "$PW" | pnpm --filter @manythreads/server admin set-password nadia@kahf.example
```

`set-password <email>` (`packages/server/src/cli/admin.ts`) reads the new password from **stdin only** (a TTY is refused; one trailing
newline is stripped), requires at least 8 characters, stores an argon2id hash, revokes every session of that person and every unused
reset link, and writes an `identity.password.admin_set` audit event (person and number of sessions revoked, never the password). It
connects as `manythreads_system` from `MANYTHREADS_SYSTEM_DATABASE_URL` (or derives it from `DATABASE_URL`), so it runs in the server
pod (`kubectl exec -i deploy/manythreads-server -- ...`, see `remote_set_password` in `.github/actions/lib/remote.sh`) and in a dev
checkout against `pnpm db:up`. Locally against a stack: `MANYTHREADS_LIVE_URL=<origin> MANYTHREADS_LIVE_PASSWORD=<pw> pnpm -C e2e exec
playwright test -c screens/live.config.ts`.

## Seed v3 and `pnpm seed`

`seedWorld(db, { demo, content })` (`packages/test-utils/src/seed.ts`, re-exported by `e2e/fixtures/seed.ts`) builds workspace **Kahf Software**:
teams Engineering, Customer support and Marketing (each with the template it was created from), the seven personas of PLAN.md section 4
with workspace roles, team seats, role tags and argon2id passwords, and a **verified `person_emails` row** per persona so OIDC can link
identities (Tariq also has `tariq@kahf.co`, his Google Workspace and Microsoft login; everyone else uses `<name>@kahf.example`). Ids are
fixed (`personas.ts`). It is idempotent, never replaces a password, and does nothing in a database that holds another workspace.
`createPersonas(db, { passwords: 'random', verifiedEmails: true })` is the building block.

With `content: true` (what `pnpm seed` does by default; `--no-content` turns it off) it also writes **seed v3** (`seed-content.ts`, the
words in `seed-data.ts`), straight into the tables as the system role, with fixed ids (`SEED_IDS`) and stable times, so a second run adds
not one row. It needs the plugin tables, so it runs after the server's migrations (the stack and the Helm Job arrange that; with the
tables missing `SeedResult.content.skipped` says so and nothing is written):

| What | Content |
|---|---|
| Channels | the template channels of the three teams (Engineering: #general #dev #releases #incidents #alerts #standup; Customer support: #support #escalations #enquiries #kb-updates; Marketing: #campaigns #content #social #analytics #brand), about 40 messages each from the people of that team; #dev talks about the cache TTL, the rollback and the rota, #support about customers, #content about the launch post |
| Thread | **"Deploy plan"** in #dev (root by Nadia, with `deploy-plan-v2.14.pdf` attached), 12 replies from Nadia, Rafi and Omar; Rafi has the last reply unread |
| Private channel | `#eng-leads`: Omar and Nadia only |
| DM | Nadia and Rafi; Rafi's last line is "Check the rota?" and it is unread for Nadia |
| Big channel | `#load-test` in Engineering: 5,000 messages generated in SQL (one statement) |
| Guest | Lena's `read` grant on `#releases` (a few dozen release announcements) |
| Extras | reactions, `@rafi` mentions (Rafi's bell: one mention, one thread reply, unread), read state so nobody sees a "New" divider above old messages |

Timestamps: ids always carry the same times (history starts Monday 2026-03-02 09:00 UTC, ten working days, `#load-test` after it).
`created_at` is the same with `MANYTHREADS_CLOCK=fixed` (or `contentOptions: { baseDate }`); otherwise the newest message is half an
hour old, so a demo site reads like a live team. The attachment is written to `MANYTHREADS_STORAGE_DIR` (default `./data/blobs`) where
`storage-local` looks; `--no-attachment` leaves it (and its card) out for a process that does not share the server's disk (the Helm seed Job shares it: it mounts the server's blob PVC).

```
pnpm seed                     # DATABASE_URL (default: dev compose Postgres), everyone has PERSONA_PASSWORD, with content
pnpm seed --demo              # random passwords, hashed and printed nowhere (public deployments)
pnpm seed --no-content        # workspace, teams and people only
pnpm seed --migrate --no-content --wait 60   # apply kernel migrations first / wait for the server's migrations
pnpm seed --guard             # add seed v5 (below)
pnpm seed --no-work           # leave out seed v6 (on by default with the content and the repositories)
```

### Seed v5: the guard state (`--guard`, `seedWorld(db, { guard: true })`, `MANYTHREADS_STACK_SEED=guard`)

`packages/test-utils/src/seed-guard.ts`. Opt-in (a live site has no model on its own box, so the CLI does not bind one unasked). It writes, **only where nothing is**, the workspace's `standard` preset with an
empty allowlist (`llm_settings`) and the `local` alias bound to a provider on this machine (`Local (Ollama)`, `ollama/llama3.2`): what lets the gate's classifier ([runtime-hermes](./plugins/runtime-hermes.md)) and
the `air-gapped` preset work in a seeded world. An admin's own preset, provider or `local` binding is never replaced, a second run writes nothing, and without the gateway-llm tables `SeedResult.guard.skipped` says
so. `SEED_GUARD` names the strings a spec feeds the guardrails (a made-up API key, the published test card number, a bearer token, a gate-list message by its words, one by its meaning, a clean one) and `seedGateBotMd(name)`
is a BOT.md whose `guard.gate` is the spec's example list; bots stay files in a team repo, so a spec commits that file instead of the seed inventing a bot.

### Seed v6: the Engineering team's work (`--work`, on by default; `--no-work` leaves it out; `seedWorld(db, { work: true })`, `MANYTHREADS_STACK_SEED=work`)

`packages/test-utils/src/seed-work.ts`, after seeds v3 and v4 (it hangs cards on `#dev` and on the `coder` bot placeholder). The deployed seed Job and the CI candidate check run `pnpm seed` with its defaults, so the live and CI worlds carry it.
It writes in two parts, each **once**. Two commits in the team's repository history are the markers (history survives anything people delete), so a card, board, environment or scheduled job a person deletes, and a card they move, is **never put back or reset** by a later seed (every release runs it). Fixed ids in `SEED_WORK`, dates from Monday 2026-03-16 09:00 UTC. An environment named `production`, or a "Bot Board" on `#dev`, that a person made first is used as it is (matched by name), not duplicated.

- **Core part** (marker: the commit "Add the deploy health report"): the `production` environment of Engineering, protected and needing approval (deploy cap 3 a day); the team board "Engineering board"; six cards (open; two in progress owned by Rafi and Nadia; one in verify; a finished code card with its `tested_sha` and the production environment; a finished content card), each with the history the tasks functions write (created, claimed, legal moves, completed) and a claim row; and the page `pages/reports/deploy-health.md`, committed as Omar. The pages plugin reads the page from git and makes its `page_docs` row when someone opens it, so none is seeded.
- **Bot part** (marker: the commit "Add the weekly deploy health routine"): the channel **Bot Board** of `#dev` with one card, two more cards owned by the `coder` bot (in progress; waiting on a person with its blocker), a heartbeat and the weekly routine "Weekly deploy health" for `coder`, **both disabled with no next slot** (a seeded site never wakes a bot on a timer), two past runs of the routine (one done, one failed with its reason), and the routine's contract `routines/weekly-deploy-health.yaml`. Seeded claims expire in 2100 so the claim sweep leaves the cards alone.

The bot's row is made by the running server from `bots/coder/BOT.md`; the seed waits up to 20 s for it (`workOptions.botWaitMs`). If the bot or `#dev` is missing, only the bot part is left out, `SeedResult.work.notes` says so, and the next run does it.

### Seed v7: the Content drafter's brief, a failing scenario set and a repeated lesson (part of `--repo`, so on by default)

`packages/test-utils/src/seed-repo-content.ts` (`repoSteps('marketing')`), applied by the same step runner as seed v4, so it is idempotent by commit message: three **new** steps with messages of their own after the earlier ones, written through the real repo writer (as a stand-in for an applied proposal). A repository seeded before gets them on the next run and nothing else changes; the other two teams are untouched. It exists so the Workshop has a bot that is going wrong to show.

- **A brief**, `bots/content-drafter/BRIEF.md` (commit "Add the brief of the Content drafter bot", Omar): what the bot is for, who asks, what it may and may not do, and the score it is held to, in plain words. The team repo has no other place for the words a bot was set up from, so this is a file of the bot's own folder; the Workshop does not read it yet.
- **A failing scenario set**, `bots/content-drafter/evals/launch-posts.yaml`, named in the `evals:` block of the bot's `BOT.md` with `minScore: 0.8` (commit "Give the Content drafter bot a scenario set", Omar; `BOT.md` now also grants `messages.post`). Three cases: one the definition satisfies, one that requires `pages.write`, which it does not grant, and one about wording that only a model can judge. The free (static) run scores 1 of 2 judged cases, 0.5, under 0.8, so the Evals tab flags it and the re-assessment notice for a score under the minimum has something to show once an eval run is recorded.
- **A lesson told twice**, `bots/content-drafter/lessons.md` (commit "Record what the team told the Content drafter bot", Tariq): three lines, the first and third being the same lesson in nearly the same words, which the Workshop's rule (`REPEAT_SIMILARITY` 0.6) reads as one lesson told twice, so a new correction of it gets a rule proposal.

`SEED_V7_EVAL_SET`, `SEED_V7_MIN_SCORE` and `SEED_V7_LESSONS` are exported from `@manythreads/test-utils` for the tests. Checked by `packages/plugins/workshop/test/seed-v7.test.ts` (no database: the set loads with the Workshop's own loader and the free harness gives 0.5; the repeat is found by the Workshop's own function) and by `packages/test-utils/test/seed-repo.test.ts` (the bot folder of each team, the authors, the commit count, a second run adds nothing).

## Isolated stacks for api specs, and ports

The Playwright `api` project shares one server (`api/support/start-server.ts`, personas only). Specs on it must not change what a persona
can see (no channels, posts, follows, grants, uploads, providers): a spec that writes calls `useIsolatedStack()` from
`e2e/api/support/isolated.ts` and gets, for that spec file, a server and database of its own (`fixtures/stack.ts`), dropped when the file
ends. It re-exports `test` and `expect` (`request` and `baseURL` then point at the file's server); `await iso.start()` returns the
`Stack` (`origin`, owner `sql()`). `useIsolatedStack({ MANYTHREADS_STACK_SEED: 'content' })` seeds seed v3 instead of the bare people.
`fixtures/stack-server.ts` takes `MANYTHREADS_STACK_SEED` (`world` default, `content`, `personas`, `none`), `MANYTHREADS_STACK_API_ONLY`,
`MANYTHREADS_STACK_DEV_AUTH` and `MANYTHREADS_STACK_TEST_PLUGINS` (the isolated api stacks set the last three).

Ports are free ports picked when the Playwright config loads (`support/ports.ts`; the choice travels to the workers in
`MANYTHREADS_E2E_PORTS`), so two runs at once do not meet on a fixed number. Pin them with `MANYTHREADS_API_PORT` (+1, +2) and
`MANYTHREADS_WEB_PORT` (+1, +2). For two runs side by side also set `MANYTHREADS_E2E_AUTH_DIR`, `MANYTHREADS_E2E_OUTPUT_DIR` and
`PLAYWRIGHT_HTML_REPORT` to directories of their own.

## Browser specs with their own origin (OIDC, break-glass)

`e2e/fixtures/stack.ts` starts, per spec file, `fixtures/stack-server.ts`: the built web client and a real server on a fresh, seeded
database behind one origin (`http://127.0.0.1:<port>`; `/api` is proxied), so OIDC redirect URIs and cookies are same-origin and a spec
may change providers and workspace settings without touching the shared servers. `startStack({ MANYTHREADS_OIDC_MOCK_BASE })` returns
`{ origin, sql(), stop() }`; `signedInContext()` gives a persona's API session (test-session endpoint) and `createProvider()` the admin call.
The issuer is the in-process fake (`startFakeOidc`, `fixtures/oidc.ts`): its authorize endpoint redirects the browser straight back, so
Playwright follows the whole flow and the spec sets the claims with `fake.nextLogin(issuerId, claims)` before clicking. `tools/mock-oidc`
(the navikt container, with a login form) serves the same layout for manual runs. Needs `clients/web/dist` (the Playwright config builds it).
Specs: `identity/oidc-google`, `oidc-microsoft`, `oidc-any` (admin drives Settings, Sign-in), `break-glass` (the admin turns the member password form off in Settings, Sign-in; no SQL arrangement), `teams/roles`.
`MANYTHREADS_E2E_LOG=1` streams the stack's server log.

## First-admin bootstrap in tests

A server started on an empty database prints one line, `first-admin setup: open <url>/bootstrap/<token> ...`. In tests read
it with `s.bootstrapToken()`; GET `/api/bootstrap/<token>` is 200 until the form is posted, then 410 forever. A database
that already has a workspace (`createPersonas`) prints nothing.

## Mail

`s.mailer` is `createMemoryMailer()`: `s.mailer.last('nadia@kahf.example')?.text` holds the reset or verify link
(`<publicUrl>/reset-password/<token>`, `<publicUrl>/verify-email/<token>`). In development mail goes to mailpit
(`MANYTHREADS_SMTP_URL=smtp://localhost:1025`, UI on :8025).

## The counting benchmark with real bots (`tools/bench/counting-hermes`)

Twenty bots share one card; each claims it, adds one line to its description and releases it, and the log must read 1 to 20 with no
gap, duplicate or second owner (spec §8). The version with no model is `packages/plugins/tasks/test/counting.test.ts`
(`pnpm test:runtime-rules`). The version with real models runs against a live site:

```
MANYTHREADS_LIVE_PASSWORD=... pnpm --filter @manythreads/tools-bench bench:counting:hermes -- [--dry-run] [--url …] [--alias fast] [--timeout 600] [--keep]
```

It signs in as a workspace admin (`MANYTHREADS_LIVE_EMAIL`, default omar@kahf.example), creates or reuses the team `counting-bench`, commits
`bots/counter-01 … counter-20/BOT.md` (managed placement, the `fast` alias, four tools: `tasks.read`, `tasks.claim`, `tasks.describe`,
`tasks.release`), waits until the team's Hermes pod knows all twenty profiles, makes a fresh card, wakes every bot with one message that
mentions them all, polls the card, checks the log and the card's history, writes `docs/perf/counting-hermes.md`, and archives the team so
the pod scales to zero. `--dry-run` signs in and reads only. The live site must already run a build that has `tasks.release` and
`tasks.describe`. Runs of different bots go side by side only up to `MANYTHREADS_RUN_CONCURRENCY` (6 by default), so with twenty bots the
wall time is several model rounds long, not the spec's 60 s for the no-model variant.

## The machine picker without a cluster (P19-08)

The Runners page's machine picker (`e2e/admin/runner-nodes.spec.ts`) and the bot-runners routes (`packages/plugins/bot-runners/test/nodes-api.test.ts`) run on a local double of the Kubernetes API, `startFakeK8s()` in `packages/test-utils`: it answers the lists of nodes, pods, Deployments and volume claims, and the server reads it when started with `NODE_ENV=test` and `MANYTHREADS_HERMES_PODS_TEST_K8S_URL`. The move of a pod's volumes (`hermes-pods/test/nodes.test.ts`: held, confirmed, expired or partial confirmation, an unverifiable target, a node whose object name differs from its hostname, a stopped pod with a `moving` mark) uses an in-memory Kubernetes double with a settable clock; the double of `startFakeK8s()` also takes the merge patch that writes the admin's confirmation on a claim and can fail one method (`failNext(1, 'PATCH')`). The migration clean-up is tested in `nodes-api.test.ts` by running the migration file against rows written without the checks. **No test runs a real move on a two-machine cluster**; the devbox has one machine. To try it by hand on a two-machine k3s (or two k3d nodes), set `botRunners.allowedNodes`, pick the second machine on the Runners page, and watch `kubectl -n manythreads-bots get pvc,pods -o wide` for the claims to be deleted and made again.

## The Claude sign-in without a login (P19-06, P19-07)
No real Claude login is used anywhere in the tests. `packages/plugins/bot-runners/test/fixtures/credentials.ts` makes a file of the real shape with canary strings;
the tests search every answer, event, audit row and log for the canary. `startFakeK8s` stands in for the cluster (the Secret is read back from it), the bridge
tests use `tools/agent-bridge/test/fixtures/fake-claude.mjs` (it answers `FAKE401` and `FAKELIMIT` prompts and rotates refresh tokens), and the Runners page uses
the mock transport. `e2e/admin/runners-claude.spec.ts` starts a stack with `MANYTHREADS_CLAUDE_PODS_TEST_K8S_URL` pointing at the double. It was written but not run in the
session that built it (no browser was allowed there); run it before relying on it.

## The runner security proof (P19-12)
`e2e/runners/` runs three specs on the `runners` stack (seed v19, with its own `startFakeK8s()`; `e2e/runners/support.ts` starts it and keeps the server log, `Stack.log()`).
`visibility.spec.ts` walks every `*Route` of `@manythreads/shared` under the runner and bot prefixes as a team lead, a member and a guest, on three teams and with made-up ids, and
searches every answer, header and bot page for the address, key, node, sign-in canary and Secret names; `canary.spec.ts` uploads made-up Claude and Codex files through the real
route and searches the log, answers, K8s calls and every `app` table for the canary, checks the DLP test box on each token shape, and that Remove sign-in deletes the state volume
then the Secret; `placement.spec.ts` has Nadia (promoted to Engineering lead; adding a bot stays an admin's job) change one bot's `runs_on` to a Hermes gateway, Claude Code, Codex
and an LLM gateway runner in turn and read the stand-in's answer (screenshots in `temp/screenshots/p19-12`). The Claude and Codex pods are reached through the test seam
`MANYTHREADS_CLAUDE_PODS_TEST_BRIDGE_URL` / `_KEY` (see [claude-pods](plugins/claude-pods.md)). The team-pod kind has no seam and is proved on the stage
(`tools/devbox/stage-runners-probe.sh`, [runners-live](runbooks/runners-live.md)). Run one spec file at a time:
`flock /tmp/manythreads-test.lock pnpm -C e2e exec playwright test runners/<name>.spec.ts --project=desktop --workers=1 --retries=0`.

## Stand-ins for the setup journey (P27-19)
Four small fakes let a browser test run the whole onboarding journey and the engineering chain without an account, a model or a cluster. Each has its own tests and a header comment.
- **Fake LLM, journey scenario and provider keys** (`tools/fake-llm`). `startFakeLlm({ scenario: 'journey', providerKeys: { good: ['sk-good'], noQuota: ['sk-empty'] } })`, or `--scenario=journey`
  with `FAKE_LLM_GOOD_KEYS` / `FAKE_LLM_NO_QUOTA_KEYS`. The journey scenario answers Brain's turn with `messages_search`, then `answer_post` citing the first hit (`[1]`); a turn with no tool gets one sentence
  with `journey-ok` (the wizard's test turn). With provider keys the stand-in checks the `api_key` the platform pushed with the alias: a good key answers, an unknown key is `401`, a key without quota `429`,
  an alias that was never pushed `400`. A spec wires it as `e2e/runners/placement.spec.ts` does: `llm = await startFakeLlm({ masterKey: 'sk-fake', ... })` and the stack env `MANYTHREADS_LITELLM_URL=llm.url`, `MANYTHREADS_LITELLM_MASTER_KEY=sk-fake`.
- **Fake ACP agent: tool calls and per-bot scripts** (`tools/fake-acp-agent`). Two actions: `{ do: 'mcp', tool, args, store? }` is a real `tools/call` at the session's own MCP address with the run's bearer
  header (shown as a step; a refusal is a failed step and the script goes on), and `{ do: 'run', command, store? }` runs a command in the session folder (`mt-publish`, `git`). `{{var:name.path}}` reads what `store` kept,
  `{{promptId}}` is the first id in the prompt (the card the bot was woken with). `chainScript(slug)` / `writeChainScripts(dir)` (`src/chain.ts`) hold one script per bot of the Engineering chain
  (engineer: board, plan, two cards, to-do list, hand-off; the others claim, hand on; committer: `mt-publish`; the last completes the card), each ending with the text `<slug>: ... chain-ok`.
  "The bot `engineer` answers with script X" is one bridge profile per bot (`engineering--engineer`) whose `acp.args` end with `--script=<dir>/engineer.json`; `e2e/runs/support.ts` shows the bridge and the claude-pods test seam.
- **Fake git host** (`tools/fake-git-host`). `const host = await startFakeGitHost({ token, owner, repos })` → `{ apiUrl, gitUrl, remoteUrl(repo), calls, gitCalls, github, branchHead(repo, branch), stop }`. The REST side is the
  GitHub double of `packages/test-utils` (`GET /user`, `GET /repos/<o>/<r>` with `permissions.push`, pull requests): point `MANYTHREADS_TEST_GITHUB_API` or a project's API base at `apiUrl`. The git side is real
  (`git http-backend`): `git clone` and `git push` against `remoteUrl(repo)` with the token as the password; a wrong token is `401`, a read-only repository refuses the push. The test process is the host's process: run
  `git` from a spec with an async spawn, never `spawnSync`, or the host cannot answer.
- **Claude pod sign-in** (`deploy/images/claude-pod-fake`). The image carries the fake ACP agent as `claude-agent-acp` and `codex-acp` (`node tools/fake-acp-agent/bundle.mjs <staged folder>/fake-acp-agent.mjs` makes the one file the
  image copies). The agent starts signed out; its terminal sign-in (the Runners page and the wizard run it through the bridge) accepts the one code in `FAKE_SIGNIN_CODE` (default `stand-in-code#stand-in`) and refuses any other
  with the real program's words; after the code a prompt runs. `tools/fake-acp-agent/test/pod-signin.test.ts` runs the wrappers exactly as the pod does.

## The run card and the to-do card (P25-11, P25-12)
`e2e/runs/run-card.spec.ts` runs on the `runs` stack (seed v25: seed v19 plus the Engineering bots `run-demo`, `run-lead` and `run-helper`, placed on the seeded Claude Code runner;
`packages/test-utils/src/seed-runs.ts`). `e2e/runs/support.ts` starts a real agent bridge in the test process whose profiles (`engineering--<bot>`) start `tools/fake-acp-agent`, and points
the stack at it through the test seam of claude-pods; `e2e/runs/scripts.ts` holds what the fake agent does in each run (set with `world.script(...)` before a person asks). The spec
covers: working, a helper, a plan, a question, Yes, done and folded, then a reload (the record is read from the server); Stop (and "Stopped by" after a reload); a failed run;
and a to-do list written by the orchestrator through its own `tasks.todo` endpoint, an item that follows a card (handed on, then done by a person), All done, and the "is working"
chip in the channel. The fake agent has no MCP client, so the list is written by the spec with the bot's own token while the bot's run is open (it is attributed to that run, as in
production). The look's edge cases have their own runs: `EDGE` (Starting before the first step, Arabic and long words, five helpers with two folded behind "+2 more", a failed
step, the step list and the plan open, the view menu's Trace and Summary, and the page's clock moved two hours on) and a 30-item list (finished items folded, the pin once the card
scrolls away). Screenshots (light, dark, 390 px) go to `temp/screenshots/p25-12` (git-ignored). Run it alone:
`flock /tmp/manythreads-test.lock pnpm -C e2e exec playwright test runs/run-card.spec.ts --project=desktop --workers=1 --retries=0` (the web client must be built: `pnpm --filter @manythreads/web build`).
The spec starts its own stack, so the shared servers and sign-ins of the main config's global setup are not needed: a config of a few lines with `testMatch: 'runs/run-card.spec.ts'`,
one `desktop` project and no `webServer` or `globalSetup` runs it in about half the time.

## The task view in the channel, the dock and opening a bot (P29-09, P29-12, P29-13)
`e2e/runs/channel-task-view.spec.ts` uses the same `runs` stack and fake agent. It proves, in a real browser: the run card and the pending question under a thread root in the channel with no reload;
Yes from the channel; no request of its own for the thread (`/api/threads/<root>/runs|watch|todo`) and at most two channel lease PUTs in the first seconds; Hide, the chip and its memory across a reload;
Yes and No as two equal 44 px buttons on one row at 390 px with nothing scrolling sideways; the orchestrator's to-do list appearing, ticking and saying "4 of 4 done" under the root; Stop from the channel
("Stopped by Nadia", again after a reload); the thread opened at the side (the channel keeps a chip, the dock above the composer holds the question and nothing repeats it in the replies or the run card; the strip is
the lowest thing in the dock and folding the dock keeps it on screen; at 390 px the dock starts folded to one line). Pictures (light, dark, 390 px) go to `temp/screenshots/p29` (git-ignored).
`e2e/bots/open-bot.spec.ts` covers the sidebar click (chat for a bot that allows chatting, "No chat is available with <bot>." for one that does not, the Bot settings button for an admin only, 44 px at 390 px, and the
old `?tab=` address redirecting to `/settings`). Run both without the main config's global setup, with a config of a few lines (one `desktop` project, `testMatch` of those two files, no `webServer`):
`flock /tmp/manythreads-test.lock pnpm -C e2e exec playwright test -c <that config> --project=desktop --workers=1 --retries=0` after `pnpm --filter @manythreads/web build`.

## The Threads view: list, filter, grid (P29-16, P29-17, P29-18)
`e2e/runs/threads-view.spec.ts` uses the `runs` stack. Two real threads: one where the lead bot keeps a to-do list and a colleague names Nadia (a mention older than the latest reply), one where the demo bot asks to run a command.
It proves: the row's one line of progress ("1 of 4" and the item being worked on, then "2 of 4" after a tick with no reload), the "Needs you" chip and group, the mention block first and the latest-reply block after it, the
reply that is only a reply having no mention block, no request per row (only the three `/api/thread-batch/*` reads), the filter (words with the match marked, `?q=` in the address and Escape clearing it, a word only an older reply
holds found by the server, `@name`, an unknown name saying so, the address opening with the filter filled, "Needs you first" off giving plain time order), then the grid (the toggle remembered across a reload, cards at least 300 px wide,
the question with its buttons on the card and Yes there taking it away, a card opening the thread with a way back), and last every look (Graphite, Linen, Harbor; light and dark; list and grid; 1440 and 390 px) with nothing
scrolling sideways. Pictures go to `temp/screenshots/p29` (git-ignored). The web client must be built first (`pnpm --filter @manythreads/web build`); run it with a config of a few lines (one `desktop` project, `testMatch: 'runs/threads-view.spec.ts'`,
no `webServer`): `flock /tmp/manythreads-test.lock pnpm -C e2e exec playwright test -c <that config> --workers=1 --retries=0`. Unit and component tests: `clients/web/test/inbox-rules.test.ts`, `inbox-work.test.ts`, `threads-row.test.ts`.
The same spec also has the Columns layout (P46-07): three whole thread views across the strip, the others placeholders, scrolling right loads more, the choice kept across a reload, and a phone showing the list only. Pure rules in `clients/web/src/inbox/columns.ts` (test `clients/web/test/thread-columns.test.ts`).

The same spec ends with the sidebar's Threads entry (P29-19): its badges in the order mentions (an @), unread, tasks in progress; its name and tooltip in words ("Threads, 2 mentions, 5 unread, 3 tasks in progress");
a run starting adding one to the tasks and a message naming Nadia adding one to the mentions with no reload and no polling; the sidebar in four looks (Graphite, Linen, Harbor, Classic, light and dark) and the 390 px drawer, where one badge and a dot show.

`e2e/runs/thread-rail.spec.ts` (P29-21) drives the thread's side rail (docs/plans/channel-task-view.md section 10e) on the same `runs` stack: the toggle (closed first, `aria-expanded` and `aria-controls`, the rail a
named complementary landmark), the rail beside the messages and 300 px wide on a 1440 px screen, the bot's list as a timeline (the step in progress marked with its stage and the run's line, "2 earlier steps" folding after
a tick that arrives with no reload, a blocked step turning the stage to "Waiting"), the dock keeping one line of the to-do while the rail is open, the choice remembered across a reload, the x and Escape closing it, then
Outputs (a picture attached by another person appears with a lazy preview whose alt text is its file name, the two newest pictures as previews and the older picture and the PDF in the list, the count, a preview opening
the viewer), and last the rail in Graphite dark and Linen light at 1440 px (beside), 1100 px (over the messages as a sheet: the thread's pane is about 430 px there) and 390 px (a bottom sheet with a 44 px close button),
with nothing scrolling sideways. Build the web client first, run it with a config of a few lines as above (`testMatch: 'runs/thread-rail.spec.ts'`). Component tests: `clients/web/test/thread-rail.test.ts` (stage, timeline
folding, the Outputs plan, what is remembered with a blocked storage, the rail drawn) and the rail case in `thread-dock.test.ts`; the route: `packages/plugins/threads/test/threads.test.ts`.
Unit and component tests: `clients/web/test/threads-badges.test.ts`. The shell has no collapsed rail: the narrow layout is the drawer, so "compact" is the 390 px rule.

`e2e/runs/themes.spec.ts` (P28-07) uses the same stack and the same kind of config: it opens the thread of a working run card and a to-do card as Nadia in each theme (Graphite, Linen, Harbor and Classic) and
mode, set through `PUT /api/me/appearance`, and checks the loaded fonts, the face of the team name, the contrast of the words in both cards, and that nothing scrolls sideways at 390 px; then it opens
Settings → Appearance in three looks. Pictures go to `temp/screenshots/themes` (git-ignored; `MANYTHREADS_THEME_SHOTS` moves them). `e2e/shell/theme.spec.ts` covers the picker, the saved choice, and a reload with no flash of another look.
`e2e/shell/appearance-menu.spec.ts` (P30-02) covers the Appearance submenu of the gear menu: a palette and a mode picked from it are drawn, saved and kept after a reload, the hover preview, the keys and focus, and the 390 px drill-down; it also takes the pictures of the open submenu (Graphite dark, Linen light; 1440 px and 390 px) into `temp/screenshots/p30` (`MANYTHREADS_P30_SHOTS` moves them). It starts its own stack; run it like the run-card spec above.
