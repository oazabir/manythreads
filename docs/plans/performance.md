# Performance plan (measured 2026-12-09, revision 3)

Status: **draft, revision 3** (P50). Revisions 1 and 2 were each reviewed by a separate independent Opus agent; their findings are folded in (section 7 lists what changed and why).
Owner requests behind it: (1) profile the app under load with bots working and find the hot spots, (2) say what the browser can keep to make page loads and page switches faster, (3) turn on full SQL logging and find index misses, bad column types and partitioning needs, (4) fill the tables with synthetic data and run a 20-minute warm-up test of API, client and database.
Test instance (not production): the live release `manythreads` on the devbox (4 vCPU, 15 GB, hypervisor steal 10-20 %).

## 1. How it was measured

- Database: `pg_stat_statements` (preloaded through the CloudNativePG cluster, `track=all`, I/O timing on, `compute_query_id` on), reset before each window; a 5-second poll of `pg_stat_activity` and `pg_stat_database`.
- **Full SQL logging is on** (cluster parameters, 2026-12-09): `log_statement=all` (every top-level statement; parameters cut at 256 characters), `log_lock_waits`, `log_temp_files=0`, `log_checkpoints`, `log_autovacuum_min_duration=0`, and `auto_explain` (preloaded; plans of statements over 50 ms, `log_analyze` and `log_buffers`, nested statements, JSON, **`log_timing` off and `sample_rate` 0.2** so it does not instrument every statement). The first setting of this had `log_analyze`/timing on for every statement and logged slow statements twice; the review showed that distorts timings on a host that already loses 10-20 % to steal, so it was lowered the same day. The log goes to the container's standard output (kubelet keeps about 50 MB and can drop lines under `kubectl logs -f`). **Two kinds of run, never mixed:** a *timing* run with the log off (`pg_stat_statements` only) and a *plan* run with the log on. Statements carry real message text: test instances only; switch it off (`postgres.profiling.enabled=false`) before any production use.
- Host and pods: `/proc` (CPU, steal, memory, `vda` I/O) every 5 s, `kubectl top pods`.
- API: the browser's timings per request and the server request log (`responseTime`).
- Load: three browser sessions (Playwright, 1440 px, one account) for 600 s: open channels, scroll back in `#load-test`, threads, Threads inbox, Summaries, Chat, Approvals, Files, search, Ctrl+K, posts in `#test` (deleted afterwards).
- Window 1: browsing only (about 14,000 API calls). Window 2: the same plus the Engineering bots on a real task (Engineer, Plan reviewer, Engineer, Coder talking in one thread; about 15,000 calls).
- Browser caching: one signed-in browser, cold load, reload, in-app switches, with headers and sizes.
- Raw data: `/tmp/claude-0/s/603841846368/scratchpad/perf/` (`w1/`, `w2/`, `dbdesign/`, `cache.json`).

Limits: the load generator's own Chromium is the largest CPU user on the box; one account only (an owner: the cheap permission path; member and guest paths are **not** measured); driver page loads are full reloads; window 2 ends while the Coder works; **the live tables are tiny** (section 3), so index and partition questions cannot be answered from them.

## 2. What the numbers say

### 2.1 Resources
| | window 1 (browsing) | window 2 (+ bots) |
|---|---|---|
| CPU user+sys, avg / p95 | 40 % / 60 % | 60 % / 89 % |
| Load average (4 cores), avg / max | 7.2 / 12.8 | 12.7 / 18.6 |
| CPU stolen by the host, avg | 21 % | 16 % |
| Memory available, min | 7.2 GB | 4.6 GB |
| Disk reads avg / p95 (ops/s) | 8 / 18 | 101 / 465 |
| Disk util p95 | 14 % | 31 % |
| Server pod CPU avg / max | 159m / 308m | 147m / 234m |
| Postgres pod CPU avg / max | 136m / 406m | 137m / 328m |
| Hindsight pod CPU avg / max | 28m / 275m | 258m / 1,407m (1.7 GB) |

The app uses about 0.3 of a core in total. With the load generator, the bots and the hypervisor steal the box is oversubscribed (load average above the core count) and every request waits for CPU. Disk is not a limit.

