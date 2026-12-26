#!/usr/bin/env bash
# Database backups. The `backup` service in compose.yml runs `loop`; the rest are for people:
#   docker compose exec backup backup.sh now               take one now
#   docker compose exec backup backup.sh drill             prove the newest one restores
#   docker compose exec backup backup.sh restore <file>    put one into a new database, next to the live one
# Connection comes from PGHOST, PGUSER, PGPASSWORD and PGDATABASE. Keeps 7 daily, 4 weekly and 6 monthly copies.
set -euo pipefail
umask 077 # holds private lists and trading data
DIR=${BACKUP_DIR:-/backups}
say() { echo "{\"at\": \"$(date -u +%FT%TZ)\", \"logger\": \"backup\", \"msg\": \"$*\"}"; }
newest() { ls -1 "$DIR"/*.dump 2>/dev/null | sort | tail -1; }

now() {
  local file="$DIR/$PGDATABASE-$(date -u +%F).dump"
  pg_dump --format=custom --no-owner --no-privileges --file="$file.part"
  mv "$file.part" "$file" # so a half-written file never looks like a backup
  say "saved $(basename "$file"), $(du -h "$file" | cut -f1)"
}

prune() {
  local all; all=$(ls -1 "$DIR"/*.dump | sort -r)
  local keep; keep=$(
    head -7 <<<"$all"
    while read -r f; do d=${f%.dump}; [ "$(date -d "${d: -10}" +%u)" = 7 ] && echo "$f"; done <<<"$all" | head -4
    grep -- '-01\.dump$' <<<"$all" | head -6
  ) || true
  grep -vxF "$keep" <<<"$all" | while read -r f; do rm -- "$f"; say "removed old $(basename "$f")"; done || true
}

into() { # file, database: restore into a database that must not exist yet
  createdb "$2"
  pg_restore --no-owner --no-privileges --exit-on-error --jobs=2 --dbname="$2" "$1"
}

drill() {
  local file; file=$(newest); [ -n "$file" ] || { say "drill FAILED: no backup"; return 1; }
  local db="restore_drill_$(date +%s)" t0=$SECONDS t live got
  trap "dropdb --if-exists $db" EXIT # only ever the scratch database named above
  into "$file" "$db" || { say "drill FAILED: $(basename "$file") does not restore"; return 1; }
  for t in $(psql -Atc "select tablename from pg_tables where schemaname = 'public'"); do
    live=$(psql -Atc "select count(*) from \"$t\"")
    got=$(psql -At -d "$db" -c "select count(*) from \"$t\"") || got=-1
    # A few rows may have come in since the backup; a tenth missing means it is broken.
    [ $((got * 10)) -ge $((live * 9)) ] || { say "drill FAILED: $t has $got of $live rows"; return 1; }
  done
  say "drill OK: $(basename "$file") restored and checked in $((SECONDS - t0)) s"
  touch "$DIR/last-drill"
}

restore() {
  [ -f "${1:-}" ] || { echo "Usage: backup.sh restore <file>. Available:"; ls -1 "$DIR"/*.dump; return 1; }
  local db="restored_$(date +%s)"
  into "$1" "$db"
  echo "Restored into $db. The live database is untouched. deploy/README.md says how to switch to it."
}

loop() { # daily at 01:00 UTC, after both markets' scans; a restore drill every Sunday
  while true; do
    if [ -z "$(newest)" ] || { [ "$(date -u +%H)" -ge 1 ] && [ ! -f "$DIR/$PGDATABASE-$(date -u +%F).dump" ]; }; then
      "$0" now && prune || say "backup FAILED"
    fi
    if [ -n "$(newest)" ] && { [ ! -f "$DIR/last-drill" ] || { [ "$(date -u +%u)" = 7 ] && [ -n "$(find "$DIR/last-drill" -mmin +1440)" ]; }; }; then
      "$0" drill || true
    fi
    sleep 600
  done
}

case "${1:-}" in now | drill | loop) "$1" ;; prune) prune ;; restore) restore "${2:-}" ;; *) sed -n 2,7p "$0"; exit 1 ;; esac
