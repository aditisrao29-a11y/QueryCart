# QuickCart — Semantic Product Search & Voice Grocery Assistant

**Focus:** Full-stack AI engineering · **Stack:** Python, FastAPI, React, TypeScript, PostgreSQL + pgvector + pg_trgm, BAAI/bge-m3, Groq GPT-OSS-120B, faster-whisper

## Profile

Built a natural-language grocery search product that turns English, Hindi, and Hinglish requests into structured filters and ranked product results. The app combines an LLM query-understanding layer with hybrid semantic/keyword retrieval, progressive filter relaxation, autocomplete, and a single-shot voice interface backed by local speech-to-text.

The project ships as a FastAPI API serving a responsive React/Vite SPA, with the legacy Streamlit search pipeline left intact for backward compatibility.

## Impact Highlights

- **Hybrid search over vector-only retrieval:** combined BGE-M3 cosine similarity with PostgreSQL `pg_trgm` lexical matching, exact-substring boosts, and 75/25 product/brand embedding weighting; added trigram and HNSW indexes via an idempotent migration.
- **Fewer dead ends:** strict filters run first, then relax in priority order (pack size/unit → price → brand → category) with `relaxations`/`relaxed` metadata and an inline UI notice explaining what changed.
- **Correct unit matching:** normalized spoken/written units with `Decimal` against stored base units (`100 g → 0.1 kg`, `500 ml → 0.5 l`, packets → `pack`) before embedding and SQL.
- **Hinglish/catalogue bridging:** added a deterministic alias lexicon of **120 aliases → 25 catalogue terms** (e.g. `arhar dal → Toor Dal`, `gram flour → Besan`, `chini → Sugar`) before embedding/search while preserving the original user-facing filters.
- **Faster autocomplete:** `/api/suggest` ranks **137 cached catalogue suggestions** (products, stripped base names, brands, categories) with exact, prefix, word-prefix, substring, and fuzzy trigram matching; integrated as a debounced, keyboard-accessible combobox in the search bar.
- **~9.7× faster local transcription:** auto-selected Apple Silicon MPS/float16 over CPU/int8 in a 5-clip Hinglish smoke benchmark (**2.51 s vs 24.36 s mean**, identical transcripts), while keeping the accurate beam-5 decoding profile as the default.
- **Production-ready voice flow:** single-shot mic capture with immediate pre-roll, voice activity detection, 6-second no-speech auto-off, local faster-whisper with Groq Whisper fallback, and a deterministic Hinglish/Hindi/English command router.
- **Validated:** **112 automated tests** (53 frontend Vitest + 59 backend `unittest`), production build and lint clean.

## Architecture

```mermaid
flowchart LR
    U[React SPA] -->|POST /api/search| API[FastAPI]
    U -->|GET /api/suggest| API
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

The original `src/b2b_search/services/sqlsearch.py` path is untouched and still available to the legacy app.

### Voice pipeline

```text
Mic click
  → MediaRecorder starts immediately (pre-roll) + WebAudio VAD
  → auto-stop after 6 s with no speech, or ~1.3 s silence after speech (15 s cap)
  → POST /api/transcribe
  → local faster-whisper (auto device: MPS on Apple Silicon, CPU fallback)
     → Groq Whisper fallback if local fails
  → transcript placed in the search bar and run immediately
  → deterministic command router (search / refine / navigate / ask / confirm)
  → results and notices update on screen only
