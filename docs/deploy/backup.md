# Backups and restore

How a manythreads install on Kubernetes protects its data, how to get that data back, and how to prove the restore works before you need it. The tools live in `tools/backup/`, the nightly job in the Helm chart (`deploy/helm/manythreads/templates/backup.yaml`).

## What is backed up

One **set** is written per run, as a folder named by its UTC time (for example `20261029T021700Z`):

| File | What it is |
|---|---|
| `db-manythreads.dump` | the application database (people, channels, messages, tasks, the event log, and so on), `pg_dump` custom format |
| `db-hindsight.dump` | the memory engine's database (only when listed under `backup.databases`; the live site lists it) |
| `db-<name>.settings.sql` | the per-database role settings (`search_path`) that a dump does not carry |
| `blobs.tar` | the attachment store: uploaded files and the originals dropped into inboxes. Only with the local store (see "Object storage" below) |
| `repos.tar` | the team repositories: pages, bot definitions, memory files |
| `manifest.txt` | when it was taken, the app version, the size and SHA-256 of every file, and row counts of the key tables; ends with `complete=yes` |
| `sha256sums.txt` | the same checksums in the format `sha256sum -c` reads |

The database is dumped first, inside one snapshot, so the row counts in the manifest describe exactly what the dump holds. The two tars are taken afterwards: an extra file is harmless, a row pointing at a missing file is not.

**Not in a set, on purpose:**
- Kubernetes Secrets. The one that matters is `manythreads-server-secrets` (key `kms-key`): it unlocks the provider keys stored in the database. Without it the database restores but those keys cannot be read and must be typed in again. Save it separately with `tools/backup/pull.sh --with-secrets` and keep it somewhere more private than the backups.
- Container images, the volumes of team bot pods, and mail caught by the demo mail catcher.

## Schedule, retention, where it lives

**Settings → Workspace → Backups** (an owner or admin) sets when a backup is taken (days, hour and minute in UTC), how many are kept, and where they go: **a volume in the cluster** or **S3-compatible storage**. Details of the page and of how the job works: [docs/plugins/backups.md](../plugins/backups.md). An install that never opens the page backs up every night at 02:15 UTC, keeps seven, on the cluster volume.

The chart only provides the **backup job** and its volume. It is **off** in `values.yaml` and **on** in `values-live.yaml` and `values-install.yaml`:

| Value | Default | Meaning |
|---|---|---|
| `backup.enabled` | `false` | switch the backup job on (the page's schedule does nothing without it) |
| `backup.pollSchedule` | `*/5 * * * *` | how often the job asks the server whether a backup is due; a backup starts within this long of its time |
| `backup.databases` | `[manythreads]` | databases to dump |
| `backup.retention` | `7` | only the fallback; the number kept is set on the page |
| `backup.storage.size` | `10Gi` | size of the backups volume; allow the number kept + 1 times (dump + used blob space + used repository space): the new set is written before the oldest is removed. With S3-compatible storage the volume only holds a backup while it is copied (and any backup whose copy failed) |

Enable on any install: `helm upgrade manythreads deploy/helm/manythreads --reuse-values --set backup.enabled=true`. The job writes into the volume `manythreads-backups` (kept when the release is uninstalled). A run that fails leaves no half set and deletes nothing; the page's History says why, and the pod's log has the detail: `kubectl -n manythreads get jobs`, `kubectl -n manythreads logs job/<name> --all-containers`. Run one now: press **Back up now** on the page (it starts within five minutes).

The job's pods run every five minutes and most end in seconds with "no backup is due". The volume is bound by the first real run (the cluster's storage class waits for a pod to use it), so `helm upgrade --wait` shows it as Pending the first time backups are switched on: roll out that first time without `--wait`, or accept the wait running out; the next upgrade after a first run is clean.

