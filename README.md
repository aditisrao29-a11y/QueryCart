# QuickCart — Semantic Product Search & Voice Grocery Assistant

Natural-language grocery search that turns English, Hindi, and Hinglish requests into structured filters and ranked product results. QuickCart combines LLM query understanding, hybrid semantic/keyword retrieval, progressive filter relaxation, cached autocomplete, and a single-shot voice interface backed by local speech-to-text.

**Stack:** Python 3.12 · FastAPI · React 19 · TypeScript · Vite · PostgreSQL + pgvector + pg_trgm · BAAI/bge-m3 · Groq GPT-OSS-120B · faster-whisper

## Overview

A shopper can type or say a request — product, pack size, brand, category, and budget — and get ranked products with pack price, price per kilogram/litre, and a match percentage. The app ships as a FastAPI API serving a responsive React/Vite SPA, with local Whisper transcription and a deterministic voice-command router that runs in the browser.

## Highlights

- **Hybrid search over vector-only retrieval:** combines BGE-M3 cosine similarity with PostgreSQL `pg_trgm` lexical matching, exact-substring boosts, and 75/25 product/brand embedding weighting; includes trigram GIN and HNSW vector indexes via an idempotent migration.
- **Fewer dead ends:** strict filters run first, then relax in priority order (pack size/unit → price → brand → category) with `relaxations`/`relaxed` metadata and an inline UI notice explaining what changed.
- **Correct unit matching:** normalizes written/spoken units with `Decimal` against stored base units (`100 g → 0.1 kg`, `500 ml → 0.5 l`, packets → `pack`) before embedding and SQL.
- **Hinglish/catalogue bridging:** deterministic alias lexicon of **120 aliases → 25 catalogue terms** (for example `arhar dal → Toor Dal`, `gram flour → Besan`, `chini → Sugar`) applied before embedding/search while preserving the original user-facing filters.
- **Fast autocomplete:** `/api/suggest` ranks **137 cached catalogue suggestions** (products, stripped base names, brands, categories) with exact, prefix, word-prefix, substring, and fuzzy trigram matching; integrated as a debounced, keyboard-accessible combobox.
- **~9.7× faster local transcription:** auto-selected Apple Silicon MPS/float16 over CPU/int8 in a 5-clip synthetic Hinglish smoke benchmark (**2.51 s vs 24.36 s mean**, identical transcripts), while keeping the accurate beam-5 decoding profile as the default.
- **Single-shot voice flow:** immediate pre-roll capture, WebAudio voice activity detection, 6-second no-speech auto-off, local faster-whisper with Groq Whisper fallback, and a deterministic Hinglish/Hindi/English command router.
- **Validated:** **112 automated tests** (53 frontend Vitest + 59 backend `unittest`), production build and lint clean.

## Architecture

```mermaid
flowchart LR
    U[React SPA] -->|POST /api/search| API[FastAPI]
    U -->|GET /api/suggest| API
    U -->|POST /api/refine| API
    U -->|POST /api/transcribe| API
    API --> LLM[Groq LLM extract filters]
    LLM --> NORM[Unit + alias normalization]
    NORM --> EMB[BGE-M3 query embeddings]
    EMB --> SQL[Hybrid PostgreSQL query]
    SQL --> PG[(products + pgvector + pg_trgm)]
    API --> STT[Local faster-whisper]
    STT -. fallback .-> GROQ[Groq Whisper]
```

### Search pipeline

1. `/api/search` sends the raw query to `llm_service.extract_filters` for a structured `Filters` object (`semantic_query`, category, brand, price range, pack size, unit).
2. Units are normalized to the database's canonical units (`kg`, `l`, `pack`).
3. Known aliases are expanded on an internal copy for embedding/lexical search; the API still returns the original normalized filters.
4. BGE-M3 embeds the semantic query and optional brand.
5. `hybrid_search.search_products` scores rows using vector distance plus pg_trgm lexical similarity and an exact-substring boost. The strict query runs first; on zero rows, filter groups relax in order and stop as soon as results appear.
6. If even fully relaxed search returns nothing (or a strict `/api/refine` returns nothing), a structured JSON line is logged to `b2b_search.search`.

`/api/refine` applies a follow-up patch to the stored filters, normalizes it, and re-runs the local search path without an LLM call or automatic relaxation.

