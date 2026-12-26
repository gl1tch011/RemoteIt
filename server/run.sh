#!/usr/bin/env bash
# Copyright (c) 2026 gl1tch011 — RemoteIt (MIT License)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is not installed. Please install Python 3.10+ first."
  exit 1
fi

NEW_VENV=0
if [ -d ".venv" ] && [ ! -f ".venv/bin/activate" ]; then
  echo "Removing incomplete virtual environment..."
  rm -rf .venv
fi

if [ ! -d ".venv" ]; then
  echo "Creating virtual environment..."
  if ! python3 -m venv .venv; then
    rm -rf .venv
    if [ "$(uname -s)" = "Linux" ] && command -v apt-get >/dev/null 2>&1; then
      echo "python3-venv is missing. Installing python3-venv (may ask for sudo password)..."
      if sudo apt-get update -qq && sudo apt-get install -y python3-venv python3-tk; then
        python3 -m venv .venv
      else
        echo "Error: could not install python3-venv. Run: sudo apt install python3-venv python3-tk"
        exit 1
      fi
    else
      echo "Error: failed to create Python virtual environment. Please install python3-venv."
      exit 1
    fi
  fi
  NEW_VENV=1
fi

# shellcheck disable=SC1091
source .venv/bin/activate

REQ_STAMP=".venv/.req_stamp"
if [ "$NEW_VENV" -eq 1 ] || [ ! -f "$REQ_STAMP" ] || [ requirements.txt -nt "$REQ_STAMP" ]; then
  if pip install --quiet --upgrade pip && pip install --quiet -r requirements.txt; then
    touch "$REQ_STAMP"
  elif [ "$NEW_VENV" -eq 1 ]; then
    echo "Error: failed to install dependencies (check internet connection)."
    exit 1
  else
    echo "Warning: offline or pip update failed — using existing virtual environment."
  fi
fi

# Launch GUI if tkinter and a graphical display are available, otherwise fall back to terminal mode
HAS_DISPLAY=1
if [ "$(uname -s)" = "Linux" ] && [ -z "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
  HAS_DISPLAY=0
fi

if [ "$HAS_DISPLAY" -eq 1 ] && python -c "import tkinter" >/dev/null 2>&1; then
  exec python desktop_app.py
else
  echo "Note: GUI unavailable — starting RemoteIt in terminal mode (main.py)."
  exec python main.py
fi
