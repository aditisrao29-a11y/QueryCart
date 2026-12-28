"""Backend tests for the QuickCart FastAPI adapter.

The search pipeline, database, and STT models are replaced with fakes so the
suite runs offline.
"""

from __future__ import annotations

import contextlib
import io
import os
import sys
import tempfile
import threading
import time
import types
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient
from fastapi import HTTPException

import b2b_search.api_server as api_server


class FakeFilters:
    def __init__(
        self,
        semantic_query,
        category=None,
        brand=None,
        min_price=None,
        max_price=None,
        pack_size=None,
        unit=None,
    ):
        self.semantic_query = semantic_query
        self.category = category
        self.brand = brand
        self.min_price = min_price
        self.max_price = max_price
        self.pack_size = pack_size
        self.unit = unit


class RejectingFilters:
    def __init__(self, **_kwargs):
        raise ValueError("bad filters")


SAMPLE_ROWS = [
    (
        7,
        "Annapurna Toor Dal 1 kg",
        "Annapurna",
        "Dal",
        Decimal("1"),
        "kg",
        Decimal("120.50"),
        Decimal("0.25"),
    ),
    (
        8,
        "Shakti Moong Dal",
        "Shakti",
        "Dal",
        None,
        None,
        None,
        None,
    ),
]


