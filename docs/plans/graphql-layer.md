# Faster screens: GraphQL, REST, or a mix (plan, P51)

Revision 3 (2026-12-09). Draft for the owner. Builds on `docs/plans/performance.md` (P50, revision 3) and its raw data in `/tmp/claude-0/s/603841846368/scratchpad/perf/`. Revisions 1 and 2 were each reviewed by an independent agent; the last section says what changed and where the plan disagrees.

**Summary.** GraphQL is a query language for APIs: the browser describes everything a screen needs in one request, and the server answers in one response. **We recommend not building GraphQL now.** We also recommend not making "fewer requests" the goal. The goal should be **the time until a screen's content is drawn**, with the request count as a side measure.

The server's own log of a cold channel load shows why.
- The whole burst of about 70 API calls is over in 1.2-1.4 s.
- The channel's messages take 247-391 ms of server time inside that burst, against about 35 ms on an idle server and 62 ms during an in-app switch.
- The channel's own reads reach the server 290-540 ms after the session check. About 150-370 ms of that is a gap between the channel list leaving the server and the channel's reads arriving: two trips through Cloudflare plus work in the browser.

So the page waits because about 70 calls all start at once and slow down one Node process, and because the browser waits once more before it asks for the channel. Merging requests does not change either cause. Starting the messages first and holding back what the screen does not need does.

Order of work:
1. **Messages first** (3-4 person-days): ask for the messages before anything else, and hold back the onboarding card, admin reads and the less urgent sidebar reads until the messages are drawn.
2. **Measure properly** (4 pd), including the time outside Fastify.
3. **Remove waste and merge calls inside one plugin** (8-10 pd).
4. **One shared query cache** (12-16 pd; TanStack Query proposed).
5. **Load order and the sidebar kept on disk** (5-6 pd).

A batch endpoint (8-10 pd) is built only if a prototype A/B test shows that it shortens the time until messages are drawn. A GraphQL spike (8-10 pd) runs only if the owner wants GraphQL tested anyway. Full GraphQL is not worth it today; section 5 lists what would change that.

**Terms.**
- *p50 / p95*: the time that half, or 95 %, of requests finish within.
- *RLS* (row-level security): the database filters rows by who is signed in.
- *ETag / 304*: a fingerprint of an answer, and the "not modified" reply that comes with no body.
- *brotli*: the compression the site uses.
- *MCP*: the protocol bots use to call the site's tools (`/mcp`).
- *codegen*: a build step that writes types from a schema.
- *persisted operations*: the server accepts only queries it already knows by a hash.
- *pd*: person-days.

## What was built (owner's decision, 2026-12-11: no GraphQL for now)

