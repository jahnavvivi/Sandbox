#!/usr/bin/env bash
set -euo pipefail

QUARANTINE_DIR="${QUARANTINE_DIR:-/quarantine}"
EVENTS_FILE="${QUARANTINE_DIR}/events.jsonl"
HASHES_FILE="${QUARANTINE_DIR}/hashes.log"

mkdir -p "${QUARANTINE_DIR}"
touch "${EVENTS_FILE}" "${HASHES_FILE}"

is_temp_file() {
  case "$1" in
    *.crdownload|*.part|*.tmp|events.jsonl|hashes.log|*.swp) return 0 ;;
    *) return 1 ;;
  esac
}

process_file() {
  local path="$1"
  local base
  base="$(basename "${path}")"

  [[ -f "${path}" ]] || return 0
  is_temp_file "${base}" && return 0

  # Wait briefly for Chromium/curl to finish writing
  local prev_size=-1 curr_size
  for _ in 1 2 3; do
    curr_size="$(stat -c%s "${path}" 2>/dev/null || echo 0)"
    if [[ "${curr_size}" -eq "${prev_size}" && "${curr_size}" -gt 0 ]]; then
      break
    fi
    prev_size="${curr_size}"
    sleep 0.4
  done

  local sha256 ts size
  sha256="$(sha256sum "${path}" | awk '{print $1}')"
  size="$(stat -c%s "${path}" 2>/dev/null || echo 0)"
  ts="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

  if grep -q "^${sha256}  ${base}\$" "${HASHES_FILE}" 2>/dev/null; then
    return 0
  fi

  printf '%s  %s\n' "${sha256}" "${base}" >> "${HASHES_FILE}"
  printf '{"ts":"%s","kind":"quarantine","file":"%s","sha256":"%s","size":%s}\n' \
    "${ts}" "${base}" "${sha256}" "${size}" >> "${EVENTS_FILE}"
}

export -f is_temp_file process_file
export QUARANTINE_DIR EVENTS_FILE HASHES_FILE

# Seed any files already present
for f in "${QUARANTINE_DIR}"/*; do
  [[ -e "${f}" ]] && process_file "${f}"
done

if command -v inotifywait >/dev/null 2>&1; then
  inotifywait -m -e close_write -e moved_to --format '%w%f' "${QUARANTINE_DIR}" | while read -r full_path; do
    process_file "${full_path}"
  done
else
  while true; do
    for f in "${QUARANTINE_DIR}"/*; do
      [[ -e "${f}" ]] && process_file "${f}"
    done
    sleep 1
  done
fi