class ApiTestCase(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(api_server.app)
        self._patchers = []

    def tearDown(self):
        for patcher in reversed(self._patchers):
            patcher.stop()
        api_server._load_meta.cache_clear()

    def patch_stack(
        self,
        *,
        filters_cls=FakeFilters,
        extract=None,
        embed=None,
        search=None,
    ):
        extract = extract or MagicMock(
            return_value=FakeFilters(
                semantic_query="toor dal",
                category="Dal",
                brand="Annapurna",
                min_price=Decimal("50"),
                max_price=Decimal("500"),
                pack_size=Decimal("1"),
                unit="kg",
            )
        )
        embed = embed or MagicMock(return_value=("product-embedding", "brand-embedding"))
        search = search or MagicMock(return_value=SAMPLE_ROWS)
        stack = (filters_cls, extract, embed, search)
        patcher = patch.object(
            api_server, "_get_search_stack", return_value=stack
        )
        patcher.start()
        self._patchers.append(patcher)
        return extract, embed, search

    def patch_meta_module(self, getconn):
        module = types.ModuleType("b2b_search.services.configset")
        module.getconn = getconn
        patcher = patch.dict(
            sys.modules, {"b2b_search.services.configset": module}
        )
        patcher.start()
        self._patchers.append(patcher)
        api_server._load_meta.cache_clear()

    def patch_transcribe_modules(
        self,
        *,
        local_text="next",
        local_error=None,
        groq_text="fallback text",
        groq_error=None,
    ):
        local_calls = []
        groq_calls = []
        local_module = types.ModuleType(
            "b2b_search.services.local_transcribe"
        )
        groq_module = types.ModuleType("b2b_search.services.voice_assist")

        def transcribe_audio_local(data, language=None):
            local_calls.append((data, language))
            if local_error is not None:
                raise local_error
            return local_text

        def transcribe_audio(payload):
            groq_calls.append(payload.getvalue())
            if groq_error is not None:
                raise groq_error
            return groq_text

        local_module.transcribe_audio_local = transcribe_audio_local
        groq_module.transcribe_audio = transcribe_audio
        patcher = patch.dict(
            sys.modules,
            {
                "b2b_search.services.local_transcribe": local_module,
                "b2b_search.services.voice_assist": groq_module,
            },
        )
        patcher.start()
        self._patchers.append(patcher)
        return local_calls, groq_calls


class HealthAndStaticTests(ApiTestCase):
    def test_health_and_root_without_build(self):
        response = self.client.get("/api/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"ok": True})

        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "does-not-exist"
            with patch.object(api_server, "FRONTEND_DIST", missing):
                root = self.client.get("/")
        self.assertEqual(root.status_code, 200)
        self.assertEqual(
            root.json(),
            {
                "message": "QuickCart API is running.",
                "docs": "/docs",
                "health": "/api/health",
            },
        )

    def test_serves_built_spa_assets_and_fallbacks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            dist = root / "dist"
            assets = dist / "assets"
            assets.mkdir(parents=True)
            (dist / "index.html").write_text(
                "<!doctype html><title>QuickCart</title>", encoding="utf-8"
            )
            (assets / "app.js").write_text(
                "console.log('quickcart')", encoding="utf-8"
            )
            (root / "secret.txt").write_text("do not serve", encoding="utf-8")

            with patch.object(api_server, "FRONTEND_DIST", dist):
                index = self.client.get("/")
                self.assertEqual(index.status_code, 200)
                self.assertIn("QuickCart", index.text)

                asset = self.client.get("/assets/app.js")
                self.assertEqual(asset.status_code, 200)
                self.assertIn("quickcart", asset.text)

                # Unknown SPA routes return the app shell.
                route = self.client.get("/product/42")
                self.assertEqual(route.status_code, 200)
                self.assertIn("QuickCart", route.text)

                missing_asset = self.client.get("/assets/missing.css")
                self.assertEqual(missing_asset.status_code, 404)
                missing_file = self.client.get("/favicon.ico")
                self.assertEqual(missing_file.status_code, 404)
                unknown_api = self.client.get("/api/unknown")
                self.assertEqual(unknown_api.status_code, 404)
                self.assertEqual(unknown_api.json(), {"detail": "Not Found"})

            # Paths outside frontend/dist are never served.
            with patch.object(api_server, "FRONTEND_DIST", dist):
                with self.assertRaises(HTTPException) as raised:
                    api_server.spa_fallback("../secret.txt")
            self.assertEqual(raised.exception.status_code, 404)


class SearchEndpointTests(ApiTestCase):
    def test_search_delegates_to_existing_pipeline_and_serializes_rows(self):
        extract, embed, search = self.patch_stack()

        response = self.client.post(
            "/api/search", json={"query": "  toor dal  "}
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()

        extract.assert_called_once_with("toor dal")
        extracted_filters = extract.return_value
        embed.assert_called_once_with(extracted_filters)
        search.assert_called_once_with(
            extracted_filters,
            "product-embedding",
            "brand-embedding",
            raw_query="toor dal",
            relax_filters=True,
        )

        self.assertEqual(
            payload["filters"],
            {
                "semantic_query": "toor dal",
                "category": "Dal",
                "brand": "Annapurna",
                "min_price": 50.0,
                "max_price": 500.0,
                "pack_size": 1.0,
                "unit": "kg",
            },
        )
        self.assertEqual(
            payload["results"],
            [
                {
                    "id": 7,
                    "product_name": "Annapurna Toor Dal 1 kg",
                    "brand": "Annapurna",
                    "category": "Dal",
                    "pack_size": 1.0,
                    "unit": "kg",
                    "mrp": 120.5,
                    "distance": 0.25,
                },
                {
                    "id": 8,
                    "product_name": "Shakti Moong Dal",
                    "brand": "Shakti",
                    "category": "Dal",
                    "pack_size": None,
                    "unit": None,
                    "mrp": None,
                    "distance": None,
                },
            ],
        )
        self.assertEqual(payload["relaxations"], [])
        self.assertFalse(payload["relaxed"])

    def test_search_normalizes_units_before_embedding_and_sql(self):
        extract = MagicMock(
            return_value=FakeFilters(
                semantic_query="turmeric",
                category="Spices",
                pack_size=Decimal("100"),
                unit="g",
            )
        )
        _extract, embed, search = self.patch_stack(extract=extract)

        response = self.client.post(
            "/api/search", json={"query": "100 gram haldi"}
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["filters"]["pack_size"], 0.1)
        self.assertEqual(payload["filters"]["unit"], "kg")
        embedded = embed.call_args.args[0]
        self.assertEqual(embedded.pack_size, 0.1)
        self.assertEqual(embedded.unit, "kg")
        searched_filters = search.call_args.args[0]
        self.assertEqual(searched_filters.pack_size, 0.1)
        self.assertEqual(searched_filters.unit, "kg")

    def test_search_expands_aliases_but_returns_original_filters(self):
        extract = MagicMock(
            return_value=FakeFilters(
                semantic_query="arhar dal",
                category="Pulses",
                pack_size=100,
                unit="g",
            )
        )
        _extract, embed, search = self.patch_stack(extract=extract)
        response = self.client.post(
            "/api/search", json={"query": "arhar dal 100g"}
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["filters"]["semantic_query"], "arhar dal")
        self.assertEqual(payload["filters"]["pack_size"], 0.1)
        self.assertEqual(payload["filters"]["unit"], "kg")
        embedded = embed.call_args.args[0]
        self.assertEqual(embedded.semantic_query, "Toor Dal")
        self.assertEqual(embedded.pack_size, 0.1)
        searched = search.call_args.args[0]
        self.assertEqual(searched.semantic_query, "Toor Dal")
        self.assertEqual(searched.unit, "kg")
        # The original extracted object is not mutated.
        self.assertEqual(extract.return_value.semantic_query, "arhar dal")

    def test_search_logs_zero_result_queries_with_relaxations(self):
        self.patch_stack(
            search=MagicMock(
                return_value={"rows": [], "relaxations": ["max_price"]}
            )
        )
        with self.assertLogs("b2b_search.search", level="INFO") as captured:
            response = self.client.post(
                "/api/search", json={"query": "quinoa under 500"}
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [])
        self.assertIn("search_zero_results", captured.output[0])
        self.assertIn("quinoa under 500", captured.output[0])
        self.assertIn("max_price", captured.output[0])

    def test_search_returns_relaxation_metadata(self):
        _extract, _embed, search = self.patch_stack(
            search=MagicMock(
                return_value={
                    "rows": SAMPLE_ROWS,
                    "relaxations": ["pack_size", "unit"],
                }
            )
        )
        response = self.client.post(
            "/api/search", json={"query": "5 kg toor dal"}
        )
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["relaxations"], ["pack_size", "unit"])
        self.assertTrue(payload["relaxed"])
        self.assertEqual(len(payload["results"]), 2)
        self.assertEqual(
            search.call_args.kwargs,
            {"raw_query": "5 kg toor dal", "relax_filters": True},
        )

    def test_search_zero_results_returns_empty_list(self):
        self.patch_stack(search=MagicMock(return_value=[]))
        response = self.client.post("/api/search", json={"query": "nothing"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [])

    def test_search_rejects_whitespace_and_invalid_payloads(self):
        extract, _embed, _search = self.patch_stack()

        blank = self.client.post("/api/search", json={"query": "   "})
        self.assertEqual(blank.status_code, 400)
        self.assertEqual(blank.json(), {"error": "Query must not be empty."})
        extract.assert_not_called()

        empty_string = self.client.post("/api/search", json={"query": ""})
        self.assertEqual(empty_string.status_code, 422)
        missing = self.client.post("/api/search", json={})
        self.assertEqual(missing.status_code, 422)
        extra = self.client.post(
            "/api/search", json={"query": "dal", "brand": "ignored"}
        )
        self.assertEqual(extra.status_code, 422)
        extract.assert_not_called()

    def test_search_pipeline_failure_returns_structured_error(self):
        extract, _embed, _search = self.patch_stack(
            extract=MagicMock(side_effect=RuntimeError("llm down"))
        )
        response = self.client.post("/api/search", json={"query": "toor dal"})
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json(), {"error": "Search failed: llm down"})
        extract.assert_called_once_with("toor dal")


class RefineEndpointTests(ApiTestCase):
    def _filters_payload(self):
        return {
            "semantic_query": "toor dal",
            "category": "Dal",
            "brand": "Annapurna",
            "min_price": 100,
            "max_price": 500,
            "pack_size": 1,
            "unit": "kg",
        }

    def test_refine_merges_patch_with_null_clearing_and_reruns_search_only(self):
        extract, embed, search = self.patch_stack()
        response = self.client.post(
            "/api/refine",
            json={
                "filters": self._filters_payload(),
                "patch": {
                    "brand": None,
                    "max_price": None,
                    "pack_size": 10,
                },
            },
        )
        self.assertEqual(response.status_code, 200)

        # /api/refine never calls the LLM extractor again.
        extract.assert_not_called()
        updated = embed.call_args.args[0]
        self.assertIsInstance(updated, FakeFilters)
        self.assertEqual(updated.semantic_query, "toor dal")
        self.assertEqual(updated.category, "Dal")
        self.assertIsNone(updated.brand)
        self.assertEqual(updated.min_price, 100)
        self.assertIsNone(updated.max_price)
        self.assertEqual(updated.pack_size, 10)
        self.assertEqual(updated.unit, "kg")

        search.assert_called_once_with(
            updated,
            "product-embedding",
            "brand-embedding",
            raw_query="toor dal",
            relax_filters=False,
        )
        payload = response.json()
        self.assertEqual(
            payload["filters"],
            {
                "semantic_query": "toor dal",
                "category": "Dal",
                "brand": None,
                "min_price": 100.0,
                "max_price": None,
                "pack_size": 10.0,
                "unit": "kg",
            },
        )
        self.assertEqual(len(payload["results"]), 2)
        self.assertEqual(payload["results"][0]["mrp"], 120.5)

    def test_refine_normalizes_pack_units(self):
        _extract, embed, search = self.patch_stack()
        payload = self._filters_payload()
        payload["pack_size"] = 500
        payload["unit"] = "ml"
        response = self.client.post(
            "/api/refine", json={"filters": payload, "patch": {}}
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["filters"]["pack_size"], 0.5)
        self.assertEqual(body["filters"]["unit"], "l")
        self.assertEqual(embed.call_args.args[0].pack_size, 0.5)
        self.assertEqual(search.call_args.args[0].unit, "l")

    def test_refine_empty_patch_preserves_filters(self):
        _extract, embed, search = self.patch_stack()
        response = self.client.post(
            "/api/refine", json={"filters": self._filters_payload()}
        )
        self.assertEqual(response.status_code, 200)
        updated = embed.call_args.args[0]
        self.assertEqual(updated.brand, "Annapurna")
        self.assertEqual(updated.max_price, 500)
        self.assertEqual(updated.pack_size, 1)
        search.assert_called_once()

    def test_refine_zero_results_returns_empty_list(self):
        _extract, _embed, _search = self.patch_stack(
            search=MagicMock(return_value=[])
        )
        response = self.client.post(
            "/api/refine",
            json={
                "filters": self._filters_payload(),
                "patch": {"pack_size": 25},
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["results"], [])
        self.assertEqual(response.json()["filters"]["pack_size"], 25.0)

    def test_refine_invalid_filters_returns_400(self):
        _extract, embed, _search = self.patch_stack(
            filters_cls=RejectingFilters
        )
        response = self.client.post(
            "/api/refine",
            json={
                "filters": self._filters_payload(),
                "patch": {"brand": None},
            },
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json(), {"error": "Invalid filters: bad filters"}
        )
        embed.assert_not_called()

    def test_refine_search_failure_returns_structured_error(self):
        self.patch_stack(
            search=MagicMock(side_effect=RuntimeError("db went away"))
        )
        response = self.client.post(
            "/api/refine",
            json={
                "filters": self._filters_payload(),
                "patch": {"max_price": None},
            },
        )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json(), {"error": "Refine failed: db went away"}
        )

    def test_refine_rejects_unknown_patch_fields(self):
        self.patch_stack()
        response = self.client.post(
            "/api/refine",
            json={
                "filters": self._filters_payload(),
                "patch": {"colour": "red"},
            },
        )
        self.assertEqual(response.status_code, 422)


class MetaEndpointTests(ApiTestCase):
    def _fake_getconn(self):
        conn = MagicMock()

        def execute(sql, *_args, **_kwargs):
            cursor = MagicMock()
            if "categories" in sql:
                cursor.fetchall.return_value = [
                    (1, "Dal"),
                    (2, "Beverages"),
                ]
            else:
                cursor.fetchall.return_value = [
                    ("Annapurna",),
                    ("Shakti",),
                ]
            return cursor

        conn.execute.side_effect = execute
        return conn

    def test_meta_lists_and_caches_refresh(self):
        conn = self._fake_getconn()
        getconn = MagicMock(return_value=conn)
        self.patch_meta_module(getconn)

        first = self.client.get("/api/meta")
        self.assertEqual(first.status_code, 200)
        self.assertEqual(
            first.json(),
            {
                "brands": ["Annapurna", "Shakti"],
                "categories": [
                    {"id": 1, "name": "Dal"},
                    {"id": 2, "name": "Beverages"},
                ],
            },
        )
        self.assertEqual(getconn.call_count, 1)
        conn.close.assert_called_once()

        cached = self.client.get("/api/meta")
        self.assertEqual(cached.status_code, 200)
        self.assertEqual(cached.json(), first.json())
        self.assertEqual(getconn.call_count, 1)

        refreshed = self.client.get("/api/meta?refresh=true")
        self.assertEqual(refreshed.status_code, 200)
        self.assertEqual(getconn.call_count, 2)
        self.assertEqual(conn.close.call_count, 2)

    def test_meta_database_failure_returns_structured_error(self):
        self.patch_meta_module(
            MagicMock(side_effect=RuntimeError("db down"))
        )
        response = self.client.get("/api/meta")
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json(), {"error": "Could not load metadata: db down"}
        )


class SuggestEndpointTests(ApiTestCase):
    def patch_suggestions(self, get_suggestions):
        module = types.ModuleType("b2b_search.services.suggestions")
        module.get_suggestions = get_suggestions
        patcher = patch.dict(
            sys.modules, {"b2b_search.services.suggestions": module}
        )
        patcher.start()
        self._patchers.append(patcher)

    def test_suggest_returns_empty_for_short_query(self):
        getter = MagicMock()
        self.patch_suggestions(getter)
        for query in ("", "b", "   "):
            response = self.client.get("/api/suggest", params={"q": query})
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"suggestions": []})
        getter.assert_not_called()

    def test_suggest_returns_ranked_matches_and_clamps_limit(self):
        getter = MagicMock(
            return_value=[{"label": "Besan", "type": "product"}]
        )
        self.patch_suggestions(getter)
        response = self.client.get(
            "/api/suggest", params={"q": "  bes  ", "limit": 99}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json(),
            {"suggestions": [{"label": "Besan", "type": "product"}]},
        )
        getter.assert_called_once_with("bes", 20)

    def test_suggest_reports_errors(self):
        self.patch_suggestions(MagicMock(side_effect=RuntimeError("db down")))
        response = self.client.get("/api/suggest", params={"q": "bes"})
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json(),
            {"error": "Could not load suggestions: db down"},
        )


