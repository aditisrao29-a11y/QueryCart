#!/usr/bin/env python3
"""Benchmark local faster-whisper profiles on a folder of audio clips.

Each audio file (wav/webm/ogg/mp3/m4a/aiff/flac) can have a sibling ``.txt``
file with the expected transcript. For real benchmark data, record clips with
the same microphone/browser used by the app and save them under one folder.

Example:
    .venv/bin/python scripts/benchmark_stt.py data/stt-clips --profiles accurate,fast

The defaults in ``local_transcribe`` stay on the ``accurate`` profile; compare
latency and word error rate before opting into ``FASTER_WHISPER_PROFILE=fast``.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from b2b_search.services.local_transcribe import (  # noqa: E402
    transcribe_audio_local,
    warm_up_model,
)

AUDIO_SUFFIXES = {
    ".wav",
    ".webm",
    ".ogg",
    ".mp3",
    ".m4a",
    ".mp4",
    ".aiff",
    ".aif",
    ".flac",
}
_PUNCT_RE = re.compile(r"[^\w\s]", flags=re.UNICODE)


def normalise_text(text: str) -> str:
    cleaned = _PUNCT_RE.sub(" ", text.casefold())
    return " ".join(cleaned.split())


def word_error_rate(reference: str, hypothesis: str) -> float | None:
    ref = normalise_text(reference).split()
    hyp = normalise_text(hypothesis).split()
    if not ref:
        return None
    previous = list(range(len(hyp) + 1))
    for i, ref_word in enumerate(ref, start=1):
        current = [i]
        for j, hyp_word in enumerate(hyp, start=1):
            cost = 0 if ref_word == hyp_word else 1
            current.append(
                min(
                    previous[j] + 1,
                    current[j - 1] + 1,
                    previous[j - 1] + cost,
                )
            )
        previous = current
    return previous[-1] / len(ref)


def percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    index = round((len(ordered) - 1) * fraction)
    return ordered[max(0, min(index, len(ordered) - 1))]


def load_clips(folder: Path) -> list[tuple[Path, str | None]]:
    clips: list[tuple[Path, str | None]] = []
    for path in sorted(folder.iterdir()):
        if not path.is_file() or path.suffix.lower() not in AUDIO_SUFFIXES:
            continue
        reference_path = path.with_suffix(".txt")
        reference = (
            reference_path.read_text(encoding="utf-8").strip()
            if reference_path.is_file()
            else None
        )
        clips.append((path, reference))
    return clips


def run_profile(
    profile: str,
    clips: list[tuple[Path, str | None]],
    language: str | None,
) -> dict:
    os.environ["FASTER_WHISPER_PROFILE"] = profile
    os.environ.setdefault("FASTER_WHISPER_DEBUG", "0")

    durations_ms: list[float] = []
    wers: list[float] = []
    items: list[dict] = []
    for path, reference in clips:
        started = time.perf_counter()
        transcript = transcribe_audio_local(
            path.read_bytes(), language=language
        )
        elapsed_ms = (time.perf_counter() - started) * 1000.0
        wer = word_error_rate(reference, transcript) if reference else None
        durations_ms.append(elapsed_ms)
        if wer is not None:
            wers.append(wer)
        items.append(
            {
                "clip": path.name,
                "ms": round(elapsed_ms, 1),
                "reference": reference,
                "transcript": transcript,
                "wer": round(wer, 4) if wer is not None else None,
            }
        )
    return {
        "profile": profile,
        "count": len(clips),
        "mean_ms": round(statistics.mean(durations_ms), 1)
        if durations_ms
        else 0.0,
        "p50_ms": round(percentile(durations_ms, 0.5), 1),
        "p95_ms": round(percentile(durations_ms, 0.95), 1),
        "mean_wer": round(statistics.mean(wers), 4) if wers else None,
        "items": items,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "clips_dir",
        type=Path,
        help="Directory with audio clips and optional sibling .txt transcripts",
    )
    parser.add_argument(
        "--profiles",
        default="accurate,fast",
        help="Comma-separated profiles to compare (default: accurate,fast)",
    )
    parser.add_argument(
        "--language",
        default=None,
        help="Optional locale/code (e.g. hi-IN). Omit for auto-detect.",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print machine-readable JSON instead of a table",
    )
    args = parser.parse_args(argv)

    clips = load_clips(args.clips_dir)
    if not clips:
        parser.error(f"No audio clips found in {args.clips_dir}")
    profiles = [p.strip().lower() for p in args.profiles.split(",") if p.strip()]
    if not profiles:
        parser.error("At least one profile is required")

    warmup_ms = warm_up_model()
    results = [
        run_profile(profile, clips, args.language) for profile in profiles
    ]

    if args.json:
        print(
            json.dumps(
                {
                    "clips": len(clips),
                    "model_load_ms": round(warmup_ms, 1),
                    "profiles": results,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0

    print(
        f"Loaded local model in {warmup_ms:.0f} ms; "
        f"benchmarking {len(clips)} warm clip(s)."
    )
    for result in results:
        print(
            f"\n[{result['profile']}] mean={result['mean_ms']:.0f} ms "
            f"p50={result['p50_ms']:.0f} ms p95={result['p95_ms']:.0f} ms"
            + (
                f" WER={result['mean_wer'] * 100:.1f}%"
                if result["mean_wer"] is not None
                else ""
            )
        )
        for item in result["items"]:
            wer = (
                f" wer={item['wer'] * 100:.1f}%"
                if item["wer"] is not None
                else ""
            )
            print(
                f"  {item['clip']}: {item['ms']:.0f} ms{wer}"
                f"\n    got: {item['transcript']!r}"
                + (
                    f"\n    ref: {item['reference']!r}"
                    if item["reference"] is not None
                    else ""
                )
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
