#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
exec 9>/tmp/b777-fo-swap-shop-deploy.lock
if ! flock -w 600 9; then
  echo "Another deployment is already running."
  exit 1
fi

# Track the last commit that was successfully deployed (built or applied) in
# the deploy user's home, not the repo, so a cancelled build cannot desync it
# from the running image.
MARKER="$HOME/.b777-fo-swap-shop-last-built"
PREV=""
if [ -f "$MARKER" ]; then
  PREV=$(cat "$MARKER" 2>/dev/null || true)
fi
if [ -n "$PREV" ] && ! git cat-file -e "${PREV}^{commit}" 2>/dev/null; then
  PREV=""
fi

git pull --ff-only
NEW=$(git rev-parse HEAD)

if [ -n "$PREV" ] && [ "$PREV" = "$NEW" ]; then
  echo "No new commits to deploy."
  exit 0
fi

# Rebuild when any non-public change happened since the last *successful*
# deploy, not since the last pull. A deploy cancelled mid-build still advances
# HEAD, so comparing against HEAD would wrongly treat the next frontend-only
# push as "frontend only" and leave the old backend image running.
if [ -z "$PREV" ]; then
  NEEDS_BUILD=1
elif git diff --name-only "$PREV" "$NEW" | grep -qvE '^(public/|glass/|web/|scripts/build-web\.mjs)'; then
  NEEDS_BUILD=1
else
  NEEDS_BUILD=0
fi

# Clean only stale, non-running app/worker containers from an interrupted deploy.
# The running service stays up while the new image is built.
for container in \
  $(docker ps -aq --filter "name=oracle-app-1" --filter "status=exited") \
  $(docker ps -aq --filter "name=oracle-app-1" --filter "status=dead") \
  $(docker ps -aq --filter "name=oracle-app-1" --filter "status=created") \
  $(docker ps -aq --filter "name=oracle-worker-1" --filter "status=exited") \
  $(docker ps -aq --filter "name=oracle-worker-1" --filter "status=dead") \
  $(docker ps -aq --filter "name=oracle-worker-1" --filter "status=created") \
  $(docker ps -aq --filter "name=_oracle-app-1") \
  $(docker ps -aq --filter "name=_oracle-worker-1"); do
  docker rm -f "$container" 2>/dev/null || true
done

export SERVER_BUILD="$NEW"
if [ "$NEEDS_BUILD" = "1" ]; then
  echo "Backend/config changes detected: rebuilding images."
  docker compose -f deploy/oracle/docker-compose.yml up -d --build --remove-orphans
else
  echo "Frontend-only change detected: static files updated without a rebuild."
  docker compose -f deploy/oracle/docker-compose.yml up -d --remove-orphans
fi
echo "$NEW" > "$MARKER"
docker compose -f deploy/oracle/docker-compose.yml ps
