#!/usr/bin/env sh
# Builds and starts the whole app in containers, with the version of this checkout
# built in, so the app shows it and stores it with every screening run.
#
#   ./scripts/up.sh           the app on this computer: http://localhost:3000
#   ./scripts/up.sh down      stops it (the data stays)
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = "down" ]; then
  exec docker compose --profile app --profile server down
fi

APP_COMMIT="$(git rev-parse --short=7 HEAD)"
APP_COMMIT_DATE="$(git log -1 --format=%cI)"
if [ -n "$(git status --porcelain --untracked-files=no -- frontend python-service)" ]; then
  APP_LOCAL_CHANGES=true
else
  APP_LOCAL_CHANGES=false
fi
export APP_COMMIT APP_COMMIT_DATE APP_LOCAL_CHANGES

docker compose --profile app up -d --build "$@"
echo "AASMS $APP_COMMIT is starting: http://localhost:3000"
