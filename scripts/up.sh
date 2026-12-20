#!/usr/bin/env sh
# Builds and starts the whole app in containers, with the version of this checkout
# built in, so the app shows it and stores it with every screening run.
#
#   ./scripts/up.sh           the app on this computer: http://localhost:3000
#   ./scripts/up.sh server    a team server: HTTPS and ORCID sign-in in front
#                             (settings in .env, see .env.example)
#   ./scripts/up.sh down      stops it (the data stays)
#
# Containers of services this version no longer has, such as MinIO, are removed.
set -eu
cd "$(dirname "$0")/.."

if [ "${1:-}" = "down" ]; then
  exec docker compose --profile app --profile server down --remove-orphans
fi

# Runs `docker compose` with the given arguments. Compose reports only that the
# database step failed, so when it did, this shows the step's own message, and for
# a database without migration history (an installation from before December 2026)
# the way out.
start() {
  if docker compose "$@"; then
    return 0
  fi
  migrate="$(docker compose --profile app ps --all --quiet migrate 2>/dev/null || true)"
  if [ -n "$migrate" ] && [ "$(docker inspect --format '{{.State.ExitCode}}' "$migrate" 2>/dev/null)" != "0" ]; then
    echo
    echo "The database step (migrate) failed:"
    docker logs --tail 20 "$migrate" 2>&1 | sed 's/^/  /'
    if docker logs "$migrate" 2>&1 | grep -q "P3005"; then
      cat <<'EOF'

This database comes from an installation before December 2026. It was made with
`prisma db push`, so it has no migration history and cannot be updated. Start
with a new database. That deletes everything in the old one, so if anything in it
matters, keep a copy first (the first command):

  docker compose exec -T postgres pg_dump -U sms_user sms_db > ~/aasms-old-database.sql
  docker compose --profile app down --volumes --remove-orphans
  ./scripts/up.sh
EOF
    fi
  fi
  exit 1
}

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
  start --profile app --profile server up -d --build --remove-orphans "$@"
  echo "AASMS $APP_COMMIT is starting behind ORCID sign-in."
  exit 0
fi

start --profile app up -d --build --remove-orphans "$@"
echo "AASMS $APP_COMMIT is starting: http://localhost:3000"
