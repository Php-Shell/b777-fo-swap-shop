#!/bin/sh
set -eu

PORT="${PORT:-3000}"
SERVER_PID=""
WORKER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  if [ -n "$WORKER_PID" ]; then kill "$WORKER_PID" 2>/dev/null || true; fi
  if [ -n "$SERVER_PID" ]; then wait "$SERVER_PID" 2>/dev/null || true; fi
  if [ -n "$WORKER_PID" ]; then wait "$WORKER_PID" 2>/dev/null || true; fi
}
trap 'cleanup; exit 0' TERM INT

mkdir -p "${DATA_DIR:-/data}"
if ! touch "${DATA_DIR:-/data}/.write-check" 2>/dev/null; then
  echo "Render data disk is not writable at ${DATA_DIR:-/data}" >&2
  exit 1
fi
rm -f "${DATA_DIR:-/data}/.write-check"

echo "Starting web API on port ${PORT}" >&2
node src/server.js &
SERVER_PID=$!

healthy=0
for _ in $(seq 1 60); do
  if node -e "fetch('http://127.0.0.1:${PORT}/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"; then
    healthy=1
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    break
  fi
  sleep 2
done

if [ "$healthy" -ne 1 ]; then
  echo "Web API did not become healthy" >&2
  cleanup
  exit 1
fi

echo "Starting ingestion/OCR worker in the same instance" >&2
node src/worker.js &
WORKER_PID=$!

while kill -0 "$SERVER_PID" 2>/dev/null && kill -0 "$WORKER_PID" 2>/dev/null; do
  sleep 2
done

echo "Web API or worker exited; restarting the service" >&2
cleanup
exit 1