### Voice pipeline

```text
Mic click
  → MediaRecorder starts immediately (pre-roll) + WebAudio VAD
  → auto-stop after 6 s with no speech, or ~1.3 s silence after speech (15 s cap)
  → POST /api/transcribe (multipart audio; no language sent from browser)
  → local faster-whisper (auto device: MPS on Apple Silicon, CPU fallback)
     → Groq Whisper fallback if local fails
  → transcript placed in the search bar and run immediately
  → deterministic command router (search / refine / navigate / ask / confirm)
  → results and notices update on screen only
```

- **Prompts and retries:** auto-detect uses a Latin Hinglish prompt so clips stay romanized; low-confidence, empty, one-word, or unsupported-language detections retry in the other supported language. Devanagari output is used only when `language="hi"` is explicitly requested.
- **Audio handling:** dead-air trimming with lead/tail padding; backend converts audio to 16 kHz mono before decoding.
- **Voice commands:** navigation (`next`, `previous`, `third one`), refinements (`10 kg wala`, `ek kilo wala`, `do litre`, brand/category, `under 700`, `remove the price limit`, `cheaper ones` as a local sort), product questions, reset (`start over`), and pending confirmation prompts for future cart/order actions. Spoken number words and Hindi/Devanagari numerals are supported.
- **Constraints:** no separate submit button, no TTS, no wake phrase, no Heard/Understood panel, and no auto-restart after one utterance. Typing always goes directly to `/api/search` and never through the voice command router. Mic capture requires `localhost`/`127.0.0.1` or HTTPS.

### Frontend behavior

- Unified pill search bar with embedded microphone: one input + mic button, no separate search button.
- **Autocomplete:** after 2+ characters, a 160 ms debounced `/api/suggest` request drives an ARIA combobox/listbox; stale requests are cancelled with `AbortController`. `ArrowUp`/`ArrowDown` move through suggestions, `Enter` or click applies the suggestion and searches, and `Escape` closes the list without clearing the typed text.
- **Keyboard and results:** `/` or `Ctrl/Cmd+K` focuses and selects the search input. When a result card is focused, arrow keys and `Home`/`End` move between cards; the focused card scrolls into view and a live region announces it.
- **States and notices:** loading uses `aria-busy`, errors render as alerts, relaxation notices name the relaxed filter groups, and failed or zero-result refinements keep the previous results with an explanation instead of clearing the screen.
- **Responsive and accessible:** layout responds down to narrow phone widths, touch-friendly controls, `prefers-reduced-motion` support, and inline explanations when microphone capture is unavailable or the page is insecure.

## Measured Results

| Metric | Result | Notes |
| --- | --- | --- |
| Automated tests | **112 passing** (53 frontend, 59 backend) | Full `./scripts/test.sh` including build + lint |
| Catalogue | 100 products · 8 categories · 5 brands | All 100 products have embeddings |
| Autocomplete corpus | 137 suggestion labels | Cached in memory; refreshed via `/api/meta?refresh=true` |
| Alias coverage | 120 aliases → 25 catalogue terms | Applied before embedding + lexical search |
| Warm local transcription (accurate) | **2.51 s mean / 3.15 s p95** | Apple M5, MPS float16, 5 synthetic Hinglish clips, 1.23 s warm-cache model load |
| CPU baseline (accurate) | 24.36 s mean / 26.67 s p95 | Same clips/transcripts; default prefers MPS |
| Local `/api/transcribe` smoke | 2.62 s | Production server, one synthetic clip |
| Warm search smoke | 0.51–0.83 s | After first-request model load; external LLM latency varies |
| First cold search | 12.94 s | Includes embedding model initialization |

> STT latency/decode numbers above use synthetic macOS `say` clips as a hardware sanity check. Record real microphone clips and run `scripts/benchmark_stt.py` before changing default decoding profiles or enabling the opt-in `fast` profile.

## Tech Stack

| Area | Tools |
| --- | --- |
| Backend | Python 3.12, FastAPI, Pydantic, Psycopg |
| LLM / structured output | Groq `openai/gpt-oss-120b`, LangChain, Pydantic |
| Embeddings | `BAAI/bge-m3` via `sentence-transformers` |
| Database | PostgreSQL, pgvector, pg_trgm, GIN + HNSW indexes |
| Speech-to-text | `faster-whisper` `large-v3-turbo` (MPS/CPU auto), Groq `whisper-large-v3-turbo` fallback |
| Frontend | React 19, Vite, TypeScript, Vitest, oxlint |