class TranscribeEndpointTests(ApiTestCase):
    def test_transcribe_uses_local_primary_with_language(self):
        local_calls, groq_calls = self.patch_transcribe_modules(
            local_text="Hey QuickCart next"
        )
        response = self.client.post(
            "/api/transcribe",
            files={"file": ("utterance.webm", b"audio-bytes", "audio/webm")},
            data={"language": "hi-IN"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"text": "Hey QuickCart next"})
        self.assertEqual(local_calls, [(b"audio-bytes", "hi-IN")])
        self.assertEqual(groq_calls, [])

    def test_transcribe_language_is_optional(self):
        local_calls, _groq_calls = self.patch_transcribe_modules()
        response = self.client.post(
            "/api/transcribe",
            files={"file": ("utterance.webm", b"audio-bytes", "audio/webm")},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(local_calls, [(b"audio-bytes", None)])

    def test_transcribe_falls_back_to_groq_when_local_fails(self):
        local_calls, groq_calls = self.patch_transcribe_modules(
            local_error=RuntimeError("local model unavailable"),
            groq_text="fallback transcript",
        )
        response = self.client.post(
            "/api/transcribe",
            files={"file": ("utterance.mp4", b"audio-bytes", "audio/mp4")},
            data={"language": "en"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"text": "fallback transcript"})
        self.assertEqual(local_calls, [(b"audio-bytes", "en")])
        self.assertEqual(groq_calls, [b"audio-bytes"])

    def test_transcribe_reports_error_when_both_paths_fail(self):
        local_calls, groq_calls = self.patch_transcribe_modules(
            local_error=RuntimeError("local down"),
            groq_error=RuntimeError("groq down"),
        )
        response = self.client.post(
            "/api/transcribe",
            files={"file": ("utterance.webm", b"audio-bytes", "audio/webm")},
        )
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json(),
            {
                "error": (
                    "Transcription failed: local: local down; "
                    "fallback: groq down"
                )
            },
        )
        self.assertEqual(len(local_calls), 1)
        self.assertEqual(len(groq_calls), 1)

    def test_transcribe_rejects_empty_audio_and_missing_file(self):
        local_calls, groq_calls = self.patch_transcribe_modules()
        empty = self.client.post(
            "/api/transcribe",
            files={"file": ("empty.webm", b"", "audio/webm")},
        )
        self.assertEqual(empty.status_code, 400)
        self.assertEqual(empty.json(), {"error": "Audio file is empty."})
        self.assertEqual(local_calls, [])
        self.assertEqual(groq_calls, [])

        missing = self.client.post("/api/transcribe")
        self.assertEqual(missing.status_code, 422)


