#!/usr/bin/env bash
# deploy.sh — runs ON the devbox. Builds server+web images, imports them into
# k3s containerd, helm-upgrades manythreads, smoke-tests https://manythreads.kahf.to/
# Usage: /root/manythreads/tools/devbox/deploy.sh [--rebuild-postgres] [--demo] [--no-build] [HTTPS flags]
#   HTTPS (docs/deploy.md "HTTPS: Cloudflare or Let's Encrypt"). Without --tls the deploy keeps the mode the release has now, so a plain
#   redeploy never flips it.
#   --tls none|cloudflare|letsencrypt   how visitors reach the site over HTTPS
#   --cf-origin strict|flexible         cloudflare only: "Full (strict)" (recommended) or "Flexible" (plain HTTP to the origin)
#   --origin-cert FILE --origin-key FILE  Cloudflare Origin CA certificate + key -> Secret manythreads-origin-cert (kubernetes.io/tls)
#   --acme-email EMAIL                  letsencrypt: contact address for the ACME account (optional)
#   --acme-staging                      letsencrypt: use Let's Encrypt's staging server (untrusted certificates, no rate limits)
#   --dns-token-file FILE               letsencrypt wildcard: Cloudflare API token (DNS edit) -> Secret manythreads-cloudflare-dns
#   --no-wildcard                       do not cover *.<domain> (letsencrypt then needs no DNS token)
#   --wildcard                          cover *.<domain> again (undoes a remembered --no-wildcard); only used with --apps-routing host
#   --apps-routing path|host            how deployed apps are reached: path (default) = https://<domain>/apps/<team>/<app>/ on the main domain,
#                                       so no wildcard DNS record or certificate is needed; host = https://<app>--<team>.<domain>/ (needs both).
#                                       Remembered like the HTTPS flags.
#   --demo also builds the Hermes agent image (once; cached as manythreads/hermes:stable),
#   the demo server layer, and the fake-llm + fake-hindsight stand-ins, and points the
#   server at them (deploy/helm/manythreads/values-demo.yaml). A later deploy
#   without --demo removes the stand-ins and their wiring again.
#   --pod-images-only   build only the pod images (Hermes pod, workbench, agent pod) at the versions in the agent pins file, print their tags as
#                       `POD_IMAGE <name> <tag>` lines (also to the file named by --emit-tags) and stop: nothing is imported or rolled out. The overnight
#                       agent updater (tools/agent-updater, PLAN P44-02) builds a candidate this way, tests it, and only then runs a normal deploy.
#   Agent pins: /var/lib/manythreads/agent-pins.env (MANYTHREADS_AGENT_PINS names another file), lines KEY=VALUE for CLAUDE_VERSION, CLAUDE_ACP_VERSION,
#   CODEX_VERSION, CODEX_ACP_VERSION and HERMES_IMAGE. They override the versions pinned in the Dockerfiles, and are part of the image tags. Without the file
#   the Dockerfiles' own pins are used, as before.
#   --no-build skips the image build: the images are already built and imported (the CI
#   pipeline builds once, tests the candidate in its own namespace, then promotes the very
#   same tag here with this script).
set -euo pipefail
cd "$(dirname "$0")/../.."

REBUILD_PG=false
DEMO=false
BUILD=true
POD_ONLY=false
EMIT_TAGS=""
TLS_MODE=""
CF_ORIGIN=""
ORIGIN_CERT=""
ORIGIN_KEY=""
ACME_EMAIL=""
ACME_STAGING=false
DNS_TOKEN_FILE=""
NO_WILDCARD=false
YES_WILDCARD=false
APPS_ROUTING=""
need_value() { [ "$2" -ge 2 ] || { echo "$1 needs a value"; exit 2; }; }
while [ "$#" -gt 0 ]; do
  case "$1" in
    --rebuild-postgres) REBUILD_PG=true ;;
    --demo) DEMO=true ;;
    --no-build) BUILD=false ;;
    --pod-images-only) POD_ONLY=true; BUILD=false ;;
    --emit-tags) need_value "$1" "$#"; EMIT_TAGS="$2"; shift ;;
    --tls) need_value "$1" "$#"; TLS_MODE="$2"; shift ;;
    --cf-origin) need_value "$1" "$#"; CF_ORIGIN="$2"; shift ;;
    --origin-cert) need_value "$1" "$#"; ORIGIN_CERT="$2"; shift ;;
    --origin-key) need_value "$1" "$#"; ORIGIN_KEY="$2"; shift ;;
    --acme-email) need_value "$1" "$#"; ACME_EMAIL="$2"; shift ;;
    --acme-staging) ACME_STAGING=true ;;
    --dns-token-file) need_value "$1" "$#"; DNS_TOKEN_FILE="$2"; shift ;;
    --no-wildcard) NO_WILDCARD=true ;;
    --wildcard) YES_WILDCARD=true ;;
    --apps-routing) need_value "$1" "$#"; APPS_ROUTING="$2"; shift ;;
    *) echo "unknown argument $1 (want --rebuild-postgres, --demo, --no-build, --pod-images-only, --emit-tags, --tls, --cf-origin, --origin-cert, --origin-key, --acme-email, --acme-staging, --dns-token-file, --wildcard, --no-wildcard or --apps-routing)"; exit 2 ;;
  esac
  shift
done
case "$TLS_MODE" in ""|none|cloudflare|letsencrypt) ;; *) echo "--tls wants none, cloudflare or letsencrypt"; exit 2 ;; esac
case "$APPS_ROUTING" in ""|path|host) ;; *) echo "--apps-routing wants path or host"; exit 2 ;; esac
case "$CF_ORIGIN" in ""|strict|flexible) ;; *) echo "--cf-origin wants strict or flexible"; exit 2 ;; esac
{ [ -z "$ORIGIN_CERT" ] && [ -z "$ORIGIN_KEY" ]; } || { [ -f "$ORIGIN_CERT" ] && [ -f "$ORIGIN_KEY" ]; } || { echo "--origin-cert and --origin-key both need an existing file"; exit 2; }
[ -z "$DNS_TOKEN_FILE" ] || [ -f "$DNS_TOKEN_FILE" ] || { echo "--dns-token-file: no such file"; exit 2; }

