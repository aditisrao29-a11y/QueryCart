"""Deterministic Hinglish/catalogue alias expansion for product queries.

The LLM usually translates Hinglish into English, but it can pick wording that
does not occur in the small grocery catalogue (``pigeon pea`` instead of
``Toor Dal``, ``gram flour`` instead of ``Besan``). Expanding known aliases to
the catalogue's vocabulary before embedding and lexical search closes that gap
without another network round-trip.

The caller keeps the user-facing ``Filters`` unchanged; only an internal copy
with an expanded ``semantic_query`` is passed to the embedder/search.
"""

from __future__ import annotations

import copy
import re
from typing import Any

# Longest aliases are matched first so "besan ka atta" maps to Besan rather
# than also expanding "atta" to Wheat Atta. Values are catalogue vocabulary.
ALIASES: dict[str, str] = {
    # Flour
    "besan ka atta": "Besan",
    "chickpea flour": "Besan",
    "gram flour": "Besan",
    "besan flour": "Besan",
    "chana besan": "Besan",
    "बेसन": "Besan",
    "besan": "Besan",
    "gehun ka atta": "Wheat Atta",
    "gehu ka atta": "Wheat Atta",
    "whole wheat flour": "Wheat Atta",
    "wheat flour": "Wheat Atta",
    "गेहूं का आटा": "Wheat Atta",
    "आटा": "Wheat Atta",
    "atta": "Wheat Atta",
    "all purpose flour": "Maida",
    "all-purpose flour": "Maida",
    "मैदा": "Maida",
    "maida": "Maida",
    # Pulses
    "pigeon peas": "Toor Dal",
    "pigeon pea": "Toor Dal",
    "toovar dal": "Toor Dal",
    "arhar dal": "Toor Dal",
    "toor daal": "Toor Dal",
    "tur dal": "Toor Dal",
    "तूर दाल": "Toor Dal",
    "अरहर दाल": "Toor Dal",
    "toor dal": "Toor Dal",
    "arhar": "Toor Dal",
    "toor": "Toor Dal",
    "green gram": "Moong Dal",
    "moong daal": "Moong Dal",
    "mung dal": "Moong Dal",
    "mung daal": "Moong Dal",
    "मूंग दाल": "Moong Dal",
    "moong dal": "Moong Dal",
    "moong": "Moong Dal",
    "mung": "Moong Dal",
    "bengal gram": "Chana Dal",
    "channa dal": "Chana Dal",
    "chana daal": "Chana Dal",
    "चना दाल": "Chana Dal",
    "chana dal": "Chana Dal",
    "chana": "Chana Dal",
    # Rice
    "basmati rice": "Basmati Rice",
    "basmati": "Basmati Rice",
    "बासमती चावल": "Basmati Rice",
    "kolam rice": "Kolam Rice",
    "kolam": "Kolam Rice",
    "sona masoori rice": "Sona Masoori Rice",
    "sona masuri rice": "Sona Masoori Rice",
    "sona masoori": "Sona Masoori Rice",
    "sona masuri": "Sona Masoori Rice",
    "chawal": "Rice",
    "चावल": "Rice",
    # Staples and spices
    "iodised salt": "Iodised Salt",
    "iodized salt": "Iodised Salt",
    "namak": "Iodised Salt",
    "नमक": "Iodised Salt",
    "salt": "Iodised Salt",
    "cheeni": "Sugar",
    "chini": "Sugar",
    "शक्कर": "Sugar",
    "चीनी": "Sugar",
    "sugar": "Sugar",
    "turmeric powder": "Turmeric Powder",
    "haldi": "Turmeric Powder",
    "हल्दी": "Turmeric Powder",
    "turmeric": "Turmeric Powder",
    "chilli powder": "Chilli Powder",
    "chili powder": "Chilli Powder",
    "red chilli": "Chilli Powder",
    "red chili": "Chilli Powder",
    "mirchi": "Chilli Powder",
    "mirch": "Chilli Powder",
    "मिर्च": "Chilli Powder",
    "chilli": "Chilli Powder",
    "chili": "Chilli Powder",
    "cumin seeds": "Cumin Seeds",
    "cumin": "Cumin Seeds",
    "jeera": "Cumin Seeds",
    "जीरा": "Cumin Seeds",
    "jaggery": "Jaggery",
    "gur": "Jaggery",
    "gud": "Jaggery",
    "गुड़": "Jaggery",
    # Oils
    "mustard oil": "Mustard Oil",
    "sarson ka tel": "Mustard Oil",
    "sarson tel": "Mustard Oil",
    "सरसों का तेल": "Mustard Oil",
    "groundnut oil": "Groundnut Oil",
    "peanut oil": "Groundnut Oil",
    "moongfali tel": "Groundnut Oil",
    "moongphali oil": "Groundnut Oil",
    "मूंगफली का तेल": "Groundnut Oil",
    "sunflower oil": "Sunflower Oil",
    "surajmukhi tel": "Sunflower Oil",
    "सूरजमुखी का तेल": "Sunflower Oil",
    # Beverages and household
    "tea leaves": "Tea",
    "chai patti": "Tea",
    "chai": "Tea",
    "tea": "Tea",
    "चाय": "Tea",
    "instant coffee": "Instant Coffee",
    "coffee": "Instant Coffee",
    "कॉफी": "Instant Coffee",
    "drink mix": "Drink Mix",
    "drinking mix": "Drink Mix",
    "juice mix": "Drink Mix",
    "sharbat": "Drink Mix",
    "dishwash liquid": "Dishwash Liquid",
    "dish wash": "Dishwash Liquid",
    "dishwash": "Dishwash Liquid",
    "floor cleaner": "Floor Cleaner",
    "phenyl": "Floor Cleaner",
    "फिनाइल": "Floor Cleaner",
    "detergent powder": "Detergent Powder",
    "washing powder": "Detergent Powder",
    "detergent": "Detergent Powder",
    "surf": "Detergent Powder",
    "कपड़े धोने का पाउडर": "Detergent Powder",
}