### 2.2 Database
- Window totals: 2.2-2.6 million statements in about **32,000 (window 1) and 37,000 (window 2) transactions** (`pg_stat_database`: 31,916 commits + 391 rollbacks in window 1; an earlier figure of 17,665 counted one `COMMIT` entry only). Top-level statements are **about 4.7-4.8 per transaction** (154,000-176,000), of which three are `BEGIN`, `set_config` and `COMMIT`: **a typical request runs about 2 real queries**. The statistics dumps keep the top 400 statements, so every total here is a lower bound. Because `track=all` counts nested statements, **time must be read at top level**: top-level time was 124 s (window 1) and 137 s (window 2); the "199-219 s" total in revision 1 counted nested time twice.
- **Database time per transaction is small: about 3.8 ms** (137 s / 36,120). Cache hit 97-98.6 %, no temp files, no deadlocks, no lock waits, at most 3 queries active at once (average 0.13-0.25), longest query at any poll 75 ms, 21 connections.
- Nested calls: `app.lookup_workspace_role()` (SECURITY DEFINER, STABLE) 93.6 K / 111.7 K calls (20.6 / 23.5 s of nested time), `current_user = 'manythreads_system'` 886 K calls and `current_setting('app.actor_id')` 714 K (window 1) / `app.workspace_id` 846 K (window 2) (a few microseconds each; many, not slow), the visible-channel set 12-15 K calls at 1 ms, the actor's team ids 24-31 K. Revision 1 called these "the" cost; they are real but the review shows they are a minority of request time (section 2.3).
- Slow top-level statements (mean x calls): thread inbox `WITH base` 26.6-28.3 ms x 304-317; channel list/detail 6.9 ms x 1,099 and 24 ms x 171 (max 534); run counts over `app.run_view` 9.8 ms x 356 (window 1) and 17.3 ms x 404 (window 2); `app.run_may_stop` 19 ms x 323 (6.1 s, window 2); teams with `app.team_role` 15.7 ms x 340; notifications 10-16 ms x 195-220; mentions 8-9 ms x 356-404; `app.search_messages` 109 ms x 32 (up to 466 ms, 318 blocks read in total, about 10 per call); `search_meetings` 28 ms; the session lookup 0.42-0.44 ms x 14-15 K.
- `app.jobs`: **about 293,600 finished jobs**, 169 MB table + 144 MB indexes for a few hundred live rows; `SELECT count(*) FROM app.jobs WHERE state = $1` read 39,068 blocks in two calls (517 ms). The rows are young: **about 40,000 finished jobs a day since 2026-12-02** (7,779 on that day, almost none before), 290 K of them under 7 days old; retention works (`keepDays` 7, last purge removed 1,667 rows). The cause is the schedules: about 72 schedules ticking every minute (`memory.feed`, `memory-git-mirror.drain`, `memory-share.tick`, `memory-inbox.sweep`, `scheduled-jobs.tell-stops`, `ops-health.tick`, `meetings.sweep` ... each about 10,000 rows). Every row is updated (ready, running, done) and **never HOT** (0 of 1,835 updates) because `state` is in the partial-index predicates, so the indexes bloat (`jobs_dedupe` 54 MB for a predicate matching no row, `jobs_pkey` 43 MB).