# Tools the HTTPS step needs: checked before anything is built, so a missing one does not cost a build.
command -v jq >/dev/null || { echo "ERROR: jq is not installed (apt install jq)"; exit 1; }
command -v python3 >/dev/null || { echo "ERROR: python3 is not installed"; exit 1; }
python3 -c 'import yaml' 2>/dev/null || { echo "ERROR: python3 needs PyYAML (apt install python3-yaml)"; exit 1; }

export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
export PATH="$PATH:/usr/local/bin"

# The agent pins (P44-02): the versions of Claude Code, Codex and Hermes the pod images are built with, when the overnight updater (or a person) chose others than the
# Dockerfiles pin. Only these keys are read, so the file cannot add a build argument of its own.
PINS_FILE="${MANYTHREADS_AGENT_PINS:-/var/lib/manythreads/agent-pins.env}"
AGENT_BUILD_ARGS=()
AGENT_PINS_TEXT=""
HERMES_PIN=""
if [ -s "$PINS_FILE" ]; then
  while IFS='=' read -r pin_key pin_value; do
    case "$pin_key" in
      CLAUDE_VERSION|CLAUDE_ACP_VERSION|CODEX_VERSION|CODEX_ACP_VERSION) AGENT_BUILD_ARGS+=(--build-arg "$pin_key=$pin_value"); AGENT_PINS_TEXT+="$pin_key=$pin_value"$'\n' ;;
      HERMES_IMAGE) HERMES_PIN="$pin_value" ;;
    esac
  done < <(grep -E '^[A-Z_]+=[A-Za-z0-9@:._/+-]+$' "$PINS_FILE")
  echo "agent pins from $PINS_FILE: ${AGENT_PINS_TEXT//$'\n'/ }${HERMES_PIN:+HERMES_IMAGE=$HERMES_PIN}"
fi
# The Hermes base image of one version has a tag of its own (`p<hash of the image reference>`), so changing the pin builds a new base; `manythreads/hermes:stable`, which the
# Hermes pod image is built FROM, is pointed at the one in use just before that build.
HERMES_IMAGE_IN_USE="${HERMES_PIN:-$(sed -n 's/^ARG HERMES_IMAGE=//p' deploy/docker/hermes.Dockerfile | head -n 1)}"
HERMES_BASE="manythreads/hermes:p$(printf '%s' "$HERMES_IMAGE_IN_USE" | sha256sum | cut -c1-10)"

# The tag of the build. The CI pipeline sets TAG (one build, tested and then promoted);
# by hand it is the short sha of HEAD, with a content suffix when the tree is not committed.
if [ -z "${TAG:-}" ]; then
  TAG=$(git rev-parse --short=12 HEAD)
  if [ -n "$(git status --porcelain)" ]; then
    # The sync dev loop (WINDOWS_DEV.md) deploys uncommitted working-tree content, and
    # docker/k3s identify images by tag: tagging by HEAD alone would leave k8s serving
    # the PREVIOUS image on every deploy whose changes are not committed. Tag by tree
    # CONTENT instead, so every distinct tree rolls the deployment and an unchanged
    # tree stays a no-op. Untracked files are hashed too (new files matter).
    H=$(
      {
        git diff HEAD --binary
        git ls-files -o --exclude-standard -z | while IFS= read -r -d '' f; do
          printf '%s\0' "$f"
          cat "$f" 2>/dev/null || true
        done
      } | sha256sum | cut -c1-8
    )
    TAG="$TAG-$H"
    echo "working tree differs from HEAD; content suffix -$H"
  fi
fi
echo "deploying $(git rev-parse HEAD) as tag $TAG"

# The disk guard (tools/devbox/disk-guard.sh): prints the disk use; above 75% it prunes what is safe and can be made again (build cache, unused
# docker images, unused k3s images; never volumes, never an image a pod or container uses); above 90% it stops with what to clean (an import is stopped at 95%; owner 2026-11-19), unless
# DEPLOY_ALLOW_HIGH_DISK=1. A deploy peaked at 90% on 2026-11-09 and the kubelet evicted the database. The images of THIS deploy and the Hermes
# base image (hours to rebuild) are never pruned.
# Pod images Docker already holds (built by an earlier deploy that stopped before its import) are kept: building them again costs 10 minutes and the disk
# peak of a second build cache (2026-11-16, P26-18).
KEEP_BUILT=()
while read -r ref; do [ -n "$ref" ] && KEEP_BUILT+=(--keep-docker "$ref"); done < <(docker images --format '{{.Repository}}:{{.Tag}}' | grep -E '^manythreads/(claude-pod|claude-pod-fake|workbench|hermes-pod|asr|office):' || true)
# ...and so are the pod images already imported into k3s for the tags this checkout builds (a --keep image not yet in use also stops the k3s prune from deleting it)
for dir in agent-pod workbench hermes-pod; do
  repo=$( [ "$dir" = agent-pod ] && echo claude-pod || echo "$dir")
  while read -r ref; do [ -n "$ref" ] && KEEP_BUILT+=(--keep "${ref#docker.io/}"); done < <(k3s ctr -n k8s.io images ls -q 2>/dev/null | grep -E "^docker.io/manythreads/$repo:[0-9a-f]{10}\$" || true)
done
bash tools/devbox/disk-guard.sh check --keep "manythreads/server:$TAG" --keep "manythreads/web:$TAG" --keep-docker manythreads/hermes:stable --keep-docker "$HERMES_BASE" "${KEEP_BUILT[@]}" || exit 1

