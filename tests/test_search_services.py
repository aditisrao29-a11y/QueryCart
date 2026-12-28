"""Unit tests for unit normalisation, hybrid search SQL/relaxation, suggestions."""

from __future__ import annotations

import types
import unittest
from decimal import Decimal
from unittest.mock import MagicMock, patch

from b2b_search.services import (
    hybrid_search,
    query_expand,
    query_normalize,
    search_telemetry,
    suggestions,
)


class QueryNormalizeTests(unittest.TestCase):
    def test_normalize_pack_converts_base_units(self):
        cases = [
            ((100, "g"), (0.1, "kg")),
            ((500, "gram"), (0.5, "kg")),
            ((1, "kilo"), (1.0, "kg")),
            ((2.5, "kgs"), (2.5, "kg")),
            ((500, "ml"), (0.5, "l")),
            ((1, "litre"), (1.0, "l")),
            ((2, "ltrs"), (2.0, "l")),
            ((3, "packets"), (3.0, "pack")),
            ((250, "gm"), (0.25, "kg")),
            ((1000, "millilitres"), (1.0, "l")),
        ]
        for (size, unit), expected in cases:
            with self.subTest(size=size, unit=unit):
                self.assertEqual(
                    query_normalize.normalize_pack(size, unit), expected
                )

    def test_normalize_pack_handles_missing_and_invalid_values(self):
        self.assertEqual(query_normalize.normalize_pack(None, "kg"), (None, "kg"))
        self.assertEqual(query_normalize.normalize_pack(None, None), (None, None))
        self.assertEqual(query_normalize.normalize_pack(0, "kg"), (None, "kg"))
        self.assertEqual(query_normalize.normalize_pack(-2, "kg"), (None, "kg"))
        self.assertEqual(
            query_normalize.normalize_pack("abc", "g"), (None, "kg")
        )
        self.assertEqual(
            query_normalize.normalize_pack(2, "bunch"), (2.0, "bunch")
        )
        self.assertEqual(
            query_normalize.normalize_pack(2, "  "), (2.0, None)
        )
        self.assertEqual(
            query_normalize.normalize_pack(Decimal("0.1"), "kg"),
            (0.1, "kg"),
        )

    def test_normalize_filters_copies_without_mutating_original(self):
        filters = types.SimpleNamespace(
            semantic_query="turmeric", pack_size=100, unit="g"
        )
        normalized = query_normalize.normalize_filters(filters)
        self.assertIsNot(normalized, filters)
        self.assertEqual(normalized.pack_size, 0.1)
        self.assertEqual(normalized.unit, "kg")
        self.assertEqual(filters.pack_size, 100)
        self.assertEqual(filters.unit, "g")

        unchanged = types.SimpleNamespace(
            semantic_query="dal", pack_size=1, unit="kg"
        )
        self.assertIs(query_normalize.normalize_filters(unchanged), unchanged)


class QueryExpandTests(unittest.TestCase):
    def test_expands_hinglish_and_english_aliases_to_catalogue_terms(self):
        cases = {
            "arhar dal": "Toor Dal",
            "tur dal under 900": "Toor Dal under 900",
            "gram flour": "Besan",
            "besan ka atta dikhao": "Besan dikhao",
            "gehun ka atta": "Wheat Atta",
            "moong": "Moong Dal",
            "chana": "Chana Dal",
            "chini": "Sugar",
            "namak": "Iodised Salt",
            "haldi powder": "Turmeric Powder",
            "sarson ka tel": "Mustard Oil",
            "chai patti": "Tea",
            "phenyl": "Floor Cleaner",
            "500g chini": "500g Sugar",
            "तूर दाल": "Toor Dal",
        }
        for query, expected in cases.items():
            with self.subTest(query=query):
                self.assertEqual(query_expand.expand_query(query), expected)

    def test_case_only_alias_and_unknown_queries_are_unchanged(self):
        self.assertEqual(query_expand.expand_query("toor dal"), "toor dal")
        self.assertEqual(query_expand.expand_query("organic quinoa"), "organic quinoa")
        self.assertEqual(query_expand.expand_query("yogurt"), "yogurt")
        self.assertEqual(query_expand.expand_query("  "), "")
        self.assertEqual(query_expand.expand_query("tea"), "tea")

    def test_expand_filters_copies_without_mutating_original(self):
        filters = types.SimpleNamespace(
            semantic_query="arhar dal", pack_size=1, unit="kg"
        )
        expanded = query_expand.expand_filters(filters)
        self.assertIsNot(expanded, filters)
        self.assertEqual(expanded.semantic_query, "Toor Dal")
        self.assertEqual(filters.semantic_query, "arhar dal")

        unchanged = types.SimpleNamespace(semantic_query="toor dal")
        self.assertIs(query_expand.expand_filters(unchanged), unchanged)