The dump connects as `manythreads_owner`, the only login that can read every row (the application and system roles are limited by row-level security, the database's per-row visibility rules). Its password is read from the existing Secret and is mounted in the dump container only.

### S3-compatible storage

Choose it on the page and fill in the address of the service (empty for Amazon S3), the bucket, a folder inside it, the region, and an access key. Press **Test the connection** before saving: it writes, reads back and deletes a small file and tells you in a sentence what is wrong. The key needs to list, read, write and delete objects in that bucket (a key limited to the folder is enough). Use "bucket name in the path" for MinIO, Ceph and most self-hosted stores.

Each backup is copied to `<folder>/<UTC time>/` (`db-manythreads.dump`, `blobs.tar`, `repos.tar`, `manifest.txt`, …), every object is checked against its size, the oldest beyond the number kept are removed, and the copy on the cluster volume is deleted. Turn on **versioning** (and, for a disaster copy, replication to another region) on the bucket itself: the job's key can delete backups, so a leaked key can too.

## Copy sets off the box

A set on the same disk as the data is protection against a mistake, not against losing the machine. The simplest way off the box is the S3-compatible destination above. Or copy sets to somewhere else:

```
tools/backup/pull.sh --dest /srv/manythreads-backups --with-secrets
```

Run it from a different machine that has `kubectl` access to the cluster (a laptop, a second server). It copies the newest set, checks every checksum on arrival, refuses to overwrite a set it already has, and with `--with-secrets` also saves the key Secret as `secrets-<namespace>.yaml` (mode 600). Schedule it from that machine (cron, a systemd timer), then let that machine's own backup, or `rclone sync` / `aws s3 sync` to a bucket, carry the folder further. Delete old copies there yourself; `pull.sh` never deletes.

## Object storage (`server.storage.type=s3`)

With the S3 store the attachment bytes live in your bucket, so `blobs.tar` is not made (the manifest says `blobs=not-included`). Protect the bucket itself: turn on versioning and, for a disaster copy, replication to another bucket or region. A database set only helps if the bucket still holds the objects its rows point at. Never point the garbage collector (`server.blobGc.mode=on`) at a restored database before the bucket is the one it describes.

## Restore, step by step

Use a **new namespace first** (a rehearsal) and the live one only when you mean it. Assumes `kubectl` can reach the cluster that holds the backups volume (for a rebuilt machine, copy a pulled set back first; see step 5).

1. Install the chart into the namespace you restore into, as for a normal install (`helm install ...`). Before that, for a total rebuild, apply the saved key Secret: `kubectl -n <ns> apply -f secrets-<namespace>.yaml` (the chart keeps an existing Secret). Wait until the database pod is ready.
2. See what would happen, changing nothing: `tools/backup/restore.sh --set latest --target-ns <ns> --check-only`. This verifies the set's checksums.
3. Restore: `tools/backup/restore.sh --set 20261029T021700Z --target-ns <ns>` (or `--set latest`). It stops the server, restores each database from its dump into a scratch database and, only when that finished, swaps it in for the current one (a damaged dump leaves the current database untouched), replaces the contents of the blob and repository volumes, and starts the server again. It asks you to type the namespace name first (`--yes` skips that). If it stops half way it leaves the server stopped on purpose; fix the cause and run it again.
4. Check: `/readyz` answers, you can sign in, an attachment opens, a team's Files screen shows its pages.
5. Restoring into the **live** namespace needs `--force-live`; the script refuses without it. To restore on a rebuilt machine whose backups volume is empty, put the pulled set where the script can read it: install the chart with `backup.enabled=true`, copy the set folder into the volume with `kubectl cp` through a pod that mounts `manythreads-backups`, then run the steps above with `--source-ns` naming that namespace.

After restoring an old set, the garbage collector for attachments compares the store's marker with the database's and refuses to delete when they differ. A restore of a matching set and store keeps them equal; if you restore only the database into an older bucket, set `server.blobGc.adoptMarker=true` once (see the values file comment).

The restore runs from your machine and streams the files through `kubectl exec`, staging each in the helper pod's scratch disk first: keep free disk equal to the largest file of the set on the node.

## Restore from S3-compatible storage

`tools/backup/fetch-s3.sh` brings a backup from the bucket onto the backups volume of a cluster, checked, and then the restore steps above apply unchanged:

```
export MANYTHREADS_S3_ENDPOINT=https://s3.example.com MANYTHREADS_S3_BUCKET=team-backups MANYTHREADS_S3_PREFIX=manythreads-backups/
export MANYTHREADS_S3_ACCESS_KEY=... MANYTHREADS_S3_SECRET_KEY=... MANYTHREADS_S3_FORCE_PATH_STYLE=true
tools/backup/fetch-s3.sh --list                                   # the backups in the bucket
tools/backup/fetch-s3.sh --set latest --target-ns manythreads     # download, verify the checksums, put it on the volume
tools/backup/restore.sh --set latest --target-ns manythreads-restore --source-ns manythreads --check-only
```

It runs from any machine with `kubectl` access and this repository's dependencies installed. It never overwrites a backup that is already on the volume. On a rebuilt machine: install the chart with `backup.enabled=true`, apply the saved key Secret, run `fetch-s3.sh`, then restore. The key Secret (`manythreads-server-secrets`) is **not** in the bucket, and the bucket's own secret key is inside the database you are restoring: keep both somewhere safe apart from the backups (`tools/backup/pull.sh --with-secrets` saves the first).

## Run the drill

The drill restores the newest set into a throwaway namespace with its own scratch Postgres, **without touching the live install**, checks the result, and deletes the namespace:

```
tools/backup/drill.sh                  # newest set
tools/backup/drill.sh --set 20261029T021700Z --keep   # keep the scratch namespace to look around
```

It checks that every row count in the manifest matches the restored database, that every attachment file is back and one reads back byte for byte, and that every team repository is back with a `HEAD`. It prints `PASS` or `FAIL` (exit code 0 only on PASS) and:

- **RPO** (recovery point objective: how much recent work you can lose): the age of the set. Worst case is one schedule interval plus the run time, so about 24 hours and a few minutes with the default schedule. Choose more days and a shorter gap on the Backups page to shrink it (the page takes one time a day; for several a day, run Back up now from a timer of your own); the volume must then hold more or the number kept must grow.
- **RTO** (recovery time objective: how long until you are working again): seconds from the start of the restore to a verified database and volumes. It excludes provisioning a machine or cluster and installing the chart. It grows roughly with the size of the set; record the number from your own install after the first drill and run the drill after every upgrade of Postgres or the chart, and at least monthly.

A passing drill proves the set is whole and restorable by this procedure, not that your off-box copy exists: check that separately.

## Continuous backup and a standby (database level)

The nightly set above is a dump: the worst loss is one interval (about a day). Two chart settings narrow that, both on the database (CloudNativePG) and both **off or single by default**.

| Setting | What it gives | What it does not |
|---|---|---|
| `postgres.instances: 3` | a standby that takes over within about a minute when the main database fails (the Service `manythreads-pg-rw` follows it) | protection from a mistake: a deleted row is deleted on the standby too |
| `postgres.objectStore.enabled: true` (with `bucket`, `existingSecret` holding `access-key` and `secret-key`, `retention`, `schedule`) | the write-ahead log and a nightly base backup go to your S3 bucket, so the database can be restored to a point in time, down to the minute | the attachments and repositories (they are in the nightly set, or in your bucket for the S3 store) |

**The object store needs the Barman Cloud plug-in**, a cluster-wide add-on of CloudNativePG that the cluster's owner installs once. The chart does not install it. The objects the chart renders for it (`ObjectStore`, `ScheduledBackup`, the plug-in line on the `Cluster`) have been shown by `helm template` and its tests only; **they have not been tried on a cluster that has the plug-in**. Do a rehearsal restore into a new Cluster before you rely on it. `helm install` prints the restore recipe (a new Cluster with `bootstrap.recovery` and a `targetTime`) in its notes.

**A standby is watched.** With more than one instance the server reads how far the standby is behind (System health, `/metrics` as `manythreads_db_replica_lag_seconds`) and tells the workspace's admins when it is more than 30 seconds (`MANYTHREADS_ALERT_REPLICA_LAG_SECONDS`). For the server to see the real numbers, its system database role needs the built-in role `pg_monitor`; see [monitoring.md](monitoring.md). A standby that lags a long time is a standby that cannot take over without losing that much, so treat the alert as a failed backup.

**What a failover loses.** A failover promotes the standby, which holds everything the main database had written to its log and the standby had received. Anything the standby had not yet replayed when the main failed is the lag at that moment. `UNLOGGED` tables are empty after a failover; the platform keeps nothing in them that it cannot rebuild.

A fresh install, command by command, is in [k3s.md](k3s.md); the nightly set works the same on it (`backup.enabled: true`).

## Limits

- The set is one consistent snapshot of the database but the volumes are copied a little later; a restore may find a file or repository commit the database does not mention yet. The server tolerates both (unreferenced files are collected later, a repository index heals itself from git).
- A dump restores into the same Postgres major version or a later one. The image is pinned in `postgres.image`; do not change it without a drill.
- The restore replaces the database, volumes and server replica count of the target namespace; other pods (team bots, the memory engine) keep running and reconnect.
