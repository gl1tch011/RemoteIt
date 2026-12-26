#!/usr/bin/env bash
# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
# Zero-git one-line installer & launcher for macOS and Linux.
set -euo pipefail

REPO_OWNER="gl1tch011"
REPO_NAME="RemoteIt"
INSTALL_DIR="${REMOTEIT_DIR:-$HOME/RemoteIt}"
TARBALL_URL="https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/main.tar.gz"

echo "RemoteIt installer -> ${INSTALL_DIR}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is not installed. Please install Python 3.10+ first."
  exit 1
fi

download_tarball() {
  local dest="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$TARBALL_URL" -o "$dest"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$dest" "$TARBALL_URL"
  else
    python3 -c "import urllib.request, sys; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])" "$TARBALL_URL" "$dest"
  fi
}

if command -v git >/dev/null 2>&1 && [ -d "${INSTALL_DIR}/.git" ]; then
  echo "Updating existing RemoteIt checkout..."
  git -C "$INSTALL_DIR" pull --ff-only || true
elif command -v git >/dev/null 2>&1 && [ ! -d "$INSTALL_DIR" ]; then
  echo "Cloning RemoteIt..."
  git clone --depth 1 "https://github.com/${REPO_OWNER}/${REPO_NAME}.git" "$INSTALL_DIR"
else
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  echo "Downloading RemoteIt archive (no git required)..."
  download_tarball "${TMP_DIR}/remoteit.tar.gz"
  tar -xzf "${TMP_DIR}/remoteit.tar.gz" -C "$TMP_DIR"
  SRC_DIR="${TMP_DIR}/${REPO_NAME}-main"
  mkdir -p "$INSTALL_DIR"
  # Copy files while keeping any existing server/.venv intact
  cp -R "${SRC_DIR}/." "$INSTALL_DIR/"
fi

chmod +x "${INSTALL_DIR}/server/run.sh"
exec bash "${INSTALL_DIR}/server/run.sh"