### 2.3 API
- Server-side time per request is **25-60 ms even for trivial reads** (`presence/me` p50 22-37 ms) against 3.8 ms of database time per transaction. `/healthz`, which never touches the database, has p50 5-6 ms and p95 24-37 ms. So **most of the per-request floor is not SQL**: it is waiting for the event loop and CPU on an oversubscribed host, the sequential round trips of one request (session, BEGIN, `set_config`, queries, COMMIT), and response validation and serialisation (Zod). The size of each part is **not yet measured** and is the first job of Phase 0.
- Slowest by 95th percentile: `threads` list 340-420 ms, `search` 340-410 ms, `brain/conversations` 236-326 ms (called 303-315 times, the largest total), `channels/:id/messages` 250-290 ms, `admin/bot-runners` 235 ms, `later` 240-410 ms, `approvals/summary` 217 ms, `thread-batch/todos` 261 ms, `POST /channels/:id/messages` 240-300 ms (max 910 ms).
- **Calls per page**: a full load of `#dev` = **68-71 calls** (58 different, 10 repeats: `projects` x3, `bots` x3, `teams`, `presence/me`, `bot-runners`, `channels/:id`, `threads/counts`, `threads/running` x2); an in-app channel switch = 17-18; opening Threads = 28; Summaries = 11.
- The client has **no shared query cache**: `app/useQuery.ts` loads per component and the same data has different keys in different places (`projects:` in `ChannelView.tsx`, `sidebar-projects:` in `ProjectsSection.tsx`; onboarding calls `fetchProjects` directly). That is where the repeats come from.
- Errors from our own client (to be re-measured with distinct accounts): `GET /runs/:id/origin` 404 x 800-885 and 429 x 92: the card already remembers answers per run (module map in `RunOriginCard.tsx`), so the repeats come from the driver's full reloads, and the 429 is the 120-a-minute limit per **actor** shared by three sessions of one account (`webhooks/src/origin.ts`). `PUT /channels/:id/watch/:leaseId` 429 x 60: not the rate limit (147 PUTs in 10 minutes against 240 a minute) but the cap `CHANNEL_WATCH_MAX_PER_PERSON = 8` (`runtime-hermes/src/activity-routes.ts:286`); leases leak because a reload does not send the DELETE (85 PUTs against 22 DELETEs) and live 60 s. A real user with several tabs can hit the same cap.
- API responses carry no `Cache-Control` or `ETag` (282 of 284), except avatars and emoji (they already do ETag/304: reuse that pattern). There is no gzip for `/api` in nginx (only `/models/`); whether Cloudflare compresses JSON has to be confirmed.
- A cold load of `#dev`: DOMContentLoaded 472 ms, but about 4 s until the network is quiet.

### 2.4 What the browser already keeps
- `/assets/*` is `max-age=31536000, immutable`, brotli: **one** JS file of 3.09 MB (940 KB compressed) and one CSS of 471 KB (83 KB). A reload moves 1 KB of static files. `React.lazy` is used in 12 places only.
- Fonts (4 files, 65 KB on a first page; 1.2 MB in the folder) get `max-age=14400` from the edge and are not preloaded. `sw.js` is `no-cache` (right) and caches only the speech models.

## 3. Database design review (live catalog, read-only)

