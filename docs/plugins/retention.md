# retention

Run logs are kept for a window and then pruned; **the audit trail never is** (SPEC §15, PLAN P5-14). One plugin, one daily sweep, small batches, a dry-run mode, and a window each workspace chooses within bounds.

Package: `packages/plugins/retention`. Manifest: `extends: ['event.emit', 'job.register']`, `dependsOn: ['bots', 'memory', 'approvals', 'meetings']`, emits `retention.sweep.completed`, `retention.settings.changed` and `retention.job_history.changed`. Schemas: `packages/shared/src/{entities/retention,entities/job-history,api/retention,events/retention.*}`. It also removes the history of finished timer jobs (see below).

## What is pruned, and what never is

| Pruned | When | How |
|---|---|---|
| `bot_runs` (an ended run: status not `running`, `ended_at` set) | older than the workspace's **run-log window** (default 90 days, 30 to 3650) | deleted by id in batches; `run_source_log` and `mcp_run_tokens` go with them (foreign key cascade); `approvals.run_id` and `memory_retain_log.run_id` become NULL (the foreign keys' own SET NULL) |
| `memory_retain_log`: attempt notes (`not_configured`, `failed`) and lines a newer `retained` / `forgotten` line of the same source has superseded | older than the workspace's **memory-log window** (default 365 days, 90 to 3650) | `app.memory_retain_log_prune`, a page at a time, keyset-paged |
| `memory_run_memo` of a bot that no longer exists | at the sweep | deleted in batches |

