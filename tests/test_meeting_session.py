from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from core.audio_optimizer import AudioOptimizationReport
from core.meeting_events import MeetingComplete, OperationFailed, ProcessingPhase, TranscriptionProgress
from core.meeting_session import MeetingSession, MeetingSessionOptions


def _config() -> mock.Mock:
    return mock.Mock(
        enable_diarization=False,
        loopback_stall_seconds=15.0,
        summary_provider="openrouter",
        anthropic_model="anthropic-model",
        google_model="google-model",
        openrouter_model="openrouter-model",
    )


class MeetingSessionTests(unittest.TestCase):
    """The UI-independent pipeline the Tkinter window and the daemon both run."""

    def _session(self, output_dir: Path, *, events: list, recorder: mock.Mock, **overrides) -> MeetingSession:
        transcript = mock.Mock(text="Reunion de prueba", markdown_path=output_dir / "transcript_raw.md")
        transcriber = mock.Mock()
        transcriber.transcribe_tracks.return_value = transcript
        summarizer = mock.Mock()
        summarizer.save_cleaned_transcript.return_value = None
        summarizer.summarize_to_file.return_value = output_dir / "meeting_report.md"
        summarizer.build_meeting_analysis.return_value = "# Analisis"
        settings = dict(
            recorder=recorder,
            output_dir=output_dir,
            config=_config(),
            options=MeetingSessionOptions(),
            emit=events.append,
            create_transcriber=mock.Mock(return_value=transcriber),
            summarizer_factory=mock.Mock(return_value=summarizer),
            summary_config_factory=mock.Mock(side_effect=lambda **kwargs: mock.Mock(**kwargs)),
            optimize=mock.Mock(return_value=AudioOptimizationReport(converted=(), warnings=())),
            log=mock.Mock(),
        )
        settings.update(overrides)
        return MeetingSession(**settings)

    def test_a_failed_capture_is_reported_instead_of_raising(self):
        with tempfile.TemporaryDirectory() as temporary_dir:
            output_dir = Path(temporary_dir)
            recorder = mock.Mock()
            recorder.stop.side_effect = RuntimeError("device disappeared")
            events: list = []
            report = AudioOptimizationReport(converted=(), warnings=("sin ffmpeg",))
            session = self._session(output_dir, events=events, recorder=recorder)
            session._optimize = mock.Mock(return_value=report)

            session.run()

        failure = events[-1]
        self.assertIsInstance(failure, OperationFailed)
        self.assertIn("device disappeared", failure.message)
        self.assertIs(failure.storage_optimization, report)
        session._optimize.assert_called_once_with(output_dir)

    def test_reports_are_skipped_when_nothing_was_requested(self):
        with tempfile.TemporaryDirectory() as temporary_dir:
            output_dir = Path(temporary_dir)
            recorder = mock.Mock()
            recorder.stop.return_value = mock.Mock(
                mixed_wav=output_dir / "meeting_audio.wav",
                system_raw_wav=output_dir / "system.wav",
                microphone_raw_wav=output_dir / "microphone.wav",
                duration_seconds=60.0,
                system_stalled_seconds=0.0,
                system_reconnects=0,
                dropped_blocks=0,
                input_overflows=0,
            )
            recorder.session_peaks.return_value = {"system": 0.1, "microphone": 0.1}
            events: list = []
            summarizer_factory = mock.Mock()
            session = self._session(
                output_dir,
                events=events,
                recorder=recorder,
                options=MeetingSessionOptions(summary_enabled=False, cleanup_enabled=False),
                summarizer_factory=summarizer_factory,
            )

            session.run()

        summarizer_factory.assert_not_called()
        phases = [event.state for event in events if isinstance(event, ProcessingPhase)]
        self.assertEqual(phases, ["transcribing"])
        complete = events[-1]
        self.assertIsInstance(complete, MeetingComplete)
        self.assertIsNone(complete.report)
        self.assertIsNone(complete.analysis)

    def test_transcription_progress_reaches_the_emitter(self):
        with tempfile.TemporaryDirectory() as temporary_dir:
            output_dir = Path(temporary_dir)
            recorder = mock.Mock()
            recorder.stop.return_value = mock.Mock(
                mixed_wav=output_dir / "meeting_audio.wav",
                system_raw_wav=output_dir / "system.wav",
                microphone_raw_wav=output_dir / "microphone.wav",
                duration_seconds=60.0,
                system_stalled_seconds=0.0,
                system_reconnects=0,
                dropped_blocks=0,
                input_overflows=0,
            )
            recorder.session_peaks.return_value = {"system": 0.1, "microphone": 0.1}
            events: list = []
            transcriber = mock.Mock()
            transcriber.transcribe_tracks.return_value = mock.Mock(
                text="Reunion de prueba", markdown_path=output_dir / "transcript_raw.md"
            )

            def transcribe(*_args, **_kwargs):
                transcriber.on_progress(30.0, 60.0)
                return transcriber.transcribe_tracks.return_value

            transcriber.transcribe_tracks.side_effect = transcribe
            session = self._session(
                output_dir,
                events=events,
                recorder=recorder,
                create_transcriber=mock.Mock(return_value=transcriber),
            )

            session.run()

        self.assertIn(TranscriptionProgress(30.0, 60.0), events)


if __name__ == "__main__":
    unittest.main()