- **The server is on default memory settings**: `shared_buffers` 128 MB, `work_mem` 4 MB, `random_page_cost` 4, no `parameters` in `postgres-cnpg.yaml`; the 97-98 % cache hit rate comes from tiny data, not tuning. Any plan or scan finding at scale depends on these, so they are fixed and recorded before a scale test.
- **The data is small**: 266 tables in `app`; the largest are `jobs` 315 MB (292 K rows), `knowledge_chunks` 78 MB (6 K), `events` 15 MB (20 K), `messages` 11 MB (7.6 K rows), `audit_events` 10 MB (9.9 K), `run_activity` 4 MB (12.5 K), `outbox` 4 MB, `sessions` 2 MB (6.4 K). At this size almost every plan is cheap and **no index miss can show**. The results below say what is wrong by construction, not what hurts at scale.
- **Types are sound**: all ids are `uuid` (version 7, time-ordered, good for inserts and index locality); 509 of 509 timestamps are `timestamptz` (no naive timestamps); 87 `jsonb`, 0 `json`; one `numeric` without precision (`bot_runner_usage.cli_cost`); state, kind and status columns are `text` with 2-144 distinct values, small (5-24 bytes). Nothing to change in types now. Revisit only the text-as-enum columns on the largest event tables at scale (`events.type`, 144 values: a lookup id would save space on millions of rows; the index on it matters more than the column type).
- **Indexes**: no duplicate indexes. 60 foreign keys have no index starting with their columns (list in `dbdesign/fk_noindex.txt`): composite keys of knowledge, connections, memory shares and bridge tables (small, cold), and `created_by`/`actor_id` columns referencing `actors` (only matter when an actor is deleted, which is rare). Not urgent; add the ones on tables that grow (`task_events.actor_id`, `deploys`, `deploy_requests`) after the scale test.
- **Partitioning**: only `analytics_events` is partitioned (monthly range on `occurred_at`). Candidates by growth: `jobs` (about 8,900 finished rows a day: purge by retention, do not partition), `events`, `outbox`/`outbox_processed`, `audit_events`, `run_activity`, `notifications`, `messages`. **Decision needs the scale test**: partition only a table that passes tens of millions of rows or whose retention is a bulk delete; hash/range by `created_at` for the append-only ones.
- **`channels` is scanned sequentially 40,556 times (5.2 M tuples), `channel_members` 12,277, `files` 6,369**: these are small tables read per request (and per row by the policies); the scale test must show whether a real index is missing (`channels(workspace_id, ...)`, `channel_members(person/actor id)`).
- `app.jobs`: not a retention bug but a write pattern (section 2.2): about 40,000 minute-tick rows a day, no HOT updates, bloated indexes. Fix: do not keep done rows of tick schedules (delete on success or keep for hours), find what changed on 2026-12-02, then `REINDEX` and `VACUUM`.
- **Row-level policies**: 31 SELECT/ALL policies call the argument-free helpers unwrapped (mostly kernel identity tables), and **74 more UPDATE/DELETE policies across 36 tables** do too; all the `*_system` policies (`jobs`, `outbox`, `outbox_processed`, `job_leases`) call `app.is_system()` per row, which is not inlined (`SET search_path`) and `manythreads_system` has no BYPASSRLS, so the 517 ms count on `jobs` pays it on every row.
- `channels` and `channel_members` already have `(workspace_id)` and `(person_id)` indexes: the sequential scans are the planner's choice at tiny size. At scale, test `channels(workspace_id, kind) WHERE NOT private` and `messages(channel_id, id) WHERE deleted_at IS NULL`. `events` and `outbox` already have BRIN indexes: plan retention as a range delete, not partitioning.

## 4. The plan

Principles: change one thing at a time; measure it with the same harness (top-level statement time, calls per page, server p50/p95, Server-Timing split); keep every row-level-security guarantee (the RLS test harness, including `findPerRowPolicyCalls`, must stay green and be extended); no cache may make stale data possible where a person acts on it (approvals, permissions, budgets).

### Phase 0 - instruments and attribution (first, small)
1. `Server-Timing: db, app, queue` per request (database time, handler time, event-loop wait) and, in the request log, the route pattern, the number of database round trips and the response size. Add the event-loop lag p99 (already in `/metrics`) to the test report. **Attribute the 25-60 ms floor before changing SQL.**
2. Keep profiling in the chart (`deploy/helm/manythreads/templates/postgres-cnpg.yaml`, value `postgres.profiling.enabled`, default on for test instances, off by default in production) so a deploy does not remove it.
3. Commit the measuring scripts as `tools/bench/perf-session` (driver, monitor, analyzer) and run the load generator **off the app's cores** (or pinned to its own cores); use three accounts (owner, member, guest) so the permission paths are measured.
4. Measure the render time of a channel switch with a `performance.mark` when the first messages are drawn, not with network-idle.

### Phase 1 - stop the waste (days, low risk)
1. Watch lease: release it on `pagehide` with a `fetch(..., { keepalive: true })` (not `sendBeacon`: it cannot set the CSRF header), and make the cap per tab or raise it with the lease design; the client must not retry into a 429. Embed the run origin in the run payload so the card makes no call.
2. `app.jobs`: stop keeping finished rows of minute-tick schedules (delete on success, or keep for hours), find what changed on 2026-12-02 (40,000 rows a day since), `REINDEX` and `VACUUM`; make the state counts use the partial indexes.
3. `brain/conversations` (303-315 calls): fetch on opening the Brain panel, then by event.
4. Fonts: nginx `location /fonts/` with `immutable` and hashed names, `<link rel=preload as=font crossorigin>` for the first screen's faces.
5. Confirm Cloudflare compresses `/api` JSON; if not, gzip/brotli in nginx for `application/json`.