if [ "$BUILD" = "true" ]; then
  echo "--- build images"
  # the installer bundle the site serves at /install/ (P26-14), built here so the server image does not carry the bridge's workspace
  node tools/agent-bridge/install/build.mjs || { echo "ERROR: the installer bundle (tools/agent-bridge/install/build.mjs) did not build"; exit 1; }
  docker build -f deploy/docker/server.Dockerfile -t "manythreads/server:$TAG" .
  docker build -f deploy/docker/web.Dockerfile -t "manythreads/web:$TAG" .
else
  echo "--- images are already built (--no-build): manythreads/server:$TAG, manythreads/web:$TAG"
fi

IMAGES=("manythreads/server:$TAG" "manythreads/web:$TAG")
if [ "$DEMO" = true ]; then
  if k3s ctr -n k8s.io images ls -q | grep -q "manythreads/hermes:stable"; then
    echo "manythreads/hermes:stable already imported; skipping (remove it from containerd to force a rebuild)"
  else
    echo "--- build hermes agent image (one-time; pulls the official image by digest)"
    docker build -f deploy/docker/hermes.Dockerfile -t manythreads/hermes:stable .
    echo "importing manythreads/hermes:stable"
    docker save manythreads/hermes:stable | k3s ctr -n k8s.io images import - | tail -n 2
  fi
  echo "--- build demo server layer"
  docker build -f deploy/docker/server-demo.Dockerfile --build-arg SERVER_TAG="$TAG" -t "manythreads/server-demo:$TAG" .
  IMAGES+=("manythreads/server-demo:$TAG")
  echo "--- build demo-fakes image"
  docker build -f deploy/docker/demo-fakes.Dockerfile --build-arg SERVER_TAG="$TAG" -t "manythreads/demo-fakes:$TAG" .
  IMAGES+=("manythreads/demo-fakes:$TAG")
fi
# The database image: CloudNativePG's pinned Postgres 19 build plus pgvector (deploy/postgres/cnpg.Dockerfile), kept in the in-cluster registry
# (registry.local:5000 -> the registry's node port) so the node can pull it again after an image clean-up. Built and pushed only when the
# registry does not have it; the chart pins its digest. --rebuild-postgres also rebuilds the old local manythreads/postgres:19 (compose).
PG_REF=platform/postgres-cnpg:19beta4-202609281634-u999
# First install on an empty cluster: the registry is part of the chart, but the database image has to be in it BEFORE the chart is installed. So start
# the registry alone from the chart's own template, and mark its objects as the release's so that the install below adopts them instead of
# refusing ("exists and cannot be imported into the current release"). A cluster that already has the registry skips this.
# The registry's nightly clean-up stops the registry for its garbage collection (templates/registry.yaml, P31-05): wait for it to finish, or this
# deploy would take the stopped registry for a first install below, and the upgrade would start it in the middle of the collection.
for _ in $(seq 1 60); do
  CLEANING=$(kubectl get jobs -A -l app.kubernetes.io/component=registry-clean -o jsonpath='{range .items[?(@.status.active)]}{.metadata.name} {end}' 2>/dev/null || true)
  [ -z "$CLEANING" ] && break
  echo "the registry clean-up is running ($CLEANING): waiting"
  sleep 10
done
[ -z "${CLEANING:-}" ] || { echo "ERROR: the registry clean-up is still running after 10 minutes; not deploying"; exit 1; }
if ! curl -sf -o /dev/null "http://127.0.0.1:30500/v2/"; then
  echo "--- registry is not running (first install): starting it from the chart"
  REG_NS=$(helm template manythreads ./deploy/helm/manythreads -n manythreads -f deploy/helm/manythreads/values-live.yaml --set registry.enabled=true \
    --set registry.cleanup.enabled=false -s templates/registry.yaml | tee /tmp/manythreads-registry.yaml | python3 -c 'import sys,yaml; print(next(d["metadata"]["name"] for d in yaml.safe_load_all(sys.stdin) if d and d["kind"]=="Namespace"))')
  kubectl apply -f /tmp/manythreads-registry.yaml
  for o in "namespace/$REG_NS" $(kubectl get -n "$REG_NS" networkpolicy,persistentvolumeclaim,service,deployment -o name); do
    if [ "${o%%/*}" = namespace ]; then
      kubectl label "$o" app.kubernetes.io/managed-by=Helm --overwrite >/dev/null
      kubectl annotate "$o" meta.helm.sh/release-name=manythreads meta.helm.sh/release-namespace=manythreads --overwrite >/dev/null
    else
      kubectl label -n "$REG_NS" "$o" app.kubernetes.io/managed-by=Helm --overwrite >/dev/null
      kubectl annotate -n "$REG_NS" "$o" meta.helm.sh/release-name=manythreads meta.helm.sh/release-namespace=manythreads --overwrite >/dev/null
    fi
  done
  kubectl -n "$REG_NS" rollout status deploy/registry --timeout=180s
fi
if ! curl -sf -o /dev/null -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json' "http://127.0.0.1:30500/v2/${PG_REF%%:*}/manifests/${PG_REF##*:}"; then
  echo "--- build and push the database image ($PG_REF)"
  docker build -f deploy/postgres/cnpg.Dockerfile -t "127.0.0.1:30500/$PG_REF" deploy/postgres
  docker push "127.0.0.1:30500/$PG_REF"
else
  echo "database image $PG_REF is in the registry"
fi
if [ "$REBUILD_PG" = true ]; then
  docker build -t manythreads/postgres:19 deploy/postgres
  IMAGES+=("manythreads/postgres:19")
fi

