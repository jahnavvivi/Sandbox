#!/usr/bin/env sh
set -eu

QUARANTINE_DIR="${QUARANTINE_DIR:-/quarantine}"
EVENTS_FILE="${QUARANTINE_DIR}/events.jsonl"
HASHES_FILE="${QUARANTINE_DIR}/hashes.log"
SESSION_ID="${SESSION_ID:-local-dev}"

mkdir -p "$QUARANTINE_DIR"
touch "$EVENTS_FILE" "$HASHES_FILE"

inotifywait -m -e close_write,moved_to --format '%w%f' "$QUARANTINE_DIR" 2>/dev/null | while read -r filepath; do
  base="$(basename "$filepath")"
  case "$base" in
    events.jsonl|hashes.log|*.tmp|*.crdownload|*.part)
      continue
      ;;
  esac
  [ -f "$filepath" ] || continue

  sha256="$(sha256sum "$filepath" | awk '{print $1}')"
  size_bytes="$(wc -c < "$filepath" | tr -d ' ')"
  ts="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

  printf '%s  %s\n' "$sha256" "$base" >> "$HASHES_FILE"

  jq -nc \
    --arg type "quarantine" \
    --arg ts "$ts" \
    --arg session_id "$SESSION_ID" \
    --arg filename "$base" \
    --arg sha256 "$sha256" \
    --argjson size_bytes "$size_bytes" \
    '{
      type: $type,
      ts: $ts,
      payload: {
        session_id: $session_id,
        filename: $filename,
        sha256: $sha256,
        size_bytes: $size_bytes,
        verdict: "QUARANTINED",
        blocked_local_download: true
      }
    }' >> "$EVENTS_FILE"
done