## Getting Started

### Prerequisites

- Python 3.12 and Node.js + npm.
- A local PostgreSQL database with the QuickCart products/categories tables, pgvector embeddings, and `pg_trgm` support. The repository assumes an existing seeded database; it does not include a dataset dump.
- A Groq API key for LLM query understanding and fallback transcription.

### 1. Install Python dependencies

```bash
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

If you use `uv`, the equivalent is:

```bash
uv venv .venv
uv pip install --python .venv/bin/python -r requirements.txt
```

The run scripts set `PYTHONPATH=src` themselves, so no editable install is required.

### 2. Install frontend dependencies

```bash
npm --prefix frontend install
```

### 3. Configure environment

Copy the example file and fill in local values:

```bash
cp .env.example .env
```

`.env` is git-ignored. Required keys:

- `PGPASS` — local PostgreSQL password used by `services/configset.py`.
- `GROQ_API_KEY` — Groq API key for LLM filter extraction and fallback Whisper transcription.

### 4. Apply database migration

Adds `pg_trgm`, trigram GIN indexes, and vector HNSW indexes used by the search path. The script is idempotent:

```bash
./scripts/migrate.sh
```

### 5. Run

Development (FastAPI on port 8000 + Vite on port 5173 with `/api` proxy):

```bash
./scripts/dev.sh
# open http://localhost:5173
```

Production build served by FastAPI:

```bash
./scripts/build.sh
./scripts/start.sh          # also warms up the local Whisper model in a background thread
# open http://127.0.0.1:8000
```

`PORT` overrides the production port, `BACKEND_PORT` overrides the dev API port, and `FASTER_WHISPER_WARMUP=0` skips the startup warm-up.

## API Surface

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness check; does not load models |
| POST | `/api/search` | `{"query": "..."}` → filters, ranked results, relaxation metadata |
| POST | `/api/refine` | Apply a patch to stored filters and rerun local search without an LLM call |
| GET | `/api/suggest?q=...&limit=8` | Ranked product/brand/category autocomplete suggestions; minimum 2 characters, limit clamped 1–20 |
| GET | `/api/meta?refresh=false` | Cached brands and categories for voice commands/UI |
| POST | `/api/transcribe` | Multipart audio file (+ optional `language`) → transcript |

## Configuration

Backend overrides are optional; defaults are tuned for accuracy first.

| Variable | Default | Notes |
| --- | --- | --- |
| `PGPASS` | — | Required; local PostgreSQL password in `.env` |
| `GROQ_API_KEY` | — | Required; Groq API key in `.env` |
| `FASTER_WHISPER_MODEL` | `mobiuslabsgmbh/faster-whisper-large-v3-turbo` | Local faster-whisper model |
| `FASTER_WHISPER_DEVICE` | `auto` | Picks `mps` on Apple Silicon, else `cpu`; set `cpu` to opt out |
| `FASTER_WHISPER_COMPUTE_TYPE` | `auto` | `float16` for MPS, `int8` for CPU |
| `FASTER_WHISPER_PROFILE` | `accurate` | `accurate` = beam/best-of 5; `fast` = beam/best-of 2, opt-in until benchmarked on real mic clips |
| `FASTER_WHISPER_BEAM_SIZE` / `FASTER_WHISPER_BEST_OF` | `5` / `5` (accurate) | Per-value decoding overrides |
| `FASTER_WHISPER_MAX_PASSES` | `2` | Max decode passes for auto-language retry |
| `FASTER_WHISPER_WARMUP` | `1` in `scripts/start.sh` | Loads model in a daemon thread at startup (~1.5 GB RAM); off in the app by default |
| `FASTER_WHISPER_LOCAL_ONLY` | `1` | Avoids model-download network calls |
| `FASTER_WHISPER_DEBUG` | `0` | Per-pass timing, language/confidence, and transcript logs to stderr |
| `WHISPER_LANGUAGE_MIN_PROBABILITY` | `0.75` | Auto clips below this are retried in the other supported language |
| `WHISPER_LEAD_SILENCE_S` / `WHISPER_TAIL_SILENCE_S` | `0.4` / `0.2` | Padding added around trimmed audio |
| `WHISPER_TRIM_RMS` | `0.008` | RMS threshold used to trim dead-air frames |
| `PORT` / `BACKEND_PORT` | `8000` | Production / dev server ports |
| `VITE_API_TARGET` | `http://127.0.0.1:8000` | Vite `/api` proxy target in development |

