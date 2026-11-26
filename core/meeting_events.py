"""Messages exchanged between the meeting pipeline and whichever interface runs it."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import TypeAlias

from core.audio_optimizer import AudioOptimizationReport


@dataclass(frozen=True)
class RecordingStarted:
    system_name: str


@dataclass(frozen=True)
class CaptureSaved:
    audio_path: Path
    warnings: list[str]


@dataclass(frozen=True)
class ProcessingPhase:
    title: str
    detail: str
    state: str


@dataclass(frozen=True)
class TranscriptionProgress:
    processed_seconds: float
    total_seconds: float


@dataclass(frozen=True)
class MeetingComplete:
    output_dir: Path
    transcript: Path
    report: Path | None
    analysis: Path | None
    storage_optimization: AudioOptimizationReport = AudioOptimizationReport(converted=(), warnings=())


@dataclass(frozen=True)
class OperationFailed:
    message: str
    storage_optimization: AudioOptimizationReport = AudioOptimizationReport(converted=(), warnings=())


@dataclass(frozen=True)
class AudioOptimizationComplete:
    output_dir: Path
    report: AudioOptimizationReport


@dataclass(frozen=True)
class TranscriptionComplete:
    output_dir: Path
    transcript: Path


MeetingMessage: TypeAlias = (
    RecordingStarted | CaptureSaved | ProcessingPhase | TranscriptionProgress | MeetingComplete | OperationFailed
    | AudioOptimizationComplete | TranscriptionComplete
)