class HybridSearchTests(unittest.TestCase):
    def filters(self, **overrides):
        values = dict(
            semantic_query="toor dal",
            category=None,
            brand=None,
            min_price=None,
            max_price=None,
            pack_size=None,
            unit=None,
        )
        values.update(overrides)
        return types.SimpleNamespace(**values)

    def test_build_query_placeholders_match_params_and_scores_hybrid(self):
        filters = self.filters(
            category="Dal",
            brand="Annapurna",
            min_price=50,
            max_price=500,
            pack_size=1,
            unit="kg",
        )
        sql, params = hybrid_search.build_search_query(
            filters,
            [0.1, 0.2],
            [0.3, 0.4],
            raw_query="toor daal",
        )
        self.assertEqual(sql.count("%s"), len(params))
        self.assertIn("similarity(p.name, %s)", sql)
        self.assertIn("word_similarity", sql)
        self.assertIn("strpos(LOWER(p.name)", sql)
        self.assertIn("vector_distance", sql)
        self.assertIn("lexical_similarity", sql)
        self.assertIn("0.65", sql)
        self.assertIn("0.35", sql)
        self.assertIn("p.mrp >= %s", sql)
        self.assertIn("p.mrp <= %s", sql)
        self.assertIn("p.pack_size = %s", sql)
        self.assertIn("LOWER(p.unit) = LOWER(%s)", sql)
        self.assertIn("similarity(COALESCE(p.brand, ''), %s) >= %s", sql)
        self.assertIn("c.name ILIKE %s", sql)
        # Lexical queries include raw query first and semantic query once.
        self.assertEqual(params.count("toor daal"), 6)
        self.assertEqual(params.count("toor dal"), 6)
        self.assertIn(Decimal("1"), params)

    def test_build_query_without_brand_embedding_uses_product_only(self):
        sql, params = hybrid_search.build_search_query(
            self.filters(), [0.1, 0.2], None, raw_query=None
        )
        self.assertEqual(sql.count("%s"), len(params))
        self.assertNotIn("p.brand_embedding <=>", sql)
        self.assertIn("p.product_embedding <=> %s", sql)
        self.assertEqual(params.count("toor dal"), 6)
        self.assertEqual(params[0], [0.1, 0.2])

    def test_build_query_deduplicates_identical_raw_and_semantic_query(self):
        _sql, params = hybrid_search.build_search_query(
            self.filters(semantic_query="besan"),
            [0.1],
            None,
            raw_query="  besan ",
        )
        # One unique lexical query: 5 trigram terms + 1 substring check.
        self.assertEqual(params.count("besan"), 6)

    def test_search_relaxes_filter_groups_in_order_and_stops_on_results(self):
        conn = MagicMock()
        seen_filters = []

        def execute(_sql, _params):
            cursor = MagicMock()
            cursor.fetchall.return_value = []
            return cursor

        conn.execute.side_effect = execute
        responses = [[], [], [(1, "row")]]

        def fake_execute(_conn, filters, *_args, **_kwargs):
            seen_filters.append(
                (filters.pack_size, filters.unit, filters.max_price, filters.brand)
            )
            return responses[len(seen_filters) - 1]

        filters = self.filters(
            pack_size=5,
            unit="kg",
            max_price=500,
            brand="Unknown",
            category="Dal",
        )
        with (
            patch.object(hybrid_search, "getconn", return_value=conn),
            patch.object(
                hybrid_search, "_execute_query", side_effect=fake_execute
            ),
        ):
            outcome = hybrid_search.search_products(
                filters, [0.1], [0.2], raw_query="5 kg dal under 500"
            )

        self.assertEqual(outcome["rows"], [(1, "row")])
        self.assertEqual(outcome["relaxations"], ["pack_size", "unit", "max_price"])
        self.assertEqual(
            seen_filters,
            [
                (5, "kg", 500, "Unknown"),  # strict
                (None, None, 500, "Unknown"),  # pack size relaxed
                (None, None, None, "Unknown"),  # price relaxed
            ],
        )
        conn.close.assert_called_once()
        # Original filters untouched.
        self.assertEqual(filters.pack_size, 5)
        self.assertEqual(filters.unit, "kg")

    def test_search_does_not_relax_when_strict_returns_rows_or_disabled(self):
        filters = self.filters(pack_size=1, unit="kg")
        conn = MagicMock()
        with patch.object(hybrid_search, "getconn", return_value=conn):
            with patch.object(
                hybrid_search,
                "_execute_query",
                return_value=[(1, "strict")],
            ) as execute:
                outcome = hybrid_search.search_products(filters, [0.1])
                self.assertEqual(outcome["rows"], [(1, "strict")])
                self.assertEqual(outcome["relaxations"], [])
                execute.assert_called_once()

            with patch.object(
                hybrid_search, "_execute_query", return_value=[]
            ) as execute:
                outcome = hybrid_search.search_products(
                    filters, [0.1], relax_filters=False
                )
                self.assertEqual(outcome["rows"], [])
                self.assertEqual(outcome["relaxations"], [])
                execute.assert_called_once()
        self.assertEqual(conn.close.call_count, 2)

    def test_search_returns_accumulated_relaxations_when_all_groups_empty(self):
        conn = MagicMock()
        filters = self.filters(
            pack_size=5, unit="kg", max_price=10, brand="Nope", category="Nope"
        )
        seen = []

        def fake_execute(_conn, current, *_args, **_kwargs):
            seen.append(current)
            return []

        with (
            patch.object(hybrid_search, "getconn", return_value=conn),
            patch.object(
                hybrid_search, "_execute_query", side_effect=fake_execute
            ),
        ):
            outcome = hybrid_search.search_products(filters, [0.1])

        self.assertEqual(outcome["rows"], [])
        self.assertEqual(
            outcome["relaxations"],
            ["pack_size", "unit", "max_price", "brand", "category"],
        )
        self.assertEqual(len(seen), 5)


