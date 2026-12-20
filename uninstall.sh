#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="agy-recent-chats"
TARGET_DIR="${HOME}/.gemini/config/plugins/${PLUGIN_ID}"
DATA_DIR="${HOME}/.gemini/antigravity/plugin_data/${PLUGIN_ID}"

if [ -f "${DATA_DIR}/sidecar.pid" ]; then
  PID="$(cat "${DATA_DIR}/sidecar.pid" || true)"
  if [ -n "${PID}" ] && kill -0 "${PID}" 2>/dev/null; then
    kill "${PID}" 2>/dev/null || true
  fi
fi

rm -rf "${TARGET_DIR}"
echo "Removed ${TARGET_DIR}"
if [ "${1:-}" = "--purge-data" ]; then
  rm -rf "${DATA_DIR}"
  echo "Removed ${DATA_DIR}"
else
  echo "Settings preserved at ${DATA_DIR} (pass --purge-data to remove)."
fi
