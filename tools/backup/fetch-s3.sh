#!/usr/bin/env bash
# fetch-s3.sh: bring a backup set from an S3-compatible bucket back onto the cluster's backups volume, checked, so restore.sh and drill.sh can use it. This is the first
# step of a restore when the backups went to S3-compatible storage (Settings → Backups), or when the cluster is a new one with an empty backups volume.
#
#   export MANYTHREADS_S3_ENDPOINT=https://s3.example.com      # empty for Amazon S3
#   export MANYTHREADS_S3_BUCKET=team-backups MANYTHREADS_S3_PREFIX=manythreads-backups/
#   export MANYTHREADS_S3_ACCESS_KEY=... MANYTHREADS_S3_SECRET_KEY=... MANYTHREADS_S3_FORCE_PATH_STYLE=true   # path style for MinIO and most self-hosted stores
#   tools/backup/fetch-s3.sh --set latest --target-ns manythreads
#   tools/backup/restore.sh --set latest --target-ns manythreads-restore --source-ns manythreads
#
# Options: --set NAME|latest (default latest), --target-ns NS (the namespace whose backups volume receives it; default the live namespace), --image IMAGE,
#   --list   only list the sets in the bucket.
# Needs: kubectl, sha256sum, and pnpm with this repository's dependencies installed (the copy is made by packages/plugins/backups/runner/main.ts).
# The set is downloaded to a temporary folder, its checksums are verified, and only then is it copied to the volume; an existing set of that name is never overwritten.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
# shellcheck source=lib.sh
. "$HERE/lib.sh"

SET_ARG=latest
TARGET_NS=$LIVE_NAMESPACE
IMAGE=""
LIST=false
while [ $# -gt 0 ]; do
  case $1 in
    --set) SET_ARG=${2:?--set needs a value}; shift 2 ;;
    --target-ns) TARGET_NS=${2:?--target-ns needs a value}; shift 2 ;;
    --image) IMAGE=${2:?--image needs a value}; shift 2 ;;
    --list) LIST=true; shift ;;
    -h | --help) sed -n '2,/^set -e/p' "${BASH_SOURCE[0]}" | sed '$d;s/^# \{0,1\}//' >&2; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
[ -n "${MANYTHREADS_S3_BUCKET:-}" ] || die "set MANYTHREADS_S3_BUCKET, MANYTHREADS_S3_ACCESS_KEY and MANYTHREADS_S3_SECRET_KEY (and MANYTHREADS_S3_ENDPOINT, MANYTHREADS_S3_PREFIX, MANYTHREADS_S3_FORCE_PATH_STYLE if they apply)"
need sha256sum
TSX="$ROOT/node_modules/.bin/tsx"
RUNNER="$ROOT/packages/plugins/backups/runner/main.ts"
[ -x "$TSX" ] || die "$TSX not found: run pnpm install in $ROOT first"

if [ "$LIST" = true ]; then
  "$TSX" "$RUNNER" list
  exit 0
fi
need kubectl

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"; cleanup_created' EXIT
info "reading $SET_ARG from the bucket"
LINE=$("$TSX" "$RUNNER" fetch --set "$SET_ARG" --dest "$TMP")
DIR=${LINE%%  (*}
SET=$(basename "$DIR")
[[ $SET =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || die "unexpected set name '$SET'"
grep -q '^complete=yes$' "$DIR/manifest.txt" || die "the manifest of $SET in the bucket is not complete"
(cd "$DIR" && sha256sum -c sha256sums.txt >&2) || die "the files of $SET do not match their checksums; nothing was copied"
info "set $SET downloaded and verified"

[ -n "$IMAGE" ] || IMAGE=$(image_of_database "$TARGET_NS")
[ -n "$IMAGE" ] || die "could not find the database image in $TARGET_NS; pass --image"
start_writer "$TARGET_NS" "$IMAGE"
if kubectl -n "$WRITER_NS" exec "$WRITER" -- sh -c "test -e '/backups/$SET'" 2>/dev/null; then die "/backups/$SET exists already on the volume of $TARGET_NS; nothing was changed"; fi
PART=".incoming-$SET"
kubectl -n "$WRITER_NS" exec "$WRITER" -- sh -c "mkdir '/backups/$PART'"
for f in $(ls -1 "$DIR"); do
  info "copying $f"
  kubectl -n "$WRITER_NS" exec -i "$WRITER" -- sh -c "cat > '/backups/$PART/$f'" <"$DIR/$f"
done
kubectl -n "$WRITER_NS" exec "$WRITER" -- sh -c "cd '/backups/$PART' && sha256sum -c sha256sums.txt >/dev/null && mv '/backups/$PART' '/backups/$SET'" ||
  die "the copy on the volume does not match its checksums; it was left as /backups/$PART"
echo "set $SET is on the backups volume of $TARGET_NS: tools/backup/restore.sh --set $SET --target-ns <namespace> --source-ns $TARGET_NS"
