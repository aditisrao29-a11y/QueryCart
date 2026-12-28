#!/usr/bin/env bash
# Build + lint + frontend tests + backend API tests.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  echo "Missing frontend/node_modules. Run: npm --prefix frontend install" >&2
  exit 1
fi
if [ ! -x "$ROOT/.venv/bin/python" ]; then
  echo "Missing .venv. Run the Python setup from README.md first." >&2
  exit 1
fi

cd "$ROOT/frontend"
npm run build
npm run lint
npm test

cd "$ROOT"
PYTHONPATH="$ROOT/src${PYTHONPATH:+:$PYTHONPATH}" \
  "$ROOT/.venv/bin/python" -m unittest discover -s tests -v
