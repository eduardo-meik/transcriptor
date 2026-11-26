"""JSON-lines bridge between the desktop front end and the meeting engine.

Electron spawns this process and talks to it over stdio: one JSON object per
line in each direction. ``stdout`` carries protocol frames only, so every log
goes to ``stderr`` and to the rotating file ``core.logging_setup`` writes.

Commands arrive on stdin as ``{"cmd": "...", "payload": {...}}``; events leave
through stdout as ``{"event": "...", "payload": {...}}``. Slow work (opening the
devices, transcribing, optimizing) runs on a worker thread so the reader keeps
answering ``state.get`` while a meeting is being processed.

``--fake`` swaps the audio devices, the transcriber and the summarizer for
synthetic stand-ins, so the front end can be built and tested without a GPU or a
microphone. ``--selftest`` emits ``ready`` plus the device list and exits.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import platform
import shutil
import sys
import threading
import time
import wave
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Iterable, TextIO

import sounddevice as sd

from core.audio_optimizer import AudioOptimizationReport
from core.audio_recorder import AudioDeviceSelection, MeetingAudioRecorder, RecordingResult
from core.capture_quality import SILENCE_PEAK, VERY_LOW_PEAK
from core.capture_watch import CaptureDecision, CaptureSnapshot, CaptureWatch
from core.config import (
    AppConfig,
    GlossaryEntry,
    capture_watch_config,
    glossary_path,
    load_config,
    read_glossary_entries,
    save_glossary_entries,
)
from core.file_transcription import (
    OUTPUT_FORMATS,
    SUPPORTED_FORMATS,
    is_supported,
    transcribe_file,
)
from core.logging_setup import configure_logging
from core.meeting_events import (
    CaptureSaved,
    MeetingComplete,
    OperationFailed,
    ProcessingPhase,
    TranscriptionProgress,
)
from core.meeting_session import MeetingSession, MeetingSessionOptions, optimize_meeting_audio
from core.meetings import MEETING_TITLE_FILENAME, list_meetings, saved_meeting_audio
from core.storage import free_disk_gb
from core.summarizer import CLEANED_TRANSCRIPT_FILENAME, MeetingSummarizer, SummaryConfig
from core.transcriber import FasterWhisperTranscriber, TranscriptionConfig, TranscriptionResult

logger = logging.getLogger(__name__)

PROTOCOL_VERSION = 1
APP_VERSION = "0.1.0"
LIVE_INTERVAL_SECONDS = 0.25
IDLE_STATES = frozenset({"idle", "complete", "error"})

DOCUMENT_FILES = {
    "transcript": "transcript_raw.md",
    "improved": CLEANED_TRANSCRIPT_FILENAME,
    "report": "meeting_report.md",
    "analysis": "meeting_analysis.md",
}


def wasapi_loopback_supported() -> bool:
    """Whether this platform can capture the meeting audio at all.

    WASAPI loopback is a Windows API. Everywhere else the engine still
    transcribes files and reads the library, but it cannot record a meeting.
    """

    return sys.platform == "win32"


def meeting_path(base: Path, name: Any) -> Path:
    """Resolve a meeting folder by name, refusing anything outside ``base``."""

    if not isinstance(name, str) or not name or name in {".", ".."} or Path(name).name != name:
        raise ValueError(f"Nombre de reunion no valido: {name!r}")
    directory = base / name
    if not directory.is_dir():
        raise ValueError(f"La reunion {name} no existe.")
    return directory


def optimization_payload(report: AudioOptimizationReport) -> dict[str, Any]:
    return {
        "converted": [str(path) for path in report.converted],
        "warnings": list(report.warnings),
    }


def as_bool(value: Any, default: bool) -> bool:
    """Read a JSON flag, accepting the real booleans and their string spellings."""

    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y", "si", "sí"}
    if isinstance(value, (int, float)):
        return bool(value)
    return default


class Emitter:
    """Serialize protocol frames written from any thread."""

    def __init__(self, stream: TextIO) -> None:
        self._stream = stream
        self._lock = threading.Lock()
        self.closed = False

    def send(self, event: str, payload: dict[str, Any] | None = None) -> None:
        if self.closed:
            return
        frame = json.dumps({"event": event, "payload": payload or {}}, ensure_ascii=False)
        with self._lock:
            try:
                self._stream.write(frame + "\n")
                self._stream.flush()
            except (OSError, ValueError):
                # The front end is gone; stop wasting work on a dead pipe.
                self.closed = True


class _FakeCapture:
    """Synthetic recorder used by ``--fake``: silent WAVs and steady meters."""

    def __init__(self, output_dir: Path) -> None:
        self._output_dir = output_dir
        self._started_at: float | None = None
        self._duration = 0.0

    def _write_wav(self, path: Path, seconds: float) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(path), "wb") as handle:
            handle.setnchannels(1)
            handle.setsampwidth(2)
            handle.setframerate(16_000)
            handle.writeframes(b"\x00\x00" * int(16_000 * seconds))

    def start(self) -> None:
        self._started_at = time.monotonic()
        self._write_wav(self._output_dir / "microphone_raw.wav", 2.0)
        self._write_wav(self._output_dir / "system_loopback_raw.wav", 2.0)
        self._write_wav(self._output_dir / "meeting_audio.wav", 2.0)
        return None

    def levels(self) -> dict[str, float]:
        return {"system": 0.05, "microphone": 0.02}

    def session_peaks(self) -> dict[str, float]:
        return {"system": 0.2, "microphone": 0.1}

    def elapsed_seconds(self) -> float:
        return 0.0 if self._started_at is None else time.monotonic() - self._started_at

    def silence_seconds(self) -> float:
        return 0.0

    def voice_silence_seconds(self) -> float:
        return 0.0

    def has_audio_activity(self) -> bool:
        return True

    def has_voice_activity(self) -> bool:
        return True

    def system_stalled_seconds(self) -> float:
        return 0.0

    def system_voice_silence_seconds(self) -> float:
        return 0.0

    def has_system_voice(self) -> bool:
        return True

    def stop(self) -> RecordingResult:
        self._duration = self.elapsed_seconds()
        self._started_at = None
        return RecordingResult(
            mixed_wav=self._output_dir / "meeting_audio.wav",
            system_raw_wav=self._output_dir / "system_loopback_raw.wav",
            microphone_raw_wav=self._output_dir / "microphone_raw.wav",
            duration_seconds=self._duration,
        )


class _FakeTranscriber:
    """Write a short transcript without loading a Whisper model."""

    TEXT = (
        "Se revisaron las ventas del trimestre y el plan de lanzamiento. "
        "Queda pendiente enviar las notas de la version antes del viernes."
    )

    def __init__(self) -> None:
        self.on_progress: Callable[[float, float], None] | None = None

    SEGMENTS = (
        {"start": 0.0, "end": 2.0, "text": "Se revisaron las ventas del trimestre"},
        {"start": 2.0, "end": 4.0, "text": "y el plan de lanzamiento."},
    )

    def transcribe_tracks(
        self, tracks: Iterable[Any], output_dir: Path, *, fallback_audio: Path | None = None
    ) -> TranscriptionResult:
        markdown = (
            "# Raw Meeting Transcript\n\n"
            f"**Audio:** `{fallback_audio or 'meeting_audio.wav'}`\n"
            "**Detected language:** `es`\n\n---\n\n"
            f"{self.TEXT}\n"
        )
        markdown_path = output_dir / "transcript_raw.md"
        text_path = output_dir / "transcript_raw.txt"
        segment_path = output_dir / "transcript_segments.md"
        markdown_path.write_text(markdown, encoding="utf-8")
        text_path.write_text(self.TEXT + "\n", encoding="utf-8")
        segment_path.write_text(f"0.00 - 4.00\n{self.TEXT}\n", encoding="utf-8")
        if self.on_progress is not None:
            self.on_progress(4.0, 4.0)
        return TranscriptionResult(
            text_path=text_path,
            markdown_path=markdown_path,
            segment_path=segment_path,
            text=self.TEXT,
            segments=self.SEGMENTS,
        )

    def transcribe(self, audio_path: Path, output_dir: Path) -> TranscriptionResult:
        """The single-file path used by ``files.transcribe``."""

        output_dir.mkdir(parents=True, exist_ok=True)
        return self.transcribe_tracks([("Audio", audio_path)], output_dir, fallback_audio=audio_path)


class _FakeSummarizer:
    """Write the report and analysis the real provider would produce."""

    def __init__(self, *_args: Any, **_kwargs: Any) -> None:
        pass

    def save_cleaned_transcript(self, transcript: str, output_dir: Path) -> Path:
        path = output_dir / CLEANED_TRANSCRIPT_FILENAME
        path.write_text(f"# Transcripcion mejorada\n\n{transcript}\n", encoding="utf-8")
        return path

    def summarize_to_file(self, transcript: str, output_dir: Path) -> Path:
        path = output_dir / "meeting_report.md"
        path.write_text("# Informe de la reunion\n\n- Ventas del trimestre revisadas.\n", encoding="utf-8")
        return path

    def build_meeting_analysis(self, transcript: str) -> str:
        return "# Analisis de la reunion\n\nSin incidencias."


class MeetingDaemon:
    """Own the capture session and answer protocol commands."""

    COMMANDS = {
        "hello": "_cmd_hello",
        "state.get": "_cmd_state",
        "devices.list": "_cmd_devices",
        "capture.start": "_cmd_capture_start",
        "capture.stop": "_cmd_capture_stop",
        "capture.voiceAnswer": "_cmd_voice_answer",
        "meetings.list": "_cmd_meetings_list",
        "meetings.read": "_cmd_meetings_read",
        "meetings.rename": "_cmd_meetings_rename",
        "meetings.transcribe": "_cmd_meetings_transcribe",
        "meetings.optimize": "_cmd_meetings_optimize",
        "meetings.search": "_cmd_meetings_search",
        "glossary.list": "_cmd_glossary_list",
        "glossary.save": "_cmd_glossary_save",
        "settings.get": "_cmd_settings",
        "files.transcribe": "_cmd_files_transcribe",
        "app.quit": "_cmd_quit",
    }

    def __init__(
        self,
        *,
        config: AppConfig,
        send: Callable[[str, dict[str, Any] | None], None],
        log_path: Path | None = None,
        fake: bool = False,
    ) -> None:
        self._config = config
        self._send = send
        self._log_path = log_path
        self._fake = fake
        self._lock = threading.RLock()
        self._state = "idle"
        self._phase: str | None = None
        self._title = ""
        self._detail = ""
        self._recorder: Any = None
        self._output_dir: Path | None = None
        self._options = MeetingSessionOptions()
        self._watch = CaptureWatch(capture_watch_config(config))
        self._silence_stop_enabled = True
        self._voice_prompt_enabled = True
        self._live_stop: threading.Event | None = None
        self._notice: str | None = None
        self._popup: str | None = None
        self._voice_prompt_open = False
        self._auto_stop_notice: str | None = None
        self._free_disk_gb: float | None = None
        self._free_disk_checked_at: float | None = None
        self._quit = threading.Event()

    # -- plumbing ---------------------------------------------------------

    def emit(self, event: str, payload: dict[str, Any] | None = None) -> None:
        self._send(event, payload)

    @property
    def state(self) -> str:
        with self._lock:
            return self._state

    def set_state(self, state: str, title: str, detail: str, phase: str | None = None) -> None:
        with self._lock:
            self._state = state
            self._phase = phase
            self._title = title
            self._detail = detail
        self.emit("state", {"state": state, "phase": phase, "title": title, "detail": detail})

    def fail(self, message: str) -> None:
        self.emit("failed", {"message": message})

    def _spawn(self, target: Callable[[], None], name: str) -> None:
        threading.Thread(target=target, name=name, daemon=True).start()

    # -- command dispatch -------------------------------------------------

    def handle_line(self, line: str) -> None:
        if not line.strip():
            return
        try:
            command = json.loads(line)
        except json.JSONDecodeError as exc:
            self.fail(f"Comando ilegible: {exc}")
            return
        if not isinstance(command, dict):
            self.fail("Cada linea debe ser un objeto JSON con 'cmd'.")
            return
        name = command.get("cmd")
        if not isinstance(name, str) or not name:
            self.fail("Falta 'cmd' en el comando.")
            return
        handler_name = self.COMMANDS.get(name)
        if handler_name is None:
            self.fail(f"Comando desconocido: {name}")
            return
        payload = command.get("payload") or {}
        if not isinstance(payload, dict):
            self.fail(f"El payload de '{name}' debe ser un objeto JSON.")
            return
        try:
            getattr(self, handler_name)(payload)
        except Exception as exc:
            logger.exception("El comando %s fallo", name)
            self.fail(str(exc))

    # -- lifecycle --------------------------------------------------------

    def serve(self, stream: TextIO) -> int:
        try:
            while True:
                line = stream.readline()
                if not line:
                    break
                self.handle_line(line)
                if self._quit.is_set():
                    break
        finally:
            self.shutdown()
        return 0

    def shutdown(self) -> None:
        """Stop the capture before the process leaves, so no audio is lost."""

        live_stop = self._live_stop
        if live_stop is not None:
            live_stop.set()
        recorder = self._recorder
        if recorder is not None and self.state == "recording":
            logger.warning("Cerrando con una grabacion activa: se guarda el audio sin procesar")
            try:
                recorder.stop()
            except Exception:
                logger.exception("No se pudo cerrar la grabacion al salir")

    def _cmd_quit(self, _payload: dict[str, Any]) -> None:
        self._quit.set()

    # -- handshake and status --------------------------------------------

    def _cmd_hello(self, _payload: dict[str, Any]) -> None:
        self.emit(
            "ready",
            {
                "protocol": PROTOCOL_VERSION,
                "appVersion": APP_VERSION,
                "python": platform.python_version(),
                "outputRoot": str(self._config.output_root),
                "capabilities": {
                    "loopback": "wasapi-loopback" if wasapi_loopback_supported() else "none",
                    "diarization": self._config.enable_diarization,
                    "cleanup": self._cleanup_supported(),
                    "fake": self._fake,
                },
            },
        )

    def _cmd_state(self, _payload: dict[str, Any]) -> None:
        with self._lock:
            payload = {"state": self._state, "phase": self._phase, "title": self._title, "detail": self._detail}
        self.emit("state", payload)

    def _cleanup_supported(self) -> bool:
        """The Google provider has no cleanup pass, so it cannot improve transcripts."""

        return self._config.summary_provider.lower().strip() != "google"

    # -- devices ----------------------------------------------------------

    def _cmd_devices(self, _payload: dict[str, Any]) -> None:
        errors: list[str] = []
        loopback: list[dict[str, Any]] = []
        microphones: list[dict[str, Any]] = []

        if self._fake:
            loopback = [{"index": 0, "name": "Altavoces (fake)", "isDefault": True}]
            microphones = [{"index": 0, "name": "Micrófono (fake)", "isDefault": True}]
        elif not wasapi_loopback_supported():
            # macOS and Linux have no WASAPI. Say so once, instead of reporting
            # "no hay salida disponible", which reads like a broken device.
            errors.append(
                "Esta versión solo captura el audio de la reunión en Windows. "
                "En este equipo puedes transcribir archivos, leer la biblioteca y editar el glosario."
            )
            microphones = self._query_microphones(errors)
        else:
            from core.wasapi_loopback import list_loopback_devices

            try:
                devices = list_loopback_devices()
            except (OSError, RuntimeError, ValueError) as exc:
                devices = []
                errors.append(f"No se pudieron consultar salidas WASAPI: {exc}")
            loopback = [
                {"index": device.index, "name": device.clean_name, "isDefault": device.is_default}
                for device in devices
            ]
            if not loopback:
                errors.append("No hay una salida WASAPI disponible para capturar el audio de la reunión.")
            microphones = self._query_microphones(errors)

        self.emit("devices", {"loopback": loopback, "microphones": microphones, "errors": errors})

    def _query_microphones(self, errors: list[str]) -> list[dict[str, Any]]:
        """List the input devices sounddevice can see, marking the default one."""

        try:
            queried = sd.query_devices()
            microphones = [
                {"index": index, "name": str(device["name"]), "isDefault": False}
                for index, device in enumerate(queried)
                if int(device["max_input_channels"]) > 0
            ]
        except (sd.PortAudioError, OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
            errors.append(f"No se pudieron consultar los micrófonos: {exc}")
            return []

        try:
            default_microphone = MeetingAudioRecorder.default_wasapi_input()
        except (sd.PortAudioError, OSError, RuntimeError, ValueError, KeyError, TypeError):
            default_microphone = None
        for microphone in microphones:
            microphone["isDefault"] = microphone["index"] == default_microphone
        if not microphones:
            errors.append("No hay micrófonos de entrada disponibles.")
        return microphones

    # -- capture ----------------------------------------------------------

    def _cmd_capture_start(self, payload: dict[str, Any]) -> None:
        if self.state not in IDLE_STATES:
            self.fail("Ya hay una captura o un procesamiento en curso.")
            return
        loopback_index = payload.get("loopbackIndex")
        microphone_index = payload.get("micIndex")
        if not isinstance(loopback_index, int) or not isinstance(microphone_index, int):
            self.fail("capture.start necesita loopbackIndex y micIndex enteros.")
            return

        options = payload.get("options") or {}
        if not isinstance(options, dict):
            self.fail("Las opciones de capture.start deben ser un objeto JSON.")
            return

        output_dir = self._config.output_root / datetime.now().strftime("%Y%m%d_%H%M%S")
        self._output_dir = output_dir
        self._options = MeetingSessionOptions(
            summary_enabled=as_bool(options.get("summary"), True),
            cleanup_enabled=as_bool(options.get("cleanup"), True) and self._cleanup_supported(),
        )
        self._silence_stop_enabled = as_bool(options.get("silenceStop"), True)
        self._voice_prompt_enabled = as_bool(options.get("voicePrompt"), True)
        self._watch = CaptureWatch(capture_watch_config(self._config))
        self._notice = None
        self._popup = None
        self._voice_prompt_open = False
        self._auto_stop_notice = None
        self._free_disk_checked_at = None
        self._recorder = self._build_recorder(
            output_dir,
            loopback_index=loopback_index,
            loopback_name=payload.get("loopbackName"),
            microphone_index=microphone_index,
        )
        self.set_state("starting", "INICIANDO CAPTURA", "Abriendo las fuentes de audio seleccionadas...")
        self._spawn(self._start_worker, "meik-capture-start")

    def _build_recorder(
        self,
        output_dir: Path,
        *,
        loopback_index: int,
        loopback_name: Any,
        microphone_index: int,
    ) -> Any:
        if self._fake:
            return _FakeCapture(output_dir)
        return MeetingAudioRecorder(
            output_dir=output_dir,
            target_sample_rate=self._config.sample_rate,
            target_channels=self._config.channels,
            devices=AudioDeviceSelection(microphone_device=microphone_index),
            backend="wasapi-loopback",
            loopback_device_index=loopback_index,
            loopback_device_name=loopback_name if isinstance(loopback_name, str) else None,
            stall_seconds=self._config.loopback_stall_seconds,
        )

    def _start_worker(self) -> None:
        recorder = self._recorder
        output_dir = self._output_dir
        if recorder is None or output_dir is None:
            return
        try:
            device = recorder.start()
            name = getattr(device, "clean_name", None) or "Salida seleccionada"
            self.emit("capture.started", {"systemName": name, "outputDir": str(output_dir)})
            self.set_state("recording", "GRABANDO", "Capturando el audio de la reunion y tu microfono.")
        except Exception as exc:
            logger.exception("No se pudo iniciar la captura")
            self.set_state("error", "ERROR", str(exc))
            self.fail(str(exc))
            return
        self._start_live_loop()

    def _start_live_loop(self) -> None:
        stop = threading.Event()
        self._live_stop = stop
        self._spawn(lambda: self._live_loop(stop), "meik-capture-live")

    def _live_loop(self, stop: threading.Event) -> None:
        while not stop.wait(LIVE_INTERVAL_SECONDS):
            try:
                self._publish_live()
            except Exception:  # one bad tick must not end the watch
                logger.exception("No se pudo publicar el estado de la captura")

    def _publish_live(self) -> None:
        recorder = self._recorder
        if recorder is None or self.state != "recording":
            return
        levels = recorder.levels()
        peaks = recorder.session_peaks()
        self.emit(
            "capture.levels",
            {
                "elapsed": recorder.elapsed_seconds(),
                "system": levels.get("system", 0.0),
                "microphone": levels.get("microphone", 0.0),
                "peaks": {"system": peaks.get("system", 0.0), "microphone": peaks.get("microphone", 0.0)},
                "silenceSeconds": recorder.silence_seconds(),
                "stalledSeconds": recorder.system_stalled_seconds(),
                "voiceSilenceSeconds": recorder.voice_silence_seconds(),
                "freeDiskGb": self._current_free_disk_gb(),
            },
        )
        decision = self._watch.evaluate(
            self._snapshot(recorder),
            silence_autostop_enabled=self._silence_stop_enabled,
            voice_prompt_enabled=self._voice_prompt_enabled,
        )
        self._apply_decision(recorder, decision)

    def _snapshot(self, recorder: Any) -> CaptureSnapshot:
        return CaptureSnapshot(
            elapsed_seconds=recorder.elapsed_seconds(),
            silence_seconds=recorder.silence_seconds(),
            voice_silence_seconds=recorder.voice_silence_seconds(),
            has_audio_activity=recorder.has_audio_activity(),
            has_voice_activity=recorder.has_voice_activity(),
            system_stalled_seconds=recorder.system_stalled_seconds(),
            system_voice_silence_seconds=recorder.system_voice_silence_seconds(),
            has_system_voice=recorder.has_system_voice(),
            free_disk_gb=self._current_free_disk_gb(),
        )

    def _current_free_disk_gb(self) -> float | None:
        """Re-read free space at most every 10 s; it changes slowly."""

        now = time.monotonic()
        if self._free_disk_checked_at is None or now - self._free_disk_checked_at >= 10.0:
            self._free_disk_checked_at = now
            self._free_disk_gb = free_disk_gb(self._output_dir or self._config.output_root)
        return self._free_disk_gb

    def _apply_decision(self, recorder: Any, decision: CaptureDecision) -> None:
        if decision.notice != self._notice or decision.popup != self._popup:
            self._notice = decision.notice
            self._popup = decision.popup
            self.emit("capture.notices", {"notice": decision.notice, "popup": decision.popup})
        if decision.stops_recording:
            logger.warning("Se detiene la grabacion: %s", decision.stop_reason)
            self.begin_stop(auto_stop_notice=decision.stop_reason)
            return
        if decision.prompt_voice:
            if not self._voice_prompt_open:
                self._voice_prompt_open = True
                self.emit("voice.prompt", {"silenceSeconds": recorder.voice_silence_seconds()})
        elif decision.dismiss_voice_prompt and self._voice_prompt_open:
            self._voice_prompt_open = False
            self.emit("voice.dismiss", {})

    def _cmd_capture_stop(self, _payload: dict[str, Any]) -> None:
        if not self.begin_stop():
            self.fail("No hay una grabacion activa que detener.")

    def begin_stop(self, *, auto_stop_notice: str | None = None) -> bool:
        """Close the capture and process it; safe to call from any thread."""

        with self._lock:
            if self._state != "recording" or self._recorder is None:
                return False
            self._state = "stopping"
        live_stop = self._live_stop
        if live_stop is not None:
            live_stop.set()
        self._voice_prompt_open = False
        if auto_stop_notice is not None:
            self._auto_stop_notice = auto_stop_notice
        self.set_state("stopping", "GUARDANDO AUDIO", "Cerrando la captura y preparando el archivo de audio...")
        self._spawn(self._process_worker, "meik-capture-process")
        return True

    def _cmd_voice_answer(self, payload: dict[str, Any]) -> None:
        if payload.get("continue"):
            recorder = self._recorder
            silence = recorder.voice_silence_seconds() if recorder is not None else 0.0
            self._watch.snooze_voice_prompt(silence)
            self._voice_prompt_open = False
            return
        if not self.begin_stop():
            self.fail("No hay una grabacion activa que detener.")

    def _process_worker(self) -> None:
        recorder = self._recorder
        output_dir = self._output_dir
        if recorder is None or output_dir is None:
            return
        MeetingSession(
            recorder=recorder,
            output_dir=output_dir,
            config=self._config,
            options=self._options,
            emit=self._on_session_message,
            create_transcriber=self._create_transcriber,
            summarizer_factory=_FakeSummarizer if self._fake else MeetingSummarizer,
            summary_config_factory=SummaryConfig,
            optimize=self._optimize,
            log=logger,
        ).run()
        self._recorder = None

    def _on_session_message(self, message: Any) -> None:
        if isinstance(message, CaptureSaved):
            self.set_state(
                "processing",
                "PROCESANDO",
                "Captura guardada; transcribiendo la reunion...",
                phase="saving",
            )
            self.emit(
                "capture.saved",
                {"audioPath": str(message.audio_path), "warnings": list(message.warnings)},
            )
            return
        if isinstance(message, ProcessingPhase):
            self.set_state("processing", message.title, message.detail, phase=message.state)
            return
        if isinstance(message, TranscriptionProgress):
            self.emit(
                "progress",
                {
                    "processedSeconds": message.processed_seconds,
                    "totalSeconds": message.total_seconds,
                },
            )
            return
        if isinstance(message, MeetingComplete):
            self.set_state("complete", "REUNION LISTA", "La transcripcion y los informes estan guardados.")
            self.emit(
                "meeting.complete",
                {
                    "outputDir": str(message.output_dir),
                    "transcript": str(message.transcript),
                    "report": str(message.report) if message.report else None,
                    "analysis": str(message.analysis) if message.analysis else None,
                    "optimization": optimization_payload(message.storage_optimization),
                    "autoStopNotice": self._take_auto_stop_notice(),
                },
            )
            return
        if isinstance(message, OperationFailed):
            self.set_state("error", "ERROR", message.message)
            self.emit(
                "failed",
                {
                    "message": message.message,
                    "optimization": optimization_payload(message.storage_optimization),
                },
            )

    def _take_auto_stop_notice(self) -> str | None:
        notice = self._auto_stop_notice
        self._auto_stop_notice = None
        return notice

    def _create_transcriber(
        self,
        *,
        diarize: bool,
        model: str | None = None,
        language: str | None = None,
    ) -> Any:
        if self._fake:
            return _FakeTranscriber()
        return FasterWhisperTranscriber(
            TranscriptionConfig(
                model_size=model or self._config.whisper_model,
                device=self._config.whisper_device,
                compute_type=self._config.whisper_compute_type,
                language=language or self._config.language,
                allow_cpu_fallback=self._config.allow_cpu_fallback,
                initial_prompt=self._config.initial_prompt,
                use_whisperx=diarize,
                diarize=diarize,
                hf_token=os.getenv("HF_TOKEN"),
            )
        )

    def _optimize(self, output_dir: Path) -> AudioOptimizationReport:
        if self._fake:
            return AudioOptimizationReport(converted=(), warnings=())
        return optimize_meeting_audio(output_dir, self._on_session_message)

    # -- meeting library --------------------------------------------------

    def _meeting_list_payload(self) -> dict[str, Any]:
        meetings: list[dict[str, Any]] = []
        for entry in list_meetings(self._config.output_root):
            directory = entry.transcript_path.parent
            tracks, mixed = saved_meeting_audio(directory)
            meetings.append(
                {
                    "dir": directory.name,
                    "title": entry.title,
                    "date": entry.meeting_date.isoformat(timespec="seconds"),
                    "durationSeconds": entry.duration_seconds,
                    "hasTranscript": entry.transcript_path.is_file(),
                    "hasReport": entry.summary_path is not None,
                    "hasImproved": entry.improved_path is not None,
                    # The detail builds its tabs from this: reading a document
                    # that is not there would only produce a failed event.
                    "hasAnalysis": (directory / DOCUMENT_FILES["analysis"]).is_file(),
                    # Absolute folder, so the front end never joins paths itself.
                    "path": str(directory),
                    "audio": mixed.name if mixed is not None else None,
                    "tracks": [path.name for _label, path in tracks if path is not None],
                }
            )
        return {"meetings": meetings, "outputRoot": str(self._config.output_root)}

    def _cmd_meetings_list(self, _payload: dict[str, Any]) -> None:
        self.emit("meetings", self._meeting_list_payload())

    def _cmd_meetings_read(self, payload: dict[str, Any]) -> None:
        kind = payload.get("kind")
        if kind not in DOCUMENT_FILES:
            self.fail(f"Tipo de documento desconocido: {kind!r}")
            return
        directory = meeting_path(self._config.output_root, payload.get("dir"))
        path = directory / DOCUMENT_FILES[kind]
        if not path.is_file():
            self.fail(f"La reunion no tiene {kind}.")
            return
        self.emit(
            "document",
            {
                "dir": directory.name,
                "kind": kind,
                "path": str(path),
                "text": path.read_text(encoding="utf-8-sig"),
            },
        )

    def _cmd_meetings_rename(self, payload: dict[str, Any]) -> None:
        title = payload.get("title")
        if not isinstance(title, str) or not title.strip():
            self.fail("El nombre de la reunion no puede quedar vacio.")
            return
        directory = meeting_path(self._config.output_root, payload.get("dir"))
        (directory / MEETING_TITLE_FILENAME).write_text(title.strip() + "\n", encoding="utf-8")
        self.emit("meetings", self._meeting_list_payload())

    def _cmd_meetings_transcribe(self, payload: dict[str, Any]) -> None:
        if self.state not in IDLE_STATES:
            self.fail("Espera a que termine la captura o el procesamiento antes de transcribir.")
            return
        directory = meeting_path(self._config.output_root, payload.get("dir"))
        self.set_state("processing", "TRANSCRIBIENDO", "Transcribiendo el audio guardado...", "transcribing")
        self._spawn(lambda: self._transcribe_worker(directory), "meik-transcribe")

    def _transcribe_worker(self, directory: Path) -> None:
        try:
            if (directory / "transcript_raw.md").is_file():
                raise RuntimeError("La reunion ya tiene una transcripcion; no se sobrescribio.")
            tracks, mixed = saved_meeting_audio(directory)
            if mixed is None and not any(path is not None for _label, path in tracks):
                raise RuntimeError("No se encontro audio guardado para transcribir.")
            has_participants = any(label == "Participantes" and path is not None for label, path in tracks)
            diarize = self._config.enable_diarization and (has_participants or mixed is not None)
            transcriber = self._create_transcriber(diarize=diarize)
            transcriber.on_progress = lambda processed, total: self.emit(
                "progress", {"processedSeconds": processed, "totalSeconds": total}
            )
            transcript = transcriber.transcribe_tracks(tracks, directory, fallback_audio=mixed)
            if not transcript.markdown_path.is_file():
                raise RuntimeError("La transcripcion no genero el archivo Markdown esperado.")
        except Exception as exc:
            logger.exception("No se pudo transcribir %s", directory)
            self.set_state("error", "ERROR", str(exc))
            self.fail(str(exc))
            return
        self.set_state("idle", "LISTO PARA GRABAR", "El audio guardado ya tiene transcripcion.")
        self.emit("transcribe.complete", {"outputDir": str(directory), "transcript": str(transcript.markdown_path)})

    def _cmd_meetings_optimize(self, payload: dict[str, Any]) -> None:
        if self.state not in IDLE_STATES:
            self.fail("Espera a que termine la captura o el procesamiento antes de optimizar audio.")
            return
        directory = meeting_path(self._config.output_root, payload.get("dir"))
        self.set_state("processing", "OPTIMIZANDO AUDIO", "Convirtiendo los WAV a MP3...", "optimizing")
        self._spawn(lambda: self._optimize_worker(directory), "meik-optimize")

    def _optimize_worker(self, directory: Path) -> None:
        try:
            report = optimize_meeting_audio(directory, self._on_session_message)
        except Exception as exc:
            logger.exception("No se pudo optimizar el audio de %s", directory)
            report = AudioOptimizationReport(
                converted=(),
                warnings=(f"No se pudo completar la optimizacion: {exc}",),
            )
        self.set_state("idle", "LISTO PARA GRABAR", "Audio de la reunion optimizado.")
        self.emit("optimize.complete", {"outputDir": str(directory), "optimization": optimization_payload(report)})

    def _cmd_meetings_search(self, payload: dict[str, Any]) -> None:
        query = payload.get("query")
        if not isinstance(query, str) or not query.strip():
            self.emit("search", {"query": "", "results": []})
            return
        needle = query.strip().casefold()
        results: list[dict[str, Any]] = []
        for entry in list_meetings(self._config.output_root):
            directory = entry.transcript_path.parent
            snippet: str | None = None
            if entry.transcript_path.is_file():
                try:
                    text = entry.transcript_path.read_text(encoding="utf-8-sig")
                except (OSError, UnicodeError):
                    text = ""
                for line in text.splitlines():
                    if needle in line.casefold():
                        snippet = line.strip()[:200]
                        break
            if needle in entry.title.casefold() or snippet is not None:
                results.append(
                    {
                        "dir": directory.name,
                        "title": entry.title,
                        "date": entry.meeting_date.isoformat(timespec="seconds"),
                        "snippet": snippet,
                    }
                )
        self.emit("search", {"query": query, "results": results})

    # -- loose files -------------------------------------------------------

    def _cmd_files_transcribe(self, payload: dict[str, Any]) -> None:
        """Transcribe one audio or video file the user picked.

        The checks happen here, before a worker exists: an unsupported extension
        or a missing file must fail immediately, not after the model loads.
        """

        if self.state not in IDLE_STATES:
            self.fail("Espera a que termine la captura o el procesamiento antes de transcribir un archivo.")
            return
        raw_path = payload.get("path")
        if not isinstance(raw_path, str) or not raw_path.strip():
            self.fail("files.transcribe necesita la ruta de un archivo.")
            return
        output_format = payload.get("format", "txt")
        if output_format not in OUTPUT_FORMATS:
            self.fail(
                f"Formato de salida desconocido: {output_format!r}. "
                f"Se admiten {', '.join(OUTPUT_FORMATS)}."
            )
            return
        source = Path(raw_path).expanduser()
        if not source.is_file():
            self.fail(f"No existe el archivo {source}.")
            return
        if not is_supported(source):
            supported = ", ".join(sorted(SUPPORTED_FORMATS))
            self.fail(f"Formato no compatible: {source.suffix or 'sin extensión'}. Se admiten: {supported}.")
            return

        raw_output = payload.get("outputDir")
        output_dir = source.parent
        if isinstance(raw_output, str) and raw_output.strip():
            output_dir = Path(raw_output).expanduser()
        model = payload.get("model") if isinstance(payload.get("model"), str) else None
        language = payload.get("language") if isinstance(payload.get("language"), str) else None

        self.set_state("processing", "TRANSCRIBIENDO", f"Transcribiendo {source.name}...", "transcribing")
        self._spawn(
            lambda: self._file_transcribe_worker(source, output_format, output_dir, model, language),
            "meik-file",
        )

    def _file_transcribe_worker(
        self,
        source: Path,
        output_format: str,
        output_dir: Path,
        model: str | None,
        language: str | None,
    ) -> None:
        try:
            transcriber = self._create_transcriber(
                diarize=False,
                model=model or self._config.whisper_model,
                language=language or self._config.language,
            )
            result = transcribe_file(
                source,
                output_dir=output_dir,
                output_format=output_format,
                on_progress=lambda processed, total: self.emit(
                    "files.progress", {"processedSeconds": processed, "totalSeconds": total}
                ),
                transcriber=transcriber,
            )
        except Exception as exc:
            logger.exception("No se pudo transcribir %s", source)
            self.set_state("error", "ERROR", str(exc))
            self.fail(str(exc))
            return
        self.set_state("idle", "LISTO PARA GRABAR", "El archivo ya tiene su transcripción.")
        self.emit(
            "files.complete",
            {
                "source": str(result.source),
                "output": str(result.output_path),
                "outputDir": str(result.output_path.parent),
                "format": result.output_format,
                "text": result.text,
            },
        )

    # -- glossary and settings -------------------------------------------
    def _glossary_payload(self) -> dict[str, Any]:
        entries = read_glossary_entries()
        return {
            "path": str(glossary_path()),
            "entries": [{"term": entry.term, "variants": list(entry.variants)} for entry in entries],
        }

    def _cmd_glossary_list(self, _payload: dict[str, Any]) -> None:
        self.emit("glossary", self._glossary_payload())

    def _cmd_glossary_save(self, payload: dict[str, Any]) -> None:
        raw = payload.get("entries")
        if not isinstance(raw, list):
            self.fail("glossary.save necesita una lista de entradas.")
            return
        entries = []
        for item in raw:
            if not isinstance(item, dict):
                continue
            variants = item.get("variants")
            if not isinstance(variants, list):
                variants = []
            entries.append(
                GlossaryEntry(
                    term=str(item.get("term", "")).strip(),
                    variants=tuple(str(variant).strip() for variant in variants if str(variant).strip()),
                )
            )
        save_glossary_entries(entries)
        self.emit("glossary", self._glossary_payload())

    def _cmd_settings(self, _payload: dict[str, Any]) -> None:
        config = self._config
        self.emit(
            "settings",
            {
                "outputRoot": str(config.output_root),
                "language": config.language,
                "whisperModel": config.whisper_model,
                "device": config.whisper_device,
                "computeType": config.whisper_compute_type,
                "diarization": config.enable_diarization,
                "provider": config.summary_provider,
                "anthropicModel": config.anthropic_model,
                "googleModel": config.google_model,
                "openrouterModel": config.openrouter_model,
                "cleanupSupported": self._cleanup_supported(),
                "thresholds": {
                    "silenceAutostopSeconds": config.silence_autostop_seconds,
                    "voicePromptSeconds": config.voice_prompt_seconds,
                    "loopbackStallSeconds": config.loopback_stall_seconds,
                    "systemVoiceNoticeSeconds": config.system_voice_notice_seconds,
                    "maxRecordingSeconds": config.max_recording_seconds,
                    "minFreeDiskGb": config.min_free_disk_gb,
                    "criticalFreeDiskGb": config.critical_free_disk_gb,
                },
                # Same numbers the engine uses to decide that a channel is silent
                # or merely quiet, so the meters never disagree with the warnings.
                "levels": {"silencePeak": SILENCE_PEAK, "veryLowPeak": VERY_LOW_PEAK},
                "logPath": str(self._log_path) if self._log_path else None,
                "ffmpeg": shutil.which("ffmpeg") is not None,
            },
        )


def _force_utf8_console() -> None:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except (OSError, ValueError):
                pass


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Puente JSON-lines entre la interfaz de Quique y el motor de reuniones.")
    parser.add_argument("--fake", action="store_true", help="Usa audio, transcripcion y resumen sinteticos.")
    parser.add_argument("--selftest", action="store_true", help="Emite ready y los dispositivos, y sale.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    _force_utf8_console()
    log_path = configure_logging()
    config = load_config()
    emitter = Emitter(sys.stdout)
    daemon = MeetingDaemon(config=config, send=emitter.send, log_path=log_path, fake=args.fake)
    if args.selftest:
        daemon.handle_line(json.dumps({"cmd": "hello"}))
        daemon.handle_line(json.dumps({"cmd": "devices.list"}))
        return 0
    return daemon.serve(sys.stdin)


if __name__ == "__main__":
    raise SystemExit(main())
