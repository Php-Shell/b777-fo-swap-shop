#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
exec 9>/tmp/b777-fo-swap-shop-deploy.lock
if ! flock -w 600 9; then
  echo "Another deployment is already running."
  exit 1
fi
git pull --ff-only
for container in $(docker ps -aq --filter "name=oracle-app-1") $(docker ps -aq --filter "name=oracle-worker-1"); do
  docker rm -f "$container" 2>/dev/null || true
done
docker compose -f deploy/oracle/docker-compose.yml up -d --build --remove-orphans
docker compose -f deploy/oracle/docker-compose.yml ps