# Managed Hermes pods (values-live.yaml hermesPods): the Hermes container and the workbench. Tagged by the content of their build
# folders, so an unchanged folder is a no-op and a changed one rolls the pods. Built whether or not --no-build is given (the CI
# pipeline builds only server+web); needs manythreads/hermes:stable (the official Hermes image by digest, deploy/docker/hermes.Dockerfile).
PODS_ARGS=()
if grep -q '^hermesPods:' deploy/helm/manythreads/values-live.yaml 2>/dev/null; then
  HP_TAG=$( { tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C deploy/images/hermes-pod -cf - . ; printf '%s' "$HERMES_PIN"; } | sha256sum | cut -c1-10)
  WB_TAG=$(tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C deploy/images/workbench -cf - . | sha256sum | cut -c1-10)
  if ! k3s ctr -n k8s.io images ls -q | grep -q "manythreads/hermes-pod:$HP_TAG\$"; then
    echo "--- build manythreads/hermes-pod:$HP_TAG"
    # The Hermes base comes from the upstream installer, checked against a pinned sha256. When upstream changes the script the build
    # stops; that must not stop the rest of the deploy (server, web, agent pods): the Hermes pods then keep the image tag they have,
    # and the deploy says loudly that the Hermes pod image is missing (2026-11-16: the kubelet's image GC removed an unused one).
    HERMES_BASE_ARGS=(); [ -z "$HERMES_PIN" ] || HERMES_BASE_ARGS=(--build-arg "HERMES_IMAGE=$HERMES_PIN")
    if { docker image inspect "$HERMES_BASE" >/dev/null 2>&1 || docker build "${HERMES_BASE_ARGS[@]}" -f deploy/docker/hermes.Dockerfile -t "$HERMES_BASE" .; } \
      && docker tag "$HERMES_BASE" manythreads/hermes:stable \
      && docker build -f deploy/images/hermes-pod/Dockerfile -t "manythreads/hermes-pod:$HP_TAG" deploy/images/hermes-pod; then
      # a base of another version is 4.5 GB: the one in use stays (as `stable` too), the others go
      docker images --format '{{.Repository}}:{{.Tag}}' | { grep -E '^manythreads/hermes:p[0-9a-f]{10}$' || true; } | while read -r old; do [ "$old" = "$HERMES_BASE" ] || docker rmi "$old" >/dev/null 2>&1 || true; done
      IMAGES+=("manythreads/hermes-pod:$HP_TAG")
    else
      echo "WARNING: the Hermes pod image manythreads/hermes-pod:$HP_TAG did not build (see above); the rest of the deploy goes on, and a Hermes pod cannot start until it is built"
    fi
  fi
  if ! k3s ctr -n k8s.io images ls -q | grep -q "manythreads/workbench:$WB_TAG\$"; then
    echo "--- build manythreads/workbench:$WB_TAG"
    docker image inspect "manythreads/workbench:$WB_TAG" >/dev/null 2>&1 || docker build -f deploy/images/workbench/Dockerfile -t "manythreads/workbench:$WB_TAG" deploy/images/workbench
    IMAGES+=("manythreads/workbench:$WB_TAG")
  fi
  PODS_ARGS=(--set "hermesPods.images.hermes=manythreads/hermes-pod:$HP_TAG" --set "hermesPods.images.workbench=manythreads/workbench:$WB_TAG")
fi

# Claude Code runner pods (values-live.yaml claudePod, docs/plugins/claude-pods.md). Nothing happens unless values-live.yaml turns `claudePod.enabled` on, so a plain
# deploy of today's cluster is unchanged. The build folder is staged (the pod image holds the agent bridge's source, which lives in tools/agent-bridge) and tagged by its
# content; only the image in use is built (the stand-in when claudePod.useFake is on, the real one otherwise), so an idle image adds no disk. Stops when under 10 GB is free.
CP_ARGS=()
CP_TAG=""
claude_pod_value() { sed -n '/^claudePod:/,/^[^ #]/p' deploy/helm/manythreads/values-live.yaml | grep -E "^  $1:" | head -n 1 | sed -E "s/^  $1:[[:space:]]*//; s/[[:space:]]*#.*$//"; }
if [ "$(claude_pod_value enabled)" = "true" ]; then
  CP_STAGE=$(mktemp -d)
  cp -r deploy/images/agent-pod/. "$CP_STAGE/"
  # the publisher container (P19-09) runs the workbench's push script, so it travels in the same image
  cp deploy/images/workbench/mt-publish.sh deploy/images/workbench/mt-askpass.sh "$CP_STAGE/"
  # the agent pins that reach this image travel in the folder, so they are part of its tag (the Dockerfile does not read the file; deploy.sh passes them as build arguments)
  [ -z "$AGENT_PINS_TEXT" ] || printf '%s' "$AGENT_PINS_TEXT" > "$CP_STAGE/agent-pins.env"
  mkdir -p "$CP_STAGE/bridge"
  cp -r tools/agent-bridge/src "$CP_STAGE/bridge/src"
  # the bridge as one file (it imports workspace packages, which the image does not hold); the pod runs /opt/bridge/bridge.mjs
  node tools/agent-bridge/install/build.mjs --bridge-only "$CP_STAGE/bridge/bridge.mjs" || { echo "ERROR: the bridge bundle for the pod image did not build"; exit 1; }
  # the one thing the bridge imports from npm (its runtime dependencies, from the package's own file); the image installs it
  node -e 'const p=require("./tools/agent-bridge/package.json");process.stdout.write(JSON.stringify({name:"agent-bridge",private:true,type:"module",dependencies:p.dependencies}))' > "$CP_STAGE/bridge/package.json"
  if [ "$(claude_pod_value useFake)" = "true" ]; then
    CP_NAME=claude-pod-fake
    cp deploy/images/claude-pod-fake/Dockerfile deploy/images/claude-pod-fake/fake-claude.mjs deploy/images/claude-pod-fake/fake-codex.mjs deploy/images/claude-pod-fake/claude-agent-acp.sh deploy/images/claude-pod-fake/codex-acp.sh "$CP_STAGE/"
    # the fake ACP agent, bundled to one file (P27-19): the adapter the bridge starts for a runner whose driver is acp
    node tools/fake-acp-agent/bundle.mjs "$CP_STAGE/fake-acp-agent.mjs" || { echo "ERROR: the fake ACP agent did not bundle"; exit 1; }
  else
    CP_NAME=claude-pod
  fi
  CP_TAG=$(tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C "$CP_STAGE" -cf - . | sha256sum | cut -c1-10)
  if ! k3s ctr -n k8s.io images ls -q | grep -q "manythreads/$CP_NAME:$CP_TAG\$"; then
    echo "--- build manythreads/$CP_NAME:$CP_TAG"
    if ! docker image inspect "manythreads/$CP_NAME:$CP_TAG" >/dev/null 2>&1; then
      # the space is asked for only when the image is really built (2026-11-23: an image k3s already held stopped a deploy at 9 GB free)
      FREE_GB=$(df -BG --output=avail / | tail -n 1 | tr -dc '0-9')
      if [ "${FREE_GB:-0}" -lt 10 ]; then
        rm -rf "$CP_STAGE"
        echo "ERROR: only ${FREE_GB}G free on /; the Claude pod image is not built (free some space first, see devbox.md)"
        exit 1
      fi
      docker build "${AGENT_BUILD_ARGS[@]}" -f "$CP_STAGE/Dockerfile" -t "manythreads/$CP_NAME:$CP_TAG" "$CP_STAGE"
    fi
    IMAGES+=("manythreads/$CP_NAME:$CP_TAG")
  fi
  rm -rf "$CP_STAGE"
  if [ "$CP_NAME" = claude-pod-fake ]; then CP_ARGS=(--set "claudePod.fakeImage=manythreads/$CP_NAME:$CP_TAG"); else CP_ARGS=(--set "claudePod.image=manythreads/$CP_NAME:$CP_TAG"); fi
