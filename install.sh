#!/usr/bin/env bash
set -euo pipefail

PLUGIN_ID="agy-recent-chats"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET_ROOT="${HOME}/.gemini/config/plugins"
TARGET_DIR="${TARGET_ROOT}/${PLUGIN_ID}"

mkdir -p "${TARGET_ROOT}"
rm -rf "${TARGET_DIR}"
mkdir -p "${TARGET_DIR}/assets" "${TARGET_DIR}/docs" "${TARGET_DIR}/sidecars/recent_chats/lib"

cp "${SRC_DIR}/plugin.json" "${TARGET_DIR}/plugin.json"
cp "${SRC_DIR}/package.json" "${TARGET_DIR}/package.json"
cp "${SRC_DIR}/LICENSE" "${TARGET_DIR}/LICENSE"
cp "${SRC_DIR}/README.md" "${TARGET_DIR}/README.md"
cp "${SRC_DIR}/docs/preview.png" "${TARGET_DIR}/docs/preview.png"
cp "${SRC_DIR}/assets/logo.svg" "${TARGET_DIR}/assets/logo.svg"
cp "${SRC_DIR}/sidecars/recent_chats/sidecar.json" "${TARGET_DIR}/sidecars/recent_chats/sidecar.json"
cp "${SRC_DIR}/sidecars/recent_chats/main.mjs" "${TARGET_DIR}/sidecars/recent_chats/main.mjs"
cp "${SRC_DIR}/sidecars/recent_chats/lib/"*.mjs "${TARGET_DIR}/sidecars/recent_chats/lib/"

echo "Installed ${PLUGIN_ID} to ${TARGET_DIR}"
echo "Enable 'Recent Chats Sidebar' under Antigravity -> Customizations -> Plugins (or restart Antigravity once if newly added)."
