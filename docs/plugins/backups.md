# Backups (plugin `backups`)

Settings → Workspace → Backups. An owner or admin chooses **when** the install is backed up, **how many** backups are kept, and **where they go**: the cluster's backup volume (a PVC) or an S3-compatible bucket. The page also shows whether the backup job is alive, the next backup, and what each backup did. What a backup contains, and how to restore one, is in [docs/deploy/backup.md](../deploy/backup.md).

## What an admin sees

| Part | What it does |
|---|---|
| Backup job | Says whether the job in the cluster has asked for work lately. "No backup job has connected yet" means the chart's job is off (`backup.enabled`) or not started. |
| Schedule | A switch, the days, the hour and the minute (UTC; the minute in quarters) and how many backups to keep (1 to 60). A new install starts as the chart always ran it: every night at 02:15 UTC, seven kept, on the cluster volume. |
| Where backups go | **A volume in the cluster** (the `manythreads-backups` claim), or **S3-compatible storage**: address (empty for Amazon S3), bucket, folder in the bucket, region, access key ID, secret access key, and "bucket name in the path" for MinIO and most self-hosted stores. |
| Test the connection | Writes a small file to the bucket, reads it back and deletes it, with what is typed on the page (a blank secret key means the saved one). The answer is a sentence: "The secret access key does not match the access key ID", "There is no bucket called …", "Nothing answers at that address and port". |
| Back up now | Queues a run at once; the job takes it within five minutes. One run at a time (a second press answers 409). |
| History | The last 30 runs: when, done or failed, which backup (its UTC time is its name), where it went, how big, and the job's one-line message. |

Every change is an audited event (`backups.settings.changed`; a secret key is never in it, only "changed"), and so is every finished run (`backups.run.finished`).

## How it works

```
Settings page ──PUT──▶ server (plugin `backups`): settings, runs, sealed secret key
                           ▲   │ every minute: queue the run of a slot that has come
        claim / report     │   ▼
CronJob manythreads-backup (every 5 min) ── pod: claim ─▶ dump ─▶ finish
```

1. **Timer.** Every minute the plugin queues one run for each workspace whose slot has come (the table's unique index makes a slot one run, however often the timer ticks). A slot is taken for up to six hours after it, so a server that was down at 02:15 still backs up when it returns. A schedule only just saved never fires for a slot before the save. A run nobody picks up for 30 minutes is closed as failed ("No backup job picked this up…"); a run the job took and never reported for three hours is closed as failed.
2. **Claim** (init container, the server image, `packages/plugins/backups/runner/main.ts claim`). Asks `POST /api/backup-job/claim` with the job token. Nothing due: the pod ends in seconds. Due: the answer carries the retention and, for S3, the bucket and its secret key (decrypted by the server for this one call; the pod keeps it in memory and in `/work/run.json`, mode 600).
3. **Dump** (init container, the database image, `files/backup-run.sh` → `files/backup.sh`). The same dump the chart always took: `pg_dump` of every database in `backup.databases`, tars of the attachment store (local store only) and of the team repositories, a manifest with sizes, checksums and row counts. It always ends well and writes `/work/dump.result`.
4. **Finish** (container, the server image). For the cluster volume it checks the manifest and reports. For S3 it copies the files to `<folder><backup name>/`, the manifest last, checks every object arrived with the size it left with, removes the oldest backups in the bucket beyond the number kept (only folders named like a backup time; anything else in the bucket is left alone), removes the local copy, and reports. A copy that fails is reported with the reason and the backup **stays on the cluster volume**.

The token is `mtb_` and 64 hex characters, made by the chart into the Secret `manythreads-server-secrets` (key `backup-token`, kept across upgrades) and given to the server as `MANYTHREADS_BACKUP_TOKEN` and to the job's pod. Ten refused tokens from one address in 15 minutes lock that address for 15 minutes. An install without the token accepts no job call.

## The secret key

The bucket's secret key is sealed by the platform's secret service (`ctx.secrets`, envelope encryption). It is not a column and never in an API answer, an event, an audit line or a log; the page shows only "Saved". The server reads it only to hand to the job, and to run "Test the connection" when the field is left blank. Replacing it deletes the old sealed value.

## Limits

- The address `169.254.x.x` and the cloud metadata host are refused as an S3 address. Any other address is allowed, including one inside the cluster (a MinIO service), because that is a normal choice.
- An S3 copy streams each file in 16 MB parts; there is no per-file size limit below the store's own. The pod's memory limit is 512 Mi.
- A restored database brings the settings with it, secret key included (sealed with the install's KMS key, so restoring needs the key Secret too; see backup.md).
- One schedule and one destination per workspace; an install normally has one workspace.
- This is the nightly dump. Continuous backup of the database (point-in-time restore) is a separate chart setting (`postgres.objectStore`, see backup.md).
