"""Canonicalise product filters against the way catalogue data is stored.

The products table keeps mass in ``kg`` and volume in ``l`` (``100 g`` is
stored as ``0.1 kg``), while counts use ``pack``. The LLM can return any
spoken/written alias (grams, gm, litre, ltr, kilo, packets...), so normalise
both the value and the unit before running SQL and before returning filters
to the UI.
"""

from __future__ import annotations

import copy
from decimal import Decimal, InvalidOperation
from typing import Any, Optional

# unit alias -> (canonical unit, multiplier into canonical unit)
_UNIT_ALIASES: dict[str, tuple[str, Decimal]] = {
    "kg": ("kg", Decimal("1")),
    "kgs": ("kg", Decimal("1")),
    "kilo": ("kg", Decimal("1")),
    "kilos": ("kg", Decimal("1")),
    "kilogram": ("kg", Decimal("1")),
    "kilograms": ("kg", Decimal("1")),
    "g": ("kg", Decimal("0.001")),
    "gm": ("kg", Decimal("0.001")),
    "gms": ("kg", Decimal("0.001")),
    "gram": ("kg", Decimal("0.001")),
    "grams": ("kg", Decimal("0.001")),
    "mg": ("kg", Decimal("0.000001")),
    "l": ("l", Decimal("1")),
    "lt": ("l", Decimal("1")),
    "ltr": ("l", Decimal("1")),
    "ltrs": ("l", Decimal("1")),
    "litre": ("l", Decimal("1")),
    "litres": ("l", Decimal("1")),
    "liter": ("l", Decimal("1")),
    "liters": ("l", Decimal("1")),
    "ml": ("l", Decimal("0.001")),
    "mls": ("l", Decimal("0.001")),
    "millilitre": ("l", Decimal("0.001")),
    "millilitres": ("l", Decimal("0.001")),
    "milliliter": ("l", Decimal("0.001")),
    "milliliters": ("l", Decimal("0.001")),
    "pack": ("pack", Decimal("1")),
    "packs": ("pack", Decimal("1")),
    "packet": ("pack", Decimal("1")),
    "packets": ("pack", Decimal("1")),
    "pkt": ("pack", Decimal("1")),
    "pc": ("pack", Decimal("1")),
    "pcs": ("pack", Decimal("1")),
    "piece": ("pack", Decimal("1")),
    "pieces": ("pack", Decimal("1")),
}


def canonical_unit(unit: Optional[str]) -> Optional[str]:
    """Map a unit alias to ``kg`` / ``l`` / ``pack`` (or a cleaned alias)."""
    if unit is None:
        return None
    cleaned = str(unit).strip().lower().replace(".", "")
    if not cleaned:
        return None
    mapped = _UNIT_ALIASES.get(cleaned)
    if mapped is not None:
        return mapped[0]
    return cleaned


def normalize_pack(
    pack_size: Any,
    unit: Optional[str],
) -> tuple[Optional[float], Optional[str]]:
    """Convert a requested pack size to the stored base unit."""
    normalized_unit = canonical_unit(unit)
    if pack_size is None:
        return None, normalized_unit

    try:
        size = Decimal(str(pack_size).strip())
    except (InvalidOperation, ValueError):
        return None, normalized_unit
    if not size.is_finite() or size <= 0:
        return None, normalized_unit

    alias = str(unit).strip().lower().replace(".", "") if unit else ""
    mapped = _UNIT_ALIASES.get(alias)
    if mapped is not None:
        canonical, multiplier = mapped
        converted = size * multiplier
        return float(converted), canonical

    return float(size), normalized_unit


def normalize_filters(filters: Any) -> Any:
    """Return a copy of ``filters`` with canonical pack size/unit.

    Works with the Pydantic ``Filters`` model, plain dataclasses and test
    doubles. Does not mutate the original object.
    """
    pack_size, unit = normalize_pack(
        getattr(filters, "pack_size", None),
        getattr(filters, "unit", None),
    )
    current_size = getattr(filters, "pack_size", None)
    current_unit = getattr(filters, "unit", None)
    if pack_size == current_size and unit == current_unit:
        return filters

    if hasattr(filters, "model_copy"):
        return filters.model_copy(update={"pack_size": pack_size, "unit": unit})

    clone = copy.copy(filters)
    try:
        setattr(clone, "pack_size", pack_size)
        setattr(clone, "unit", unit)
    except Exception:  # pragma: no cover - immutable test double
        pass
    return clone
