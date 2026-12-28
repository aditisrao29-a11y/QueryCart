"""FastAPI application for QuickCart's hybrid search and voice assistant.

The web API uses ``services.hybrid_search`` (vector + pg_trgm, unit
normalisation, alias expansion, filter relaxation). This module exposes JSON
endpoints, cached metadata/suggestions, and local Whisper transcription with
the Groq helper as a fallback.
"""

import os
import sys
import threading
from contextlib import asynccontextmanager
from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field


FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"

def _env_flag(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() not in {"0", "false", "no", "off"}


def _warm_local_model() -> None:
    try:
        from b2b_search.services.local_transcribe import warm_up_model

        warm_up_model()
    except Exception as exc:  # noqa: BLE001 - warm-up must never crash startup
        if _env_flag("FASTER_WHISPER_DEBUG"):
            print(f"[whisper] warmup failed: {exc}", file=sys.stderr, flush=True)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    from b2b_search.services.search_telemetry import configure_search_logging

    configure_search_logging()
    if _env_flag("FASTER_WHISPER_WARMUP"):
        thread = threading.Thread(
            target=_warm_local_model,
            name="whisper-warmup",
            daemon=True,
        )
        thread.start()
    yield


app = FastAPI(title="QuickCart API", version="0.1.0", lifespan=lifespan)

# Vite dev server (default port 5173) and local variants.
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ApiError(Exception):
    """Error returned to clients as ``{"error": "..."}``."""

    def __init__(self, message: str, status_code: int = 500):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


@app.exception_handler(ApiError)
async def _api_error_handler(_request, exc: ApiError):
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.message},
    )


class SearchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(min_length=1)


class FiltersPayload(BaseModel):
    """Same fields as ``services.llm_service.Filters``."""

    model_config = ConfigDict(extra="forbid")

    semantic_query: str
    category: Optional[str] = None
    brand: Optional[str] = None
    min_price: Optional[float] = None
    max_price: Optional[float] = None
    pack_size: Optional[float] = None
    unit: Optional[str] = None


class FilterPatch(BaseModel):
    """Partial update to a previous Filters object.

    Fields explicitly sent as ``null`` are cleared (for example
    ``{"max_price": null}`` removes the price limit).
    """

    model_config = ConfigDict(extra="forbid")

    semantic_query: Optional[str] = None
    category: Optional[str] = None
    brand: Optional[str] = None
    min_price: Optional[float] = None
    max_price: Optional[float] = None
    pack_size: Optional[float] = None
    unit: Optional[str] = None


class RefineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filters: FiltersPayload
    patch: FilterPatch = Field(default_factory=FilterPatch)


@lru_cache(maxsize=1)
def _get_search_stack():
    """Import the existing search services lazily.

    Keeping the imports lazy lets the API start (and /api/health respond)
    without loading the embedding model or touching PostgreSQL.
    """
    from b2b_search.services.embedquery import create_newemb
    from b2b_search.services.hybrid_search import search_products
    from b2b_search.services.llm_service import Filters, extract_filters

    return Filters, extract_filters, create_newemb, search_products


def _float_or_none(value: Any) -> Optional[float]:
    if value is None:
        return None
    return float(value)


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Decimal):
        return float(value)
    return str(value)


def _serialize_filters(filters: Any) -> dict:
    return {
        "semantic_query": filters.semantic_query,
        "category": filters.category,
        "brand": filters.brand,
        "min_price": _float_or_none(filters.min_price),
        "max_price": _float_or_none(filters.max_price),
        "pack_size": _float_or_none(filters.pack_size),
        "unit": filters.unit,
    }


def _serialize_rows(rows) -> list[dict]:
    """Convert search rows into JSON-safe dicts.

    Column order: id, name, brand, category, pack_size, unit, mrp, distance.
    """
    serialized = []
    for row in rows:
        serialized.append(
            {
                "id": _json_safe(row[0]),
                "product_name": _json_safe(row[1]),
                "brand": row[2],
                "category": row[3],
                "pack_size": _float_or_none(row[4]),
                "unit": row[5],
                "mrp": _float_or_none(row[6]),
                "distance": _float_or_none(row[7]),
            }
        )
    return serialized


def _run_search(
    filters: Any,
    *,
    raw_query: Optional[str] = None,
    relax_filters: bool = False,
) -> tuple[list[dict], list[str]]:
    from b2b_search.services.query_expand import expand_filters
    from b2b_search.services.query_normalize import normalize_filters
    from b2b_search.services.search_telemetry import log_zero_results

    _Filters, _extract_filters, create_newemb, search_products = (
        _get_search_stack()
    )
    normalized = normalize_filters(filters)
    search_filters = expand_filters(normalized)
    product_embedding, brand_embedding = create_newemb(search_filters)
    outcome = search_products(
        search_filters,
        product_embedding,
        brand_embedding,
        raw_query=raw_query,
        relax_filters=relax_filters,
    )
    if isinstance(outcome, dict):
        rows = outcome.get("rows", [])
        relaxations = list(outcome.get("relaxations", []))
    else:  # pragma: no cover - compatibility with simple test doubles
        rows = outcome
        relaxations = []
    serialized = _serialize_rows(rows)
    if not serialized:
        log_zero_results(raw_query, normalized, relaxations)
    return serialized, relaxations


def _frontend_index() -> Optional[Path]:
    index = FRONTEND_DIST / "index.html"
    return index if index.is_file() else None


