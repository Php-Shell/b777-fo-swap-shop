#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
exec 9>/tmp/b777-fo-swap-shop-deploy.lock
if ! flock -w 600 9; then
  echo "Another deployment is already running."
  exit 1
fi
git pull --ff-only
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
docker compose -f deploy/oracle/docker-compose.yml up -d --build --remove-orphans
docker compose -f deploy/oracle/docker-compose.yml ps
