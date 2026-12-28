"""Hybrid vector + trigram product search with filter relaxation.

This is the search path used by the FastAPI app. It:

* combines cosine similarity with pg_trgm lexical similarity (raw + semantic
  query, product name / brand / category) and an exact-substring boost;
* applies filters strictly first, then relaxes them one group at a time when
  the strict query returns nothing (pack size/unit -> price -> brand -> category).
"""

from __future__ import annotations

import copy
from decimal import Decimal
from typing import Any, Optional

from .configset import getconn

VECTOR_WEIGHT = 0.65
LEXICAL_WEIGHT = 0.35
RESULT_LIMIT = 15
BRAND_TRGM_THRESHOLD = 0.30

# Filters are relaxed in this group order. Each group is only relaxed when at
# least one of its fields actually restricts the current query.
RELAXATION_STEPS: tuple[tuple[str, ...], ...] = (
    ("pack_size", "unit"),
    ("min_price", "max_price"),
    ("brand",),
    ("category",),
)


def _lexical_queries(filters: Any, raw_query: Optional[str]) -> list[str]:
    queries: list[str] = []
    for candidate in (raw_query, getattr(filters, "semantic_query", None)):
        if not candidate:
            continue
        text = str(candidate).strip()
        if text and text.lower() not in {q.lower() for q in queries}:
            queries.append(text)
    return queries


def _lexical_expression(queries: list[str], params: list[Any]) -> str:
    terms: list[str] = ["0.0::double precision"]
    for query in queries:
        for template in (
            "similarity(p.name, %s)::double precision",
            "word_similarity(%s, p.name)::double precision",
            "word_similarity(p.name, %s)::double precision",
            "similarity(COALESCE(p.brand, ''), %s)::double precision",
            "similarity(c.name, %s)::double precision",
        ):
            params.append(query)
            terms.append(template)
        # Exact substring boost (strpos avoids LIKE wildcard escaping).
        params.append(query)
        terms.append(
            "(CASE WHEN strpos(LOWER(p.name), LOWER(%s)) > 0"
            " THEN 1.0::double precision ELSE 0.0::double precision END)"
        )
    return f"GREATEST({', '.join(terms)})"


def build_search_query(
    filters: Any,
    product_embedding: Any,
    brand_embedding: Optional[Any] = None,
    raw_query: Optional[str] = None,
) -> tuple[str, list[Any]]:
    """Build the hybrid SQL and its parameters.

    Returns ``(sql, params)`` where rows use the API column order:
    ``id, name, brand, category, pack_size, unit, mrp, distance``.
    Placeholders are built in SQL text order so the parameter list aligns
    with the CTE vector expression, lexical expression, then WHERE filters.
    """
    queries = _lexical_queries(filters, raw_query)

    # Vector expression parameters come first in SQL text.
    vector_params: list[Any] = []
    if brand_embedding is not None:
        vector_expr = (
            "(0.75 * (p.product_embedding <=> %s)"
            " + 0.25 * COALESCE(p.brand_embedding <=> %s, 2.0))"
        )
        vector_params.extend([product_embedding, brand_embedding])
    else:
        vector_expr = "(p.product_embedding <=> %s)"
        vector_params.append(product_embedding)

    lexical_params: list[Any] = []
    lexical_expr = _lexical_expression(queries, lexical_params)

    where_sql = ["p.product_embedding IS NOT NULL"]
    filter_params: list[Any] = []

    brand = getattr(filters, "brand", None)
    if brand:
        where_sql.append(
            "(p.brand ILIKE %s"
            " OR similarity(COALESCE(p.brand, ''), %s) >= %s)"
        )
        filter_params.extend(
            [f"%{brand}%", brand, BRAND_TRGM_THRESHOLD]
        )

    category = getattr(filters, "category", None)
    if category:
        where_sql.append("c.name ILIKE %s")
        filter_params.append(f"%{category}%")

    min_price = getattr(filters, "min_price", None)
    if min_price is not None:
        where_sql.append("p.mrp >= %s")
        filter_params.append(min_price)

    max_price = getattr(filters, "max_price", None)
    if max_price is not None:
        where_sql.append("p.mrp <= %s")
        filter_params.append(max_price)

    pack_size = getattr(filters, "pack_size", None)
    if pack_size is not None:
        where_sql.append("p.pack_size = %s")
        try:
            filter_params.append(Decimal(str(pack_size)))
        except Exception:  # pragma: no cover - defensive
            filter_params.append(pack_size)

    unit = getattr(filters, "unit", None)
    if unit:
        where_sql.append("LOWER(p.unit) = LOWER(%s)")
        filter_params.append(unit)

    sql = f"""
        WITH scored AS (
            SELECT
                p.id,
                p.name,
                p.brand,
                c.name AS category,
                p.pack_size,
                p.unit,
                p.mrp,
                {vector_expr} AS vector_distance,
                {lexical_expr} AS lexical_similarity
            FROM products p
            JOIN categories c ON p.category_id = c.id
            WHERE {' AND '.join(where_sql)}
        )
        SELECT
            id,
            name,
            brand,
            category,
            pack_size,
            unit,
            mrp,
            GREATEST(
                0.0::double precision,
                1.0::double precision - (
                    {VECTOR_WEIGHT}::double precision
                        * GREATEST(0.0::double precision,
                                   1.0::double precision - vector_distance)
                    + {LEXICAL_WEIGHT}::double precision * lexical_similarity
                )
            ) AS distance
        FROM scored
        ORDER BY distance ASC, id ASC
        LIMIT {RESULT_LIMIT}
    """
    return sql, [*vector_params, *lexical_params, *filter_params]


def _omit_fields(filters: Any, fields: list[str]) -> Any:
    updates = {field: None for field in fields}
    if hasattr(filters, "model_copy"):
        return filters.model_copy(update=updates)
    clone = copy.copy(filters)
    for field, value in updates.items():
        try:
            setattr(clone, field, value)
        except Exception:  # pragma: no cover - immutable test double
            pass
    return clone


def _execute_query(
    conn,
    filters: Any,
    product_embedding: Any,
    brand_embedding: Optional[Any],
    raw_query: Optional[str],
):
    sql, params = build_search_query(
        filters, product_embedding, brand_embedding, raw_query
    )
    return conn.execute(sql, params).fetchall()


def search_products(
    filters: Any,
    product_embedding: Any,
    brand_embedding: Optional[Any] = None,
    raw_query: Optional[str] = None,
    *,
    relax_filters: bool = True,
) -> dict[str, Any]:
    """Run hybrid search, relaxing filters only if the strict query is empty."""
    conn = getconn()
    try:
        rows = _execute_query(
            conn, filters, product_embedding, brand_embedding, raw_query
        )
        if rows or not relax_filters:
            return {"rows": rows, "relaxations": []}

        current = filters
        relaxations: list[str] = []
        for group in RELAXATION_STEPS:
            present = [
                field
                for field in group
                if getattr(current, field, None) is not None
            ]
            if not present:
                continue
            current = _omit_fields(current, present)
            relaxations.extend(present)
            rows = _execute_query(
                conn, current, product_embedding, brand_embedding, raw_query
            )
            if rows:
                return {"rows": rows, "relaxations": relaxations}
        return {"rows": [], "relaxations": relaxations}
    finally:
        conn.close()