- **Messages first** (`clients/web/src/app/firstContent.ts`, `screens/ChannelView.tsx`).
- **Views** (`packages/server/src/views.ts`): `GET /api/views/channel/:channelId` (11 reads, one JSON line each as it finishes) and `GET /api/views/setup`
  (all the setup card's facts). Each read runs through its own route with `app.inject`, as the caller: the same refusals, rate limit, guard and
  row-level security. This differs from section 3 B (no direct dispatcher, no `composable` mark): it costs a few milliseconds more per read and adds
  no second path to authorization. At most 4 reads of one view run at once.
- **Cache** (`clients/web/src/api/readCache.ts`): TanStack Query's cache under the API client, not under `useQuery`, so no screen was rewritten and no
  two loaders can share a key. A write by this tab or any live push makes everything old.
- **Not built:** sidebar data on disk, `/boot.js`, the sidebar and thread views, merged presence and notification routes, the measuring harness (P51-02).

## 1. Facts that shape the answer

| # | Fact | Source |
|---|---|---|
| F1 | Browser to Cloudflare is **HTTP/2** (HTTP/3 is also offered), so the calls of a load share one connection. Each call still passes Cloudflare (about 50 ms each way when idle, measured with `curl`), Traefik, the web pod's nginx and **one** Fastify process (`replicas: 1`). | `curl` 2026-12-09; `values.yaml` |
| F2 | **What the server log shows for a cold load** (four loads in `perf/server3.log`, about 19:47; times are when each request reached the server, counted from `/api/session`): the channel directory is answered by +145-173 ms; the channel's reads arrive at +290-540 ms; `messages` takes 247-391 ms of server time (35 ms idle, 62 ms in a switch); the last call (the preview image) finishes at +1.19-1.39 s. The "4.0 s until the network is quiet" in `cache.json` is the harness's own waiting (`networkidle` plus 1.5 s, `cache.mjs:9`). | `perf/server3.log`, `perf/cache.mjs` |
| F3 | **An in-app switch** takes 187-690 ms at the server from its first request to its last, and the messages are ready 81-123 ms after the first request. The "1.6-1.7 s" in `cache.json` is the harness's waiting again. Switches are already fast; cold loads are not. | same |
| F4 | The browser sees each call about 200 ms slower than the server does (median per call, from comparing the two logs). The difference is Cloudflare, Traefik, nginx and the wait before Fastify starts its clock: Fastify's `responseTime` starts at `onRequest`, so time spent queued on a busy event loop before that never shows. | `cache.json` against `server3.log` |
| F5 | Every route runs in its own transaction: `withActor` sends `BEGIN`, sets the actor for RLS, runs the queries and sends `COMMIT` (`build-server.ts:563`, `with-actor.ts:63-101`). Before it, `onRequest` (`build-server.ts:193-235`) checks the session, CSRF (a guard against requests forged by other sites), the must-change-password and second-step refusals, and the rate limit. Many GET handlers open **further** transactions of their own (for example `ctx.db.system` in `link-preview/src/routes.ts:134`). | code |
| F6 | **Reads are 94 % of calls and 94 % of server time** (window 1: 13,287 GETs of 14,420 completed requests, 752 of 796 s). | `perf/w1/server2.log` |
| F7 | **The traffic weights come from the load generator**: one owner account, full page reloads (173 sessions in 10 minutes), and a checklist card never put away. Sidebar reads and onboarding reads are over-weighted compared with real use. | performance.md §1 |
| F8 | The **onboarding card** is shown only to admins (`shell/SetupCard.tsx:32-35`) and only until it is put away (`useOnboarding.ts:82`). It makes 7 reads of its own plus 3 per team, for up to 8 teams (`MAX_TEAMS_READ`, `useOnboarding.ts:64`): 16 reads with 3 teams, 31 with 8. It assembles its facts in the browser **by design**, because a plugin cannot read another plugin's tables (MISTAKES.md, P10-01). | code |
| F9 | Some refetches are deliberate. The Chat badge, the Threads list and Summaries put the unread-threads counter in their cache key, because the counter is the only "an answer arrived" signal there is (`screens/chat/unread.ts:10-15`, `ThreadsInbox.tsx:141`, `useSummaries.ts:69`). A 404 from `runs/:id/origin` means "nothing to show" and is kept per run (`RunOriginCard.tsx:14-30`). | code |
| F10 | Plugins reuse each other only through a route or an SDK service (conventions.md). A single gateway must call **whole route handlers**, so field selection saves bytes and not database work, unless every plugin registers read services in a new SDK extension (about 1 pd per plugin, ~40 plugins). | conventions.md |
| F11 | The "door" that lets the server call its own routes as a person (`act-door.ts`) costs **more** than a request: an extra system query (`:92`) and a full `app.inject` (`:100`). It is not a batch path. | code |
| F12 | About 694 routes (266 GET, 428 writes) in 63 plugins; about 60 carry `readOnly`. 286 e2e spec files, 32 of them in the `api` project. `useQuery` has 210 call sites in 132 files, and hand-written stores fetch outside it (`presence/store.ts`, `notifications/store.ts`, `channels/store.ts`, `linkpreview/store.ts`). | code |
| F13 | Live updates come over one WebSocket per tab (`/ws`, `build-server.ts:348`; `realtime/socket.ts:223`), plus watch leases on a channel or thread (`taskview/channelTasks.ts:244`, `runs/threadRuns.ts:171`; at most 8 per person, `activity-routes.ts:286`). A reload does not release its leases. | code |
| F14 | The page's CSP (Content Security Policy: the rules for which scripts may run) allows only scripts from our own files, with no inline scripts (`packages/server/src/web-static.ts:28`, the same in `nginx.conf`). That is why `/theme-boot.js` is a separate file. | code |

## 2. Inventory: what each frequent screen calls today

Frequencies in window 1 (weighted by the generator, F7): 173 full loads, about 90 channel switches, 68 thread opens, 63 Threads lists, about 25 Summaries, 56 searches and 41 call-card reads. Search is one call whose cost is SQL (P50 Phase 3). DMs (`shell/views.tsx:74`) and the meeting chat (`screens/chat/MeetingRows.tsx:31`) reuse `ChannelBody`, so they make the switch calls minus boards. **P51-02 re-weights all of this with member and guest accounts and mostly in-app navigation.**

Kinds:
- **S**: shell (the sidebar and header, the same on every screen);
- **C**: data of the screen itself;
- **R**: a repeat of a read already made in this load;
- **O**: the onboarding card's own reads;
- **Wr**: a write.

### 2.1 Cold load of a channel (`/t/engineering/c/dev`): 69 calls, about 83 KB of JSON plus one 88 KB preview image; the server is done after 1.2-1.4 s

| Calls | Kind | Made by |
|---|---|---|
| `session` | S, everything waits for it | `app/session.tsx:39` |
| `teams` | S | `shell/Shell.tsx:55` |
| `teams/:t/channels` (directory; name → id) | S, the channel waits for it | `shell/channelFeed.ts:34`; `screens/ChannelView.tsx:58-62` |
| `dms`, `read-state/summary` | S | `dms/store.ts:27`; `channels/store.ts:581` |
| `presence/people`, `presence/me` (+1 R), `presence` | S (one plugin) | `presence/store.ts:120`, `:155` |
| `notifications/summary`, `notifications` (10 KB), `notifications/levels` | S (one plugin) | `notifications/store.ts:170`, `:186`; `levelsStore.ts:44` |
| `bookmarks/keys`, `custom-emoji`, `meetings/live`, `meetings/spaces`, `sidebar-prefs` | S | `bookmarks/store.ts:130`; `customEmoji.ts:29`; `meetings/store.ts:345`; `meetings/spaces.ts:12`; `sidebarPrefsStore.ts:89` |
| `roster`; `bots` (x3: 2 R) and `bot-runners` (x2: 1 R) | S | `channels/hooks.ts:61`, `:66`; onboarding |
| `projects` (x3: 2 R) | S | `shell/ProjectsSection.tsx:25`, `ChannelView.tsx:84`, onboarding |
| `threads/counts`, `threads/running` (x2 each: 2 R; two plugins) | S | `inbox/useThreadsBadge.ts:40-41` |
| `approvals/summary`, `bots/brain/conversations` (Chat badge) | S | `approvals/count.ts:21`; `chat/unread.ts:15` |
| `admin/attention`, `hermes/connections` | S (admin) | `AttentionBar.tsx:32`; `bots/availability.ts:80` |
| `workspace/onboarding`; `workspace`, `admin/bot-runners`, `admin/bot-servers`, `templates`, `oidc/providers`, `llm/providers`, `llm/aliases`, `llm/alias-tests`; per team `bots`, `projects`, `runners` | O (16 with 3 teams) | `useOnboarding.ts:80-156` |
| `channels/:id` (+1 R) | C | `ChannelView.tsx:81` |
| `channels/:id/messages` (13 KB) | C, the first thing drawn | `channels/store.ts:492` |
| `read-state`, `members`, `bookmarks`, `files`, `boards` | C | `ChannelView.tsx:137`; `MembersButton.tsx:12`; `ChannelLinksBar.tsx:27`, `:99`; `ChannelView.tsx:88` |
| `todos`, `approvals/pending`, `active-runs`; `PUT watch/:lease` | C; Wr | `taskview/store.ts:7-9`; `channelTasks.ts:244` |
| `scheduled-meetings`, `scheduled-messages`, `drafts` | C | `ScheduledChip.tsx:23`; `scheduled.ts:88`; `serverDraft.ts:145` |
| `link-previews` (needs message ids), then the image | C, after messages | `linkpreview/store.ts:138` |
| `runs/:id/activity` (needs a run id) | C, after active-runs | `runs/store.ts:8` |

Totals: 26 shell, 16 onboarding, 16 channel reads plus 1 write, and 10 repeats. Waste is 26 of 69 (38 %). **What waits for what:** `session` → directory → (gap, F2) → the channel's reads, slowed by the burst → `link-previews` and `runs/:id/activity` → the image.

### 2.2 Channel switch, DMs and meeting chat: 17-18 calls, 12-25 KB, server done in 0.2-0.7 s

Reads: `channels/:id` (x2), `messages`, `read-state`, `members`, `bookmarks`, `boards` (x3, `ChannelView.tsx:88`, `Composer.tsx:611`), `todos`, `approvals/pending`, `active-runs`, `scheduled-meetings`, `scheduled-messages`, `drafts`, `projects` (R), then `link-previews` and `runs/:id/activity`. Writes: `PUT watch` plus a renewal. The messages are ready 81-123 ms after the first request.

### 2.3 Thread open (panel): 15 calls

| Calls | Kind | Made by |
|---|---|---|
| `threads/:id` (6 KB) | C, the first thing drawn | `channels/store.ts:534` |
| `threads/:id/todo`, `/approvals`, `/runs`, `/files`, `/pull-requests` | C | `todo/store.ts:5`; `QuestionStrip.tsx:22`; `runs/store.ts:6`; `ThreadRail.tsx:29`; `ReviewLine.tsx:15` |
| `runs/:id/origin` x7 (404, F9; repeated by reloads) | C | `RunOriginCard.tsx:20` |
| `channels/:id` (x2), `link-previews`, `drafts` | C | `ThreadPanel.tsx:180`; `linkpreview/store.ts:138`; `serverDraft.ts:145` |
| `PUT threads/:id/watch/:lease`, `POST read-state/mark` | Wr | `threadRuns.ts:171`; `ThreadPanel.tsx:223` |

### 2.4 Threads list: 13 calls, plus the thread it opens

`later`; `teams/:t/threads` (12 KB) x2, the second because mark-read moves the counter in its key (F9); `thread-batch/runs|todos|approvals` (`inbox/useInboxWork.ts:38`); `read-state/summary`; `brain/conversations`.

### 2.5 Summaries: 11 calls, 30 KB

`me/action-items`, `approvals`, `teams/:t/threads`, `appointments` (`useSummaries.ts:65-72`); `notifications/summary`; `notifications` x2 (`store.ts:186`, `:198`); `meetings/spaces`; `threads/counts`; `threads/running`; `PUT threads/:id/watch`.

## 3. The options

Kinds of cold load:
- (i) **first visit**: nothing kept in the browser;
- (ii) **revisit**: within the staleness window, with the allowed sidebar data on disk.

Times are what the screen shows; counts are reads + writes. All figures are estimates until P51-02.

| | 0. Messages first | A. Client fixes (+0) | B. Streamed batch (+A) | C. GraphQL, hot screens (+A) | C-full. Generated gateway, all reads | D. Everything on GraphQL |
|---|---|---|---|---|---|---|
| What it changes | order only | waste, repeats, cache, disk, same-plugin merges | fewer requests and hooks | one request per screen; follows dependencies | as C, for all ~265 reads | as C, plus writes |
| Messages drawn, cold (i) | most of the burst slow-down gone (messages ~35-60 ms at the server, not 250-390) | plus the 10 repeats and 16 onboarding reads gone | unknown; A/B prototype decides | removes one browser wait (directory → channel) | as C | as C |
| Requests, cold (i) | 69 (later ones deferred) | ~37 | ~6-8 | ~4-5 | as C | as C |
| Requests, switch | 17-18 | ~14 (≤ 2 if in memory) | 3-4 | 2 (query + lease) | 2 | 2 |
| Effort | 3-4 pd | 25-32 pd | +8-10 pd | spike 8-10 pd, then 20-25 pd | 45-60 pd, which includes C's generator and limits | 300-450 pd |
| Risk | low | low | low-medium | medium | medium-high | high; REST stays anyway |

### 0. Messages first (the cheapest win)

- Start `messages` (and, for a thread, `threads/:id`) as soon as the channel's id is known.
- Hold back these reads until the first messages are drawn: the 16 onboarding reads, admin reads (`attention`, `hermes/connections`), and the less urgent sidebar reads (`notifications` list, `meetings/spaces`, `templates`, `custom-emoji`, `brain/conversations`, `approvals/summary`).
- This removes most of the 7-10x slow-down of `messages` inside the burst (F2). It needs no new server code.

### A. Client fixes

- **Repeats and waste:**
  - one shared cache (below);
  - the onboarding card keeps its "N of M" count (`SetupCard.tsx:49`) and reads its facts only when unfolded, on the wizard, or after a relevant event;
  - an "answer arrived" event over `/ws` replaces the counter keys (F9);
  - a run says whether it has an origin, taken from the run's own row (its trigger), so the card asks only when there is one. This is in place of P50 1.1's "embed the origin": the origin belongs to the webhooks plugin, and embedding it in the run would cross a plugin boundary;
  - leases are released on `pagehide` with `fetch(…, {keepalive: true})`, with a per-tab cap of 8 and a per-person ceiling of 24.
- **Merges inside one plugin** (no boundary broken; the `thread-batch` routes are the existing pattern):
  - `presence`, `presence/me`, `presence/people` → 1 call;
  - `notifications/summary`, the bell window, `levels` → 1 call.
  - Saves about 4 calls per load and about 2 pd.
  - Not mergeable: `threads/counts` (threads plugin) with `threads/running` (runtime-hermes plugin).
- **Shared query cache.** `useQuery` keeps its signature. **TanStack Query 5** (MIT, about 13 KB brotli, against the 940 KB bundle and P50's 300 KB target) is the proposed default; our own store is the exception, because de-duplication, stale-while-revalidate, garbage collection, races and invalidation together go well past 300 lines. Requirements, whichever is chosen:
  - typed key factories, plus a check that fails when one key is mapped to two loaders;
  - a written migration list of the hand-written stores (F12);
  - a **generation number per key**, so an answer that started before a person change or an invalidation is dropped when it lands;
  - invalidation by `/ws` events, refresh on focus (from P50), and an explicit "my own write touches these keys" map for the about 20 writes the hot screens make. The other 400+ writes rely on their events.
  - Owner decision Q7.
- **Load order.**
  - A separate `/boot.js` (the CSP forbids inline scripts, F14) starts `session` and the reads of the channel in the address bar before React mounts, and hands the promises to the bundle through one global.
  - Prefetch on hover after 150 ms; keep the last 5 channels in memory.
  - A by-name messages route (about 2 pd) would remove the directory wait on a first visit. It is built only if P51-02 shows that level is still long after 0.
- **Sidebar data on disk** (IndexedDB, the browser's on-disk store), limited to the eight routes performance.md §4 allows:
  - teams, team bots, projects, runners, roster, channel directory, sidebar prefs, workspace;
  - plus the onboarding summary (a count only);
  - never `notifications` (they quote messages), `dms` or `presence`.
  - The data is keyed by person, workspace and a **cache schema version**, not the build, because deploys happen several times a day.
  - It is wiped on a 401, on sign-out, when the person changes, and after 7 days. Other tabs are told through `BroadcastChannel` (a browser channel between tabs of the same site).
  - Shared computers: see owner decision Q4.
- **Skipped, with reasons:**
  - pushing a sidebar snapshot in the `/ws` hello: the socket opens after the bundle, so it cannot beat `/boot.js`;
  - 103 Early Hints: assets are already immutable;
  - server coalescing of identical reads: after the client de-duplicates, only multi-tab repeats remain;
  - nginx upstream keepalive: it needs an `upstream` block and a change to the socket-upgrade `map` (`nginx.conf:2`, `:14-22`), for under 1 ms inside the cluster.

### B. Streamed batch endpoint (built only if the prototype wins)

- `POST /api/reads` takes up to 25 reads. It is for persons only. The outer request passes every `onRequest` check once.
- The dispatcher calls each route's guard and handler **directly**, never through the door. It validates input and output with the route's Zod schemas.
- **One read-only transaction per read.** The reads are spread over **at most 3 app-pool connections per batch** (one Postgres connection runs one statement at a time, so a single connection would put a slow read in front of the others). The process allows at most 6 batch connections at once; the pool has 10 (`pool.ts:44`).
- Rules for routes marked **`composable: true`**:
  - they must pass a test that runs them inside `READ ONLY` (GET handlers that write, for example through get-or-create, fail with error 25006 and are not composable);
  - they must not open a nested `ctx.db.as` (a second app-pool connection), checked by a test;
  - `ctx.db.system` uses its own pool and is allowed;
  - they must not read the session id or set cookies.
- Each answer is streamed as an NDJSON line (one JSON object per line) as soon as it is ready, with `X-Accel-Buffering: no` and `Cache-Control: no-transform`. The stage passes only if the lines arrive one by one **through Cloudflare on the live site**. Traefik and Cloudflare are on the path too, and the MCP stream needed `proxy_buffering off` (`nginx.conf:44-48`).
- **Gate:** a prototype on the cold channel load and the switch, A/B against Stage A, on the same host. It goes ahead only if the median time until messages are drawn is ≥ 15 % better, with ≥ 30 runs per arm and 95 % intervals. A per-request millisecond threshold measured inside Fastify would miss the time outside it (F4).

### C. GraphQL read gateway on the hot screens (the mix)

- Queries only, persisted operations only. Resolvers call the B dispatcher, so the same guards and RLS apply and the gateway never touches a table.
- Types are generated from the shared Zod schemas, with a CI diff.
- A partial selection fails the full `.strict()` schemas the client parses with. Codegen therefore writes one schema per operation (`.pick()`); free-form JSON fields (`z.record` in `bots` and `templates`) become a JSON scalar, which cancels field selection for the biggest payloads. About 3 pd in the spike.
- **Its one structural edge:** following a dependency inside one request (name → id → messages → previews). On a first visit that removes the browser wait of F2. After Stage A, the boot script and the by-name route remove most of it too.

### C-full and D

- **C-full:** every read through a generated gateway, REST for writes, bots and integrations (as GitHub runs REST v3 beside GraphQL v4). 45-60 pd, including C's generator, limits and parity tests, but not Stage A.
- **D:** also moves writes, the plugin contract, MCP and app-api (which name REST routes), the bridge, runners, webhooks, OAuth, guest links, the Slack-compatible API, `/openapi.json`, tools and 286 specs. REST cannot be retired. Not recommended.

### Libraries (Node 22, Fastify 5, Zod 4, React 19, Vite 7)

| Need | Choice | Why / why not |
|---|---|---|
| Client cache | TanStack Query 5.108 (MIT) | proven race and garbage-collection handling; about 13 KB |
| GraphQL engine and server | `graphql` 17.1, `mercurius` 16.14 (both MIT) | mercurius is built for Fastify, so our hooks run unchanged. `graphql-yoga` 6.2 and `@apollo/server` 5.5 (MIT) are heavier fits |
| Schema | generated from Zod | Pothos 4.18 (ISC) would be a second source; TypeGraphQL needs classes and is a release candidate; Nexus has had no release since 2023 |
| GraphQL client | codegen 8.0 (MIT) plus `api/client.ts` | keeps CSRF, the 401 path and the mocks. urql 5 + graphcache 9 is about 25-30 KB; Apollo Client 4.3 is about 40 KB + `graphql` |

## 4. Hazards

| Hazard | Handling |
|---|---|
| N+1 (one database call per list item); DataLoader (a per-request merger of such calls) under RLS | Handlers already return lists. Any memo is per operation and per actor. |
| Connections | ≤ 3 per batch and ≤ 6 for all batches in the process; no nested `ctx.db.as`; a `READ ONLY` test for every composable route. |
| Authorization on every field | The route's own guard and handler run as the person. A **parity test** compares each composable route with REST for owner, member, guest, a suspended person, a must-change-password session and a second-step-required session; a bot must be refused. |
| Rate limits | Each inner read counts against its own route's limit under the outer request's key (`build-server.ts:138`); limits keyed by address use the real client address. |
| Abuse | Persons only; ≤ 25 reads; persisted GraphQL only; depth 6; no introspection (asking the server for its schema) in production. |
| CSRF | The batch is a `POST` with the CSRF header. A GraphQL `GET` reaches composable routes only, inside `READ ONLY` transactions. |
| Errors | The outer request answers 401 or 403 first, so `api/client.ts:204` still works. Inner reads keep the `ErrorEnvelope` (the REST error format); GraphQL puts `extensions.code` and `extensions.status` on each error and never quotes the request (MISTAKES.md, P16-06). |
| Late answers in the cache | A generation number per key; an answer for an older generation or another person is dropped. |
| Data on disk | The route list in §3 A only; schema version; wipe rules; `BroadcastChannel`; 7-day limit; the shared-computer choice. |
| Streaming through proxies | The live check through Cloudflare; `no-transform`; `X-Accel-Buffering`. |
| Timing headers | `Server-Timing` only on test instances or for admins; it tells a reader how long the database took. |
| What stays HTTP | Writes, uploads and downloads, sockets, the MCP stream, webhooks, OAuth, credentials, guest links, installers. |
| HTTP caching | A `POST` gets no 304, and a combined answer changes when any part changes. Per-route ETags (P50 Phase 4) stay the tool. |
| Observability | One log line per inner read (route pattern, parent id, time, bytes), so the P50 analyzer keeps working. |
| Zod as the single source; stale clients | Generated types, a CI diff, `.pick()` schemas. Operation manifests are kept for 10 builds or 30 days; an unknown hash answers `client_outdated`, and the page reloads at a safe moment. |
| Tests and mocks | `api/mock.ts` / `setTransport` (`api/client.ts:228`) answer the new paths; flags stay off until the shell, channel and thread specs pass with them on in CI. |
| Live updates | GraphQL subscriptions are out of scope; `/ws` feeds the cache. |

## 5. Recommendation

**Fix order and waste in the client; keep REST; build no GraphQL now.**

| Traffic | Where |
|---|---|
| Screen reads (GET, no writes, no session id) | REST through the shared cache, most important first; `composable: true` if B or C is ever built |
| Sidebar data | cache, plus disk for the eight allowed routes; refreshed by events, on focus and after the person's own writes |
| Messages, threads, to-dos, approvals | memory only |
| Writes, leases, mark-read, uploads, sockets, webhooks, OAuth, credentials, installers, guest links; bots, MCP, app-api, bridge, runners, tools, the Slack-compatible API | REST, always |

**Long term:** C-full is the only full option worth pricing, and today it buys little. Handlers return whole answers (F10), and the measured cost is load order and one busy process, not over-fetching. Decide again (P51-10, three months after Stage A) if any of these happens:
- a public or partner API is approved;
- a native mobile client is approved (today: Capacitor, the web app in a native shell);
- after Stage A, over-fetched bytes exceed 50 % of the JSON on the top 5 screens;
- more than 3 screens still wait on two dependent levels on a revisit;
- a GraphQL spike was run and won by its margin.

## 6. Delivery plan (P51)

**Relation to P50.** P51 takes over these P50 items, and P50 keeps the rest:
- Phase 0 items 1, 3 and 4 (the timing split, committing the harness and running it off the app's cores with three accounts, render marks);
- Phase 1 items 1 and 3 (leases and origin, `brain/conversations`);
- Phase 2 items 1-4 (cache, prefetch, disk, the bootstrap decision).

**P51 replaces P50's call targets** (≤ 25 per full load, ≤ 6 per switch; performance.md §6). A switch is already fast (F3). The time a page takes is decided by load order and the burst, not by the count. The new targets are time until messages are drawn, plus the counts below.

| Id | Scope | Files / packages | Tests | Rollback | Exit criteria |
|---|---|---|---|---|---|
| **P51-01** Messages first (3-4 pd) | start messages and `threads/:id` first; hold back the onboarding, admin and lower-priority sidebar reads until first draw | `channels/store.ts`, `ChannelView.tsx`, `SetupCard.tsx`, `AttentionBar.tsx`, the sidebar stores | unit test of the hold-back; e2e shell and channels | revert | `messages` server time on cold load ≤ 2x idle; messages drawn, cold (i), −30 % against today's server-log timeline |
| **P51-02** Measure and re-weight (4 pd) | commit `tools/bench/perf-session` (P50 0.3); generator off the app's cores; owner, member and guest accounts; mostly in-app navigation; browser request start times; nginx `$request_time`, `$upstream_connect_time`, `$upstream_header_time`; event-loop utilisation and CPU time per request; round trips and bytes per request; render marks; `Server-Timing` (test instances and admins only) | `tools/bench/`, `deploy/docker/nginx.conf` (log format), `packages/server/src/build-server.ts`, screens | header unit test | log format only | baseline per screen × account × cold (i)/(ii); browser-minus-server time split into its parts; re-weighted frequencies |
| **P51-03** Waste and merges (8-10 pd) | onboarding summary; "answer arrived" event; origin flag; lease release, per-tab cap and per-person ceiling; merged presence and notifications routes | `SetupCard.tsx`, `useOnboarding.ts`, `chat/unread.ts`, `ThreadsInbox.tsx`, `useSummaries.ts`, `RunOriginCard.tsx`; presence, notifications, runtime-hermes and runs plugins; events in `shared` | unit tests per item; e2e onboarding, threads, badge, 9 tabs against the lease cap | revert per item | admin cold load −16 calls (−31 with 8 teams); one Threads-list call per visit; 0 origin calls for runs without one; 0 lease 429s; −4 sidebar calls |
| **P51-04** Shared cache (12-16 pd; TanStack Query, or +4 pd for our own) | cache under `useQuery`; key factories; the one-key-two-loaders check; generations; focus refresh; own-write map for the hot screens; store migration | `app/useQuery.ts`, new `app/keys.ts`, the F12 stores | dedupe, generation, person-change and own-write tests; e2e | `localStorage` switch to the old hook for one release | no read twice in one load; cold (i) ≤ 40 calls |
| **P51-05** Load order and disk (5-6 pd) | `/boot.js`; hover prefetch; last 5 channels in memory; the eight routes on disk with the wipe rules and `BroadcastChannel` | `clients/web/public/boot.js`, `index.html`, `channels/store.ts`, `shell/channelFeed.ts` | wipe, tab-sync and schema-version tests; e2e person switch | flag off = no disk | messages drawn, cold (ii), −50 % and cold (i) −40 % against P51-02; switch from memory < 150 ms |
| **P51-06** Streamed batch (8-10 pd, only if its prototype wins) | §3 B | `packages/server/src/reads.ts`, `packages/sdk/src/types.ts`, `api/client.ts` | parity; `READ ONLY` and no-nested-transaction tests; limits; one failing read leaves the rest; live streaming check through Cloudflare | flag `MANYTHREADS_READ_BATCH` | the §3 B gate; 0 parity differences; lines arrive one by one on the live site |
| **P51-07** GraphQL spike (8-10 pd, owner's choice) | the cold first visit of a channel: channel by name → messages → previews in one operation | `packages/server/src/graphql/`, a generator in `tools/`, `ChannelView.tsx` | parity, limits, generator diff | flag; deleted on no-go | **Go** only if messages drawn on cold (i) is ≥ 20 % better than the best non-GraphQL arm, with ≥ 30 runs per arm and 95 % intervals; 0 parity differences; ≤ 15 KB brotli more bundle. The result is recorded either way |
| **P51-08** GraphQL on the hot screens (20-25 pd, only after a go) | sidebar, channel/DM, thread, Threads list, Summaries; manifests; `client_outdated` | as P51-07 | e2e with the flag on; visual baselines; stale-bundle test | flag per screen | −20 % time to first content against the best arm |
| **P51-09** Security review (2 pd per new path or flag) | the checklist below, by a separate reviewer | n/a | n/a | n/a | every item answered |
| **P51-10** Re-decision (1 pd) | check the §5 triggers | n/a | n/a | n/a | a written decision |

**Totals:**
- Stage A (P51-01 to P51-05) plus one review: 34-42 pd.
- With batch: +10-12 pd.
- With the spike: +10-12 pd.
- GraphQL rollout: +22-27 pd.

**Security review checklist (P51-09):**
- bots, anonymous callers, suspended people, must-change-password and second-step-required sessions get what REST gives them;
- the parity test covers guest scope, private channels, ACL grants and DMs, and stays in CI;
- only composable routes are reachable: no writes, no session-reading routes, no nested `ctx.db.as`;
- per-read rate limits and the connection caps are tested;
- errors never quote requests; no introspection; persisted operations only;
- `Server-Timing` is never sent to non-admins on production;
- disk: only the listed routes; wiped on a 401, sign-out, person change and after 7 days; sign-out in one tab clears every tab; the shared-computer setting is honoured; never messages, notifications, DMs, presence, approvals, permissions, tokens or anything of a guest.

**Success table (same harness; "now" from the server log and `cache.json`):**

| Measure | Now | After P51-01 | After Stage A (P51-05) | If batch / GraphQL go |
|---|---|---|---|---|
| Messages drawn, cold (i) | browser not measured; server: messages answered at +690-806 ms | −30 % | −40 % | a further −15 % / −20 % |
| Messages drawn, cold (ii) | as above | −30 % | −50 % | as above |
| `messages` server time inside the cold burst | 247-391 ms | ≤ 2x idle (~70 ms) | same | same |
| Messages drawn, switch | ready 81-123 ms after the first request | same | < 150 ms from memory | not worse |
| Requests, cold (i) / switch / thread | 69 / 17-18 / 15 | same (later ones deferred) | ≤ 40 / ≤ 14 / ≤ 11 | ≤ 8 / ≤ 4 / ≤ 4 (batch); ≤ 5 / 2 / 3 (GraphQL) |
| JSON bytes, cold | about 83 KB (plus an 88 KB image) | same | −25 % (repeats and onboarding) | GraphQL −10 % more |
| Lease 429s; origin calls without an origin | 60 per window; 7 per thread | same | 0; 0 | 0 |

**Out of scope:** GraphQL writes and subscriptions; a public GraphQL API; bots, MCP or tools on GraphQL; retiring REST; server-side rendering; SQL and RLS work, search speed, ETags and the bundle split (P50 Phases 3-5).

**Rows for PLAN.md §7** (for the coordinator; P50's taken-over items are marked in its own rows when those are added):

```
| P51-01 | **Messages first (owner request, 2026-12-09):** start the screen's own reads first, hold back onboarding/admin/low-priority sidebar reads (`docs/plans/graphql-layer.md`) | Planned |
| P51-02 | **Measure and re-weight:** harness committed (takes over P50 0.1, 0.3, 0.4), nginx and event-loop timings, member/guest accounts | Planned |
| P51-03 | **Client waste and same-plugin merges** (takes over P50 1.1, 1.3) | Planned |
| P51-04 | **Shared query cache** (takes over P50 2.1) | Planned |
| P51-05 | **Load order, /boot.js, sidebar data on disk** (takes over P50 2.2-2.4) | Planned |
| P51-06 | **Streamed read batch**, only if its prototype wins the A/B | Gated |
| P51-07 | **GraphQL spike on the cold first visit** (owner's choice) | Proposed |
| P51-08 | **GraphQL on the hot screens**, only after a go | Proposed |
| P51-09 | **Security review of each new path** | Planned |
| P51-10 | **Re-decision on full GraphQL** | Planned |
```

## 7. Owner decisions

1. **Goal metric:** time until a screen's content is drawn, with request counts as a side measure (in place of P50's call targets)?
2. **GraphQL:** accept "not now", with the spike (P51-07) only if you want it; or run the spike anyway?
3. Is a **public or partner API**, or a **native mobile app**, coming? Either is the main reason for full GraphQL.
4. **Shared computers:** may the eight sidebar routes be kept on disk (7 days at most, wiped on sign-out)? And should sign-in offer "This is a shared computer" to turn disk keeping off?
5. **Staleness:** may sidebar data on screen be up to 60 s old, or until the next event?
6. **Old tabs and phone apps:** how long must they keep working after a deploy (10 builds or 30 days proposed)?
7. **Cache:** TanStack Query (about 13 KB, proven), or our own store (+4 pd, no dependency)?
8. **Onboarding card:** may it show a kept "N of M" count while folded and read its facts only when opened?

## What changed after the reviews

**Review 1 (taken):**
- the batch no longer goes through the door; reads and writes are counted apart; waste restated to 26 of 69;
- first visit and revisit are separate; the generator's weighting is labelled;
- the spike is fair (first visit, ≥ 30 runs per arm); C-full added; per-operation `.pick()` schemas costed;
- the door's hazards and the dropped P50 items are back; designed behaviours are no longer called bugs;
- the missed options are listed, and a glossary was added.

**Review 2 (taken):**
- the server log replaces guesses: the burst and the browser wait set the time, so the goal is now time until messages are drawn, and "messages first" is the new first task;
- "4.0 s" and "1.6 s" were the harness's waiting;
- the batch uses up to 3 connections, one transaction per read, with `READ ONLY` and no-nested-transaction tests, and is gated on an A/B prototype, not a millisecond threshold;
- the measurements now cover nginx and the event loop; P50's targets are replaced openly, and P50 0.3 is taken over;
- `/boot.js` replaces the inline script (CSP); disk is limited to eight routes, keyed by schema version, with tab sync and a shared-computer choice;
- cache generations and focus refresh are in; TanStack Query is the default; streaming must be checked through Cloudflare;
- bytes are split into JSON and the image; onboarding grows with the number of teams; the review and re-decision tasks are in the totals; leases have a per-person ceiling; `Server-Timing` is limited.

**Kept, with reasons:**
- The window-1 log is `perf/w1/server2.log` (its timestamps cover window 1; `perf/server.log` starts at window 2).
- The repeat count stays 10 (59 different addresses once ids are normalised, as in performance.md).
- Link previews stay a separate read (another plugin).
- `threads/counts` and `threads/running` are **not** merged: they belong to two plugins (threads and runtime-hermes), so the same-plugin merges save about 4 calls, not 6-10.
- The run origin uses a flag from the run's own row, not P50's embedding, for the same plugin-boundary reason.