### Phase 2 - one shared client query cache (1-2 weeks)
1. A single key space and a small store (or an adopted cache library): in-flight de-duplication, results kept across channel switches, invalidation by the existing live events, revalidate on focus. Move `projects`, `bots`, `teams`, `bot-runners`, `roster`, `channels`, `threads/counts|running`, `presence/me` onto it. Target: **a full load makes at most 25 calls; a switch at most 6**.
2. Prefetch the first page of a channel or thread on hover/focus (150 ms); keep the last 5 channels in memory.
3. Persist **shell data only** (teams, bots, projects, channel list, sidebar prefs) in IndexedDB, keyed by person id and workspace, with the build version; wipe on any 401, on sign-out, and when the person id at boot differs from the stored one. **Messages are kept in memory only** (DMs, guest channels and deleted or redacted messages must not stay on disk).
4. Only after 1-3 are measured, decide on a `/api/bootstrap` endpoint: it couples many parts in one transaction behind its slowest part, so it must be justified by numbers.

### Phase 3 - request cost in the server and database (after Phase 0 attribution)
1. **RLS helpers, targeted at what is left.** `0011_hoisted_rls.sql` already moved the growing tables to `(SELECT app.visible_channel_ids(...))` / `(SELECT app.is_system())` InitPlans. 31 SELECT/ALL policies and 74 UPDATE/DELETE policies (36 tables) still call helpers bare: kernel identity tables (`actors_select`, `people_select` which calls `app.workspace_role()` per row, `workspace_members_select`, `sessions_select`, `roles_*`) and every `*_system` policy (`jobs`, `outbox`, `outbox_processed`, `job_leases`). List them, wrap them, and extend `findPerRowPolicyCalls` to the kernel tables, write policies and the `*_system` policies. Verify each with `EXPLAIN` as `manythreads_app` (an actors-join shows a sequential scan with both functions in the filter).
2. Make the trivial getters inlinable: `is_system()`, `actor()`, `workspace_id()` carry `SET search_path` (and the last two SECURITY DEFINER), which stops inlining; remove `SET`/`DEFINER` where it is not needed for safety (check each), or replace them with `current_setting` reads inside the policy expression.
3. Collapse the helper chain: `member_team_ids`, `readable_team_ids` and `visible_channel_ids` each look the role up again; compute kind, role and team set once per statement in one function. If a per-transaction memo is still needed, keep it **inside a SECURITY DEFINER function** (for example a transaction-scoped temporary table owned by the system role keyed by `txid_current()`), never in a setting: any role can `set_config` any `app.*` setting, so a cached role in a setting could be forged by a plugin bug or SQL injection.
4. Fewer round trips: a typical request runs about 2 real queries inside `BEGIN`, `set_config`, `COMMIT`; send `set_config` in the same round trip as `BEGIN`, and skip the explicit transaction for single-statement reads where the actor settings can travel with the statement.
5. Heavy statements, each with `EXPLAIN (ANALYZE, BUFFERS)` from the profile and the scale test: thread inbox `WITH base`, channel list/detail, `app.team_role` in the teams list, `run_view` counts and `run_may_stop` (a per-team counter updated by run events instead of counting on every call), notifications counts, mention candidates, `search_messages`.
6. Session lookup cache (<= 5 s) only if Phase 0 shows it matters, with **invalidation across replicas** through LISTEN/NOTIFY or the outbox (the server has per-replica in-memory state), and a two-replica test that a revoke or suspension takes effect within the bound.

### Phase 4 - HTTP validators (late; the payoff is small)
`ETag` + `Cache-Control: private, no-cache` + `Vary: Cookie` on safe list reads, **after** the session and membership checks. The tag must include the actor id, a per-person visibility version (private-channel membership, role, guest scope, ACL grants, suspension) and the build, not only a per-team `updated_at`. A 304 still costs the round trip and the checks; API bodies are 72-170 KB per load, so measure before building. Never public, never edge-cached (Cloudflare must not cache `/api`), never on a route that changes state. Follow the avatar/emoji implementation.

### Phase 5 - first visit and deploys (1 week)
1. Split the bundle by route (meetings and calls, diagrams, PDF, editors, speech) with `React.lazy` and `modulepreload` for the first route; target a first load under 300 KB brotli.
2. Service-worker app shell: precache the hashed assets of the current build, serve the shell from cache and revalidate; the new build takes over on the next navigation, never during a call or a draft. `sw.js` stays `no-cache`.
3. Split the 471 KB CSS with the chunks.