fi

# --pod-images-only: the candidate pod images are built (in Docker, not imported); say which and stop, before anything is imported or rolled out.
if [ "$POD_ONLY" = true ]; then
  {
    [ -z "${HP_TAG:-}" ] || echo "POD_IMAGE hermes-pod $HP_TAG"
    [ -z "${WB_TAG:-}" ] || echo "POD_IMAGE workbench $WB_TAG"
    [ -z "${CP_TAG:-}" ] || echo "POD_IMAGE ${CP_NAME:-claude-pod} $CP_TAG"
  } | tee "${EMIT_TAGS:-/dev/null}"
  exit 0
fi

# The speech-to-text server (values-live.yaml asr, docs/deploy.md "Speech to text"): speaches with the model inside the image (deploy/images/asr). Nothing happens unless
# values-live.yaml turns `asr.enabled` on. Tagged by the content of its build folder; the build downloads the model once from Hugging Face (needs the base image from ghcr.io
# and the network for that one step). The image is about 3.5 GB, so it stops when under 10 GB is free. Binding the `transcribe` alias is an admin step in the app, not here.
ASR_ARGS=()
ASR_TAG=""
asr_value() { sed -n '/^asr:/,/^[^ #]/p' deploy/helm/manythreads/values-live.yaml | grep -E "^  $1:" | head -n 1 | sed -E "s/^  $1:[[:space:]]*//; s/[[:space:]]*#.*$//"; }
if [ "$(asr_value enabled)" = "true" ]; then
  ASR_TAG=$(tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C deploy/images/asr -cf - . | sha256sum | cut -c1-10)
  if ! k3s ctr -n k8s.io images ls -q | grep -q "manythreads/asr:$ASR_TAG\$"; then
    FREE_GB=$(df -BG --output=avail / | tail -n 1 | tr -dc '0-9')
    if [ "${FREE_GB:-0}" -lt 10 ]; then
      echo "ERROR: only ${FREE_GB}G free on /; the speech-to-text image is not built (free some space first, see devbox.md)"
      exit 1
    fi
    echo "--- build manythreads/asr:$ASR_TAG"
    docker build -t "manythreads/asr:$ASR_TAG" deploy/images/asr
    IMAGES+=("manythreads/asr:$ASR_TAG")
  fi
  ASR_ARGS=(--set "asr.image=manythreads/asr:$ASR_TAG")
fi

# The Office converter (values-live.yaml office, docs/deploy.md "Office previews"): LibreOffice behind a small server (deploy/images/office). Nothing happens unless
# values-live.yaml turns `office.enabled` on. Tagged by the content of its build folder; the image is about 1.1 GB, so it stops when under 5 GB is free.
OFFICE_ARGS=()
OFFICE_TAG=""
office_value() { sed -n '/^office:/,/^[^ #]/p' deploy/helm/manythreads/values-live.yaml | grep -E "^  $1:" | head -n 1 | sed -E "s/^  $1:[[:space:]]*//; s/[[:space:]]*#.*$//"; }
if [ "$(office_value enabled)" = "true" ]; then
  OFFICE_TAG=$(tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -C deploy/images/office -cf - . | sha256sum | cut -c1-10)
  if ! k3s ctr -n k8s.io images ls -q | grep -q "manythreads/office:$OFFICE_TAG\$"; then
    FREE_GB=$(df -BG --output=avail / | tail -n 1 | tr -dc '0-9')
    if [ "${FREE_GB:-0}" -lt 5 ]; then
      echo "ERROR: only ${FREE_GB}G free on /; the Office converter image is not built (free some space first, see devbox.md)"
      exit 1
    fi
    echo "--- build manythreads/office:$OFFICE_TAG"
    docker build -t "manythreads/office:$OFFICE_TAG" deploy/images/office
    IMAGES+=("manythreads/office:$OFFICE_TAG")
  fi
  OFFICE_ARGS=(--set "office.image=manythreads/office:$OFFICE_TAG")
fi