```

- **Prompts and retries:** auto-detect uses a Latin Hinglish prompt so clips stay romanized; low-confidence, empty, one-word, or unsupported-language detections retry in the other supported language. Devanagari output is used only when `language="hi"` is explicitly requested.
- **Audio handling:** dead-air trimming with lead/tail padding; base64-free JSON upload from the browser.
- **Voice commands:** navigation (`next`, `previous`, `third one`), refinements (`10 kg wala`, `ek kilo wala`, `do litre`, brand/category, `under 700`, `remove the price limit`, `cheaper ones` as a local sort), product questions, reset (`start over`), and pending confirmation prompts for future cart/order actions. Spoken number words and Hindi/Devanagari numerals are supported.
- **Constraints:** no separate submit button, no TTS, no wake phrase, no Heard/Understood panel, and no auto-restart after one utterance. Typing always goes directly to `/api/search` and never through the voice command router. Mic capture requires `localhost`/`127.0.0.1` or HTTPS.

### Frontend

- Unified pill search bar with embedded microphone, autocomplete listbox, loading/error/empty/relaxation notices, focused result panel, and price-per-unit/pack details.
- Keyboard support: `/` or `Ctrl/Cmd+K` focuses search, `Escape` closes suggestions or clears the query, arrow keys navigate suggestions/results, `Home`/`End` jump between cards.
- Responsive layout down to narrow phone widths, reduced-motion support, and accessible status/live regions.
- Detailed UI and voice notes live in [`frontend/README.md`](frontend/README.md).

## Measured Results

| Metric | Result | Notes |
| --- | --- | --- |
| Automated tests | **112 passing** (53 frontend, 59 backend) | Full `./scripts/test.sh` including build + lint |
| Catalogue | 100 products · 8 categories · 5 brands | All 100 products have embeddings |
| Autocomplete corpus | 137 suggestion labels | Cached in memory; refreshed via `/api/meta?refresh=true` |
| Alias coverage | 120 aliases → 25 catalogue terms | Applied before embedding + lexical search |
| Warm local transcription (accurate) | **2.51 s mean / 3.15 s p95** | Apple M5, MPS float16, 5 synthetic Hinglish clips, 1.23 s warm-cache model load |
| CPU baseline (accurate) | 24.36 s mean / 26.67 s p95 | Same clips/transcripts; default now prefers MPS |
| Local `/api/transcribe` smoke | 2.62 s | Production server, one synthetic clip |
| Warm search smoke | 0.51–0.83 s | After first-request model load; external LLM latency varies |
| First cold search | 12.94 s | Includes embedding model initialization |

> STT latency/decode numbers above use synthetic macOS `say` clips for a quick hardware sanity check. Use `scripts/benchmark_stt.py` with real microphone recordings before changing default decoding profiles.

## Tech Stack

| Area | Tools |
| --- | --- |
| Backend | Python 3.12, FastAPI, Pydantic, Psycopg |
| LLM / structured output | Groq `openai/gpt-oss-120b`, LangChain, Pydantic |
| Embeddings | `BAAI/bge-m3` via `sentence-transformers` |
| Database | PostgreSQL, pgvector 1.0.0, pg_trgm, GIN + HNSW indexes |
| Speech-to-text | `faster-whisper` `large-v3-turbo` (MPS/CPU auto), Groq `whisper-large-v3-turbo` fallback |
| Frontend | React 19, Vite, TypeScript, Vitest, oxlint |

## Quick Start

### Prerequisites

- Python virtual environment at `.venv` with `requirements.txt` installed.
- `.env` at the project root containing `PGPASS` and `GROQ_API_KEY`.
- PostgreSQL database with existing products/categories and pgvector embeddings.
- Node.js + npm with frontend dependencies installed once:

```bash
npm --prefix frontend install
```

### Apply database migration

Adds `pg_trgm`, trigram GIN indexes, and vector HNSW indexes used by the hybrid search path. The script is idempotent:

```bash
./scripts/migrate.sh
```

### Run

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

`PORT` overrides the production port; `BACKEND_PORT` overrides the dev API port; `FASTER_WHISPER_WARMUP=0` skips the startup warm-up.

## API Surface

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Liveness check |
| POST | `/api/search` | `{"query": "..."}` → filters, ranked results, relaxation metadata |
| POST | `/api/refine` | Apply a patch to stored filters and rerun local search without an LLM call |
| GET | `/api/suggest?q=...&limit=8` | Ranked product/brand/category autocomplete suggestions |
| GET | `/api/meta?refresh=false` | Cached brands and categories for voice commands/UI |
| POST | `/api/transcribe` | Multipart audio file (+ optional `language` locale) → transcript |

## Configuration

Backend overrides are optional; defaults are tuned for accuracy first.

| Variable | Default | Notes |
| --- | --- | --- |
| `FASTER_WHISPER_MODEL` | `mobiuslabsgmbh/faster-whisper-large-v3-turbo` | Already cached locally |
| `FASTER_WHISPER_DEVICE` | `auto` | Picks `mps` on Apple Silicon, else `cpu`; set `cpu` to opt out |
| `FASTER_WHISPER_COMPUTE_TYPE` | `auto` | `float16` for MPS, `int8` for CPU |
| `FASTER_WHISPER_PROFILE` | `accurate` | `fast` uses lower beam/best-of; opt-in until benchmarked on real mic clips |
| `FASTER_WHISPER_BEAM_SIZE` / `BEST_OF` | `5` / `5` | Per-value overrides; accurate profile defaults preserved |
| `FASTER_WHISPER_MAX_PASSES` | `2` | Max decode passes for auto-language retry |
| `FASTER_WHISPER_WARMUP` | `1` in `scripts/start.sh` | Loads model in a daemon thread at startup (~1.5 GB RAM) |
| `FASTER_WHISPER_LOCAL_ONLY` | `1` | Avoids model-download network calls |
| `FASTER_WHISPER_DEBUG` | `0` | Per-pass timing, language/confidence, and transcript logs to stderr |
| `WHISPER_LANGUAGE_MIN_PROBABILITY` | `0.75` | Auto clips below this are retried in the other language |
| `WHISPER_LEAD_SILENCE_S` / `TAIL_SILENCE_S` | `0.4` / `0.2` | Padding added around trimmed audio |
| `PORT` / `BACKEND_PORT` | `8000` | Production / dev server ports |

## Testing & Benchmarks

```bash
./scripts/test.sh                    # build + lint + frontend Vitest + backend unittest
cd frontend && npm test              # Vitest only
.venv/bin/python -m unittest discover -s tests -v   # backend tests only
```

Coverage includes API search/refine/unit normalization/relaxation/alias expansion/suggest/transcribe, hybrid SQL placeholder alignment and relaxation order, suggestion ranking, unit conversion, zero-result logging, local Whisper prompt/retry/trim/serialization/backend fallback, single-shot microphone lifecycle and VAD, command parsing, and full SPA flows.

Benchmark local transcription on real clips (audio files + optional sibling `.txt` expected transcripts):

```bash
.venv/bin/python scripts/benchmark_stt.py path/to/clips --profiles accurate,fast
# add --json for machine-readable output; --language hi-IN to force a language
```

This reports model load time, mean/p50/p95 latency, per-clip transcript, and word error rate. Compare on your microphone before setting `FASTER_WHISPER_PROFILE=fast` or changing the default decoding profile.

## Project Layout

```text
src/b2b_search/
  api_server.py                 FastAPI app + SPA serving
  services/
    hybrid_search.py            Vector + pg_trgm ranking, filter relaxation
    query_normalize.py          Base-unit normalization with Decimal
    query_expand.py             Hinglish/catalogue alias lexicon
    search_telemetry.py         Structured zero-result logs
    suggestions.py              Cached autocomplete corpus + ranking
    local_transcribe.py         Local faster-whisper STT (auto MPS/CPU, retries, timing)
    llm_service.py              LLM structured filter extraction
    embedquery.py               BGE-M3 product/brand embeddings
    sqlsearch.py                Legacy search path (preserved)
frontend/                       React + Vite + TypeScript SPA
scripts/
  migrations/001_search_indexes.sql
  migrate.sh                    Idempotent SQL migration runner
  benchmark_stt.py              STT latency/WER benchmark
  build.sh / start.sh / dev.sh / test.sh
tests/
  test_api_server.py            API + STT unit tests
  test_search_services.py       Search/unit/alias/suggestion/telemetry tests
```

## Future Work

- Add real microphone Hinglish/Hindi evaluation clips and evaluate `fast` profile / smaller models before changing defaults.
- Add embedding/LLM response caching for repeated queries and a zero-result analytics dashboard from structured logs.
- Tune hybrid weights and add similarity thresholds using labelled relevance judgments; explore query rewriting and location-aware availability.
- Implement cart/checkout actions behind the existing voice confirmation prompts.