## Testing & Benchmarks

```bash
./scripts/test.sh                    # build + lint + frontend Vitest + backend unittest
cd frontend && npm test              # Vitest only (53 tests)
PYTHONPATH=src .venv/bin/python -m unittest discover -s tests -v   # backend only (59 tests)
```

Coverage includes API search/refine/unit normalization/relaxation/alias expansion/suggest/transcribe, hybrid SQL placeholder alignment and relaxation order, suggestion ranking, unit conversion, zero-result logging, local Whisper prompt/retry/trim/serialization/backend fallback, single-shot microphone lifecycle and VAD, command parsing, and full SPA flows.

Benchmark local transcription on real clips (audio files + optional sibling `.txt` expected transcripts):

```bash
.venv/bin/python scripts/benchmark_stt.py path/to/clips --profiles accurate,fast
# add --json for machine-readable output; --language hi-IN to force a language
```

This reports model load time, mean/p50/p95 latency, per-clip transcript, and word error rate. Compare on your microphone before setting `FASTER_WHISPER_PROFILE=fast` or changing the default decoding profile.

## Project Structure

```text
src/b2b_search/
  __init__.py
  api_server.py                 FastAPI app, endpoints, SPA serving
  How_Semantic_Product_Search_Replaces_Keywords.m4a   sample audio for the notebook demo
  services/
    configset.py                PostgreSQL connection loader
    embedquery.py               BGE-M3 product/brand embeddings
    hybrid_search.py            Vector + pg_trgm ranking, filter relaxation
    llm_service.py              Groq structured filter extraction
    local_transcribe.py         Local faster-whisper STT (auto MPS/CPU, retries, timing)
    query_expand.py             Hinglish/catalogue alias lexicon
    query_normalize.py          Base-unit normalization with Decimal
    search_telemetry.py         Structured zero-result logs
    suggestions.py              Cached autocomplete corpus + ranking
    voice_assist.py             Groq Whisper fallback
frontend/                       React + Vite + TypeScript SPA
  src/
    App.tsx, api.ts, types.ts   app state, typed API client, shared types
    components/                 SearchBar, ProductCard, ResultsList, StatusNotice, FocusedProductPanel
    voice/                      command parser, response text, single-shot speech hook
    utils/products.ts           per-unit pricing, formatting, sorting
scripts/
  migrations/001_search_indexes.sql
  migrate.sh                    Idempotent SQL migration runner
  benchmark_stt.py              STT latency/WER benchmark
  build.sh / start.sh / dev.sh / test.sh
tests/
  test_api_server.py            API + STT unit tests
  test_search_services.py       Search/unit/alias/suggestion/telemetry tests
embed.ipynb                     Exploratory embedding experiments (not imported by the app)
structured_search.ipynb         Exploratory SQL/filter experiments (not imported by the app)
requirements.txt                Python dependencies
.env.example                    Environment variable template
```

The two notebooks at the repository root are research notes, not part of the running server or test path.

## Limits & Future Work

- Cart and ordering are not implemented: confirmation prompts are a scaffold and an accepted action reports that ordering is unavailable. Seller questions also report unavailable data.
- STT evidence so far uses synthetic clips; real microphone Hinglish/Hindi recordings are needed before changing defaults or enabling the `fast` profile.
- Each new free-text `/api/search` calls the LLM; add response/extraction caching and deterministic fast-path parsing for common queries to control cost and latency at larger catalogue sizes.
- Add embedding/query caching and a zero-result analytics dashboard from structured logs.
- Tune hybrid weights and thresholds with labelled relevance judgments; explore query rewriting and location-aware availability.
- Scale alias coverage through a reviewed database-backed lexicon and learn from real query/zero-result logs instead of hand-maintaining a Python dictionary.
