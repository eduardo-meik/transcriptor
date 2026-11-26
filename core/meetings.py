"""Meeting library, independent of any user interface.

Reads the meeting folders under the output root and derives the titles and
durations the library shows. No Tk, no message queue: the desktop UI and the
daemon both consume these helpers.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import soundfile as sf

from core.audio_optimizer import AudioOptimizationError, read_mp3_duration
from core.summarizer import CLEANED_TRANSCRIPT_FILENAME

logger = logging.getLogger(__name__)

MEETING_TITLE_FILENAME = "meeting_title.txt"


@dataclass(frozen=True)
class MeetingEntry:
    """One meeting folder as the library shows it."""

    title: str
    meeting_date: datetime
    duration_seconds: float | None
    transcript_path: Path
    summary_path: Path | None
    improved_path: Path | None = None


def format_elapsed(seconds: float) -> str:
    """Format elapsed time as an hours-aware meeting timer."""

    total_seconds = max(0, int(seconds))
    hours, remainder = divmod(total_seconds, 3600)
    minutes, seconds_part = divmod(remainder, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds_part:02d}"


def format_meeting_duration(seconds: float | None) -> str:
    if seconds is None:
        return "—"
    return format_elapsed(seconds)


def saved_meeting_audio(output_dir: Path) -> tuple[list[tuple[str, Path | None]], Path | None]:
    """Choose one saved file per source, preferring WAV over its MP3 replacement."""

    def find(*stems: str) -> Path | None:
        for stem in stems:
            for extension in (".wav", ".mp3"):
                path = output_dir / (stem + extension)
                if path.is_file():
                    return path
        return None

    tracks = [
        ("Yo", find("microphone_raw")),
        ("Participantes", find("system_loopback_raw", "system_raw", "system_loopback")),
    ]
    return tracks, find("meeting_audio")


def derive_meeting_title(markdown: str, max_length: int = 72) -> str:
    """Create a short local title from the first substantial transcript sentence."""

    transcript = markdown.split("---", maxsplit=1)[-1]
    fallback = "Reunión sin título"
    for line in transcript.splitlines():
        candidate = line.strip()
        if not candidate or candidate.startswith("#") or candidate.startswith("**"):
            continue
        candidate = re.sub(r"[*_`>#]", "", candidate)
        candidate = re.sub(r"^(?:(?:ya|sí|si|eh|mmm|mm|bueno)[,.\s]+)+", "", candidate, flags=re.IGNORECASE)
        if not candidate:
            continue
        fallback = candidate
        for sentence in re.split(r"(?<=[.!?])\s+", candidate):
            words = re.findall(r"[^\W_]+", sentence, flags=re.UNICODE)
            if len(words) >= 4:
                candidate = sentence.strip(" \t\"'“”")
                break
        else:
            words = candidate.split()
            if len(words) < 4:
                continue
            candidate = " ".join(words[:10]).strip(" \t\"'“”")

        candidate = candidate.rstrip(" .!?")
        if len(candidate) > max_length:
            candidate = candidate[: max_length - 1].rsplit(" ", 1)[0].rstrip(" ,;:-") + "…"
        return candidate[:1].upper() + candidate[1:]
    return fallback[:max_length]


def list_meetings(output_root: Path) -> list[MeetingEntry]:
    """Find transcripts and saved recordings awaiting transcription."""

    if not output_root.exists():
        return []

    entries: list[MeetingEntry] = []
    for meeting_dir in output_root.iterdir():
        if not meeting_dir.is_dir():
            continue
        transcript_path = meeting_dir / "transcript_raw.md"
        tracks, mixed_audio = saved_meeting_audio(meeting_dir)
        audio_paths = [path for _label, path in tracks if path is not None]
        if not transcript_path.is_file() and not audio_paths and mixed_audio is None:
            continue

        title = meeting_dir.name
        if transcript_path.is_file():
            try:
                title = derive_meeting_title(transcript_path.read_text(encoding="utf-8-sig"))
            except (OSError, UnicodeError) as exc:
                logger.warning("Could not read meeting transcript %s to derive its title: %s", transcript_path, exc)

        title_path = meeting_dir / MEETING_TITLE_FILENAME
        if title_path.is_file():
            try:
                manual_title = title_path.read_text(encoding="utf-8-sig").strip()
            except (OSError, UnicodeError) as exc:
                logger.warning("Could not read manual meeting title %s: %s", title_path, exc)
            else:
                if manual_title:
                    title = manual_title
                else:
                    logger.warning("Ignoring empty manual meeting title in %s", title_path)

        try:
            meeting_date = datetime.strptime(meeting_dir.name, "%Y%m%d_%H%M%S")
        except ValueError:
            meeting_date = datetime.fromtimestamp(meeting_dir.stat().st_mtime)

        duration_seconds: float | None = None
        for audio_path in [mixed_audio] if mixed_audio is not None else audio_paths:
            try:
                if audio_path.suffix.casefold() == ".wav":
                    duration_seconds = max(duration_seconds or 0, sf.info(audio_path).duration)
                else:
                    duration_seconds = max(duration_seconds or 0, read_mp3_duration(audio_path))
            except (AudioOptimizationError, OSError, RuntimeError) as exc:
                logger.warning("Could not read meeting audio duration from %s: %s", audio_path, exc)

        summary_path = meeting_dir / "meeting_report.md"
        improved_path = meeting_dir / CLEANED_TRANSCRIPT_FILENAME
        entries.append(
            MeetingEntry(
                title=title,
                meeting_date=meeting_date,
                duration_seconds=duration_seconds,
                transcript_path=transcript_path,
                summary_path=summary_path if summary_path.is_file() else None,
                improved_path=improved_path if improved_path.is_file() else None,
            )
        )

    return sorted(entries, key=lambda entry: entry.meeting_date, reverse=True)
