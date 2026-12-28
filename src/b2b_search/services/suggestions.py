"""Autocomplete suggestions from the product catalogue (cached in memory).

The corpus combines product names, shorter base product names (brand/pack
suffix stripped), brands and categories. Ranking is prefix-first with a
trigram-similarity fallback for typos, matching the hybrid search's fuzzy
behaviour without hitting the database on every keystroke.
"""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any

from .configset import getconn

_PACK_SUFFIX_RE = re.compile(
    r"\s+\d+(?:\.\d+)?\s*(?:kgs?|kilos?|kilograms?|g|gms?|grams?|"
    r"l|ltrs?|litres?|liters?|ml|packs?)\b.*$",
    flags=re.IGNORECASE,
)
_PACK_PAREN_RE = re.compile(
    r"\s+\d+(?:\.\d+)?\s*\(\s*pack\s*size\s*\)\s*$",
    flags=re.IGNORECASE,
)


def _trigrams(text: str) -> set[str]:
    padded = f"  {text.lower()} "
    if len(padded) < 3:
        return {padded}
    return {padded[i : i + 3] for i in range(len(padded) - 2)}


def trigram_similarity(a: str, b: str) -> float:
    """Dice coefficient over character trigrams (0..1), similar to pg_trgm."""
    if not a or not b:
        return 0.0
    left = _trigrams(a)
    right = _trigrams(b)
    if not left or not right:
        return 0.0
    return 2.0 * len(left & right) / (len(left) + len(right))


def _base_product_name(name: str, brand: str | None) -> str:
    base = name.strip()
    if brand and base.lower().startswith(brand.lower()):
        base = base[len(brand) :].strip(" -–—:")
    base = _PACK_PAREN_RE.sub("", base).strip()
    base = _PACK_SUFFIX_RE.sub("", base).strip()
    return base


def build_corpus(
    products: list[tuple[str, str | None]],
    categories: list[str],
) -> list[dict[str, str]]:
    """Build deduplicated suggestion entries from raw catalogue rows."""
    seen: set[tuple[str, str]] = set()
    entries: list[dict[str, str]] = []

    def add(label: str | None, kind: str) -> None:
        if not label:
            return
        cleaned = " ".join(str(label).split())
        if len(cleaned) < 2:
            return
        key = (kind, cleaned.casefold())
        if key in seen:
            return
        seen.add(key)
        entries.append({"label": cleaned, "type": kind})

    for name, brand in products:
        if not name:
            continue
        add(name, "product")
        base = _base_product_name(name, brand)
        if base and base.casefold() != name.casefold():
            add(base, "product")
        if brand:
            add(brand, "brand")
    for category in categories:
        add(category, "category")
    return entries


@lru_cache(maxsize=1)
def load_corpus() -> tuple[dict[str, str], ...]:
    conn = getconn()
    try:
        product_rows = conn.execute(
            "SELECT name, brand FROM products ORDER BY name"
        ).fetchall()
        category_rows = conn.execute(
            "SELECT name FROM categories ORDER BY name"
        ).fetchall()
    finally:
        conn.close()
    products = [(row[0], row[1]) for row in product_rows]
    categories = [row[0] for row in category_rows]
    return tuple(build_corpus(products, categories))


def clear_corpus_cache() -> None:
    load_corpus.cache_clear()


def _score(label: str, query: str) -> float:
    label_l = label.casefold()
    query_l = query.casefold()
    if label_l == query_l:
        return 1000.0
    if label_l.startswith(query_l):
        return 800.0 - min(len(label_l) - len(query_l), 50) * 0.5

    words = label_l.split()
    for index, word in enumerate(words):
        if word.startswith(query_l):
            return 650.0 - index * 10.0 - min(len(word) - len(query_l), 30) * 0.2

    position = label_l.find(query_l)
    if position >= 0:
        return 500.0 - position * 0.5

    similarity = trigram_similarity(query_l, label_l)
    # Also compare against each word for multi-word labels.
    if len(words) > 1:
        word_similarity = max(
            trigram_similarity(query_l, word) for word in words
        )
        similarity = max(similarity, word_similarity * 0.9)
    if similarity < 0.35:
        return 0.0
    return 300.0 * similarity


def rank_suggestions(
    query: str,
    corpus: list[dict[str, str]] | tuple[dict[str, str], ...],
    limit: int = 8,
) -> list[dict[str, str]]:
    cleaned = " ".join(query.split())
    if len(cleaned) < 2 or limit <= 0:
        return []

    type_priority = {"product": 0, "brand": 1, "category": 2}
    scored: list[tuple[float, int, int, str, dict[str, str]]] = []
    for entry in corpus:
        score = _score(entry["label"], cleaned)
        if score <= 0:
            continue
        scored.append(
            (
                score,
                type_priority.get(entry["type"], 9),
                len(entry["label"]),
                entry["label"].casefold(),
                entry,
            )
        )

    scored.sort(key=lambda item: (-item[0], item[1], item[2], item[3]))
    return [dict(item[4]) for item in scored[:limit]]


def get_suggestions(query: str, limit: int = 8) -> list[dict[str, str]]:
    return rank_suggestions(query, load_corpus(), limit=limit)
