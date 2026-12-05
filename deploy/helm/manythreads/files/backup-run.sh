#!/usr/bin/env bash
# backup-run.sh: the dump step of the backup job (deploy/helm/manythreads/templates/backup.yaml), between `claim` and `finish` of the job's own program
# (packages/plugins/backups/runner/main.ts). If the claim found nothing due there is no /work/run.env and this does nothing. Otherwise it runs backup.sh with the
# retention the server handed out and writes /work/dump.result: `ok <set>` or `failed <why>`. It always ends well: the answer is the file, and `finish` reports it.
set -u
WORK=${BACKUP_WORK_DIR:-/work}
[ -f "$WORK/run.env" ] || { echo "backup-run: nothing is due"; exit 0; }
set -a
# shellcheck disable=SC1091
. "$WORK/run.env"
set +a
export BACKUP_RESULT_FILE="$WORK/set-name"
rm -f "$WORK/dump.result" "$BACKUP_RESULT_FILE"
bash /scripts/backup.sh >"$WORK/backup.log" 2>&1
rc=$?
cat "$WORK/backup.log"
if [ "$rc" -eq 0 ] && [ -s "$BACKUP_RESULT_FILE" ]; then
  echo "ok $(cat "$BACKUP_RESULT_FILE")" >"$WORK/dump.result"
else
  echo "failed $(grep -E 'FAILED|rror' "$WORK/backup.log" | tail -n 2 | tr '\n' ' ' | cut -c1-300)" >"$WORK/dump.result"
fi
exit 0
