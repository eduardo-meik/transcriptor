from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

import meik_daemon
from core.config import AppConfig
from meik_daemon import MeetingDaemon, meeting_path


class _Collector:
    """Thread-safe event sink that can wait for one specific frame."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.events: list[tuple[str, dict]] = []
        self._arrived: dict[str, threading.Event] = {}

    def send(self, event: str, payload: dict | None) -> None:
        with self._lock:
            self.events.append((event, payload or {}))
            waiter = self._arrived.get(event)
        if waiter is not None:
            waiter.set()

    def wait_for(self, event: str, timeout: float = 10.0) -> dict:
        with self._lock:
            waiter = self._arrived.setdefault(event, threading.Event())
        if not waiter.wait(timeout):
            raise AssertionError(f"no llego el evento {event}; recibidos: {self.names()}")
        with self._lock:
            for name, payload in reversed(self.events):
                if name == event:
                    return payload
        raise AssertionError("evento perdido")

    def names(self) -> list[str]:
        with self._lock:
            return [name for name, _payload in self.events]

    def payloads(self, event: str) -> list[dict]:
        with self._lock:
            return [payload for name, payload in self.events if name == event]


class DaemonProtocolTests(unittest.TestCase):
    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.output_root = Path(self._temporary.name)
        self.collector = _Collector()
        self.daemon = MeetingDaemon(
            config=AppConfig(output_root=self.output_root),
            send=self.collector.send,
            fake=True,
        )

    def tearDown(self) -> None:
        self.daemon.shutdown()
        self._temporary.cleanup()

    def run_command(self, cmd: str, **payload) -> None:
        self.daemon.handle_line(json.dumps({"cmd": cmd, "payload": payload}))

    def test_unknown_command_is_reported_and_the_loop_keeps_going(self):
        self.daemon.handle_line(json.dumps({"cmd": "does.not.exist"}))

        self.assertEqual(self.collector.names(), ["failed"])
        self.assertIn("does.not.exist", self.collector.payloads("failed")[0]["message"])

        self.run_command("hello")
        self.assertEqual(self.collector.names(), ["failed", "ready"])

    def test_unreadable_line_is_reported(self):
        self.daemon.handle_line("{not json")

        self.assertIn("ilegible", self.collector.payloads("failed")[0]["message"])

    def test_a_command_without_cmd_is_rejected(self):
        self.daemon.handle_line(json.dumps({"payload": {}}))

        self.assertIn("Falta 'cmd'", self.collector.payloads("failed")[0]["message"])

    def test_stopping_without_a_capture_is_reported(self):
        self.run_command("capture.stop")

        self.assertEqual(self.collector.names(), ["failed"])
        self.assertIn("No hay una grabacion activa", self.collector.payloads("failed")[0]["message"])

    def test_state_get_reflects_the_last_state(self):
        self.run_command("state.get")
        self.assertEqual(self.collector.payloads("state")[-1]["state"], "idle")

        self.run_command("hello")
        self.assertTrue(self.collector.payloads("ready")[0]["capabilities"]["fake"])


class DaemonFakeMeetingTests(unittest.TestCase):
    """The whole flow, from capture.start to meeting.complete, without devices."""

    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.output_root = Path(self._temporary.name)
        self.collector = _Collector()
        self.daemon = MeetingDaemon(
            config=AppConfig(output_root=self.output_root, enable_diarization=False),
            send=self.collector.send,
            fake=True,
        )

    def tearDown(self) -> None:
        self.daemon.shutdown()
        self._temporary.cleanup()

    def run_command(self, cmd: str, **payload) -> None:
        self.daemon.handle_line(json.dumps({"cmd": cmd, "payload": payload}))

    def test_a_fake_meeting_runs_from_start_to_complete(self):
        self.run_command("capture.start", loopbackIndex=0, micIndex=0)
        started = self.collector.wait_for("capture.started")
        self.assertEqual(self.daemon.state, "recording")

        self.run_command("capture.stop")
        complete = self.collector.wait_for("meeting.complete", timeout=20.0)

        output_dir = Path(started["outputDir"])
        self.assertTrue((output_dir / "transcript_raw.md").is_file())
        self.assertTrue((output_dir / "meeting_report.md").is_file())
        self.assertTrue((output_dir / "meeting_analysis.md").is_file())
        self.assertEqual(complete["outputDir"], str(output_dir))
        self.assertEqual(self.daemon.state, "complete")

        states = [payload["state"] for payload in self.collector.payloads("state")]
        self.assertEqual(
            [state for index, state in enumerate(states) if index == 0 or states[index - 1] != state],
            ["starting", "recording", "stopping", "processing", "complete"],
        )

    def test_capture_cannot_start_while_one_is_running(self):
        self.run_command("capture.start", loopbackIndex=0, micIndex=0)
        self.collector.wait_for("capture.started")

        self.run_command("capture.start", loopbackIndex=0, micIndex=0)

        self.assertIn("Ya hay una captura", self.collector.payloads("failed")[-1]["message"])

    def test_meetings_list_reports_the_finished_meeting(self):
        self.run_command("capture.start", loopbackIndex=0, micIndex=0)
        self.collector.wait_for("capture.started")
        self.run_command("capture.stop")
        self.collector.wait_for("meeting.complete", timeout=20.0)

        self.run_command("meetings.list")

        meetings = self.collector.payloads("meetings")[-1]["meetings"]
        self.assertEqual(len(meetings), 1)
        self.assertTrue(meetings[0]["hasTranscript"])
        self.assertTrue(meetings[0]["hasReport"])
        self.assertTrue(meetings[0]["hasAnalysis"])
        self.assertEqual(Path(meetings[0]["path"]), self.output_root / meetings[0]["dir"])
        self.assertIn("Se revisaron las ventas del trimestre", meetings[0]["title"])


class DaemonFileTranscriptionTests(unittest.TestCase):
    """``files.transcribe`` on a loose file, with the fake engine."""

    def setUp(self) -> None:
        self._temporary = tempfile.TemporaryDirectory()
        self.root = Path(self._temporary.name)
        self.collector = _Collector()
        self.daemon = MeetingDaemon(
            config=AppConfig(output_root=self.root / "outputs", enable_diarization=False),
            send=self.collector.send,
            fake=True,
        )

    def tearDown(self) -> None:
        self.daemon.shutdown()
        self._temporary.cleanup()

    def run_command(self, cmd: str, **payload) -> None:
        self.daemon.handle_line(json.dumps({"cmd": cmd, "payload": payload}))

    def _drop_file(self, name: str = "entrevista.mp3") -> Path:
        source = self.root / name
        source.write_bytes(b"\x00" * 128)
        return source

    def test_writes_the_requested_format_and_reports_the_progress(self):
        source = self._drop_file()

        self.run_command("files.transcribe", path=str(source), format="json", outputDir=str(self.root / "out"))

        complete = self.collector.wait_for("files.complete", timeout=20.0)
        output = Path(complete["output"])
        self.assertEqual(output.name, "entrevista_transcription.json")
        self.assertTrue(output.is_file())
        self.assertEqual(complete["format"], "json")
        self.assertEqual(complete["source"], str(source))
        self.assertIn("Se revisaron las ventas del trimestre", complete["text"])
        self.assertTrue(self.collector.payloads("files.progress"))
        self.assertEqual(self.daemon.state, "idle")

    def test_writes_subtitles_with_the_fake_segments(self):
        source = self._drop_file("clase.wav")

        self.run_command("files.transcribe", path=str(source), format="srt", outputDir=str(self.root / "out"))

        complete = self.collector.wait_for("files.complete", timeout=20.0)
        body = Path(complete["output"]).read_text(encoding="utf-8")
        self.assertIn("00:00:00,000 --> 00:00:02,000", body)
        self.assertIn("Se revisaron las ventas del trimestre", body)

    def test_rejects_an_unsupported_file_without_touching_the_engine(self):
        notes = self.root / "notas.txt"
        notes.write_text("hola", encoding="utf-8")

        self.run_command("files.transcribe", path=str(notes), format="txt")

        self.assertIn("Formato no compatible", self.collector.payloads("failed")[-1]["message"])
        self.assertEqual(self.collector.payloads("files.complete"), [])

    def test_rejects_an_unknown_output_format_and_a_missing_path(self):
        self.run_command("files.transcribe", path=str(self._drop_file()), format="docx")
        self.assertIn("Formato de salida desconocido", self.collector.payloads("failed")[-1]["message"])

        self.run_command("files.transcribe", format="txt")
        self.assertIn("necesita la ruta", self.collector.payloads("failed")[-1]["message"])


class DaemonPathTests(unittest.TestCase):
    def test_meeting_path_refuses_names_outside_the_output_root(self):
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            for name in ("../escape", "sub/dir", "", None, ".."):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    meeting_path(root, name)

    def test_meeting_path_requires_an_existing_folder(self):
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir)
            (root / "20260101_120000").mkdir()

            self.assertEqual(meeting_path(root, "20260101_120000"), root / "20260101_120000")
            with self.assertRaises(ValueError):
                meeting_path(root, "20260101_120001")


class DaemonStdoutTests(unittest.TestCase):
    """stdout must carry protocol frames only; every log line goes to stderr."""

    def test_selftest_prints_only_json_frames(self):
        completed = subprocess.run(
            [sys.executable, str(Path(meik_daemon.__file__).resolve()), "--fake", "--selftest"],
            cwd=Path(meik_daemon.__file__).resolve().parent,
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=120,
            check=False,
        )

        self.assertEqual(completed.returncode, 0, completed.stderr)
        lines = [line for line in completed.stdout.splitlines() if line.strip()]
        self.assertEqual([json.loads(line)["event"] for line in lines], ["ready", "devices"])


if __name__ == "__main__":
    unittest.main()
