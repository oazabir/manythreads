#!/usr/bin/env bash
# Installs the overnight agent updater as a systemd timer on the machine that builds the images (PLAN P44-02, docs/plugins/agent-updates.md).
#   bash tools/agent-updater/install.sh --site https://manythreads.example --key-file /etc/manythreads/agent-updater.key
#   bash tools/agent-updater/install.sh --uninstall
# The key comes from Settings → Agent updates → "Make a key". The timer asks the site for work every ten minutes; nothing is built until an admin switched an update on there.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
site="" keyfile="/etc/manythreads/agent-updater.key" uninstall=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --site) site="$2"; shift ;;
    --key-file) keyfile="$2"; shift ;;
    --uninstall) uninstall=1 ;;
    *) echo "unknown argument $1 (want --site, --key-file or --uninstall)"; exit 2 ;;
  esac
  shift
done
if [ "$uninstall" = 1 ]; then
  systemctl disable --now manythreads-agent-updater.timer 2>/dev/null || true
  rm -f /etc/systemd/system/manythreads-agent-updater.service /etc/systemd/system/manythreads-agent-updater.timer
  systemctl daemon-reload
  echo "agent updater removed (its key file and pins were left in place)"
  exit 0
fi
[ -n "$site" ] || { echo "--site is needed"; exit 2; }
[ -s "$keyfile" ] || { echo "ERROR: $keyfile is empty or missing: make a key in Settings → Agent updates and put it there"; exit 1; }
chmod 600 "$keyfile"
node_bin="$(command -v node)" || { echo "ERROR: node is not installed"; exit 1; }
mkdir -p /var/lib/manythreads/agent-updater
cat > /etc/systemd/system/manythreads-agent-updater.service <<UNIT
[Unit]
Description=manythreads overnight agent updater
After=network-online.target

[Service]
Type=oneshot
WorkingDirectory=$repo
Environment=HOME=/root
Environment=PATH=/root/.local/bin:/usr/local/bin:/usr/bin:/bin
Environment=KUBECONFIG=/etc/rancher/k3s/k3s.yaml
ExecStart=$node_bin $repo/tools/agent-updater/updater.mjs once --site $site --key-file $keyfile --repo $repo
TimeoutStartSec=4h
UNIT
cat > /etc/systemd/system/manythreads-agent-updater.timer <<UNIT
[Unit]
Description=Ask the site every ten minutes whether an agent update is due

[Timer]
OnBootSec=5min
OnUnitActiveSec=10min
RandomizedDelaySec=30

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now manythreads-agent-updater.timer
echo "agent updater installed: systemctl list-timers manythreads-agent-updater.timer; logs: journalctl -u manythreads-agent-updater"
