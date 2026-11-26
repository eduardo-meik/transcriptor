"""Post-recording pipeline for one meeting, independent of any user interface.

The Tkinter window and the daemon that feeds the Electron front end both run
this. It owns no threading and no widgets: it emits serialisable messages
through ``emit`` and takes its collaborators as callables, so the caller
decides how they are built and where they are looked up.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, Callable

from core.audio_optimizer import AudioOptimizationReport, optimize_wav_files
from core.capture_quality import (
    audio_drop_warning,
    capture_warnings,
    input_overflow_warning,
    loopback_reconnect_warning,
    loopback_stall_warning,
)
from core.meeting_events import (
    CaptureSaved,
    MeetingComplete,
    OperationFailed,
    ProcessingPhase,
    TranscriptionProgress,
)

if TYPE_CHECKING:
    from core.audio_recorder import MeetingAudioRecorder, RecordingResult
    from core.config import AppConfig
    from core.transcriber import TranscriptionResult

logger = logging.getLogger(__name__)

Emit = Callable[[Any], None]


def optimize_meeting_audio(output_dir: Path, emit: Emit) -> AudioOptimizationReport:
    """Convert the meeting WAVs to MP3, announcing the phase first.

    Skipped when the folder has no WAV left, so a meeting whose audio was
    already replaced reports nothing instead of a second optimization phase.
    """

    if not any(output_dir.glob("*.wav")):
        return AudioOptimizationReport(converted=(), warnings=())
    emit(
        ProcessingPhase(
            "OPTIMIZANDO AUDIO",
            "Comprimiendo las pistas de audio para reducir el espacio usado...",
            "optimizing",
        )
    )
    return optimize_wav_files(output_dir)


@dataclass(frozen=True)
class MeetingSessionOptions:
    """What to produce once the capture ends."""

    summary_enabled: bool = True
    cleanup_enabled: bool = True


class MeetingSession:
    """Take one finished recording through transcription, reports and storage.

    ``create_transcriber``, ``summarizer_factory``, ``summary_config_factory``
    and ``optimize`` are looked up by the caller, so patching them where the
    application normally resolves them still takes effect.
    """

    def __init__(
        self,
        *,
        recorder: MeetingAudioRecorder,
        output_dir: Path,
        config: AppConfig,
        options: MeetingSessionOptions,
        emit: Emit,
        create_transcriber: Callable[..., Any],
        summarizer_factory: Callable[..., Any],
        summary_config_factory: Callable[..., Any],
        optimize: Callable[[Path], AudioOptimizationReport],
        log: logging.Logger | None = None,
    ) -> None:
        self._recorder = recorder
        self._output_dir = output_dir
        self._config = config
        self._options = options
        self._emit = emit
        self._create_transcriber = create_transcriber
        self._summarizer_factory = summarizer_factory
        self._summary_config_factory = summary_config_factory
        self._optimize = optimize
        self._log = log or logger

    def run(self) -> None:
        """Run the whole pipeline and report the outcome; never raises."""

        output_dir = self._output_dir
        try:
            recording = self._recorder.stop()
            self._emit(CaptureSaved(recording.mixed_wav, self._capture_warnings(recording)))
            transcriber = self._create_transcriber(diarize=self._config.enable_diarization)
            transcriber.on_progress = lambda processed, total: self._emit(
                TranscriptionProgress(processed, total)
            )
            self._emit(
                ProcessingPhase(
                    "TRANSCRIBIENDO",
                    "Transcripcion local con diarizacion de participantes...",
                    "transcribing",
                )
            )
            transcript = transcriber.transcribe_tracks(
                [("Yo", recording.microphone_raw_wav), ("Participantes", recording.system_raw_wav)],
                output_dir,
                fallback_audio=recording.mixed_wav,
            )
            report_path, analysis_path = self._write_reports(transcript)
        except Exception as exc:
            self._log.exception("Meeting recording or post-processing failed")
            optimization = self._optimize(output_dir)
            self._emit(OperationFailed(str(exc), optimization))
            return

        optimization = self._optimize(output_dir)
        self._emit(
            MeetingComplete(
                output_dir,
                transcript.markdown_path,
                report_path,
                analysis_path,
                optimization,
            )
        )

    def _capture_warnings(self, recording: RecordingResult) -> list[str]:
        """Report every way the capture can come back incomplete."""

        warnings = capture_warnings(self._recorder.session_peaks())
        stall_warning = loopback_stall_warning(
            recording.system_stalled_seconds,
            recording.duration_seconds,
            self._config.loopback_stall_seconds,
        )
        if stall_warning:
            warnings.append(stall_warning)
        reconnect_warning = loopback_reconnect_warning(recording.system_reconnects)
        if reconnect_warning:
            warnings.append(reconnect_warning)
        drop_warning = audio_drop_warning(recording.dropped_blocks)
        if drop_warning:
            warnings.append(drop_warning)
        overflow_warning = input_overflow_warning(recording.input_overflows)
        if overflow_warning:
            warnings.append(overflow_warning)
        return warnings

    def _write_reports(self, transcript: TranscriptionResult) -> tuple[Path | None, Path | None]:
        """Clean up the transcript and write the report and analysis, if asked."""

        summary_enabled = self._options.summary_enabled
        cleanup_enabled = self._options.cleanup_enabled
        if not (summary_enabled or cleanup_enabled):
            return None, None

        output_dir = self._output_dir
        self._emit(
            ProcessingPhase(
                "GENERANDO INFORMES",
                "Mejorando la transcripcion y creando resumen y analisis de la reunion..."
                if summary_enabled
                else "Generando la transcripcion mejorada...",
                "summarizing",
            )
        )
        summarizer = self._summarizer_factory(
            self._summary_config_factory(
                provider=self._config.summary_provider,
                anthropic_model=self._config.anthropic_model,
                google_model=self._config.google_model,
                openrouter_model=self._config.openrouter_model,
                cleanup_pass=cleanup_enabled,
            )
        )

        working_text = transcript.text
        if cleanup_enabled:
            try:
                improved_path = summarizer.save_cleaned_transcript(transcript.text, output_dir)
            except Exception:
                # A failed cleanup must not discard the raw transcript or the report.
                self._log.exception("Could not save the improved transcript in %s", output_dir)
            else:
                if improved_path is not None:
                    working_text = improved_path.read_text(encoding="utf-8-sig").strip()

        if not summary_enabled:
            return None, None

        report_path = summarizer.summarize_to_file(working_text, output_dir)
        analysis_path = output_dir / "meeting_analysis.md"
        analysis_path.write_text(
            summarizer.build_meeting_analysis(working_text).strip() + "\n",
            encoding="utf-8-sig",
        )
        return report_path, analysis_path
