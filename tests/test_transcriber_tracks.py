import tempfile
import sys
import types
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from core import transcriber as tr


def _seg(start, end, text):
    return SimpleNamespace(start=start, end=end, text=text)


class FakeModel:
    def __init__(self, by_name):
        self.by_name = by_name

    def transcribe(self, path, **kwargs):
        return iter(self.by_name[Path(path).name]), SimpleNamespace(language="es")


class TranscribeTracksTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.mic = self.dir / "mic.wav"
        self.sys = self.dir / "sys.wav"
        self.mixed = self.dir / "mixed.wav"
        for path in (self.mic, self.sys, self.mixed):
            path.write_bytes(b"\0" * 100)

    def tearDown(self):
        self.tmp.cleanup()

    def _transcriber(self):
        return tr.FasterWhisperTranscriber(tr.TranscriptionConfig(device="cpu"))

    def test_labels_speakers_drops_echo_and_keeps_accents(self):
        model = FakeModel(
            {
                "mic.wav": [_seg(0.0, 2.0, "Hola, ¿cómo están?"), _seg(5.0, 7.0, "La reunión empieza mañana.")],
                "sys.wav": [_seg(3.0, 4.5, "Muy bien, gracias."), _seg(5.1, 7.1, "La reunión empieza mañana")],
            }
        )
        with mock.patch.object(tr, "WhisperModel", return_value=model):
            result = self._transcriber().transcribe_tracks(
                [("Yo", self.mic), ("Participantes", self.sys)], self.dir / "out", fallback_audio=self.mixed
            )

        self.assertEqual(
            result.text.splitlines(),
            [
                "[Yo] Hola, ¿cómo están?",
                "[Participantes] Muy bien, gracias.",
                "[Participantes] La reunión empieza mañana",
            ],
        )
        raw = result.text_path.read_bytes()
        self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))
        self.assertIn("¿cómo están?", raw.decode("utf-8-sig"))
        self.assertIn("**[Yo]**", result.segment_path.read_text(encoding="utf-8-sig"))

    def test_falls_back_to_mixed_when_tracks_empty(self):
        empty = self.dir / "empty.wav"
        empty.write_bytes(b"\0" * 44)
        model = FakeModel({"mixed.wav": [_seg(0.0, 1.0, "Sí, información.")]})
        with mock.patch.object(tr, "WhisperModel", return_value=model):
            result = self._transcriber().transcribe_tracks(
                [("Yo", empty), ("Participantes", None)], self.dir / "out", fallback_audio=self.mixed
            )
        self.assertEqual(result.text, "Sí, información.")

    def test_diarizes_remote_track_and_keeps_microphone_as_local_speaker(self):
        diarized_segments = [
            _seg(1.0, 2.0, "Hola desde remoto."),
            _seg(3.0, 4.0, "Otra voz responde."),
            _seg(5.0, 6.0, "La primera voz continúa."),
        ]
        diarized_segments[0].speaker = "SPEAKER_00"
        diarized_segments[1].speaker = "SPEAKER_01"
        diarized_segments[2].speaker = "SPEAKER_00"

        whisperx = types.ModuleType("whisperx")
        whisperx.__path__ = []
        whisperx_diarize = types.ModuleType("whisperx.diarize")
        whisperx.load_audio = mock.Mock(return_value=object())
        whisperx.load_model = mock.Mock()
        whisperx_model = mock.Mock()
        whisperx_model.transcribe.return_value = {"segments": diarized_segments, "language": "es"}
        whisperx.load_model.return_value = whisperx_model
        whisperx_diarize.DiarizationPipeline = mock.Mock(return_value=mock.Mock())
        whisperx.load_align_model = mock.Mock(return_value=(object(), object()))
        whisperx.align = mock.Mock(return_value=diarized_segments)
        whisperx.assign_word_speakers = mock.Mock(return_value={"segments": diarized_segments})
        mic_model = mock.Mock()
        mic_model.transcribe.return_value = (
            iter([_seg(0.0, 1.0, "Yo estoy hablando.")]),
            SimpleNamespace(language="es"),
        )
        transcriber = tr.FasterWhisperTranscriber(
            tr.TranscriptionConfig(device="cpu", diarize=True, hf_token="test-token")
        )

        with (
            mock.patch.dict(sys.modules, {"whisperx": whisperx, "whisperx.diarize": whisperx_diarize}),
            mock.patch.object(tr, "WhisperModel", return_value=mic_model),
        ):
            result = transcriber.transcribe_tracks(
                [("Yo", self.mic), ("Participantes", self.sys)],
                self.dir / "diarized",
                fallback_audio=self.mixed,
            )

        self.assertEqual(
            result.text.splitlines(),
            [
                "[Yo] Yo estoy hablando.",
                "[Participante 1] Hola desde remoto.",
                "[Participante 2] Otra voz responde.",
                "[Participante 1] La primera voz continúa.",
            ],
        )
        whisperx.load_audio.assert_called_once_with(str(self.sys))
        whisperx_diarize.DiarizationPipeline.assert_called_once_with(
            model_name="pyannote/speaker-diarization-3.1",
            token="test-token",
            device="cpu",
        )
        mic_model.transcribe.assert_called_once()

    def test_diarization_requires_hugging_face_token(self):
        transcriber = tr.FasterWhisperTranscriber(tr.TranscriptionConfig(device="cpu", diarize=True))
        with (
            mock.patch.dict(sys.modules, {"whisperx": types.ModuleType("whisperx")}),
            mock.patch.dict("os.environ", {}, clear=True),
        ):
            with self.assertRaisesRegex(tr.TranscriptionError, "HF_TOKEN is required"):
                transcriber._transcribe_whisperx_segments(self.sys)

    def test_whisperx_uses_supported_transcription_arguments(self):
        whisperx = types.ModuleType("whisperx")
        whisperx.load_audio = mock.Mock(return_value=object())
        model = mock.Mock()
        model.transcribe.return_value = {"segments": [], "language": "es"}
        whisperx.load_model = mock.Mock(return_value=model)
        transcriber = tr.FasterWhisperTranscriber(tr.TranscriptionConfig(device="cpu", use_whisperx=True))

        with mock.patch.dict(sys.modules, {"whisperx": whisperx}):
            segments, language = transcriber._transcribe_whisperx_segments(self.sys)

        self.assertEqual(segments, [])
        self.assertEqual(language, "es")
        self.assertEqual(model.transcribe.call_args.kwargs["language"], "es")
        self.assertNotIn("initial_prompt", model.transcribe.call_args.kwargs)

    def test_whisperx_retries_on_cpu_when_cuda_torch_runtime_is_unavailable(self):
        whisperx = types.ModuleType("whisperx")
        whisperx.load_audio = mock.Mock(return_value=object())
        failing_model = mock.Mock()
        failing_model.transcribe.side_effect = RuntimeError("Torch not compiled with CUDA enabled")
        cpu_model = mock.Mock()
        cpu_model.transcribe.return_value = {"segments": [], "language": "es"}
        whisperx.load_model = mock.Mock(side_effect=[failing_model, cpu_model])
        transcriber = tr.FasterWhisperTranscriber(
            tr.TranscriptionConfig(device="cuda", compute_type="float16", use_whisperx=True, allow_cpu_fallback=True)
        )

        with mock.patch.dict(sys.modules, {"whisperx": whisperx}):
            segments, language = transcriber._transcribe_whisperx_segments(self.sys)

        self.assertEqual(segments, [])
        self.assertEqual(language, "es")
        self.assertEqual(whisperx.load_model.call_count, 2)
        self.assertEqual(whisperx.load_model.call_args_list[0].kwargs["device"], "cuda")
        self.assertEqual(whisperx.load_model.call_args_list[1].kwargs["device"], "cpu")
        self.assertEqual(whisperx.load_model.call_args_list[1].kwargs["compute_type"], "int8")

    def test_whisperx_cuda_failure_without_fallback_raises_clear_error(self):
        whisperx = types.ModuleType("whisperx")
        whisperx.load_audio = mock.Mock(return_value=object())
        failing_model = mock.Mock()
        failing_model.transcribe.side_effect = RuntimeError("Torch not compiled with CUDA enabled")
        whisperx.load_model = mock.Mock(return_value=failing_model)
        transcriber = tr.FasterWhisperTranscriber(
            tr.TranscriptionConfig(device="cuda", use_whisperx=True, allow_cpu_fallback=False)
        )

        with mock.patch.dict(sys.modules, {"whisperx": whisperx}):
            with self.assertRaisesRegex(tr.TranscriptionError, "WhisperX transcription failed"):
                transcriber._transcribe_whisperx_segments(self.sys)

    def test_default_spanish_prompt(self):
        self.assertEqual(self._transcriber()._transcribe_kwargs()["initial_prompt"], tr.DEFAULT_SPANISH_PROMPT)


if __name__ == "__main__":
    unittest.main()
