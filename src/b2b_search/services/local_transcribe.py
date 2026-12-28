"""Local speech-to-text backed by faster-whisper.

Loaded lazily so the API server can start without allocating the Whisper
model. The default model matches the copy already cached locally
(``mobiuslabsgmbh/faster-whisper-large-v3-turbo``); override it with
``FASTER_WHISPER_MODEL`` (for example ``small``) if needed.
"""

from __future__ import annotations

import io
import os
import platform
import sys
import threading
import time
from functools import lru_cache
from typing import Iterable, Optional

import numpy as np

DEFAULT_MODEL = "mobiuslabsgmbh/faster-whisper-large-v3-turbo"
SAMPLE_RATE = 16000

# Whisper often drops or garbles the first word when a clip starts right on
# the speech. A little silence in front gives the model a clean run-up.
LEAD_SILENCE_S = float(os.getenv("WHISPER_LEAD_SILENCE_S", "0.4"))
TAIL_SILENCE_S = float(os.getenv("WHISPER_TAIL_SILENCE_S", "0.2"))

# The browser records from the moment the mic is clicked so the first word is
# never clipped. Trim long leading/trailing silence before sending it to the
# model, keeping a short pre-roll via LEAD_SILENCE_S / TAIL_SILENCE_S.
TRIM_RMS = float(os.getenv("WHISPER_TRIM_RMS", "0.008"))
TRIM_FRAME_MS = 20

# Short Hinglish/Hindi clips frequently get a low-confidence or wrong language
# guess. When auto-detection is uncertain, retry in the other supported
# language and keep the higher-scoring transcript.
AUTO_LANGUAGE_MIN_PROBABILITY = float(
    os.getenv("WHISPER_LANGUAGE_MIN_PROBABILITY", "0.75")
)
FALLBACK_LANGUAGES = ("en", "hi")

# Latin-only Hinglish examples on purpose: the command router and catalogue
# search both work with romanized Hinglish, and a Devanagari prompt biases
# Whisper to return Devanagari even for Hinglish speech. Keep it compact:
# Whisper's prompt window is small.
BASE_PROMPT = (
    "QuickCart grocery voice commands in Hinglish, written in Latin letters. "
    "besan ka atta dikhao, ek kilo wala, do kilo atta, das kilo wala, "
    "toor dal under 900, sasta wala dikhao, agla, pichla, kitne ka hai, "
    "start over, remove price limit, price per kg, add to cart, place order."
)
# Only used when a client explicitly asks for Hindi (language="hi").
HINDI_PROMPT = (
    "QuickCart किराना वॉइस कमांड. "
    "बेसन का आटा दिखाओ, एक किलो वाला, दो किलो आटा, दस किलो वाला, "
    "सस्ता वाला दिखाओ, अगला, पिछला, कीमत बताओ, शुरू से, प्राइस लिमिट हटाओ, "
    "कार्ट में डालो, ऑर्डर करो."
)

# Whisper decoding fallback temperatures, matching OpenAI Whisper defaults.
TEMPERATURES = (0.0, 0.2, 0.4, 0.6, 0.8, 1.0)

# Profile defaults. ``accurate`` preserves the beam search that gave the best
# Hinglish accuracy; ``fast`` is opt-in until benchmarked on real recordings.
PROFILE_DEFAULTS = {
    "accurate": {"beam_size": 5, "best_of": 5},
    "fast": {"beam_size": 2, "best_of": 2},
}
DEFAULT_PROFILE = "accurate"
DEFAULT_MAX_PASSES = 2

_TRANSCRIBE_LOCK = threading.Lock()


def normalise_language(language: Optional[str]) -> Optional[str]:
    """Map browser locale tags such as ``en-IN`` / ``hi-IN`` to Whisper codes."""
    if not language:
        return None
    code = language.strip().lower().replace("_", "-")
    if code.startswith("hi"):
        return "hi"
    if code.startswith("en"):
        return "en"
    return None


def build_prompt(
    terms: Optional[Iterable[str]] = None,
    language: Optional[str] = None,
) -> str:
    """Build the domain prompt, optionally adding catalogue words.

    ``language="hi"`` switches to a Devanagari prompt. Auto-detect and English
    keep the Latin Hinglish prompt so short Hinglish clips come back
    romanized, which is what the command router and catalogue search expect.
    """
    base = HINDI_PROMPT if normalise_language(language) == "hi" else BASE_PROMPT
    extra = ", ".join(t for t in (terms or []) if t)
    return f"{base} {extra}".strip() if extra else base