echo "--- import into k3s"
# k3s keeps its own copy of every image, so once one is in k3s Docker's copy is only weight: on a 77 GB disk the duplicates of the
# server, web and pod images pushed the node into disk pressure on 2026-10-27, which evicted the live database and the team pods
# and garbage-collected the hermes-pod image (MISTAKES.md). An image already in k3s is not imported again, and Docker's copy goes.
for img in "${IMAGES[@]}"; do
  if k3s ctr -n k8s.io images ls -q | grep -q "^docker.io/$img\$"; then
    echo "$img is already in k3s"
  else
    echo "importing $img"
    # (watched: the import is stopped when the disk reaches DISK_ABORT_IMPORT_AT, 95%, see disk-guard.sh)
    bash tools/devbox/disk-guard.sh import "$img" || { echo "ERROR: importing $img into k3s failed or was stopped (see above); nothing was rolled out"; exit 1; }
  fi
  docker rmi "$img" >/dev/null 2>&1 || true
done

echo "--- prune old server/web images (keep $TAG and pod-in-use)"
USED=$(kubectl get pods -A -o jsonpath='{range .items[*]}{range .spec.containers[*]}{.image}{"\n"}{end}{end}' | sort -u)
k3s ctr -n k8s.io images ls -q | { grep -E 'manythreads/(server|server-demo|demo-fakes|web):' || true; } | while read -r ref; do
  short=${ref#docker.io/}
  case "$short" in *":$TAG") continue ;; esac
  echo "$USED" | grep -qx "$short" && continue
  k3s ctr -n k8s.io images rm "$ref" || true
done
# Docker keeps its own copy of every build and a build cache; left alone they filled the disk on 2026-10-24, the kubelet
# tainted the node with disk-pressure and garbage-collected the images every pod needed (MISTAKES.md).
docker images --format '{{.Repository}}:{{.Tag}}' | { grep -E '^manythreads/(server|server-demo|demo-fakes|web):' || true; } | while read -r ref; do
  case "$ref" in *":$TAG") continue ;; esac
  echo "$USED" | grep -qx "$ref" && continue
  docker rmi "$ref" >/dev/null 2>&1 || true
done
# pod images: keep the current content tags and whatever a pod still uses
docker images --format '{{.Repository}}:{{.Tag}}' | { grep -E '^manythreads/(hermes-pod|workbench|claude-pod|claude-pod-fake|asr|office):' || true; } | while read -r ref; do
  case "$ref" in *":${HP_TAG:-none}"|*":${WB_TAG:-none}"|*":${CP_TAG:-none}"|*":${ASR_TAG:-none}"|*":${OFFICE_TAG:-none}") continue ;; esac
  echo "$USED" | grep -qx "$ref" && continue
  docker rmi "$ref" >/dev/null 2>&1 || true
done
k3s ctr -n k8s.io images ls -q | { grep -E 'manythreads/(hermes-pod|workbench|claude-pod|claude-pod-fake|asr|office):' || true; } | while read -r ref; do
  short=${ref#docker.io/}
  case "$short" in *":${HP_TAG:-none}"|*":${WB_TAG:-none}"|*":${CP_TAG:-none}"|*":${ASR_TAG:-none}"|*":${OFFICE_TAG:-none}") continue ;; esac
  echo "$USED" | grep -qx "$short" && continue
  k3s ctr -n k8s.io images rm "$ref" || true
done
# 8 GB of build cache (DISK_KEEP_BUILD_CACHE, as disk-guard.sh keeps): the dependency install layers of the server and web images live there, and the next
# source-only deploy reuses them (P31-05; at 3 GB they were pruned here and every deploy installed again; about 3.8 GB of it are base layers Docker cannot reclaim, so 5 GB was not enough). At 8 GB the cache, the image copies and a
# bot's build in a team pod filled the disk on 2026-10-25, and the clean-up that followed deleted the database image (see the postgres note in values.yaml).
docker builder prune -af --keep-storage "${DISK_KEEP_BUILD_CACHE:-8gb}" >/dev/null 2>&1 || true

# --- HTTPS: decide the effective tls settings (flags win; otherwise whatever the release has now, so a plain redeploy keeps the mode)
# "No release yet" is a normal first install; a FAILED read of an existing release must stop the deploy, or a plain redeploy could flip the mode.
RELEASES=$(helm list -n manythreads -q --filter '^manythreads$') || { echo "ERROR: cannot list helm releases; not guessing the current HTTPS mode"; exit 1; }
if [ -n "$RELEASES" ]; then
  CUR=$(helm get values manythreads -n manythreads -a -o json) || { echo "ERROR: cannot read the current release values; not guessing the current HTTPS mode"; exit 1; }
else
  CUR='{}'