@app.get("/", include_in_schema=False)
def root():
    index = _frontend_index()
    if index is not None:
        return FileResponse(index)
    return {
        "message": "QuickCart API is running.",
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/search")
def search(request: SearchRequest):
    """Run the same pipeline as ``main.search_pipeline`` and return filters too."""
    query = request.query.strip()
    if not query:
        raise ApiError("Query must not be empty.", 400)

    try:
        from b2b_search.services.query_normalize import normalize_filters

        _Filters, extract_filters, _create_newemb, _searched = (
            _get_search_stack()
        )
        filters = normalize_filters(extract_filters(query))
        rows, relaxations = _run_search(
            filters, raw_query=query, relax_filters=True
        )
    except ApiError:
        raise
    except Exception as exc:  # noqa: BLE001 - surface a structured API error
        raise ApiError(f"Search failed: {exc}", 500) from exc

    return {
        "filters": _serialize_filters(filters),
        "results": rows,
        "relaxations": relaxations,
        "relaxed": bool(relaxations),
    }


@app.post("/api/refine")
def refine(request: RefineRequest):
    """Apply a patch to stored filters and re-run the local search (no LLM)."""
    patch = request.patch.model_dump(exclude_unset=True)
    merged = {**request.filters.model_dump(), **patch}

    try:
        from b2b_search.services.query_normalize import normalize_filters

        Filters, _extract_filters, _create_newemb, _searched = (
            _get_search_stack()
        )
        updated = normalize_filters(Filters(**merged))
    except ApiError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ApiError(f"Invalid filters: {exc}", 400) from exc

    try:
        rows, _relaxations = _run_search(
            updated, raw_query=updated.semantic_query, relax_filters=False
        )
    except ApiError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ApiError(f"Refine failed: {exc}", 500) from exc

    return {"filters": _serialize_filters(updated), "results": rows}


@lru_cache(maxsize=1)
def _load_meta() -> dict:
    from b2b_search.services.configset import getconn

    conn = getconn()
    try:
        brand_rows = conn.execute(
            """
            SELECT DISTINCT brand
            FROM products
            WHERE brand IS NOT NULL AND TRIM(brand) <> ''
            ORDER BY brand
            """
        ).fetchall()
        category_rows = conn.execute(
            "SELECT id, name FROM categories ORDER BY name"
        ).fetchall()
    finally:
        conn.close()

    return {
        "brands": [row[0] for row in brand_rows],
        "categories": [
            {"id": _json_safe(row[0]), "name": row[1]} for row in category_rows
        ],
    }


@app.get("/api/meta")
def meta(refresh: bool = False):
    """Cached brand/category lists used by the voice command router."""
    if refresh:
        _load_meta.cache_clear()
        try:
            from b2b_search.services.suggestions import clear_corpus_cache

            clear_corpus_cache()
        except Exception:  # pragma: no cover - cache clear is best effort
            pass
    try:
        data = _load_meta()
    except Exception as exc:  # noqa: BLE001
        raise ApiError(f"Could not load metadata: {exc}", 500) from exc
    return {
        "brands": list(data["brands"]),
        "categories": list(data["categories"]),
    }


@app.get("/api/suggest")
def suggest(q: str = "", limit: int = 8):
    """Autocomplete products, brands and categories for the search bar."""
    query = q.strip()
    if len(query) < 2:
        return {"suggestions": []}
    capped_limit = max(1, min(limit, 20))
    try:
        from b2b_search.services.suggestions import get_suggestions

        return {"suggestions": get_suggestions(query, capped_limit)}
    except Exception as exc:  # noqa: BLE001
        raise ApiError(f"Could not load suggestions: {exc}", 500) from exc


class _AudioPayload:
    """Adapter so existing ``transcribe_audio`` can call ``.getvalue()``."""

    def __init__(self, data: bytes):
        self._data = data

    def getvalue(self) -> bytes:
        return self._data


@app.post("/api/transcribe")
async def transcribe(
    file: UploadFile = File(...),
    language: Optional[str] = Form(None),
):
    """Speech-to-text: local faster-whisper, with existing Groq helper fallback."""
    data = await file.read()
    if not data:
        raise ApiError("Audio file is empty.", 400)

    def _local():
        from b2b_search.services.local_transcribe import transcribe_audio_local

        return transcribe_audio_local(data, language)

    try:
        text = await run_in_threadpool(_local)
    except Exception as local_exc:  # noqa: BLE001 - fall back to Groq Whisper
        def _groq():
            from b2b_search.services.voice_assist import transcribe_audio

            return transcribe_audio(_AudioPayload(data))

        try:
            text = await run_in_threadpool(_groq)
        except Exception as exc:  # noqa: BLE001
            raise ApiError(
                f"Transcription failed: local: {local_exc}; fallback: {exc}",
                500,
            ) from exc
    return {"text": text}


@app.get("/{full_path:path}", include_in_schema=False)
def spa_fallback(full_path: str):
    """Serve built frontend assets and SPA routes in production."""
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Not Found")

    dist_root = FRONTEND_DIST.resolve()
    candidate = (FRONTEND_DIST / full_path).resolve()
    if full_path and candidate.is_file() and dist_root in candidate.parents:
        return FileResponse(candidate)
    if full_path.startswith("assets/") or Path(full_path).suffix:
        raise HTTPException(status_code=404, detail="Not Found")

    index = _frontend_index()
    if index is not None:
        return FileResponse(index)
    raise HTTPException(status_code=404, detail="Not Found")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("b2b_search.api_server:app", host="127.0.0.1", port=8000)