class SearchTelemetryTests(unittest.TestCase):
    def test_zero_result_logger_emits_one_json_line(self):
        filters = types.SimpleNamespace(
            semantic_query="quinoa",
            category="Flour",
            brand=None,
            min_price=None,
            max_price=500,
            pack_size=None,
            unit=None,
        )
        with self.assertLogs("b2b_search.search", level="INFO") as captured:
            search_telemetry.log_zero_results(
                "quinoa under 500", filters, ["max_price"]
            )
        self.assertEqual(len(captured.output), 1)
        message = captured.output[0]
        self.assertIn("search_zero_results", message)
        import json

        payload = json.loads(message.split("search_zero_results ", 1)[1])
        self.assertEqual(payload["event"], "zero_results")
        self.assertEqual(payload["query"], "quinoa under 500")
        self.assertEqual(payload["semantic_query"], "quinoa")
        self.assertEqual(payload["max_price"], 500)
        self.assertEqual(payload["relaxations"], ["max_price"])


class SuggestionTests(unittest.TestCase):
    def test_base_product_name_strips_brand_and_pack_suffix(self):
        self.assertEqual(
            suggestions._base_product_name(
                "Shakti Test Besan 1kg", "Shakti Test"
            ),
            "Besan",
        )
        self.assertEqual(
            suggestions._base_product_name(
                "Sagar Dummy Detergent Powder 0.5 (pack size)",
                "Sagar Dummy",
            ),
            "Detergent Powder",
        )
        self.assertEqual(
            suggestions._base_product_name(
                "GreenLeaf Mock Basmati Rice 10 kg", "GreenLeaf Mock"
            ),
            "Basmati Rice",
        )
        self.assertEqual(
            suggestions._base_product_name("Turmeric Powder 100g", "Brand"),
            "Turmeric Powder",
        )

    def test_build_corpus_dedupes_and_includes_all_types(self):
        corpus = suggestions.build_corpus(
            [
                ("Shakti Test Besan 1kg", "Shakti Test"),
                ("Shakti Test Besan 5kg", "Shakti Test"),
            ],
            ["Flour", "Pulses"],
        )
        labels = {(entry["type"], entry["label"]) for entry in corpus}
        self.assertIn(("product", "Besan"), labels)
        self.assertIn(("product", "Shakti Test Besan 1kg"), labels)
        self.assertIn(("brand", "Shakti Test"), labels)
        self.assertIn(("category", "Flour"), labels)
        self.assertIn(("category", "Pulses"), labels)
        # Base name created once despite two pack sizes.
        self.assertEqual(
            sum(
                1
                for e in corpus
                if e["type"] == "product" and e["label"] == "Besan"
            ),
            1,
        )

    def test_rank_prefers_prefix_then_word_prefix_then_fuzzy_typo(self):
        corpus = [
            {"label": "Toor Dal", "type": "product"},
            {"label": "Moong Dal", "type": "product"},
            {"label": "Annapurna Demo Toor Dal 1kg", "type": "product"},
            {"label": "Annapurna Demo", "type": "brand"},
            {"label": "Dal", "type": "category"},
        ]
        ranked = suggestions.rank_suggestions("toor", corpus)
        self.assertEqual(ranked[0]["label"], "Toor Dal")
        self.assertIn("Annapurna Demo Toor Dal 1kg", [r["label"] for r in ranked])

        fuzzy = suggestions.rank_suggestions("toor daal", corpus)
        self.assertEqual(fuzzy[0]["label"], "Toor Dal")

        word_prefix = suggestions.rank_suggestions("dal", corpus)
        labels = [item["label"] for item in word_prefix]
        self.assertEqual(labels[0], "Dal")  # exact match wins
        self.assertIn("Toor Dal", labels)
        self.assertIn("Moong Dal", labels)

    def test_rank_returns_empty_for_short_query_or_no_match(self):
        corpus = [{"label": "Besan", "type": "product"}]
        self.assertEqual(suggestions.rank_suggestions("", corpus), [])
        self.assertEqual(suggestions.rank_suggestions("b", corpus), [])
        self.assertEqual(
            suggestions.rank_suggestions("zzzzzzzzzz", corpus), []
        )
        self.assertEqual(
            suggestions.rank_suggestions("bes", corpus, limit=0), []
        )
        self.assertEqual(
            suggestions.rank_suggestions("bes", corpus, limit=1),
            [{"label": "Besan", "type": "product"}],
        )

    def test_trigram_similarity_handles_typos(self):
        self.assertAlmostEqual(
            suggestions.trigram_similarity("besan", "besan"), 1.0
        )
        self.assertGreater(
            suggestions.trigram_similarity("besn", "besan"), 0.4
        )
        self.assertEqual(suggestions.trigram_similarity("", "besan"), 0.0)


if __name__ == "__main__":
    unittest.main()
