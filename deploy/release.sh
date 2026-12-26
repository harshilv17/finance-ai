#!/usr/bin/env bash
# Put a commit live on this server, watch it for a minute, and go back by itself if it is slow or failing.
#   ./release.sh              the newest master
#   ./release.sh <commit>     that commit
# Going back starts the image that was running before; nothing is rebuilt. The database does not go back, so a
# change to the tables must also work with the previous code: add first, remove in a later release.
set -euo pipefail

main() {
  cd "$(dirname "$0")"
  local image=finance-ai-app want=${1:-origin/master} before running seconds=${GATE_SECONDS:-60}
  local url=${GATE_URL:-https://$(sed -n 's/^API_HOST=//p' .env)}

  if docker compose top scheduler 2>/dev/null | grep -qE 'app\.(screener\.job|algo\.live)'; then
    echo "A scan or live trading is running. Try again when it has finished."; exit 1
  fi
  [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Files here were edited by hand. Commit or undo that first."; exit 1; }

  git fetch -q origin
  want=$(git rev-parse --verify "$want^{commit}")
  before=$(git rev-parse HEAD)
  running=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q api)")
  docker tag "$running" "$image:previous" # keeps it from being cleaned up

  echo "Releasing ${want:0:7} (now live: ${before:0:7})"
  git checkout -q --detach "$want"
  if docker compose build -q && start "$before" "$want" && gate "$url" "$seconds"; then
    docker tag "$image:latest" "$image:${want:0:12}"
    docker images "$image" --format '{{.Tag}}' | grep -E '^[0-9a-f]{12}$' | tail -n +6 | while read -r t; do docker rmi "$image:$t" >/dev/null || true; done
    echo "Live: ${want:0:7}"
    return
  fi

  echo "Going back to ${before:0:7}"
  git checkout -q --detach "$before"
  docker tag "$image:previous" "$image:latest"
  start "$want" "$before" || true
  gate "$url" 10 && echo "Back on ${before:0:7}. ${want:0:7} is NOT live." || echo "STILL UNHEALTHY after going back. Look at: docker compose logs --tail 100"
  exit 1
}

start() { # from, to
  docker compose up -d --wait --wait-timeout 120 --remove-orphans || return 1
  # Files that are mounted into a container are read again only when it restarts.
  git diff --quiet "$1" "$2" -- Caddyfile || docker compose restart caddy
  git diff --quiet "$1" "$2" -- backup.sh || docker compose restart backup
}

gate() { # address, seconds: real pages with real data, through the front door
  local paths=("/api/scanner/stock/TCS" "/api/scanner/snapshot?market=IN&first=true" "/api/scanner/snapshot?market=US&first=true" "/api/scanner/breadth?limit=5")
  local log i=0 end n bad p95 code
  for i in $(seq 30); do curl -sf -m 20 -o /dev/null "$1${paths[0]}" && break; sleep 1; done # a new process reads the scan first
  log=$(mktemp); end=$((SECONDS + $2))
  while [ $SECONDS -lt $end ]; do
    curl -s -m 5 -o /dev/null -w '%{http_code} %{time_total}\n' "$1${paths[i++ % 4]}" >>"$log" || true
    sleep 0.25
  done
  n=$(wc -l <"$log"); bad=$(grep -vc '^200 ' "$log" || true)
  p95=$(awk '{printf "%d\n", $2 * 1000}' "$log" | sort -n | awk '{a[NR] = $1} END {i = int(NR * 0.95 + 0.999); print a[i]}')
  rm "$log"
  echo "Checked $n requests: $bad failed, slowest 5% over $p95 ms"
  [ "$n" -gt 0 ] && [ $((bad * 100)) -le "$n" ] && [ "$p95" -le 800 ]
}

main "$@" # everything is read before this runs, so replacing this file halfway is safe