| Never pruned | Why |
|---|---|
| `events` (and everything an auditor export reads from it), `outbox` | the audit trail. The system role has no UPDATE or DELETE on `events`, and no code here names it. The sweep's own result is an event. Delivery state (`outbox`) is the kernel's: no retention policy yet (open) |
| `jobs` that failed (`dead`) and finished jobs of queues that have no timer | looked into, or read after they finish (a bot's run, a mail claim). Finished **timer** jobs are removed hourly: see "Job history"; the rest, and failed jobs, by the weekly [maintenance](./maintenance.md) under the **same** number of days |
| `approvals` and `approval_decisions` | who decided what is an action record (SPEC §15); the Approvals inbox's history. Not pruned by default and not configurable here (a workspace that wants it later gets a third window, and a memo for the feed — see below) |
| `llm_spend` | the money ledger is append-only for every role |
| `memory_retain_log` lines `withheld` | SPEC §15's "what was withheld" record: one per source and reason, bounded by the feed's volume |
| the newest `retained` / `forgotten` line of every source | it says what the bank holds, so a later edit finds the document to replace and a delete finds the document to forget |
| a run still `running`; a run a **pending** approval (or an approved one not yet finished) was filed from | the approval's resume copies the run's source log (`ctx.runs.inheritSources`) |
| a run a legacy row of a never-gated tool (`memory.retain`) points at | deleting the run UPDATEs that row through the foreign key's SET NULL, and its NOT VALID `approvals_never_gated` check refuses an update |
| `memory_run_memo` of a bot that exists | it is what keeps a withheld bot message withheld (below) |
| documents in the memory bank, the team repo, pages, files | retention is about logs, not about memory: the run summary document of a pruned run stays in the bank |

> **Open, for the owner:** `run_source_log` is today the only record of "what a run reached" (SPEC §15's audit store is the `audit` plugin, phase 10). Pruning it at 90 days is PLAN's rule and the default; a workspace can raise it to ten years, and the deployment keeps it at `dry-run` until an operator says `on`.

## Job history (finished timer jobs, P39-03)

A **timer job** is one run of the platform's own repeating work: a queue listed in `app.job_schedules`. A site makes tens of thousands a day and nothing reads a finished one.

* **What goes:** rows of `app.jobs` with `state = 'done'`, a timer queue, and `finished_at` older than the number of days. Nothing else here: failed (`dead`) jobs and finished jobs of other queues are removed by the weekly [maintenance](./maintenance.md) task "Finished and failed jobs", which reads the **same** number of days (one setting for jobs, P56-01). The page also shows the size of `app.jobs` (`pg_total_relation_size`, and the planner's row estimate).
* **How long:** 7 days unless a workspace owner or admin changes it in **Settings → Job history** (1 to 365; a value outside is refused, never clamped). Table `app.job_history_settings`; `GET` / `PUT /api/workspace/job-history`; a change is the audited event `retention.job_history.changed`. Jobs belong to the whole installation, so with several workspaces the longest choice wins.
* **When:** `retention.job-history`, hourly at minute 23, 5,000 rows per transaction until none are left. The page shows what the last cleanup removed.
* **Mode:** it runs in `dry-run` (the default) as well as `on`, because it removes queue bookkeeping and no record of who did what; `MANYTHREADS_RETENTION=off` stops it.
* The table file does not shrink by itself; Postgres reuses the freed space. A one-off `VACUUM FULL app.jobs` returns it to the disk but locks the table while it runs, so it is for a quiet moment.

## Mode and windows

* **The deployment** (`MANYTHREADS_RETENTION`): `dry-run` (the default; counts, reports and deletes nothing) | `on` (deletes) | `off` (does not even count). Anything else, empty or misspelt, is `dry-run`: only the word `on` deletes, as for the blob garbage collector. `MANYTHREADS_RETENTION_BATCH` (runs per step, default 500, 1 to 5,000; the log page is four times that).
* **The workspace** (`app.retention_settings`, `GET`/`PUT /api/workspace/retention`, workspace owners and admins only): `runLogDays` 30..3650 and `memoryLogDays` 90..3650. A value outside the bounds is **refused (400), never clamped**; the table has the same CHECKs. The floor of 30 days keeps the window above the platform's own clocks (approvals expire in 7 days, a run's verdict looks back a day). A change is an audited event (`retention.settings.changed`: who, from, to).
* `POST /api/workspace/retention/preview` queues a **dry run** for the workspace whatever the mode is (409 when the mode is `off`); its counts appear as `lastDryRun` and as an event. `lastSweep` is the newest sweep that deleted: a dry run or a preview never replaces it (two columns, `last_sweep` and `last_dry_run`). `updatedAt` is when an admin last changed a window, and `null` for a workspace that never did (a row a sweep made says nothing was changed).

## The sweep

`retention.sweep` (cron `7 3 * * *`, UTC) starts one chain of `retention.prune` jobs per workspace, deduplicated per workspace and day. **Each step is one transaction** that does at most one batch and enqueues the next step with the state it reached (`phase`, `cursor`, running counts; the cutoffs are fixed when the sweep starts, so every step judges against the same instants). A backlog of a million runs is thousands of short transactions, never one long lock; a step that fails is retried from the state it was given, and the state advances only in the transaction that did the work.

1. **runs** — ended runs older than the cutoff, oldest first, keyset-paged on `(ended_at, id)` (the cursor carries the timestamp as text, so microseconds are exact). For each batch: `app.memory_memoize_runs(ids)` first, then the delete, in the same transaction.
2. **log** — `app.memory_retain_log_prune(workspace, cutoff, cursor, limit, dry_run)`.
3. **memos** — memos of removed bots.
4. **personal** — the Personal files, saved versions and folders, Personal Memory files (and their versions), personal inbox items and personal knowledge bases (with their sources, documents and passages) of people deactivated more than 30 days ago (P20-13; `people.suspended_at`, which the database sets when an admin deactivates a member and clears on reactivation). Keyset-paged on the person's id, one batch of people per step; only people who still hold something are counted (`counts.personalSpaces`). The cutoff is fixed at the start of the sweep and is never later than `now − 30 days`, so a forged payload deletes nothing extra. The bytes stay in the blob store until the blob collector finds no row naming them (see [files](./files.md)). A person reactivated before the day is never touched. A dry run counts and deletes nothing.
5. **audio** — recorded meeting audio (P15-15). A `meeting_recordings` row whose file is kept (`file_id` set) and that stopped more than a day ago is expired when `delete_after` has passed; the recorder writes `delete_after = stopped_at + keepAudioDays` (`TEAM.md` `meetings.keepAudioDays`, default 30 days, whole days 1 to 3650) when the file is closed, so retention reads one column and needs no team file. A row without `delete_after` falls back to `stopped_at + 30 days`. The Files row is deleted (the blob collector removes the bytes later); the recording row stays with `file_id` empty, so the meeting still shows that it was recorded. Keyset-paged on the row's id; counted in the step log, not in `RetentionCounts`. The column and its index come from `retention/0002_meeting_audio.sql`, which does nothing where the meetings tables are absent. A dry run counts and deletes nothing.

**The payload is not trusted** (`app.enqueue_job` is callable by the request role). Every step re-derives its cutoffs from the workspace's own windows: the payload's cutoff is used only when it is no later than `now − the window` and no later than `now − the bound's minimum` (30 days of run logs, 90 of log lines); a forged recent cutoff therefore deletes exactly what an honest one would. The delete itself re-asserts the whole eligibility predicate (this workspace, ended, outside the window, no approval that needs it, no legacy never-gated row), so the ids a select returned are not enough. A batch delete the database refuses with an **integrity error** (SQLSTATE class 23: a check, a foreign key) is retried **run by run, each in a savepoint**: the runs that go, go; the one that cannot stays, is counted (`runsSkipped`, in the event and the job log) and the sweep finishes. One run can stall a night, never the chain. Any other failure (a statement timeout, a deadlock, a cancel, a lost connection) is not one run's property: it is thrown and the job's retry handles it. Counts of lines and tokens come from the runs the DELETE actually returned.

A mode of `dry-run` turns a queued real sweep into a dry run (a deployment that left `on` never deletes under a mode that did not ask for it); `off` stops a sweep in the middle. The result is `retention_settings.last_sweep` (or `last_dry_run` for a dry run, so a preview never replaces what the last real sweep did), a job log line with the counts, and the audit event `retention.sweep.completed` (workspace, sweep id, dry run, cutoffs, counts, duration — never an id or a line of what was removed). A dry run does everything except the memo and the delete and counts what it would have done (`runMemos` is 0 in a dry run).

## The feed's verdict

The memory feed decides what to do about something a bot wrote (a message, a page, a concept) from the bot's runs **by time window** (`app.memory_authored_verdict`): a run that read a person source makes what the bot wrote inside it unretainable. Delete the run and the verdict would become "the bot wrote it outside a run": the message withheld at 10:02 would be quoted in the thread document the next time a person replies to it, 91 days later. So the feed's verdict must not depend on rows retention removes:

* **Memo first** (`memory` 0002). In the transaction that deletes a batch of runs, `app.memory_memoize_runs` leaves a row in `app.memory_run_memo` — run id, bot, window, refusal, the approvals filed from the run; never its source lines — for each run whose verdict can change something: a **refusing** run that left a footprint — something the bot authored in its window (a message in a public channel, a commit), or any line of the feed's own about it (its summary was withheld, a message it wrote was withheld; a commit of the bot can be in git and not yet in `repo_commits`, the reindex heals lazily, and the page's time then falls inside the pruned run's window) — or a run an **approval was filed from** (clean or not: `approvals.run_id` is SET NULL when the run goes). A run that read only the team's sources, or left no footprint and has no approval, leaves nothing: "no refusal" is what an absent run answers anyway. **Expected size:** one row per refusing run with a footprint plus one per run that has an approval — bounded by approvals and by refusing runs' output, not by runs. A run whose summary the bank holds needs no memo (below), and neither does a DM chat.
* **One set.** `app.memory_authored_verdict` reads live runs and memos as one set with the same window rules, so its answer is the same before and after a prune. Memos are kept as long as their bot exists (a removed bot's verdict is `bot_removed` for everything, and the sweep removes its memos).
* **Documents outlive the run.** `resolveRun` answers `skip('gone')` for a run that is gone, however it went (pruned, or its bot removed): the summary is types and counts, was made only for a run the rule allowed, and a re-read (a channel rename) must not turn a pruned log into a forgotten memory. This needs no memo.
* **Approvals fail closed.** `approvals.run_id` is SET NULL when the run goes. `resolveApproval` reads `had_run` (set by trigger at insert): a run-less approval that had a run takes its verdict from the memo (found by `approval_ids`), and one with no memo cannot be judged and is withheld as `run_gone`. "No run" is never read as "a run that read nothing".
* A memo is a snapshot of `app.run_retain_verdict` at prune time; the refusal is never relaxed later (privacy does not change through the API, and a source that vanished reads as private — conservative).

## Door and policies

The system role has no DELETE on the append-only retain log and gains none: `app.memory_retain_log_prune` is a SECURITY DEFINER function **owned by the migrating role** with a SELECT and a DELETE policy of its own `TO manythreads_owner`; `manythreads_system` may execute it and nothing more. The bots plugin gave `bot_runs` and `run_source_log` no DELETE policy (a bot's removal cascades through the foreign key, which is not subject to row level security); retention's migration adds one for the system role, and the request role has no DELETE privilege on either table.

## Tests

* `test/config.test.ts` — `on` is the only word that deletes; the batch bounds.
* `test/sweep.test.ts` — against a real database: which runs go (window edge, running, pending / approved-unfinished / settled approvals, a legacy never-gated row), source lines and tokens cascade, a dry run, batches and cursors, per-workspace windows, the bounds the table refuses, a delete the database refuses retried run by run, a forged payload (recent cutoff, longer window mid-sweep) deleting nothing extra; the verdict survives a prune (with a control that shows it does not without the memo) over a matrix of refusal × what the bot wrote × approval, with the memo written exactly where the table says; memos of removed bots; the retain log (what goes, what never goes, paging, still no DELETE for the system role, a different window).
* `test/sweep.test.ts` ("Personal spaces of deactivated people") — 31 days empties a space, 29 days, an active person and a reactivated one keep theirs, a dry run counts only, the next sweep counts none, a forged recent cutoff deletes nothing.
* `test/rows.test.ts` — the mapper of `retention_settings` (defaults, bounds, two summaries, `updatedAt` null).
* `test/retention.test.ts` — through the real server: who may read and change the windows (200 / 403 / 401), bounds refused (400), the audit events (none for a no-op change), a dry run that deletes nothing and is not "the last sweep", the daily job with the mode `on` pruning exactly what is outside the workspace's window, a preview after it leaving the real summary alone, `off`, the audit trail untouched.
* `test/job-history.test.ts` — through the real server: who may read and change the days, what the cleanup removes and keeps, a backlog larger than a batch, bounds, the audit event, `off`.
* `packages/plugins/memory/test/feed-drain.test.ts` ("after retention pruned the run") and `test/rls/memo.test.ts`; `packages/shared/test/events/phase5-retention-contracts.test.ts`.

## Not here (open)

* `app.events` has no policy: never (the audit trail). Delivered `app.outbox` rows and their `app.outbox_processed` marks, and finished or failed jobs of queues that have no timer, are removed once a week by the [maintenance](./maintenance.md) plugin (after 14 days, and for jobs the number of days set on the Job history page).
* Decided approvals are not pruned (see above); a window for them needs the memo to carry what `resolveApproval` reads.
* Revoked pairing tokens, expired sessions: identity's and bots' own housekeeping.
* ~~The Workspace → Retention screen~~ — built (P43-01): the two windows, a preview and the last results are the second box of **Settings → Workspace → Maintenance**.
