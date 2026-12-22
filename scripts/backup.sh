#!/usr/bin/env sh
# Keeps a copy of everything the app holds, in the folder backups/.
#
#   ./scripts/backup.sh          the database: studies, papers, votes, decisions
#   ./scripts/backup.sh files    the stored PDFs and web pages as well
#
# up.sh makes a copy of the database by itself before it updates a running app, and
# keeps the last ten of these. Copies you make are never deleted.
# To put a copy back: ./scripts/restore.sh backups/<file>
set -eu
cd "$(dirname "$0")/.."

what="${1:-database}"
case "$what" in
  database|files|update|restore) ;;
  *) echo "Usage: ./scripts/backup.sh [files]"; exit 1 ;;
esac

if [ -z "$(docker compose ps --status running --quiet postgres 2>/dev/null)" ]; then
  echo "The database is not running. Start the app first: ./scripts/up.sh"
  exit 1
fi

mkdir -p backups
case "$what" in
  update) why="-before-update" ;;
  restore) why="-before-restore" ;;
  *) why="" ;;
esac
name="aasms-$(date +%Y-%m-%d-%H%M%S)$why"
# Never over another copy, not even one made in the same second
while [ -e "backups/$name.dump" ]; do
  sleep 1
  name="aasms-$(date +%Y-%m-%d-%H%M%S)$why"
done

# Written under another name first, so that a copy cut short is never taken for a whole one
part="backups/$name.part"
trap 'rm -f "$part"' EXIT
docker compose exec -T postgres pg_dump -U sms_user --format=custom sms_db > "$part"
# pg_dump ends a whole copy with its table of contents in place: read it to be sure
docker compose exec -T postgres pg_restore --list < "$part" > /dev/null
mv "$part" "backups/$name.dump"
echo "The database is in backups/$name.dump"

if [ "$what" = "files" ]; then
  if [ -z "$(docker compose --profile app ps --status running --quiet frontend 2>/dev/null)" ]; then
    echo "The app is not running, so its files were not copied. Start it first: ./scripts/up.sh"
    exit 1
  fi
  docker compose --profile app exec -T frontend sh -c 'tar -C /data/files -cf - .' > "$part"
  mv "$part" "backups/$name.files.tar"
  echo "The files are in backups/$name.files.tar"
fi

if [ "$what" = "update" ]; then
  # Only the copies up.sh made, oldest first: their names sort by date
  count="$(ls backups/aasms-*-before-update.dump | wc -l)"
  for old in backups/aasms-*-before-update.dump; do
    [ "$count" -le 10 ] && break
    rm -f "$old"
    count=$((count - 1))
  done
fi
