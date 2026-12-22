#!/usr/bin/env sh
# Puts back a copy that backup.sh or up.sh made. The app then holds what it held at the
# time of the copy, and nothing that came later. What it holds now is copied first.
#
#   ./scripts/restore.sh backups/aasms-2026-12-22-191500.dump
#   ./scripts/restore.sh backups/aasms-2026-12-22-191500.dump backups/aasms-2026-12-22-191500.files.tar
#
# With --yes as the first argument it does not ask.
set -eu
cd "$(dirname "$0")/.."

ask=true
if [ "${1:-}" = "--yes" ]; then ask=false; shift; fi
dump="${1:-}"
files="${2:-}"
if [ -z "$dump" ] || [ ! -f "$dump" ] || { [ -n "$files" ] && [ ! -f "$files" ]; }; then
  echo "Usage: ./scripts/restore.sh backups/<copy>.dump [backups/<copy>.files.tar]"
  echo "The copies there are:"
  ls -1 backups 2>/dev/null | sed 's/^/  backups\//'
  exit 1
fi

docker compose up -d --wait postgres
docker compose exec -T postgres pg_restore --list < "$dump" > /dev/null || {
  echo "$dump is not a whole copy of the database."; exit 1
}

if [ "$ask" = true ]; then
  echo "Everything in the app is replaced by what it was in $dump."
  printf "Type yes to go on: "
  read -r answer
  [ "$answer" = "yes" ] || { echo "Nothing was changed."; exit 1; }
fi

./scripts/backup.sh restore
docker compose --profile app stop frontend python
docker compose exec -T postgres psql -q -U sms_user -d postgres \
  -c "DROP DATABASE sms_db WITH (FORCE)" -c "CREATE DATABASE sms_db"
docker compose exec -T postgres pg_restore -U sms_user -d sms_db --no-owner --exit-on-error < "$dump"
echo "The database is back as it was in $dump."

if [ -n "$files" ]; then
  # Files are only added: what the copy does not know of does no harm
  docker compose --profile app run --rm --no-deps -T --entrypoint sh frontend \
    -c 'tar -C /data/files -xf -' < "$files"
  echo "The files of $files are back."
fi
echo "Now start the app, which brings an older copy up to date: ./scripts/up.sh"
