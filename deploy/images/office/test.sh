#!/usr/bin/env bash
# Container test of the office image (PLAN P41-05). Run on the devbox, NOT in CI (the image is large and a conversion needs CPU).
#
#   OFFICE_IMAGE=manythreads/office:<tag> bash deploy/images/office/test.sh     starts a container as the chart runs it, runs the cases, removes it
#
# Needs: docker, curl. Hold the devbox lock (flock) when other jobs may run. Prints one line per case and exits 1 if any failed.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FIX="$HERE/../../../e2e/fixtures/files"
IMAGE="${OFFICE_IMAGE:-manythreads/office:dev}"
WORK="$(mktemp -d)"
NAME="office-test-$$"
FAILS=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1  ($2)"; FAILS=$((FAILS + 1)); }

docker run -d --name "$NAME" --read-only --tmpfs /tmp:size=512m --memory 1g --cap-drop ALL --security-opt no-new-privileges -p 127.0.0.1::8000 "$IMAGE" >/dev/null || exit 1
URL="http://$(docker port "$NAME" 8000/tcp | head -n 1)"
for _ in $(seq 1 60); do curl -fs "$URL/health" >/dev/null 2>&1 && break; sleep 0.5; done
curl -fs "$URL/health" >/dev/null && pass "answers /health" || fail "answers /health" "no answer"

# send "<file>" "<ext>" -> status in $CODE, answer in $WORK/out
send() { CODE=$(curl -s -o "$WORK/out" -w '%{http_code}' --max-time 150 -H 'content-type: application/octet-stream' --data-binary "@$1" "$URL/convert?ext=$2"); }
pdf() { send "$1" "$2"; if [ "$CODE" = 200 ] && [ "$(head -c 5 "$WORK/out")" = "%PDF-" ]; then pass "converts $2"; else fail "converts $2" "status $CODE"; fi; }

pdf "$FIX/report.docx" docx
# a spreadsheet and slides, written as plain OpenDocument XML
cat > "$WORK/sheet.fods" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
<office:body><office:spreadsheet><table:table table:name="One"><table:table-row><table:table-cell office:value-type="string"><text:p>Sessions</text:p></table:table-cell></table:table-row></table:table></office:spreadsheet></office:body></office:document>
XML
for target in xlsx ods pptx odp; do
  case "$target" in xlsx|ods) from="$WORK/sheet.fods" ;; *) from="$WORK/slides.fodp" ;; esac
  if [ "$target" = pptx ] && [ ! -f "$WORK/slides.fodp" ]; then
    cat > "$WORK/slides.fodp" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation">
<office:body><office:presentation><draw:page draw:name="One"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="12cm" svg:height="3cm"><draw:text-box><text:p>Release</text:p></draw:text-box></draw:frame></draw:page></office:presentation></office:body></office:document>
XML
  fi
  docker cp "$from" "$NAME:/tmp/make.${from##*.}" >/dev/null 2>&1 || docker exec -i "$NAME" sh -c "cat > /tmp/make.${from##*.}" < "$from"
  docker exec "$NAME" soffice --headless -env:UserInstallation=file:///tmp/make-profile --convert-to "$target" --outdir /tmp/made "/tmp/make.${from##*.}" >/dev/null 2>&1
  docker exec "$NAME" cat "/tmp/made/make.$target" > "$WORK/in.$target" 2>/dev/null
  if [ -s "$WORK/in.$target" ]; then pdf "$WORK/in.$target" "$target"; else fail "makes a $target to convert" "none"; fi
done

printf 'PK\003\004 not a document' > "$WORK/bad"
send "$WORK/bad" docx; [ "$CODE" = 422 ] || [ "$CODE" = 200 ] && pass "answers a broken file ($CODE)" || fail "answers a broken file" "status $CODE"
send "$WORK/bad" exe; [ "$CODE" = 415 ] && pass "refuses another type" || fail "refuses another type" "status $CODE"
head -c 56000000 /dev/zero > "$WORK/big"; send "$WORK/big" docx; [ "$CODE" = 413 ] && pass "refuses a very large file" || fail "refuses a very large file" "status $CODE"
curl -fs "$URL/health" >/dev/null && pass "still answers" || fail "still answers" "no answer"
[ "$(docker exec "$NAME" id -u)" = 1000 ] && pass "does not run as root" || fail "does not run as root" "uid"
[ -z "$(docker exec "$NAME" sh -c 'ls -d /tmp/office-* 2>/dev/null')" ] && pass "leaves no files behind" || fail "leaves no files behind" "found some"

echo "failures: $FAILS"
[ "$FAILS" = 0 ]
