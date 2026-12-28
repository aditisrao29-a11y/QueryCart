"""Structured logging for search outcomes that need product/ranking tuning.

Zero-result searches are logged as one JSON line so they can be aggregated
without a database migration. Queries are plain grocery search phrases; no
credentials or request headers are included.
"""

from __future__ import annotations

import json
import logging
import sys
from typing import Any, Optional

logger = logging.getLogger("b2b_search.search")


def configure_search_logging() -> None:
    """Attach a one-line stderr handler for structured search telemetry."""
    if logger.handlers:
        return
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s %(message)s")
    )
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


def log_zero_results(
    raw_query: Optional[str],
    filters: Any,
    relaxations: list[str],
) -> None:
    payload = {
        "event": "zero_results",
        "query": raw_query,
        "semantic_query": getattr(filters, "semantic_query", None),
        "category": getattr(filters, "category", None),
        "brand": getattr(filters, "brand", None),
        "min_price": getattr(filters, "min_price", None),
        "max_price": getattr(filters, "max_price", None),
        "pack_size": getattr(filters, "pack_size", None),
        "unit": getattr(filters, "unit", None),
        "relaxations": list(relaxations),
    }
    try:
        encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    except TypeError:  # pragma: no cover - defensive for exotic decimals
        encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True, default=str)
    logger.info("search_zero_results %s", encoded)
