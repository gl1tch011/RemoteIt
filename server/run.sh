#!/usr/bin/env bash
# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is not installed. Please install Python 3.10+ first."
  exit 1
fi

if [ ! -d ".venv" ]; then
  echo "Creating virtual environment..."
  python3 -m venv .venv
fi

# shellcheck disable=SC1091
source .venv/bin/activate
pip install --quiet --upgrade pip
pip install --quiet -r requirements.txt

# Launch GUI if tkinter is available, otherwise fall back to terminal mode
if python -c "import tkinter" >/dev/null 2>&1; then
  exec python desktop_app.py
else
  echo "Note: tkinter not found — starting RemoteIt in terminal mode (main.py)."
  exec python main.py
fi
