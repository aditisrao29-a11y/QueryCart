#!/usr/bin/env bash
# Serve the built SPA + API from FastAPI on http://127.0.0.1:8000.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-8000}"

if [ ! -x "$ROOT/.venv/bin/python" ]; then
  echo "Missing .venv. Run the Python setup from README.md first." >&2
  exit 1
fi

if [ ! -f "$ROOT/frontend/dist/index.html" ]; then
  "$ROOT/scripts/build.sh"
fi

cd "$ROOT"
export PYTHONPATH="$ROOT/src${PYTHONPATH:+:$PYTHONPATH}"
# Load the speech model in the background so the first mic click is fast.
# Set FASTER_WHISPER_WARMUP=0 to skip the extra ~1.5 GB of RAM.
export FASTER_WHISPER_WARMUP="${FASTER_WHISPER_WARMUP:-1}"
exec "$ROOT/.venv/bin/python" -m uvicorn b2b_search.api_server:app \
  --host 127.0.0.1 --port "$PORT"