_ALIAS_RE = re.compile(
    r"(?<!\w)(?:"
    + "|".join(
        re.escape(alias) for alias in sorted(ALIASES, key=len, reverse=True)
    )
    + r")(?!\w)",
    flags=re.IGNORECASE,
)


def _replacement(match: re.Match[str]) -> str:
    key = " ".join(match.group(0).lower().split())
    return ALIASES.get(key, match.group(0))


def _dedupe_terms(text: str) -> str:
    """Collapse adjacent duplicate catalogue phrases from adjacent aliases."""
    words = text.split()
    if not words:
        return ""
    result: list[str] = []
    for word in words:
        key = word.casefold().strip(".,!?;:")
        if result and key and key == result[-1].casefold().strip(".,!?;:"):
            continue
        result.append(word)
    return " ".join(result)


def expand_query(query: str) -> str:
    """Return ``query`` with known aliases replaced by catalogue terms."""
    if not query:
        return ""
    expanded = _ALIAS_RE.sub(_replacement, query)
    cleaned = " ".join(_dedupe_terms(expanded).split())
    # Case-only differences are not worth a copy or changing returned filters.
    if cleaned.casefold() == query.strip().casefold():
        return query.strip()
    return cleaned


def expand_filters(filters: Any) -> Any:
    """Return a copy with an expanded ``semantic_query`` when it changes.

    Does not mutate the original model/dataclass and returns the same object
    when there is nothing to expand.
    """
    semantic_query = getattr(filters, "semantic_query", None)
    if not isinstance(semantic_query, str) or not semantic_query.strip():
        return filters
    expanded = expand_query(semantic_query)
    if not expanded or expanded == semantic_query:
        return filters

    if hasattr(filters, "model_copy"):
        return filters.model_copy(update={"semantic_query": expanded})
    clone = copy.copy(filters)
    try:
        setattr(clone, "semantic_query", expanded)
    except Exception:  # pragma: no cover - immutable test double
        return filters
    return clone
