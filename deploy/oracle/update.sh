#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
exec 9>/tmp/b777-fo-swap-shop-deploy.lock
if ! flock -w 600 9; then
  echo "Another deployment is already running."
  exit 1
fi

PREV=$(git rev-parse HEAD)
git pull --ff-only
NEW=$(git rev-parse HEAD)

if [ "$PREV" = "$NEW" ]; then
  echo "No new commits to deploy."
  exit 0
fi

# Frontend-only changes are served from the bind-mounted public/ directory, so
# `git pull` alone applies them with no image rebuild. Anything else (backend,
# worker, Dockerfile, compose, dependencies) needs a full rebuild.
if git diff --name-only "$PREV" "$NEW" | grep -qvE '^public/'; then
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

if [ "$NEEDS_BUILD" = "1" ]; then
  echo "Backend/config changes detected: rebuilding images."
  docker compose -f deploy/oracle/docker-compose.yml up -d --build --remove-orphans
else
  echo "Frontend-only change detected: static files updated without a rebuild."
  docker compose -f deploy/oracle/docker-compose.yml up -d --remove-orphans
fi
docker compose -f deploy/oracle/docker-compose.yml ps