class LocalTranscribeModuleTests(unittest.TestCase):
    def setUp(self):
        from b2b_search.services import local_transcribe

        self.module = local_transcribe

    def test_normalise_language_maps_browser_locales(self):
        cases = {
            None: None,
            "": None,
            "   ": None,
            "en": "en",
            "en-IN": "en",
            "EN_in": "en",
            "hi": "hi",
            "hi-IN": "hi",
            "HI_in": "hi",
            "fr-FR": None,
            "spanish": None,
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(
                    self.module.normalise_language(raw), expected
                )

    def test_empty_audio_does_not_load_model(self):
        with patch.object(
            self.module,
            "_get_model",
            side_effect=AssertionError("model should not load"),
        ):
            self.assertEqual(self.module.transcribe_audio_local(b""), "")
            self.assertEqual(
                self.module.transcribe_audio_local(b"", "hi-IN"), ""
            )

    def test_transcribe_audio_local_passes_options_and_joins_segments(self):
        import numpy as np

        recorded = {}

        class FakeModel:
            def transcribe(self, audio, **options):
                recorded["audio"] = audio
                recorded["options"] = options

                def segments():
                    yield types.SimpleNamespace(
                        text="  next ", avg_logprob=-0.2
                    )
                    yield types.SimpleNamespace(text="   ")
                    yield types.SimpleNamespace(text="item", avg_logprob=-0.3)

                return segments(), types.SimpleNamespace(language="hi")

        audio = np.zeros(1600, dtype=np.float32)
        with (
            patch.object(self.module, "prepare_audio", return_value=audio),
            patch.object(self.module, "_get_model", return_value=FakeModel()),
        ):
            text = self.module.transcribe_audio_local(b"webm-audio", "hi-IN")

        self.assertEqual(text, "next item")
        self.assertIs(recorded["audio"], audio)
        options = recorded["options"]
        self.assertEqual(options["language"], "hi")
        self.assertEqual(options["task"], "transcribe")
        self.assertEqual(options["beam_size"], 5)
        self.assertEqual(options["best_of"], 5)
        self.assertEqual(options["temperature"], list(self.module.TEMPERATURES))
        self.assertFalse(options["condition_on_previous_text"])
        self.assertFalse(options["vad_filter"])
        self.assertEqual(options["initial_prompt"], self.module.HINDI_PROMPT)

    def test_build_prompt_switches_script_and_adds_catalogue_terms(self):
        base = self.module.build_prompt()
        hindi = self.module.build_prompt(language="hi-IN")
        terms = self.module.build_prompt(terms=["Tata", "", "Toor Dal"])
        self.assertIn("besan ka atta dikhao", base)
        self.assertIn("ek kilo wala", base)
        self.assertNotIn("Wake", base)
        self.assertNotIn("QuickCart grocery voice commands in Hinglish", hindi)
        self.assertIn("बेसन का आटा दिखाओ", hindi)
        self.assertTrue(terms.startswith(base))
        self.assertTrue(terms.endswith("Tata, Toor Dal"))

    def test_trim_silence_keeps_speech_and_drops_dead_air(self):
        import numpy as np

        frame = self.module.SAMPLE_RATE * self.module.TRIM_FRAME_MS // 1000
        quiet = np.zeros(frame * 10, dtype=np.float32)
        loud = np.full(frame * 4, 0.05, dtype=np.float32)
        trimmed = self.module._trim_silence(
            np.concatenate([quiet, loud, quiet])
        )
        self.assertEqual(trimmed.size, loud.size)
        self.assertTrue(np.allclose(trimmed, loud))

    def test_auto_detect_retries_low_confidence_clip_in_other_language(self):
        import numpy as np

        calls = []

        class GuessModel:
            def transcribe(self, _audio, **options):
                language = options["language"]
                calls.append((language, options["initial_prompt"]))
                if language is None:
                    text = "kilo"
                    info = types.SimpleNamespace(
                        language="en", language_probability=0.4
                    )
                    lp = -0.9
                else:
                    text = "ek kilo wala"
                    info = types.SimpleNamespace(
                        language="hi", language_probability=0.9
                    )
                    lp = -0.1

                def segments():
                    yield types.SimpleNamespace(text=text, avg_logprob=lp)

                return segments(), info

        with (
            patch.object(
                self.module,
                "prepare_audio",
                return_value=np.zeros(1600, dtype=np.float32),
            ),
            patch.object(self.module, "_get_model", return_value=GuessModel()),
        ):
            text = self.module.transcribe_audio_local(b"audio")

        self.assertEqual(text, "ek kilo wala")
        self.assertEqual([language for language, _ in calls], [None, "hi"])
        # Auto-mode retries keep the Latin Hinglish prompt.
        self.assertEqual(calls[1][1], self.module.BASE_PROMPT)

    def test_auto_detect_keeps_confident_transcript_without_retry(self):
        import numpy as np

        calls = []

        class ConfidentModel:
            def transcribe(self, _audio, **options):
                calls.append(options["language"])
                info = types.SimpleNamespace(
                    language="en", language_probability=0.95
                )

                def segments():
                    yield types.SimpleNamespace(
                        text="besan ka atta dikhao", avg_logprob=-0.1
                    )

                return segments(), info

        with (
            patch.object(
                self.module,
                "prepare_audio",
                return_value=np.zeros(1600, dtype=np.float32),
            ),
            patch.object(
                self.module, "_get_model", return_value=ConfidentModel()
            ),
        ):
            text = self.module.transcribe_audio_local(b"audio")

        self.assertEqual(text, "besan ka atta dikhao")
        self.assertEqual(calls, [None])

    def test_transcribe_audio_local_serializes_model_calls(self):
        import numpy as np

        entered_first = threading.Event()
        release_first = threading.Event()
        guard = threading.Lock()
        state = {"active": 0, "max_active": 0, "calls": 0}

        class SlowModel:
            def transcribe(self, _audio, **_options):
                with guard:
                    state["active"] += 1
                    state["max_active"] = max(
                        state["max_active"], state["active"]
                    )
                    call_number = state["calls"]
                    state["calls"] += 1

                def segments():
                    try:
                        if call_number == 0:
                            entered_first.set()
                            release_first.wait(timeout=1.0)
                        yield types.SimpleNamespace(
                            text="next", avg_logprob=-0.1
                        )
                    finally:
                        with guard:
                            state["active"] -= 1

                return segments(), types.SimpleNamespace(language="en")

        results = []
        errors = []
        audio = np.zeros(1600, dtype=np.float32)

        def worker():
            try:
                results.append(
                    self.module.transcribe_audio_local(b"audio", "en")
                )
            except Exception as exc:  # pragma: no cover - surfaced below
                errors.append(exc)

        with (
            patch.object(self.module, "prepare_audio", return_value=audio),
            patch.object(self.module, "_get_model", return_value=SlowModel()),
        ):
            first = threading.Thread(target=worker)
            second = threading.Thread(target=worker)
            first.start()
            self.assertTrue(entered_first.wait(timeout=1.0))
            second.start()
            time.sleep(0.05)
            release_first.set()
            first.join(timeout=2.0)
            second.join(timeout=2.0)

        self.assertEqual(errors, [])
        self.assertEqual(results, ["next", "next"])
        self.assertEqual(state["calls"], 2)
        self.assertEqual(state["max_active"], 1)

    def test_decoding_options_preserve_accurate_defaults_and_allow_profiles(self):
        keys = (
            "FASTER_WHISPER_PROFILE",
            "FASTER_WHISPER_BEAM_SIZE",
            "FASTER_WHISPER_BEST_OF",
            "FASTER_WHISPER_MAX_PASSES",
        )
        with patch.dict(os.environ, {}, clear=False):
            for key in keys:
                os.environ.pop(key, None)
            self.assertEqual(self.module.active_profile(), "accurate")
            self.assertEqual(
                self.module.decoding_options(),
                {"beam_size": 5, "best_of": 5, "max_passes": 2},
            )

            with patch.dict(
                os.environ, {"FASTER_WHISPER_PROFILE": "fast"}
            ):
                self.assertEqual(
                    self.module.decoding_options(),
                    {"beam_size": 2, "best_of": 2, "max_passes": 2},
                )

            with patch.dict(
                os.environ, {"FASTER_WHISPER_PROFILE": "nonsense"}
            ):
                self.assertEqual(self.module.active_profile(), "accurate")

            with patch.dict(
                os.environ,
                {
                    "FASTER_WHISPER_PROFILE": "fast",
                    "FASTER_WHISPER_BEAM_SIZE": "3",
                    "FASTER_WHISPER_BEST_OF": "0",
                    "FASTER_WHISPER_MAX_PASSES": "3",
                },
            ):
                self.assertEqual(
                    self.module.decoding_options(),
                    {"beam_size": 3, "best_of": 1, "max_passes": 3},
                )

    def test_unsupported_language_detection_retries_one_alternate_by_default(self):
        import numpy as np

        calls = []

        class UnsupportedModel:
            def transcribe(self, _audio, **options):
                calls.append(options["language"])
                info = types.SimpleNamespace(
                    language="fr", language_probability=0.4
                )

                def segments():
                    yield types.SimpleNamespace(
                        text="ek kilo wala", avg_logprob=-0.2
                    )

                return segments(), info

        audio = np.zeros(1600, dtype=np.float32)
        with (
            patch.dict(
                os.environ,
                {"FASTER_WHISPER_MAX_PASSES": "2"},
                clear=False,
            ),
            patch.object(self.module, "prepare_audio", return_value=audio),
            patch.object(
                self.module, "_get_model", return_value=UnsupportedModel()
            ),
        ):
            text = self.module.transcribe_audio_local(b"audio")
        self.assertEqual(text, "ek kilo wala")
        self.assertEqual(calls, [None, "en"])

        calls.clear()
        with (
            patch.dict(
                os.environ,
                {"FASTER_WHISPER_MAX_PASSES": "3"},
                clear=False,
            ),
            patch.object(self.module, "prepare_audio", return_value=audio),
            patch.object(
                self.module, "_get_model", return_value=UnsupportedModel()
            ),
        ):
            self.module.transcribe_audio_local(b"audio")
        self.assertEqual(calls, [None, "en", "hi"])

    def test_warm_up_model_loads_model(self):
        model = object()
        with patch.object(
            self.module, "_get_model", return_value=model
        ) as getter:
            elapsed = self.module.warm_up_model()
        getter.assert_called_once_with()
        self.assertIsInstance(elapsed, float)
        self.assertGreaterEqual(elapsed, 0.0)

    def test_debug_log_includes_timing_and_profile(self):
        import numpy as np

        class FastModel:
            def transcribe(self, _audio, **_options):
                info = types.SimpleNamespace(
                    language="en", language_probability=0.95
                )

                def segments():
                    yield types.SimpleNamespace(
                        text="besan ka atta dikhao", avg_logprob=-0.1
                    )

                return segments(), info

        stderr = io.StringIO()
        with (
            patch.dict(
                os.environ,
                {
                    "FASTER_WHISPER_DEBUG": "1",
                    "FASTER_WHISPER_PROFILE": "fast",
                },
                clear=False,
            ),
            patch.object(
                self.module,
                "prepare_audio",
                return_value=np.zeros(1600, dtype=np.float32),
            ),
            patch.object(self.module, "_get_model", return_value=FastModel()),
            contextlib.redirect_stderr(stderr),
        ):
            text = self.module.transcribe_audio_local(b"audio")
        self.assertEqual(text, "besan ka atta dikhao")
        log = stderr.getvalue()
        for expected in (
            "profile=fast",
            "beam_size=2",
            "max_passes=2",
            "audio_ms=",
            "model_load_ms=",
            "total_ms=",
            "attempts=1",
            "pass=1",
        ):
            self.assertIn(expected, log)

    def test_preferred_backend_auto_selects_mps_on_apple_silicon(self):
        keys = ("FASTER_WHISPER_DEVICE", "FASTER_WHISPER_COMPUTE_TYPE")
        with patch.dict(os.environ, {}, clear=False):
            for key in keys:
                os.environ.pop(key, None)
            with (
                patch.object(
                    self.module.platform, "system", return_value="Darwin"
                ),
                patch.object(
                    self.module.platform, "machine", return_value="arm64"
                ),
            ):
                self.assertEqual(
                    self.module._preferred_backend(), ("mps", "float16")
                )
            with (
                patch.object(
                    self.module.platform, "system", return_value="Linux"
                ),
                patch.object(
                    self.module.platform, "machine", return_value="x86_64"
                ),
            ):
                self.assertEqual(
                    self.module._preferred_backend(), ("cpu", "int8")
                )
            with patch.dict(
                os.environ,
                {
                    "FASTER_WHISPER_DEVICE": "cpu",
                    "FASTER_WHISPER_COMPUTE_TYPE": "float32",
                },
            ):
                self.assertEqual(
                    self.module._preferred_backend(), ("cpu", "float32")
                )
            with patch.dict(
                os.environ,
                {"FASTER_WHISPER_DEVICE": "mps", "FASTER_WHISPER_COMPUTE_TYPE": "auto"},
            ):
                self.assertEqual(
                    self.module._preferred_backend(), ("mps", "float16")
                )

    def test_get_model_falls_back_to_cpu_when_mps_load_fails(self):
        calls = []

        class FakeWhisperModel:
            def __init__(self, name, **options):
                calls.append((name, options))
                if options["device"] == "mps":
                    raise RuntimeError("MPS unavailable")

        fake_module = types.ModuleType("faster_whisper")
        fake_module.WhisperModel = FakeWhisperModel
        self.module._get_model.cache_clear()
        try:
            with (
                patch.dict(sys.modules, {"faster_whisper": fake_module}),
                patch.dict(
                    os.environ,
                    {
                        "FASTER_WHISPER_MODEL": "test-model",
                        "FASTER_WHISPER_DEVICE": "mps",
                    },
                    clear=False,
                ),
                contextlib.redirect_stderr(io.StringIO()) as stderr,
            ):
                model = self.module._get_model()
            self.assertIsInstance(model, FakeWhisperModel)
            self.assertEqual(
                [(c[0], c[1]["device"], c[1]["compute_type"]) for c in calls],
                [
                    ("test-model", "mps", "float16"),
                    ("test-model", "cpu", "int8"),
                ],
            )
            self.assertIn("falling back to CPU int8", stderr.getvalue())
        finally:
            self.module._get_model.cache_clear()

if __name__ == "__main__":
    unittest.main()