fi
cur() { echo "$CUR" | jq -r "$1 // empty" 2>/dev/null || true; }
TLS_MODE=${TLS_MODE:-$(cur .tls.mode)}
TLS_MODE=${TLS_MODE:-none}
CF_ORIGIN=${CF_ORIGIN:-$(cur .tls.cloudflare.origin)}
CF_ORIGIN=${CF_ORIGIN:-strict}
ACME_EMAIL=${ACME_EMAIL:-$(cur .tls.letsencrypt.email)}
ACME_SERVER=$(cur .tls.letsencrypt.server)
ACME_SERVER=${ACME_SERVER:-production}
[ "$ACME_STAGING" = true ] && ACME_SERVER=staging
# (jq's `//` would turn a stored `false` into "absent", so this one is read with an explicit null check)
WILDCARD=$(echo "$CUR" | jq -r 'if .tls.wildcard == null then empty else (.tls.wildcard | tostring) end' 2>/dev/null || true)
WILDCARD=${WILDCARD:-true}
[ "$NO_WILDCARD" = true ] && WILDCARD=false
[ "$YES_WILDCARD" = true ] && WILDCARD=true
APPS_ROUTING=${APPS_ROUTING:-$(cur .hermesPods.apps.routing)}
APPS_ROUTING=${APPS_ROUTING:-path}
# A release made before path routing existed has no routing value: it served apps by host (<app>--<team>.<domain>). Defaulting to path makes the
# admission policy refuse updates to those Ingresses, so say so (read-only look; nothing here changes the cluster).
if [ -n "$RELEASES" ] && [ -z "$(cur .hermesPods.apps.routing)" ] && [ "$APPS_ROUTING" = path ]; then
  OLD_APPS=$({ kubectl get ns -l manythreads.io/apps=true -o name 2>/dev/null; kubectl get ns -o name 2>/dev/null | grep '^namespace/apps-' || true; } | sed 's|^namespace/||' | sort -u)
  OLD_HOSTED=""
  for ns in $OLD_APPS; do
    found=$(kubectl get ingress -n "$ns" -o jsonpath='{range .items[*]}{.metadata.name}{"\t"}{.spec.rules[0].host}{"\n"}{end}' 2>/dev/null | awk -F'\t' '$2 ~ /--/ {print "'"$ns"'/" $1 " (" $2 ")"}' || true)
    [ -z "$found" ] || OLD_HOSTED="$OLD_HOSTED$found"$'\n'
  done
  if [ -n "$OLD_HOSTED" ]; then
    echo "WARNING: this release has no apps routing value and these app Ingresses use host form (<app>--<team>.<domain>):"
    printf '%s' "$OLD_HOSTED" | sed 's/^/    /'
    echo "WARNING: switching to path routing (the default) makes the admission policy refuse updates to them. Each app has to be redeployed under"
    echo "WARNING: /apps/<team>/<app>. To keep host routing for now, pass --apps-routing host."
  fi
fi
# (The chart only asks for a wildcard certificate with host routing; with path routing the apps sit under the main domain and tls.wildcard is ignored.)
TLS_ARGS=(--set hermesPods.apps.routing="$APPS_ROUTING" --set tls.mode="$TLS_MODE" --set tls.wildcard="$WILDCARD" --set tls.cloudflare.origin="$CF_ORIGIN"
  --set tls.letsencrypt.server="$ACME_SERVER")
[ -z "$ACME_EMAIL" ] || TLS_ARGS+=(--set-string tls.letsencrypt.email="$ACME_EMAIL")
echo "--- https mode: $TLS_MODE (wildcard=$WILDCARD, used only with host routing; apps routing=$APPS_ROUTING)"

# Secrets are made from files and never echoed. Server-side apply keeps no last-applied copy of the content in an annotation (client-side apply would).
kubectl create namespace manythreads --dry-run=client -o yaml | kubectl apply -f - >/dev/null
if [ -n "$ORIGIN_CERT" ]; then
  kubectl -n manythreads create secret tls manythreads-origin-cert --cert="$ORIGIN_CERT" --key="$ORIGIN_KEY" --dry-run=client -o yaml \
    | kubectl apply --server-side --force-conflicts -f - >/dev/null
fi
if [ -n "$DNS_TOKEN_FILE" ]; then
  kubectl -n manythreads create secret generic manythreads-cloudflare-dns --from-file=api-token="$DNS_TOKEN_FILE" --dry-run=client -o yaml \
    | kubectl apply --server-side --force-conflicts -f - >/dev/null
fi
have_secret() { kubectl -n manythreads get secret "$1" >/dev/null 2>&1; }

