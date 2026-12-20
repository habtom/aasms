#!/usr/bin/env sh
# Builds and starts the whole app in containers, with the version of this checkout
# built in, so the app shows it and stores it with every screening run.
#
#   ./scripts/up.sh           the app on this computer: http://localhost:3000
#   ./scripts/up.sh server    a team server: HTTPS and ORCID sign-in in front
#                             (settings in .env, see .env.example)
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

if [ "${1:-}" = "server" ]; then
  shift
  for name in AASMS_HOSTNAME ORCID_CLIENT_ID ORCID_CLIENT_SECRET GATE_COOKIE_SECRET; do
    if ! grep -Eq "^${name}=.+" .env 2>/dev/null; then
      echo "Set ${name} in .env first (see .env.example)."; exit 1
    fi
  done
  if ! grep -Eq "^[0-9]{4}-" deploy/allowed-orcids.txt 2>/dev/null; then
    echo "List the ORCID iDs that may sign in in deploy/allowed-orcids.txt first."; exit 1
  fi
  # The app may now trust the gate to say who is signed in
  TRUST_GATE_USER=true
  export TRUST_GATE_USER
  docker compose --profile app --profile server up -d --build "$@"
  echo "AASMS $APP_COMMIT is starting behind ORCID sign-in."
  exit 0
fi

docker compose --profile app up -d --build "$@"
echo "AASMS $APP_COMMIT is starting: http://localhost:3000"
