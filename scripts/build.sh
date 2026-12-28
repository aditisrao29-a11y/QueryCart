#!/usr/bin/env bash
# Build the production frontend bundle into frontend/dist.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ ! -d "$ROOT/frontend/node_modules" ]; then
  echo "Missing frontend/node_modules. Run: npm --prefix frontend install" >&2
  exit 1
fi

cd "$ROOT/frontend"
npm run build
echo "Built $ROOT/frontend/dist"
