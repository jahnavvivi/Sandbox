#!/usr/bin/env bash
set -euo pipefail

NAME="sb-smoke"
docker rm -f "$NAME" >/dev/null 2>&1 || true

docker run -d --rm \
  --name "$NAME" \
  --read-only \
  --cap-drop=ALL \
  --pids-limit=128 \
  --memory=512m \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  alpine:3.20 sleep 15

echo "Started $NAME; waiting for TTL expiry..."
sleep 17
docker ps -aq --filter "name=^/${NAME}$"