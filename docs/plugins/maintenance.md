# maintenance

Once a week, at a time a workspace admin chooses, the platform **clears out bookkeeping nothing reads again and keeps the database's statistics fresh** (PLAN P43-01). It never touches the audit trail, a person's content (messages, files, pages, approvals) or what [retention](./retention.md) already looks after. Admins configure it in **Settings → Workspace → Maintenance**.

Package: `packages/plugins/maintenance`. Manifest: `extends: ['event.emit', 'job.register']`, no `dependsOn`, emits `maintenance.run.completed` and `maintenance.settings.changed`. Schemas: `packages/shared/src/{entities/maintenance,api/maintenance,events/maintenance.*}`. Migration `0001_maintenance.sql`.

## The four weekly tasks

They run in this order. Each is a switch on the page; two take a number of days (7 to 365, refused outside, never clamped; the table has the same CHECKs).

| Task | What it removes or does | Never |
|---|---|---|
| `outbox` ("Delivered events"), default 14 days | `app.outbox` rows already delivered (`done_at`) before the cutoff, and the `app.outbox_processed` "already handled" marks older than it whose outbox row is not still waiting | a row not yet delivered, a dead-lettered row and its marks, any row of `app.events` |
| `jobs` ("Finished and failed jobs"), **no days of its own**: the one "days to keep" of Settings → Job history (7 by default, [retention](./retention.md)) | `app.jobs` in state `done` or `dead` whose `finished_at` is before that cutoff (the hourly job history cleanup removes finished *timer* jobs under the same number) | ready, running or retrying jobs |
| `links` ("Used sign-in links") | `app.email_verifications` (password-reset and email links) used, or expired, more than 7 days ago | a link that still works |
| `statistics` ("Database statistics") | `ANALYZE` of tables of schema `app` that changed by more than 5% (and at least 1,000 rows) since their last analyze, **or** that the database has no record of analysing in the last 14 days and hold at least 1 MB (a restart resets its counters, so this is also what catches up after one), most changed first then biggest, at most 100 a run; then the **table health report** | nothing is removed |

A failed (`dead`) job is what **System health** counts as a failed job, so removing it after the days chosen also clears that alert: look at those first. Sessions already have their own sweep (`packages/server/src/session`), and expired OIDC flows, link-preview cache rows, bridge link codes and thread watchers are removed by the plugins that own them, so none is repeated here.

