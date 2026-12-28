#!/usr/bin/env bash
# Apply idempotent PostgreSQL search/index migrations.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PYTHONPATH="$ROOT/src${PYTHONPATH:+:$PYTHONPATH}" "$ROOT/.venv/bin/python" - <<'PY'
from pathlib import Path

from b2b_search.services.configset import getconn

migrations = sorted((Path("scripts") / "migrations").glob("*.sql"))
if not migrations:
    raise SystemExit("No SQL migrations found.")

conn = getconn()
try:
    for path in migrations:
        statements = [part.strip() for part in path.read_text().split(";")]
        applied = 0
        for statement in statements:
            if not statement:
                continue
            conn.execute(statement)
            applied += 1
        conn.commit()
        print(f"Applied {path} ({applied} statements)")
finally:
    conn.close()
PY
