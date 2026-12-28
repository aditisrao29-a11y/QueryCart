#!/usr/bin/env bash
# Start FastAPI (backend) and Vite (frontend dev server with /api proxy).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-8000}"

if [ ! -x "$ROOT/.venv/bin/python" ]; then
  echo "Missing .venv. Run the Python setup from README.md first." >&2
  exit 1
fi

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  echo "Missing frontend/node_modules. Run: npm --prefix frontend install" >&2
  exit 1
fi

cleanup() {
  if [ -n "${BACKEND_PID:-}" ]; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

cd "$ROOT"
export PYTHONPATH="$ROOT/src${PYTHONPATH:+:$PYTHONPATH}"
"$ROOT/.venv/bin/python" -m uvicorn b2b_search.api_server:app \
  --host 127.0.0.1 --port "$BACKEND_PORT" --reload &
BACKEND_PID=$!

cd "$ROOT/frontend"
VITE_API_TARGET="http://127.0.0.1:${BACKEND_PORT}" npm run dev