# Traefik's forwarded-header trust (see docs/deploy.md). k3s configures its Traefik with the HelmChartConfig `traefik` in kube-system, which is
# cluster-wide, so it is applied here and not rendered by the chart. Read the current one and change only the trustedIPs (JSON is YAML, so the
# merged valuesContent is written as JSON). Cloudflare mode sets them; any other mode takes Cloudflare's ranges out again (and deletes the object
# when nothing else is left in it).
traefik_trust() { # $1 = set | clear
  local ips existing out
  ips=$(helm show values ./deploy/helm/manythreads | python3 -c 'import sys,yaml,json; print(json.dumps(yaml.safe_load(sys.stdin)["tls"]["cloudflare"]["trustedIPs"]))')
  existing=$(kubectl -n kube-system get helmchartconfig traefik -o jsonpath='{.spec.valuesContent}' 2>/dev/null || true)
  if [ "$1" = clear ] && ! kubectl -n kube-system get helmchartconfig traefik >/dev/null 2>&1; then return 0; fi
  out=$(ACTION="$1" EXISTING="$existing" CF_IPS="$ips" python3 -c '
import os, json, yaml
v = yaml.safe_load(os.environ["EXISTING"] or "{}") or {}
ips = json.loads(os.environ["CF_IPS"])
ports = v.setdefault("ports", {})
for port in ("web", "websecure"):
    fh = ports.setdefault(port, {}).setdefault("forwardedHeaders", {})
    if os.environ["ACTION"] == "set":
        fh["trustedIPs"] = ips
    elif set(fh.get("trustedIPs") or []) <= set(ips):
        fh.pop("trustedIPs", None)
    if not fh: ports[port].pop("forwardedHeaders")
    if not ports[port]: ports.pop(port)
if not ports: v.pop("ports")
if not v and os.environ["ACTION"] == "clear":
    print("DELETE")
else:
    print(json.dumps({"apiVersion": "helm.cattle.io/v1", "kind": "HelmChartConfig",
      "metadata": {"name": "traefik", "namespace": "kube-system"}, "spec": {"valuesContent": json.dumps(v)}}))')
  if [ "$out" = DELETE ]; then
    kubectl -n kube-system delete helmchartconfig traefik >/dev/null
  else
    echo "$out" | kubectl apply -f - >/dev/null
  fi
  echo "Traefik will roll to pick this up (k3s's helm controller redeploys it)"
}

if [ "$TLS_MODE" = cloudflare ]; then
  if [ "$CF_ORIGIN" = strict ] && ! have_secret manythreads-origin-cert; then
    echo "ERROR: Cloudflare strict needs the origin certificate: pass --origin-cert FILE --origin-key FILE (or --cf-origin flexible)"; exit 1
  fi
  echo "--- Traefik: trust Cloudflare's forwarded headers"
  traefik_trust set
else
  traefik_trust clear
fi

if [ "$TLS_MODE" = letsencrypt ]; then
  if [ "$WILDCARD" = true ] && [ "$APPS_ROUTING" = host ] && ! have_secret manythreads-cloudflare-dns; then
    echo "ERROR: a wildcard Let's Encrypt certificate needs a Cloudflare DNS token: pass --dns-token-file FILE (or --no-wildcard)"; exit 1
  fi
  echo "--- ensure cert-manager"
  helm repo add jetstack https://charts.jetstack.io >/dev/null 2>&1 || true
  helm repo update jetstack >/dev/null
  helm upgrade --install cert-manager jetstack/cert-manager --version v1.21.3 -n cert-manager --create-namespace \
    --set crds.enabled=true \
    --set resources.requests.memory=64Mi --set resources.limits.memory=256Mi \
    --set webhook.resources.requests.memory=32Mi --set webhook.resources.limits.memory=128Mi \
    --set cainjector.resources.requests.memory=64Mi --set cainjector.resources.limits.memory=256Mi \
    --wait --timeout 5m
fi

echo "--- ensure CNPG operator"
# The chart is downloaded from GitHub on every deploy. When the operator is already installed, a download GitHub fails (a 500 stopped two deploys on
# 2026-11-23) only means it is not upgraded this time: the deploy says so and carries on. A first install still stops.
helm repo add cnpg https://cloudnative-pg.github.io/charts >/dev/null 2>&1 || true
CNPG_INSTALLED=false
helm status cnpg -n cnpg-system >/dev/null 2>&1 && CNPG_INSTALLED=true
if ! { helm repo update cnpg >/dev/null && helm upgrade --install cnpg cnpg/cloudnative-pg -n cnpg-system --create-namespace \
  --set resources.requests.memory=64Mi --set resources.limits.memory=256Mi --wait --timeout 5m; }; then
  if [ "$CNPG_INSTALLED" = true ]; then
    echo "WARN: the CNPG operator chart could not be fetched or upgraded; the installed operator stays as it is"
  else
    echo "ERROR: the CNPG operator could not be installed" >&2
    exit 1
  fi
fi

# The live install runs a real LiteLLM gateway and Hindsight memory engine (values-live.yaml); --demo overrides that with stand-ins.
HELM_ARGS=(--set imageTag="$TAG" -f deploy/helm/manythreads/values-live.yaml "${PODS_ARGS[@]}" "${CP_ARGS[@]}" "${ASR_ARGS[@]}" "${OFFICE_ARGS[@]}" "${TLS_ARGS[@]}")
[ "$DEMO" = true ] && HELM_ARGS+=(-f deploy/helm/manythreads/values-demo.yaml)
echo "--- helm upgrade manythreads (imageTag=$TAG demo=$DEMO)"
# `--wait` also waits for every claim to be Bound, and the backups claim (a WaitForFirstConsumer volume) is not until the first nightly job runs, so on a
# first install --wait ran to its timeout and the post-install seed hook never started, and every upgrade before that first night timed out and left the
# release marked failed. Until that claim is Bound the deploy therefore waits for the deployments itself instead (the seed hook itself blocks until the
# server has migrated).
OWN_WAIT=false
[ -n "$RELEASES" ] || OWN_WAIT=true
[ "$(kubectl get pvc manythreads-backups -n manythreads -o jsonpath='{.status.phase}' 2>/dev/null)" != Pending ] || OWN_WAIT=true
WAIT_ARGS=(--wait)
[ "$OWN_WAIT" = false ] || WAIT_ARGS=()
if ! helm upgrade --install manythreads ./deploy/helm/manythreads -n manythreads \
  "${HELM_ARGS[@]}" "${WAIT_ARGS[@]}" --timeout 10m; then
  echo "WARNING: helm --wait failed; checking web + postgres readiness"
  kubectl get pods -n manythreads
  kubectl rollout status deploy/manythreads-web -n manythreads --timeout=60s
  kubectl get cluster -n manythreads 2>/dev/null || kubectl get sts manythreads-pg -n manythreads
fi

if [ "$OWN_WAIT" = true ]; then
  echo "--- no helm --wait (first install, or the backups claim is not bound yet): waiting for the server and web"
  kubectl -n manythreads rollout status deploy/manythreads-server --timeout=10m
  kubectl -n manythreads rollout status deploy/manythreads-web --timeout=5m
fi

echo "--- smoke test"
DOMAIN=$(helm get values manythreads -n manythreads -a -o json | jq -r '.domain // empty')
DOMAIN=${DOMAIN:-manythreads.kahf.to}
ok=0
for _ in $(seq 1 30); do
  if curl -fsSk -o /dev/null "https://$DOMAIN/"; then ok=1; break; fi
  sleep 5
done
if [ "$TLS_MODE" = letsencrypt ]; then
  kubectl -n manythreads wait certificate/manythreads-tls --for=condition=Ready --timeout=5m \
    || echo "WARNING: the Let's Encrypt certificate is not ready yet (kubectl -n manythreads describe certificate manythreads-tls)"
fi
curl -fsSk "https://$DOMAIN/healthz" || echo "WARNING: /healthz not healthy"
if [ "$TLS_MODE" != none ]; then
  # Without -k: does a browser-style check of the public certificate pass? A warning only (DNS or the edge may still be settling).
  curl -fsS -o /dev/null "https://$DOMAIN/" || echo "WARNING: the certificate of https://$DOMAIN/ does not verify (mode $TLS_MODE); check it before telling anyone"
fi
kubectl get pods -n manythreads
[ "$ok" = "1" ] || { echo "ERROR: site did not respond"; exit 1; }
echo "deployed $TAG - https://$DOMAIN/ OK"