### Phase 6 - bots must not starve the app (needs the owner's numbers)
CPU requests/limits and priority classes for bot pods and Hindsight versus the server, Postgres and web; Hindsight retain batching/backpressure (1.4-core peaks); the devbox bridge limits concurrent agent processes by free CPU, not only by count.

### What the browser may keep
| Resource | Where | Rule |
|---|---|---|
| `/assets/*` hashed chunks | HTTP cache + service worker precache | immutable 1 year (done) |
| Fonts | HTTP cache | immutable 1 year, hashed names, preload the first screen's faces |
| App shell HTML | service worker | cache + revalidate; new build on next navigation |
| Speech models | service worker | already cached, revision in the path |
| Avatars, emoji | HTTP cache | `ETag` already; add `max-age` |
| Shell data (teams, bots, projects, runners, roster, channel list, sidebar prefs, workspace) | memory + IndexedDB, stale-while-revalidate | per person + workspace + build; wiped on 401, sign-out or person change; invalidated by live events |
| Messages, threads, thread todos, run origin | **memory only** | keep last 5 channels; events append/remove |
| **Never persisted**: approvals pending, budgets, permissions, secrets and tokens, one-time links, messages, anything of a guest | - | always fetched |

## 5. The scale test (synthetic data, 20-minute warm-up) - the next stage