def _env_flag(name: str, default: bool) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() not in {"0", "false", "no", "off"}


def _env_int(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw)
    except ValueError:
        return default
    return max(minimum, value)


def active_profile() -> str:
    """Return ``accurate`` or ``fast`` (unknown values fall back safely)."""
    raw = os.getenv("FASTER_WHISPER_PROFILE", DEFAULT_PROFILE)
    profile = raw.strip().lower()
    return profile if profile in PROFILE_DEFAULTS else DEFAULT_PROFILE


def decoding_options() -> dict[str, int]:
    """Resolve beam/retry settings from the profile plus env overrides."""
    profile = active_profile()
    defaults = PROFILE_DEFAULTS[profile]
    return {
        "beam_size": _env_int(
            "FASTER_WHISPER_BEAM_SIZE", defaults["beam_size"], minimum=1
        ),
        "best_of": _env_int(
            "FASTER_WHISPER_BEST_OF", defaults["best_of"], minimum=1
        ),
        "max_passes": _env_int(
            "FASTER_WHISPER_MAX_PASSES", DEFAULT_MAX_PASSES, minimum=1
        ),
    }


def _preferred_backend() -> tuple[str, str]:
    """Resolve device/compute type.

    ``auto`` (the default) picks Metal/MPS on Apple Silicon for ~10x faster
    warm transcription than CPU int8, and CPU int8 everywhere else. Set
    ``FASTER_WHISPER_DEVICE=cpu`` to opt out explicitly.
    """
    device = (os.getenv("FASTER_WHISPER_DEVICE") or "auto").strip().lower()
    compute_type = (
        os.getenv("FASTER_WHISPER_COMPUTE_TYPE") or "auto"
    ).strip().lower()
    if device == "auto":
        apple_silicon = (
            platform.system() == "Darwin" and platform.machine() == "arm64"
        )
        device = "mps" if apple_silicon else "cpu"
    if not compute_type or compute_type == "auto":
        compute_type = "float16" if device == "mps" else "int8"
    return device, compute_type


@lru_cache(maxsize=1)
def _get_model():
    from faster_whisper import WhisperModel

    model_name = os.getenv("FASTER_WHISPER_MODEL", DEFAULT_MODEL)
    device, compute_type = _preferred_backend()
    local_only = _env_flag("FASTER_WHISPER_LOCAL_ONLY", True)
    try:
        return WhisperModel(
            model_name,
            device=device,
            compute_type=compute_type,
            local_files_only=local_only,
        )
    except Exception as exc:  # noqa: BLE001 - fall back instead of failing STT
        if device != "mps":
            raise
        print(
            f"[whisper] MPS load failed ({exc}); falling back to CPU int8",
            file=sys.stderr,
            flush=True,
        )
        fallback_compute = os.getenv("FASTER_WHISPER_COMPUTE_TYPE", "").strip().lower()
        if not fallback_compute or fallback_compute == "auto":
            fallback_compute = "int8"
        return WhisperModel(
            model_name,
            device="cpu",
            compute_type=fallback_compute,
            local_files_only=local_only,
        )