**The report** (`MaintenanceReport`): the database size, how many tables were checked, the five biggest tables, and the tables where dead rows are a fifth or more of the rows and at least 10,000 (the database's own cleaner, autovacuum, is behind). It reads `pg_stat_user_tables` and never changes anything, so a preview writes it too. A `VACUUM` cannot run inside the transaction a job has, so tuning for it is done once, in the migration, and the report is how a slow cleaner is noticed.

**Installation-wide tables.** Jobs and the outbox belong to the whole installation, so with several workspaces the **longest** days any workspace asks for are the ones kept (as for the job history).

## When it runs

* Settings per workspace in `app.maintenance_settings`: `enabled` (default on), `weekday` (0 = Sunday, UTC) and `hour` (UTC), default **Sunday 03:00 UTC**; `disabled_tasks`; `outbox_days` (14); `jobs_days` (no longer read: the jobs task uses `app.job_history_settings.keep_days`, one number for jobs, P56-01); `baseline_at`; the results `last_run` and `last_preview`; the running mark. Workspace owners and admins read and change the choices (RLS says the same); only the system role writes the results.
* `maintenance.tick` (cron `*/15 * * * *`) makes a row for every workspace and starts the run of each one whose slot is due: the newest slot (the chosen weekday and hour) is later than `baseline_at` (when the schedule last changed, or the workspace was first seen) and later than the start of the newest real run. So a schedule that was only just switched on or moved **waits for its next slot** and does not fire an old one; a server that was down through a slot runs it **once** when it comes back; a "Run now" after the slot counts as that week's run. A run starts within 15 minutes of its hour.
* **One run is a chain of `maintenance.step` jobs.** Each step does one batch of one task in one transaction (5,000 rows, `MANYTHREADS_MAINTENANCE_BATCH`, 100 to 20,000) and enqueues the next with the state it reached, so a backlog of a million rows is hundreds of short transactions and never one long lock. **The payload is not trusted** (`app.enqueue_job` is callable by the request role): it carries progress only. Which tasks run, and how far back, is read from the workspace's settings at every step, so a forged payload cannot make a step delete more than an honest one.
* A task an admin switches off while a run is under way is left where it is. A run that stopped answering for two hours no longer blocks the next one.

## Preview and Run now

`POST /api/workspace/maintenance/run` with `{ "dryRun": true }` (**Preview**: counts what a run would remove, changes nothing, writes `last_preview`) or `{ "dryRun": false }` (**Run now**: the same chain the timer starts, writes `last_run`). 202 when queued; **409** while a run is going or when the deployment has maintenance off. A preview never replaces what the last real run did: each has its own column.

## Deployment switch

`MANYTHREADS_MAINTENANCE` = `on` (the default) | `off`. Anything but the word `off` is on: what maintenance removes is queue bookkeeping and used links, no record of who did what, so it needs no opt-in (unlike the retention sweep, which is `dry-run` until told `on`). `off` stops the timer and every step and refuses a run or preview with 409; the page says so.

## API

| | |
|---|---|
| `GET /api/workspace/maintenance` | the settings, the next run, whether one is running, the last run and the last preview (workspace owners and admins; 403 otherwise) |
| `PUT /api/workspace/maintenance` | `{ enabled?, weekday?, hour?, tasks?: [{ id, enabled?, days? }] }`: only what is sent changes. `days` on `links` or `statistics` is refused. Saying what is already so writes nothing and leaves no audit line |
| `POST /api/workspace/maintenance/run` | above |

## Events and the audit console

* `maintenance.settings.changed`: who, when, and each setting from → to (`Weekly maintenance on → off`, `Day Sunday → Monday`, `Delivered events days 14 → 30`). Audit action `maintenance.settings_changed`, category *settings*.
* `maintenance.run.completed`: run id, trigger (`weekly` or `manual`), preview or not, a count per task, the duration. **Counts only, never an id or a line of what was removed.** Audit action `maintenance.run_completed`, category *system*. Like every audit event, it is never pruned.

## The migration

`app.maintenance_settings` (RLS: workspace admins, or the system role), plus on the queue tables:

* BRIN indexes for the date tests the tasks make: `outbox(done_at)` (partial), `outbox_processed(processed_at)`, `jobs(finished_at)` for `done` and `dead` rows. A BRIN index is a few kilobytes however large the table and almost free to keep current.
* Tighter automatic vacuum for the tables that turn over daily: `jobs` and `outbox` vacuum at 2% dead rows (the default is 20%) and re-analyse at 5% changed; `outbox_processed` at 5%.
* `app.maintenance_analyze(p_limit, p_dry_run)`: a `SECURITY DEFINER` function owned by the migrating role, `search_path` pinned, `EXECUTE` for the system role only, because only a table's owner may `ANALYZE` it. It touches only schema `app` and `ANALYZE` blocks neither reads nor writes. `0002_analyze_after_stats_reset.sql` replaced its body after the live site showed that a database restart wipes the change counters `0001` relied on (a 10 MB table read as 2 rows and nothing was a candidate); the report's row count is likewise the larger of the live counter and the planner's own estimate.

## Logs and memory notes (the retention windows)

The same page has a second box for how long run logs (30 to 3650 days) and memory notes (90 to 3650) are kept, on the routes retention has had since P5-14 (`GET`/`PUT /api/workspace/retention`, `POST /api/workspace/retention/preview`). It says when the deployment is in `dry-run` (only counts) or `off`, and shows the last clean-up and the last preview.

## Tests

* `test/schedule.test.ts`: the slot arithmetic (a Wednesday, the hour edge, a month and a year end), when a run is due and when not (just set, already run, off, running, a long stop caught up once), the mapper, the two environment words.
* `test/maintenance.test.ts` (real server and database): who may read and change (200 / 403 / 401), every bound refused (400), a change audited once and a no-op not, a preview that counts and removes nothing, a run that removes exactly what is past its time and leaves the rest (done, waiting and dead outbox rows; their marks; done, dead, ready and running jobs; used, expired and valid links), the audit events untouched, a backlog larger than a batch, a task switched off, a longer time keeping a month-old job, the weekly timer (starts once, not for a schedule just set, not when off, waits after a move), the deployment switch and a second run refused, and the statistics door (system only; refreshes a table that changed a lot).
* `clients/web/test/maintenance-words.test.ts`; `e2e/settings/maintenance.spec.ts` (desktop and 390 px).
