#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
git pull --ff-only
docker compose -f deploy/oracle/docker-compose.yml up -d --build
docker compose -f deploy/oracle/docker-compose.yml ps
