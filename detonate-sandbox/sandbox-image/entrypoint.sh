#!/usr/bin/env sh
set -eu

TARGET_URL="${TARGET_URL:-about:blank}"
export DISPLAY=:99
export HOME=/tmp
export XDG_CONFIG_HOME=/tmp/xdg-config
export XDG_CACHE_HOME=/tmp/xdg-cache

mkdir -p \
  /quarantine \
  /tmp/chrome-profile \
  /tmp/xdg-config \
  /tmp/xdg-cache \
  /tmp/.X11-unix

chmod 1777 /tmp/.X11-unix 2>/dev/null || true

# Watch downloaded/quarantined files and log SHA-256 hashes
(
  inotifywait -m -e close_write,moved_to --format '%w%f' /quarantine 2>/dev/null | while read -r f; do
    [ -f "$f" ] && sha256sum "$f" >> /quarantine/hashes.log
  done
) &

Xvfb :99 -screen 0 1280x720x24 -ac +extension RANDR -nolisten tcp >/tmp/xvfb.log 2>&1 &
sleep 1

fluxbox >/tmp/fluxbox.log 2>&1 &
x11vnc -display :99 -nopw -listen 127.0.0.1 -rfbport 5900 -shared -forever >/tmp/x11vnc.log 2>&1 &
websockify --web=/usr/share/novnc/ 6080 127.0.0.1:5900 >/tmp/websockify.log 2>&1 &

exec chromium \
  --no-sandbox \
  --disable-dev-shm-usage \
  --disable-crash-reporter \
  --disable-breakpad \
  --no-first-run \
  --user-data-dir=/tmp/chrome-profile \
  --remote-debugging-port=9222 \
  "$TARGET_URL"