The live tables are too small to show an index miss, a bad plan or a partitioning need. Review 2 showed that the first design (the repo's test database tooling on the live cluster) **must not be used**: the test tooling runs the migrations with the development role passwords and `kernel/src/db/migrate.ts` then `ALTER ROLE ... PASSWORD`s the cluster-wide roles (`manythreads_app`, `manythreads_system`), which would reset the live site's passwords; the live cluster also holds `litellm` and `hindsight`, has a 2 Gi memory limit and a 10 Gi volume, and its physical backups cover every database in it.

**Set-up (isolated):**
1. A **separate Postgres cluster** (its own CloudNativePG `Cluster` in its own namespace, own volume, own roles, own backups off), with `shared_buffers` about 25 % of the pod memory, `random_page_cost` 1.1, `effective_cache_size`, `work_mem` and checkpoint settings **chosen and recorded before the run**, the same image, extensions and migrations as production; the stack starts with `appPassword: null` so no password is ever set on a shared cluster.
2. A server on the repo's test stack against that cluster for server and database numbers. The stack is one `tsx` process on 127.0.0.1 with `NODE_ENV=test` and test sign-in, with no nginx, no Cloudflare, no gzip or HTTP/2: **browser and caching numbers are taken behind the real nginx image** (the web image proxying to the stack), not on the stack's own static server.
3. **Disk budget.** The host disk is at 84 % (16 GB free; deploys may go to 90 %). The first volumes (5 M messages, 5 M events, 3 M jobs, 2 M audit rows) would take over 20 GB at the live bytes per row (messages about 1.45 KB, events about 0.75 KB). The data set is therefore **sized to about 5 GB including indexes and WAL** (for example messages 1.5 M, events 1.5 M, audit 0.6 M, run activity 1 M, notifications 0.7 M, outbox 1 M, jobs 0.5 M of which tick rows kept as today, read state 0.5 M, threads 100 K, channels 2,000 with 40,000 members), and every finding is scaled by the measured bytes and tuples per row. More room (a bigger disk, or pruning images and builds) allows the full volumes: the owner decides.
4. Distributions are **not uniform**: posts per channel follow a Zipf law with one channel of at least 300 K messages and one with 5,000 members; threads per person a power law; read state per person and channel; private channels, guests and ACL rows so the member and guest policy paths run. After loading: `VACUUM (FREEZE, ANALYZE)` and a `CHECKPOINT`.
5. **Concurrent writers during the run**: bots posting 5-10 messages a second plus run activity, outbox, events and jobs writes (this hits the trigram index on message text, the outbox and the job queue).

**Runs:** a cold run (restart the pod, drop the page cache) and a warm run; at least two measured windows of **20 minutes** each after a 5-minute ramp (a 5-minute ramp does not fill a cache sized for the data, so cold and warm are both reported); 12 sessions across owner, member and guest, the same scenario mix as the live windows plus search over the big tables, deep scroll-back, the Threads inbox with many threads, notifications, mentions and approvals. The load generator runs on cores of its own (or another machine). One *timing* run (logging off) and one *plan* run (sampled `auto_explain`, `log_timing` off). Record checkpoints and autovacuum per window.

**Outputs:** API p50/p95/p99 per route and calls per page; browser render marks per screen; top statements by top-level time, rows and blocks read; every `Seq Scan` over 10,000 rows from `auto_explain`; index usage and unused indexes after the run; table and index sizes, bloat; WAL volume and checkpoint timing. **Decisions that come out of it:** indexes to add (with `EXPLAIN` before and after), indexes to drop, columns to retype, tables to partition (and by what key), retention windows.

## 6. Success measures (same harness)
| Measure | Now | Target |
|---|---|---|
| API calls, full load of a channel | 68-71 | <= 25 (<= 12 only if bootstrap is justified) |
| API calls, switch channel | 17-18 (Threads 28) | <= 6 |
| 404/429 from our own client with distinct accounts | to be re-measured | 0 |
| Top-level statement time per window (lower bound) | 124-137 s | -40 % |
| Nested `lookup_workspace_role` time | 21-24 s | -80 % |
| Server p50, trivial read | 22-37 ms | set after the Phase 0 split |
| p95 thread inbox, search, channel messages | 340, 340-410, 250-290 ms | < 150 ms (at scale as well) |
| First visit, JS bytes (brotli) | 940 KB | < 300 KB |
| Channel switch, first messages drawn | not measured | < 300 ms from memory, < 800 ms from network |
| Server pod CPU and event-loop p99 with bots | 147m, to be added | event-loop p99 < 50 ms |

A phase that does not move its number is reverted.

## 7. What changed after the first review
- Phase 3 no longer claims a 90 % cut from wrapping helpers: most per-row hoisting already exists (`0011_hoisted_rls.sql`); the remaining 31 bare policies, the non-inlinable getters and the repeated role lookups are listed instead.
- The per-request floor is not attributed to nested SQL: database time is 3.8 ms per transaction; Server-Timing and an event-loop split come first (Phase 0).
- Statement-time totals are restated at top level (nested time is inside it).
- The 404/429 explanations were wrong (answers are already remembered; the limits are per actor and a cap of 8 leases): replaced by lease release on `pagehide` and embedding the origin; to be re-measured with distinct accounts.
- Added: the missing shared client query cache as the first client change; `/api/bootstrap` demoted.
- Dropped the "role in a transaction setting" idea (forgeable); IndexedDB limited to shell data; ETag moved to the end with person-visibility inputs and `Vary`; session cache needs cross-replica invalidation.
- Added: member and guest accounts in the tests; off-box load generator; render marks instead of network-idle; unchanged claims about avatar/emoji ETags corrected.

### Revision 3 (second review)
- The scale test no longer touches the live cluster (it would reset the live role passwords and fill its 10 Gi volume); a separate cluster with tuned and recorded settings, a disk budget of about 5 GB on this host, skewed data, concurrent writers, cold and warm runs, member and guest paths, and the real nginx for browser numbers.
- `app.jobs`: not retention but about 40,000 minute-tick rows a day since 2026-12-02, never HOT, bloated indexes.
- Transactions are about 32,000-37,000 per window with about 4.7 top-level statements each (about 2 real queries): the "8-9" and "126 nested per transaction" figures are withdrawn; totals are lower bounds (dumps keep 400 statements).
- Logging overhead lowered (`log_timing` off, `sample_rate` 0.2, parameters cut, no duplicate slow-statement lines) and two run kinds defined; settings of the database server (`shared_buffers` 128 MB, `random_page_cost` 4) recorded as facts.
- Phase 3 now covers the 74 write policies and all `*_system` policies; the lease release uses `fetch` with `keepalive`; ETags never on state-changing routes; a few mis-quoted figures corrected.