def _trim_silence(audio: np.ndarray) -> np.ndarray:
    """Remove leading/trailing low-energy frames while keeping speech intact."""
    if audio.size == 0:
        return audio
    frame_samples = max(1, int(SAMPLE_RATE * TRIM_FRAME_MS / 1000))
    usable = (audio.size // frame_samples) * frame_samples
    if usable == 0:
        return audio

    frames = audio[:usable].reshape(-1, frame_samples).astype(np.float32)
    rms = np.sqrt(np.mean(np.square(frames), axis=1))
    loud = np.flatnonzero(rms >= TRIM_RMS)
    if loud.size == 0:
        return audio
    start = int(loud[0]) * frame_samples
    end = min(audio.size, (int(loud[-1]) + 1) * frame_samples)
    return audio[start:end]


def prepare_audio(audio_bytes: bytes) -> np.ndarray:
    """Decode to 16 kHz mono float32, trim dead air, and pad both ends."""
    from faster_whisper.audio import decode_audio

    audio = decode_audio(io.BytesIO(audio_bytes), sampling_rate=SAMPLE_RATE)
    speech = _trim_silence(audio.astype(np.float32, copy=False))
    lead = np.zeros(int(LEAD_SILENCE_S * SAMPLE_RATE), dtype=np.float32)
    tail = np.zeros(int(TAIL_SILENCE_S * SAMPLE_RATE), dtype=np.float32)
    return np.concatenate([lead, speech, tail])


def _run_pass(
    model,
    audio: np.ndarray,
    language: Optional[str],
    prompt: str,
    *,
    beam_size: int = 5,
    best_of: int = 5,
):
    segments, info = model.transcribe(
        audio,
        language=language,
        task="transcribe",
        beam_size=beam_size,
        best_of=best_of,
        temperature=list(TEMPERATURES),
        condition_on_previous_text=False,
        initial_prompt=prompt,
        vad_filter=False,
    )
    parts: list[str] = []
    logprobs: list[float] = []
    for segment in segments:
        text = (getattr(segment, "text", "") or "").strip()
        if not text:
            continue
        parts.append(text)
        avg_logprob = getattr(segment, "avg_logprob", None)
        if isinstance(avg_logprob, (int, float)):
            logprobs.append(float(avg_logprob))
    transcript = " ".join(parts).strip()
    avg_logprob = sum(logprobs) / len(logprobs) if logprobs else None
    return transcript, info, avg_logprob


def _candidate_score(
    text: str,
    info,
    avg_logprob: Optional[float],
) -> float:
    if not text:
        return float("-inf")
    logprob = avg_logprob
    if logprob is None:
        fallback = getattr(info, "avg_logprob", None)
        logprob = float(fallback) if isinstance(fallback, (int, float)) else -1.0
    # Slightly reward recovering more words when confidence is otherwise close.
    return logprob + min(len(text), 80) * 0.002


def _needs_language_retry(text: str, info) -> bool:
    if not text:
        return True
    detected = getattr(info, "language", None)
    if detected not in FALLBACK_LANGUAGES:
        return True
    if len(text.split()) <= 1:
        return True
    probability = getattr(info, "language_probability", None)
    if not isinstance(probability, (int, float)):
        return True
    return float(probability) < AUTO_LANGUAGE_MIN_PROBABILITY


def _retry_languages(detected) -> tuple[str, ...]:
    if detected in FALLBACK_LANGUAGES:
        return tuple(lang for lang in FALLBACK_LANGUAGES if lang != detected)
    # Unknown/unsupported language guesses retry with English first because
    # the Latin Hinglish prompt lives in that decoding space. Calling code
    # caps this list by ``max_passes``.
    return FALLBACK_LANGUAGES


def _debug_log(
    *,
    requested: Optional[str],
    chosen_language: Optional[str],
    info,
    text: str,
    attempts: int,
    options: Optional[dict[str, int]] = None,
    timing: Optional[dict[str, float]] = None,
    passes: Optional[list[dict]] = None,
) -> None:
    if not _env_flag("FASTER_WHISPER_DEBUG", False):
        return
    probability = getattr(info, "language_probability", None)
    fields = [
        "[whisper]",
        f"requested={requested or 'auto'}",
        f"detected={getattr(info, 'language', None)}",
        f"chosen={chosen_language}",
        f"p={probability if probability is not None else 'n/a'}",
        f"attempts={attempts}",
        f"profile={active_profile()}",
    ]
    if options:
        fields.extend(
            [
                f"beam_size={options['beam_size']}",
                f"best_of={options['best_of']}",
                f"max_passes={options['max_passes']}",
            ]
        )
    if timing:
        fields.extend(
            [
                f"audio_ms={timing.get('audio_ms', 0):.0f}",
                f"model_load_ms={timing.get('model_load_ms', 0):.0f}",
                f"total_ms={timing.get('total_ms', 0):.0f}",
            ]
        )
    fields.append(f"text={text!r}")
    print(" ".join(fields), file=sys.stderr, flush=True)
    for index, item in enumerate(passes or (), start=1):
        print(
            "[whisper]"
            f" pass={index}"
            f" language={item.get('language') or 'auto'}"
            f" ms={item.get('ms', 0):.0f}"
            f" p={item.get('probability', 'n/a')}"
            f" text={item.get('text', '')!r}",
            file=sys.stderr,
            flush=True,
        )


def warm_up_model() -> float:
    """Load the model once in the background; returns elapsed milliseconds."""
    started = time.perf_counter()
    with _TRANSCRIBE_LOCK:
        _get_model()
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    if _env_flag("FASTER_WHISPER_DEBUG", False):
        print(
            f"[whisper] warmup_ms={elapsed_ms:.0f}",
            file=sys.stderr,
            flush=True,
        )
    return elapsed_ms


def transcribe_audio_local(
    audio_bytes: bytes,
    language: Optional[str] = None,
    terms: Optional[Iterable[str]] = None,
) -> str:
    """Transcribe an audio blob (webm/ogg/wav/mp4) into plain text.

    ``language`` is a locale tag such as ``hi-IN`` or ``en-IN``. When given,
    Whisper uses exactly that language. When omitted, it auto-detects and
    retries in the other supported language if confidence is low, which is
    much more reliable on short Hinglish clips. ``terms`` are catalogue words
    (brands, products) added to the prompt.

    Decoding defaults stay at the accurate profile (beam 5); set
    ``FASTER_WHISPER_PROFILE=fast`` or the individual env overrides to trade
    some decoding search for lower latency after benchmarking.
    """
    if not audio_bytes:
        return ""

    started = time.perf_counter()
    audio = prepare_audio(audio_bytes)
    audio_ms = (time.perf_counter() - started) * 1000.0
    requested_language = normalise_language(language)
    options = decoding_options()
    passes: list[dict] = []

    with _TRANSCRIBE_LOCK:
        load_started = time.perf_counter()
        model = _get_model()
        model_load_ms = (time.perf_counter() - load_started) * 1000.0

        def run_pass(
            pass_language: Optional[str], prompt: str
        ) -> tuple[str, object, Optional[float]]:
            pass_started = time.perf_counter()
            text, info, avg_logprob = _run_pass(
                model,
                audio,
                pass_language,
                prompt,
                beam_size=options["beam_size"],
                best_of=options["best_of"],
            )
            elapsed_ms = (time.perf_counter() - pass_started) * 1000.0
            probability = getattr(info, "language_probability", None)
            passes.append(
                {
                    "language": pass_language,
                    "ms": elapsed_ms,
                    "probability": (
                        round(float(probability), 3)
                        if isinstance(probability, (int, float))
                        else "n/a"
                    ),
                    "text": text,
                }
            )
            return text, info, avg_logprob

        def timing(total_started: float) -> dict[str, float]:
            return {
                "audio_ms": audio_ms,
                "model_load_ms": model_load_ms,
                "total_ms": (time.perf_counter() - total_started) * 1000.0,
            }

        if requested_language is not None:
            text, info, _avg_logprob = run_pass(
                requested_language,
                build_prompt(terms, requested_language),
            )
            _debug_log(
                requested=language,
                chosen_language=requested_language,
                info=info,
                text=text,
                attempts=1,
                options=options,
                timing=timing(started),
                passes=passes,
            )
            return text

        auto_text, auto_info, auto_lp = run_pass(None, build_prompt(terms))
        candidates = [
            (auto_text, auto_info, auto_lp, getattr(auto_info, "language", None))
        ]
        attempts = 1

        if (
            attempts < options["max_passes"]
            and _needs_language_retry(auto_text, auto_info)
        ):
            detected = getattr(auto_info, "language", None)
            for retry_language in _retry_languages(detected):
                if attempts >= options["max_passes"]:
                    break
                text, info, lp = run_pass(
                    retry_language,
                    # Keep the Latin prompt in auto mode so retries stay
                    # romanized Hinglish instead of flipping to Devanagari.
                    build_prompt(terms),
                )
                attempts += 1
                candidates.append((text, info, lp, retry_language))

        chosen = max(
            candidates,
            key=lambda item: _candidate_score(item[0], item[1], item[2]),
        )
        chosen_text, chosen_info, _lp, chosen_language = chosen
        _debug_log(
            requested=language,
            chosen_language=chosen_language,
            info=chosen_info,
            text=chosen_text,
            attempts=attempts,
            options=options,
            timing=timing(started),
            passes=passes,
        )
        return chosen_text
