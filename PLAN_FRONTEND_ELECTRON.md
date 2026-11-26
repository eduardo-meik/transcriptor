# Plan: frontend Electron (Quique) para Transcriptor

> **Estado: las diez fases están hechas.** La interfaz vive en `desktop/` como
> Quique y el motor sigue siendo Python (`core/`, `meik_daemon.py`), hablando
> `meik/1` por `stdin`/`stdout`. `meeting_gui.py` queda como referencia y
> `main.py --legacy-gui`. Cada fase termina con sus tests, su documentación y su
> commit.

## Objetivo

Reemplazar (o acompañar) la ventana Tkinter de `meeting_gui.py` por una
aplicación de escritorio Electron + React + TypeScript con el diseño de
**Yogurt** (`C:\Meik_Apps\Tools\yogurt`), conservando intacto el motor Python
(`core/`): captura WASAPI, faster-whisper/WhisperX, resumen con proveedores
externos, optimización WAV→MP3, glosario y biblioteca de reuniones.

La aplicación no se reescribe: Electron es la **capa de presentación**, Python
sigue siendo el **motor** que hace el trabajo pesado (GPU, audio, FFmpeg).

## Alcance

Incluye:

- Ventana principal con barra lateral y las cinco secciones del producto:
  **Captura**, **Reuniones**, **Transcribir**, **Glosario**, **Ajustes**.
- Medidores de nivel en vivo, temporizador, estados de la sesión, avisos de
  canal silencioso/estancado, auto-stop por silencio y pregunta "¿Continúa la
  reunión?".
- Ventana compacta *always-on-top* durante la grabación minimizada.
- Biblioteca de reuniones con búsqueda, detalle por pestañas
  (Transcripción / Mejorada / Informe / Análisis), reproductor de audio,
  renombrar, transcribir audio pendiente, optimizar a MP3, abrir carpeta.
- CRUD del glosario (lo que Whisper recibe como `initial_prompt`).
- Sección **Transcribir archivo**: audio o video suelto → TXT/SRT/VTT/JSON,
  equivalente actual de `transcriptor.py` pero sobre el motor `core/`.
- Empaquetado con `electron-builder` para Windows.

No incluye (explícito):

- Reescribir captura de audio, ASR o resumen en Node. Nunca.
- Edición de transcripciones enriquecida (tipo Notas de Yogurt) en la v1.
- Sincronización en la nube, calendario, companion móvil, MCP.

## Inventario del estado actual

| Pieza | Archivo | Rol |
|---|---|---|
| Entry point | `main.py` | CLI + `--gui` → `run_gui(config)` |
| Puente sin UI | `meik_daemon.py` | Protocolo JSON-lines por stdio para el frontend Electron; `--fake` y `--selftest` |
| UI Tkinter | `meeting_gui.py` (2 100 líneas) | 3 pestañas, medidores, popup, biblioteca, glosario |
| Captura | `core/audio_recorder.py` | `levels()`, `elapsed_seconds()`, `session_peaks()`, `silence_seconds()`, `system_stalled_seconds()`, `start()`, `stop()` |
| Watchdog | `core/capture_watch.py` | silencio, voz, disco, tope de duración |
| ASR | `core/transcriber.py` | `FasterWhisperTranscriber.transcribe_tracks()`, `on_progress` |
| Informes | `core/summarizer.py` | `summarize_to_file()`, `save_cleaned_transcript()`, `build_meeting_analysis()` |
| MP3 | `core/audio_optimizer.py` | `optimize_wav_files()`, `read_mp3_duration()` |
| Config | `core/config.py` | `AppConfig`, glosario, `.env` |
| Datos | `outputs/<YYYYmmdd_HHMMSS>/` | `meeting_title.txt`, `transcript_raw.md`, `transcript_cleaned.md`, `meeting_report.md`, `meeting_analysis.md`, `meeting_audio.mp3`, `microphone_raw.mp3`, `system_loopback.mp3` |
| Transcriptor de archivos | `transcriptor.py` | Whisper de archivo suelto → txt/srt/vtt/json (usa el paquete `whisper`, no `faster-whisper`) |
| Calidad | 255 tests unittest + `ruff` + `mypy` en `.github/workflows/ci.yml` | |

Observación clave: `meeting_gui.py` ya está escrito como **UI sobre una cola de
mensajes** (`RecordingStarted`, `CaptureSaved`, `ProcessingPhase`,
`TranscriptionProgress`, `MeetingComplete`, `OperationFailed`,
`AudioOptimizationComplete`, `TranscriptionComplete`). Ese contrato es
exactamente lo que el frontend necesita: sólo hay que serializarlo a JSON.

## Referencia de diseño: qué se toma de Yogurt

Tomar:

- Ventana **frameless** con `titleBarStyle: 'hidden'` +
  `titleBarOverlay` (los botones nativos se dibujan sobre la barra de la app),
  52 px de alto, `autoHideMenuBar`.
- Barra lateral de 240 px con buscador arriba, secciones, y pie inferior
  (versión / logs). Colapsable con `Ctrl+Shift+S`.
- Sistema de tokens CSS: superficies neutras (`--bg`, `--chrome`, `--card`,
  `--float`), tinta (`--ink`, `--heading`, `--written`, `--muted`), `--line`,
  **acento `#6F3000`**, `--shadow`, `--shadow-soft`, duraciones `120/180/240 ms`
  y curvas `cubic-bezier(.23,1,.32,1)`.
- Tema claro + oscuro por `prefers-color-scheme`, sin selector manual en v1.
- Toolbar con breadcrumb + acciones a la derecha; contenido con scroll interno
  (la ventana nunca hace scroll de página).
- Tipografía del sistema (`Segoe UI` en Windows), 13 px, `letter-spacing -.012em`.
- Paleta de componentes: botón fantasma, pill de estado, tarjetas, tablas de
  filas con hover, diálogos modales con `aria-modal`, toasts, skeletons.
- Patrones de proceso: `electron-vite` (main/preload/renderer), preload con
  `contextBridge` y API tipada en `src/shared/`, ventana sin `nodeIntegration`,
  CSP estricta en build, `will-navigate` bloqueado, `requestSingleInstanceLock`.
- Tooling: TypeScript estricto, `vitest` para lógica pura, `playwright` para
  e2e con backend falso (`YOGURT_FAKE=1` → aquí `MEIK_FAKE=1`).

No tomar (no aplica al producto):

- `node-llama-cpp`, Tiptap, editor de notas, agenda, carpetas, companion,
  actualizador `electron-updater`, i18n de 30 locales, fricción de onboarding
  larga. El idioma de la UI es **español**, con las mismas cadenas que hoy usa
  la app Tkinter.

## Identidad visual: Quique

La aplicación se llama **Quique** (vendor: Meik Labs). Ya existe el activo de
marca en el repositorio:

- `quique-logo.svg` — 2048×2048, vectorial, ya usa `#6f3000` como relleno
  principal (tejón/honey badger en marrón, negro y blanco).
- `quique-logo.jpg` — raster con fondo blanco; sirve para documentación, no
  para iconos con transparencia.

Paleta derivada del logo, con el contraste calculado (WCAG sobre los tokens de
superficie de Yogurt):

| Token | Claro | Contraste | Oscuro | Contraste |
|---|---|---|---|---|
| `--accent` (texto/acción sobre fondo) | `#6F3000` | 10.01:1 sobre `#FFFFFF`, 9.26:1 sobre `#F6F6F6` | `#C4956F` | 6.45:1 sobre `#1B1B1D` |
| `--primary` (relleno de botón) + `--primary-ink` | `#6F3000` + `#FFFFFF` | 10.01:1 | `#C4956F` + `#1B1B1D` | 6.45:1 |
| `--primary-hover` | `#662C00` | — | `#D2A581` | — |
| `--accent-soft` (selección, chips) | `#F1EAE6` | — | `#2E231C` | — |
| `--danger` | `#B63C4D` (el de Yogurt) | 5.61:1 sobre blanco | `#F098A5` | 7.98:1 sobre `#1B1B1D` |

Derivados de los activos — **implementados** (`desktop/scripts/icons.mjs`, se
regeneran con `pnpm --dir desktop icons`):

1. `desktop/build/icon.svg` — identidad del icono: tile redondeado de 1024 con
   la cabeza del tejón recortada del mismo dibujo. El recorte es sólo un cambio
   de `viewBox` sobre los paths originales, y el arte se dibuja con un 25 % de
   sobreescaneo para que los cortes rectos del encuadre caigan fuera de la
   forma redondeada.
2. `desktop/build/icon.ico` (16/24/32/48/64/128/256) con entradas DIB de alfa
   recto hasta 64 px y entradas PNG para 128 y 256; `build/icon.png` (1024) y
   `build/icons/*.png` (16 a 1024).
3. `desktop/build/logo.svg` y `desktop/src/renderer/public/logo.svg` — la
   ilustración completa sin tile, para la barra lateral, el onboarding y la
   documentación.
4. `desktop/src/renderer/public/favicon.png` (32 px).

`pnpm --dir desktop icons:check` falla si un activo commiteado ya no coincide con
el maestro, para que un cambio de logo sin re-exportar se detecte en CI.

Pendiente para fases posteriores: `tray.ico` (16/32) si se añade bandeja, y un
glyph monocromo para el estado de grabación de `CompactRecording` — se derivará
del contorno del SVG, no de un raster.

`productName: Quique`, mientras `appId` y `AppUserModelID` se mantienen en
`com.meiklabs.transcriptor` / `MeikLabs.Transcriptor` para que la app siga
agrupada en la barra de tareas junto a las instalaciones existentes.

`productName: Quique`, mientras `appId` y `AppUserModelID` se mantienen en
`com.meiklabs.transcriptor` / `MeikLabs.Transcriptor` para que la app siga
agrupada en la barra de tareas junto a las instalaciones existentes.

## Decisión de arquitectura

### Backend Python como *sidecar* con JSON-lines sobre stdio

```
Electron main  ──spawn──▶  python -u meik_daemon.py   (proceso hijo, largo)
     ▲                            │
     │  1 JSON por línea (stdin → comandos)
     │  1 JSON por línea (stdout → eventos)
     │                            ▼
 IPC tipado                core/audio_recorder.py
     │                     core/transcriber.py
     ▼                     core/summarizer.py
 Renderer (React)          core/audio_optimizer.py
```

Por qué:

- Reutiliza `core/` sin tocar ASR, WASAPI ni proveedores: cero riesgo de
  regresión en la captura.
- El proceso hijo aísla fallos de CUDA/torch/FFmpeg: si muere, la UI sigue y
  muestra un estado explícito en vez de desaparecer.
- `stdout` reservado a JSON ⇒ protocolo trivial de parsear, sin dependencias
  nuevas (no hace falta FastAPI/uvicorn ni puertos TCP, que además chocarían
  con firewall corporativo).
- Streaming natural para medidores a 4 Hz y progreso de transcripción.

Alternativas descartadas:

| Opción | Por qué no |
|---|---|
| Reimplementar captura/ASR en Node | Duplicaría WASAPI loopback + Whisper + pyannote; inviable |
| Server HTTP local (FastAPI) | Puerto, CORS, vida del proceso, firewall; no aporta sobre stdio |
| `child_process` por comando | La grabación vive en memoria del proceso; imposible con procesos efímeros |
| `pywebview` / Tauri | El usuario pidió Electron y Yogurt es Electron |

### Convivencia con la GUI Tkinter

- La rama `graba` pasa a llamarse `legacy`: esa línea queda como la versión
  Tkinter. La UI Tkinter **se conserva** hasta alcanzar paridad, pero **se
  renombra su entrada**: `--gui` pasa a lanzar la interfaz Electron y Tkinter
  queda detrás de `--legacy-gui`. Es un rename de superficie:
  `run_gui(config)` y `MeetingControlApp` no cambian.
  Afecta a `tests/test_meeting_gui.py::test_gui_flag_is_available_without_changing_cli_default`,
  que hoy hace `parse_args("--gui").gui is True` y pasará a comprobar
  `--legacy-gui`; y al README, que documenta `python main.py --gui`.
- Se extrae el pipeline de reunión a `core/meeting_session.py` (sin Tk) y
  `meeting_gui.py` pasa a ser un adaptador. Los tests actuales parchean
  `meeting_gui.FasterWhisperTranscriber`, `meeting_gui.MeetingSummarizer` y
  `app._optimize_audio_after_processing`, así que el adaptador debe **pasar
  esos símbolos del módulo como argumentos en tiempo de llamada** (resolución
  dinámica de globals) y re-exportar los dataclasses de mensaje desde
  `meeting_gui`. Verificación: suite completa verde (255 tests) sin cambiar la
  lógica de los tests.
- Al cerrar la Fase 10, `meeting_gui.py` queda en el repositorio como legado
  documentado (sin borrar), y README indica `--legacy-gui` para abrirlo.

## Estructura de archivos propuesta

Python (raíz, junto a `main.py`):

```
core/meetings.py           # MeetingEntry, list_meetings, saved_meeting_audio,
                           # derive_meeting_title, format_meeting_duration, format_elapsed
core/meeting_events.py     # dataclasses de mensajes (movidas desde meeting_gui)
core/meeting_session.py    # pipeline: stop → captura → transcribir → informe → MP3
core/file_transcription.py # audio/video suelto → txt|srt|vtt|json (sobre core/transcriber)
meik_daemon.py             # servidor JSON-lines (stdin/stdout), workers y estado
```

Electron:

```
desktop/
  package.json
  electron.vite.config.ts
  electron-builder.yml
  tsconfig.json
  playwright.config.ts
  vitest.config.ts
  scripts/icons.mjs  # genera build/** y src/renderer/public/{favicon.png,logo.svg}
  build/            # icon.svg, icon.png, icon.ico, icons/*.png (generado), recursos de instalador
  resources/        # iconos de ventana/bandeja cuando se añadan
  src/
    main/
      index.ts           # ciclo de vida, instancia única, arranque del backend
      window.ts          # BrowserWindow + windowChrome (hidden + overlay)
      compact.ts         # ventana compacta de grabación (alwaysOnTop, frameless)
      backend.ts         # spawn, framing JSON-lines, restart con backoff, handshake
      ipc.ts             # canales tipados renderer ⇄ daemon (allowlist)
      audioProtocol.ts   # protocolo meik-audio:// con Range para el reproductor
      paths.ts           # raíz del proyecto, python del venv, logs, outputs
      menu.ts            # menú mínimo + atajos
      log.ts
    preload/
      index.ts           # contextBridge: window.meik (tipado, sin Node)
    renderer/
      index.html
      src/
        main.tsx
        App.tsx
        styles/tokens.css, styles.css
        components/  Button Card Meter Timer StatusPill Tabs Dialog ConfirmDialog
                     Toast Select Switch SearchDialog EmptyState Skeleton
                     Sidebar Toolbar AudioPlayer ListRow
        screens/     Capture Meetings MeetingDetail Transcribe Glossary Settings
                     Onboarding CompactRecording
        state/       useBackend captureStore meetingsStore glossaryStore
        lib/         format.ts dbfs.ts protocol.ts search.ts
    shared/
      protocol.ts        # tipos de comandos/eventos (única fuente de verdad TS)
      types.ts           # MeetingEntry, DeviceOption, OptimizationReport…
  test/                  # vitest: protocolo, formato, reducers, búsqueda
  e2e/                   # playwright con MEIK_FAKE=1
```

## Protocolo `meik/1` — **implementado**

Un objeto JSON por línea, UTF-8. `stdout` **sólo** lleva protocolo; logs y
trazas van a `stderr` y al archivo de `configure_logging()`. Un consumidor puede
exigir que cada línea de `stdout` parsee como JSON, y así lo comprueba
`tests/test_meik_daemon.py`.

Comandos (`{"cmd": "...", "payload": {...}}`):

| comando | payload | respuesta |
|---|---|---|
| `hello` | — | evento `ready` |
| `state.get` | — | evento `state` con el último título y detalle |
| `devices.list` | — | evento `devices` |
| `capture.start` | `{"loopbackIndex":14,"loopbackName":"AirPods","micIndex":7,"options":{"summary":true,"cleanup":true,"silenceStop":true,"voicePrompt":true}}` | `capture.started` |
| `capture.stop` | — | `capture.saved` → `state`… → `meeting.complete` |
| `capture.voiceAnswer` | `{"continue":true}` | — (o `failed` si se detiene sin captura) |
| `meetings.list` | — | evento `meetings` |
| `meetings.read` | `{"dir":"20261126_091017","kind":"transcript\|improved\|report\|analysis"}` | evento `document` |
| `meetings.rename` | `{"dir":"…","title":"…"}` | evento `meetings` |
| `meetings.transcribe` | `{"dir":"…"}` | `transcribe.complete` / `failed` |
| `meetings.optimize` | `{"dir":"…"}` | `optimize.complete` / `failed` |
| `meetings.search` | `{"query":"…"}` | evento `search` |
| `glossary.list` | — | evento `glossary` |
| `glossary.save` | `{"entries":[{"term":"OKR","variants":["okr","o ke r"]}]}` | evento `glossary` |
| `settings.get` | — | evento `settings` |
| `files.transcribe` | `{"path":"C:/…/video.mp4","format":"srt","outputDir":"…","model":"base","language":"es"}` | `files.progress` → `files.complete` / `failed` |
| `app.quit` | — | cierre ordenado |

Eventos (`{"event": "...", "payload": {...}}`):

| evento | payload |
|---|---|
| `ready` | `{"protocol":1,"appVersion":"0.1.0","python":"3.13.14","outputRoot":"…","capabilities":{"loopback":"wasapi-loopback","diarization":true,"cleanup":true,"fake":false}}` |
| `state` | `{"state":"idle\|starting\|recording\|stopping\|processing\|complete\|error","phase":"saving\|transcribing\|summarizing\|optimizing\|null","title":"…","detail":"…"}` |
| `devices` | `{"loopback":[{"index":14,"name":"AirPods","isDefault":true}],"microphones":[{"index":7,"name":"Mic","isDefault":false}],"errors":[]}` |
| `capture.started` | `{"systemName":"AirPods","outputDir":"…"}` |
| `capture.levels` | `{"elapsed":312.4,"system":0.031,"microphone":0.004,"peaks":{…},"silenceSeconds":…,"stalledSeconds":…,"voiceSilenceSeconds":…,"freeDiskGb":…}` — 4 Hz |
| `capture.notices` | `{"notice":"…\|null","popup":"●  SIN AUDIO · 00:03:12\|null"}` — sólo al cambiar |
| `capture.saved` | `{"audioPath":"…","warnings":["…"]}` |
| `progress` | `{"processedSeconds":…,"totalSeconds":…}` |
| `voice.prompt` | `{"silenceSeconds":…}` |
| `voice.dismiss` | `{}` |
| `meeting.complete` | `{"outputDir":"…","transcript":"…","report":"…\|null","analysis":"…\|null","optimization":{"converted":[],"warnings":[]},"autoStopNotice":"…\|null"}` |
| `failed` | `{"message":"…"}` y, si venía del pipeline, `"optimization":{…}` |
| `optimize.complete` | `{"outputDir":"…","optimization":{…}}` |
| `transcribe.complete` | `{"outputDir":"…","transcript":"…"}` |
| `meetings` | `{"outputRoot":"…","meetings":[{"dir","path","title","date","durationSeconds","hasTranscript","hasReport","hasImproved","hasAnalysis","audio","tracks":[…]}]}` |
| `document` | `{"dir":"…","kind":"report","path":"…","text":"…"}` |
| `search` | `{"query":"…","results":[{"dir","title","date","snippet"}]}` |
| `glossary` | `{"path":"…","entries":[{"term":"OKR","variants":["okr"]}]}` |
| `files.progress` | `{"processedSeconds":…,"totalSeconds":…}` |
| `files.complete` | `{"source":"…","output":"…","outputDir":"…","format":"srt","text":"…"}` |
| `settings` | `{"outputRoot","language","whisperModel","device","computeType","diarization","provider","anthropicModel","googleModel","openrouterModel","cleanupSupported","thresholds":{…},"levels":{"silencePeak":0.0005,"veryLowPeak":0.01},"logPath","ffmpeg":true}` |

Decisiones tomadas al implementarlo:

- **Sin evento `processing`**: el plan lo separaba de `state`, pero duplicaba la
  fuente de verdad. `state` lleva `phase` y es cuanto necesita la pantalla de
  Captura.
- **`devices` sin `label`**: se emiten `index`, `name` e `isDefault` y el
  frontend formatea. Un formato compartido en dos lenguajes se desincroniza.
- **`capture.levels` lleva los contadores** (silencio, estancamiento, voz, disco)
  además de los niveles, para que un contador en vivo no necesite otro evento.
- **`capture.notices` sólo al cambiar**, porque el texto es para humanos.
- **El glosario usa `variants`**, que es lo que guarda `core/config.py`; el plan
  decía `replacement` y no existía.
- **Comandos por hilo**: `hello`, `state.get`, `devices.list`, `meetings.*` de
  lectura, `glossary.*`, `settings.get` y `app.quit` se responden en el hilo
  lector; `capture.start`, `capture.stop`, `meetings.transcribe` y
  `meetings.optimize` en un hilo trabajador.
- **`meeting_path()` rechaza nombres fuera de la raíz de salida**, incluidos
  `..`, rutas con separador y nombres inexistentes.
- **`meetings` lleva `path` absoluto y `hasAnalysis`**: el front end no compone
  rutas ni pide documentos que no existen.
- **El audio de las reuniones no viaja por `meik/1`**: lo sirve el proceso
  principal en el esquema propio `meik-audio://audio/<carpeta>/<archivo>`, con
  soporte de `Range` y validación de la ruta contra la raíz de salida.

## Fases de trabajo

### Fase 0 — Preparación (0,5 día) — **hecha**

1. Ramas: `graba` renombrada a `legacy` (queda como línea de la GUI Tkinter) y
   `quique` creada desde ella para todo el trabajo del frontend. La rama remota
   sigue llamándose `origin/graba` hasta que se decida publicar `legacy`.
2. Registrar línea base: `python -m unittest discover -s tests` (252 OK),
   `ruff`, `mypy`.
3. Añadir a `.gitignore`: `desktop/node_modules/`, `desktop/out/`,
   `desktop/dist/`, `desktop/test-results/`, con la excepción
   `!desktop/build/**` para que las reglas de empaquetado no oculten los iconos.
4. Activos de marca generados desde `quique-logo.svg` con
   `desktop/scripts/icons.mjs` (ver "Identidad visual: Quique").

### Fase 1 — Extracción del núcleo sin UI — **hecha**

1. `core/meeting_events.py`: los dataclasses de mensaje y el alias
   `MeetingMessage` (antes `GuiMessage`). `meeting_gui` los importa del módulo
   nuevo, así que siguen siendo los mismos objetos de clase y `isinstance`
   sigue valiendo.
2. `core/meetings.py`: `MeetingEntry`, `MEETING_TITLE_FILENAME`,
   `format_elapsed`, `format_meeting_duration`, `saved_meeting_audio`,
   `derive_meeting_title` y `list_meetings`. `meeting_gui` los re-exporta.
3. `core/meeting_session.py`: `MeetingSession` + `MeetingSessionOptions` con el
   pipeline exacto (captura → avisos → transcribir → limpieza → informe →
   análisis → optimizar). Recibe `emit`, `create_transcriber`,
   `summarizer_factory`, `summary_config_factory`, `optimize` y `log`, y
   **nunca lanza**: reporta con `OperationFailed`.
4. `meeting_gui._process_recording_worker` construye la sesión pasando
   `self._create_transcriber`, `MeetingSummarizer`, `SummaryConfig`,
   `self._optimize_audio_after_processing` y `logger`, todos resueltos en la
   llamada, para que los `mock.patch` del módulo sigan interceptando.
   El `on_progress` de la transcripción pasó de `_create_transcriber` a la
   sesión, que es quien emite `TranscriptionProgress`.
5. Verificación: **255 tests verde** (los 252 previos + 3 nuevos de
   `tests/test_meeting_session.py`), `ruff` limpio y prueba de humo del
   pipeline en sus cuatro caminos (completo, sin informes, fallo de captura y
   canal mudo).
6. Desviación respecto al plan: un test parcheaba
   `meeting_gui.read_mp3_duration`, un símbolo que ahora vive en
   `core.meetings`; se actualizó **sólo el destino del parche**
   (`tests/test_meeting_gui.py`), sin cambiar lo que verifica.

### Fase 2 — Daemon `meik_daemon.py` — **hecha**

1. `MeetingDaemon` envuelve `MeetingAudioRecorder`, `MeetingSession`,
   `CaptureWatch`/`CaptureSnapshot`, la biblioteca y el glosario; el lector de
   `stdin` responde en el acto lo que no bloquea y manda a un hilo trabajador
   `capture.start`, `capture.stop`, `meetings.transcribe` y
   `meetings.optimize`.
2. `Emitter` serializa los frames con lock; `_force_utf8_console()` y
   `configure_logging()` dejan `stdout` sólo para el protocolo. Verificado
   separando los dos flujos.
3. Hilo en vivo a 4 Hz que publica `capture.levels` (niveles, picos, silencio,
   estancamiento, voz y disco) y evalúa el `CaptureWatch`.
4. La decisión del watch se traduce en eventos: `capture.notices` al cambiar el
   texto, `voice.prompt`/`voice.dismiss` y auto-stop reutilizando `begin_stop()`
   con el motivo en `meeting.complete.autoStopNotice`.
5. `--fake` sustituye dispositivos, transcripción, resumen y optimización por
   dobles sintéticos; `--selftest` emite `ready` + `devices` y sale.
6. **11 tests nuevos** en `tests/test_meik_daemon.py`: framing, comandos
   desconocidos y sin `cmd`, guardas de estado, traversal de `meeting_path`,
   una reunión fake completa por eventos, y un subproceso que exige que cada
   línea de `stdout` sea JSON.
7. Verificación: además de los tests, una reunión fake conducida por tubería
   real (`hello` → `devices.list` → `capture.start` → `capture.stop` →
   `meetings.list/read/rename/search` → `settings.get` → `glossary.list` →
   `app.quit`), con salida 0 y `stdout` limpio.
8. El test de traversal encontró un fallo real (`Path("..").name` es `".."`, así
   que el nombre pasaba la validación); `meeting_path()` ahora rechaza `"."` y
   `".."` explícitamente.

### Fase 3 — Esqueleto Electron — **hecha**

1. `desktop/package.json`: `electron-vite` 6, Electron 45, React 19,
   TypeScript 7, Tailwind 4, `vitest` 5 y `@playwright/test`. **Sin
   `"type": "module"`**: así main y preload salen como CJS, `__dirname`
   funciona y Electron carga `out/main/index.js` sin sorpresas. El
   `pnpm-workspace.yaml` declara `onlyBuiltDependencies` porque pnpm 10 no
   ejecuta el postinstall de Electron si no se le autoriza.
2. `electron.vite.config.ts`: React + Tailwind en el renderer y CSP estricta
   inyectada sólo en build (`default-src 'self'`, sin `connect-src` externo,
   `media-src meik-audio:` reservado para el reproductor).
3. `main/index.ts`: instancia única, `setAppUserModelId('MeikLabs.Transcriptor')`,
   `windowChrome` (barra oculta + overlay del sistema), bounds guardados en
   `userData/window-state.json`, `will-navigate` y `setWindowOpenHandler`
   bloqueados.
4. `main/backend.ts`: resuelve el intérprete (`MEIK_PYTHON` → `.venv` → `venv` →
   `PATH`), lanza `python -u meik_daemon.py` con `cwd` en la raíz, handshake
   `hello`→`ready` con timeout de 20 s, framing por líneas, reinicio con
   backoff (1 s, 2 s, 4 s; 3 intentos) y `stop()` que pide `app.quit`, espera
   4 s y mata.
5. `preload/index.ts` + `shared/protocol.ts` + `shared/api.ts`:
   `window.meik.engine.send(cmd, payload)` y `onEvent(cb)` con allowlist, y
   `EngineEvent` como unión discriminada para que un `switch` estreche el
   payload. El e2e comprueba que `ipcRenderer` y `require` **no** existen en el
   renderer.
6. Pantalla de error con el comando exacto, el comando para crear el entorno y
   la ruta del log, más botón de reintento.
7. Verificación: `tsc` limpio; `electron-vite build` produce main, preload y
   renderer; **17 tests de vitest** (framing, resolución de intérprete,
   contrato Python↔TS que compara `COMMAND_NAMES`/`EVENT_NAMES` con el
   `COMMANDS` y los `self.emit()` de `meik_daemon.py`, y una integración real
   que arranca el daemon, hace handshake, pide dispositivos y lo cierra);
   **e2e de Playwright** que abre la ventana, ve «Motor listo», consulta
   dispositivos y ajustes desde la interfaz y cierra la app.
8. Hallazgo: al matar Electron a la fuerza no queda ningún `meik_daemon.py`
   huérfano, porque el daemon ve EOF en `stdin` y sale por `serve()`. No hizo
   falta ningún mecanismo extra.

### Fase 4 — Sistema de diseño — **hecha**

1. `styles/tokens.css` con toda la paleta declarada **una sola vez** mediante
   `light-dark(<claro>, <oscuro>)`: así no hay dos bloques que se desincronicen
   y `data-theme` en `<html>` fuerza cualquiera de los dos. Incluye superficies,
   tinta, marca, peligro, aviso, sombras, duraciones, curvas y métricas
   (`--button-height`, `--sidebar-width`, `--titlebar-height`), mapeadas a
   Tailwind con `@theme inline`.
2. Componentes en `components/`: `Button`/`IconButton` (primary, secondary,
   ghost, danger; 26 y 30 px), `Card`, `EmptyState`, `Skeleton`,
   `DescriptionRow`, `StatusPill`, `Toast` + `ToastHost`, `Select` (nativo),
   `Switch`, `Tabs` con patrón WAI-ARIA de tabindex móvil, `Dialog` y
   `ConfirmDialog` sobre `<dialog>` nativo (foco atrapado, Escape y top layer
   gratis), `SearchDialog` (Ctrl+K), `Sidebar`, `Toolbar`, `Shell` y el set de
   iconos de 16 px.
3. `Sidebar` + `Toolbar`: marca, buscador con su atajo, secciones con
   `aria-current`, pie con versión, colapso animado a ancho 0 con Ctrl+Shift+S,
   zona de arrastre y 150 px reservados para los botones de ventana.
4. El icono de la ventana apunta a `desktop/build/icon.ico`, así que la barra de
   tareas y Alt-Tab usan el tejón.
5. Página de componentes en `?dev=1` (o `MEIK_PAGE=dev`): los primitivos en
   ambos temas, con selector Sistema/Claro/Oscuro, más el panel del motor. El
   e2e deja capturas en `test-results/design-{light,dark}.png`.
6. **`test/tokens.test.ts`** lee `tokens.css` y falla si un par baja de su
   umbral: 4.5:1 para texto sobre cada superficie, 3:1 para el borde de un
   control y «visible pero sutil» para las líneas divisorias. Encontró que
   `--line` sobre `--chrome` da 1.12:1: las hairlines son decorativas, así que
   el test mide el par que el usuario realmente ve (`--line` sobre `--bg`) y
   exige que siga siendo visible.
7. Hallazgo del e2e: la primera captura del tema oscuro mostraba los botones con
   los colores del tema claro. No era un fallo del tema sino de la captura: se
   tomaba durante la transición de color de 120 ms. La prueba ahora espera a que
   asiente antes de fotografiar.

### Fase 5 — Pantalla Captura — **hecha**

1. `screens/Capture.tsx`: una tarjeta de estado que reúne el `StatusPill` con el
   título que manda el motor, el detalle, el temporizador grande `HH:MM:SS`
   (`role="timer"`, `tabular-nums`) y **las acciones en la misma tarjeta**. La
   fila de botones que estaba al pie de la página se movió aquí: en una ventana
   de 760 px el CTA principal quedaba por debajo del pliegue, detrás de tres
   tarjetas de configuración. También muestra la barra de progreso de
   `stopping`/`processing` con segundos procesados y totales.
2. `components/Meter.tsx` + `lib/levels.ts`: conversión a dBFS, barra en escala
   **logarítmica** (mitad de barra no es mitad de volumen), marca del pico de la
   sesión y color según `channelStatus`. Los umbrales **no** se duplican: el
   daemon publica `settings.levels = {silencePeak, veryLowPeak}` con
   `SILENCE_PEAK`/`VERY_LOW_PEAK`, así que el medidor y el aviso del motor
   coinciden siempre.
3. `state/useCapture.ts`: selección de dispositivos y opciones de sesión.
   Arranca con los predeterminados que reporta el motor, pide `devices.list` y
   `settings.get` una vez por vida del motor, oculta «transcripción mejorada»
   cuando `cleanupSupported` es falso y reproduce las guardas del daemon
   (`canStart` exige motor listo y ambas fuentes; `canStop` sólo en `recording`).
4. Tarjeta **Fuentes de audio** con dos `Select` nativos y «Actualizar»; los
   errores de enumeración (`devices.errors`) se listan bajo los selectores, y una
   lista vacía muestra una opción deshabilitada en vez de un `placeholder`
   inexistente en `<select>`.
5. Opciones con cuatro `Switch` (resumen, transcripción mejorada, auto-stop por
   silencio, pregunta de voz) cuyas etiquetas citan los umbrales reales
   (`10 min sin audio`, `2 min sin voz`) leídos de `settings.thresholds`.
6. Avisos: `capture.notices.notice` (canal silencioso, loopback estancado, disco
   bajo, tope de duración), `capture.saved.warnings` y `failed`.
7. Diálogo «¿Continúa la reunión?» alimentado por `voice.prompt`: **Escape y el
   fondo significan «sigue grabando»** (`capture.voiceAnswer {continue: true}`);
   sólo el botón explícito detiene y procesa.
8. Al llegar `meeting.complete` la tarjeta de resultado se desplaza a la vista
   (`scrollIntoView`) y ofrece abrir la carpeta, la transcripción, el informe y
   el análisis mediante el nuevo `app:open-path`.
9. `compact.html` + `screens/CompactRecording.tsx`: la píldora de 320×116 al
   minimizar durante `recording` (frameless, `alwaysOnTop`, `showInactive`,
   `skipTaskbar`, esquina inferior derecha del área de trabajo). Zona de
   arrastre (`.drag`), tiempo, dos mini barras y «Volver» → `app:show-main`. Si
   llega `voice.prompt` mientras está minimizada, la píldora misma ofrece
   «Sigue»/«Detener»: dejar la pregunta esperando en una ventana oculta
   terminaría la reunión sin que el usuario la viera. La ventana vive en
   `main/index.ts` (`showCompact`/`hideCompact`), no en un `main/compact.ts`
   aparte, porque comparte el estado del motor y el preload.
10. Verificación: **86 tests de vitest** (`test/levels.test.ts` cubre dBFS,
    escala, umbrales, reloj y progreso) y **3 e2e**: el de captura inicia la
    grabación, comprueba que el reloj avanza y los medidores salen del suelo,
    minimiza (aparece la píldora, se ve el tiempo y «Volver» la cierra) y
    detiene hasta llegar a «Resultado de la reunión».
11. Hallazgo: `useEngine()` devuelve un objeto nuevo en cada render, así que un
    `useEffect` con `[engine]` se disparaba con cada fotograma de niveles (4 Hz)
    y cada `devices.list` producía un payload nuevo: livelock. `useCapture`
    ahora depende de `status.kind === 'ready'` y de un `ref`, y usa arrays vacíos
    estables para `devices === null`.
12. Hallazgo: al terminar, el último `capture.levels` sigue en el estado y los
    medidores mostraban «Señal correcta» con el pico de una reunión ya cerrada.
    Ahora se condicionan a `active` (barra vacía, «En espera»).
13. Hallazgo: la captura de pantalla del estado «terminada» seguía mostrando las
    barras llenas. El DOM era correcto (`width: 0%`): la región ocluida no se
    había recompuesto. Antes de perseguir un fallo de pintado conviene leer el
    DOM.
14. Hallazgo: `getByText('GRABANDO')` fallaba por ambigüedad porque Playwright
    compara texto **sin distinguir mayúsculas y como subcadena**, y la ayuda
    «…siga grabando silencio» también coincidía. Se usa `exact: true`.
15. Hallazgo: en la prueba, `restore()` no siempre escondía la píldora porque el
    evento `restore` no es fiable dentro de la transición de minimizado.
    Pulsar «Volver» de la píldora (`app:show-main`) es a la vez el camino real y
    determinista.

### Fase 6 — Biblioteca de reuniones — **hecha**

1. `screens/Meetings.tsx`: dos paneles. A la izquierda la lista (304 px, scroll
   propio) agrupada por mes con el filtro por título, fecha o carpeta; a la
   derecha el detalle. Cada fila lleva el día (`hoy`, `ayer`, `20 nov`), la hora,
   la duración compacta (`45 s`, `12 min`, `1 h 09 min`) y una marca
   `sin transcribir` cuando corresponde.
2. Detalle: título, fecha y duración, `StatusPill` por documento disponible,
   reproductor y acciones (**Renombrar**, **Abrir carpeta**, **Transcribir
   audio**, **Convertir a MP3**, **Copiar**), más las pestañas
   **Transcripción / Mejorada / Informe / Análisis** construidas a partir de los
   indicadores del motor, no de intentos de lectura que fallarían.
3. `components/Markdown.tsx` sobre `react-markdown` + `remark-gfm`: los informes
   son tablas GFM. Cada elemento se mapea a clases con los tokens en vez de usar
   un plugin de tipografía, así que la paleta sigue teniendo una sola fuente. La
   transcripción se renderiza con `whitespace-pre-wrap` porque el motor pone una
   intervención por línea dentro de un mismo párrafo.
4. `components/AudioPlayer.tsx` + `meik-audio://` en main: el renderer nunca ve
   una ruta del sistema. `protocol.handle` responde `Range` con 206 y
   `Content-Range`, que es lo que permite buscar dentro de un MP3 de 23 MB; el
   progreso de la barra es un degradado porque `appearance: none` quita el
   relleno nativo. `resolveAudioTarget` rechaza otro host, `..`, separadores,
   extensiones que el motor no escribe y cualquier ruta fuera de la raíz de
   salida.
5. `state/useMeetings.ts`: lista, caché de documentos por `dir:kind`, búsqueda y
   acciones. La caché se invalida por carpeta al terminar una transcripción o una
   optimización, y la lista se refresca sola cuando una captura termina.
6. Ctrl+K: los elementos de sección siguen siendo locales; las reuniones que
   coinciden por título o fecha se añaden al instante desde la lista cargada y
   `meetings.search` aporta las que sólo coinciden dentro de la transcripción,
   con el fragmento como pista. La consulta va con 250 ms de retardo y sólo desde
   tres caracteres, porque el motor relee todas las transcripciones del disco.
7. Verificación: **112 tests de vitest** (`audio.test.ts` cubre el resolutor y
   los rangos; `meetings.test.ts` el formato, las agrupaciones y el filtro) y
   **4 e2e**. El de la biblioteca siembra dos carpetas en la raíz temporal
   (`e2e/seed.ts`: una completa con WAV real de 2 s, otra sólo con el audio del
   micrófono), comprueba la lista, las pestañas derivadas, el Markdown con tabla,
   que el reproductor obtiene `00:00:02` del protocolo, el renombrado, la
   transcripción de la carpeta que sólo tenía audio y una búsqueda de `Dynasub`
   que sólo existe dentro de un documento.
8. Hallazgo: `MEIK_OUTPUT_ROOT=outputs` es **relativo** y `load_config()` no lo
   resolvía, así que el daemon publicaba una raíz relativa; main la resolvía
   contra el directorio de Electron y el audio daba 404. Ahora la configuración
   resuelve un valor relativo contra `PROJECT_ROOT` —lo que su propio comentario
   ya decía— y main sigue defendiéndose con `resolve(projectRoot(), …)` si le
   llega uno relativo. Dos tests nuevos en `test_meeting_assistant.py`.
9. Hallazgo: `connect-src 'self'` bloquea `fetch()` a `meik-audio:`, pero el
   elemento `<audio>` no usa `connect-src` sino `media-src`, que ya lo permitía.
   La sonda sirvió para separar «la CSP lo bloquea» de «el handler responde 404»,
   que era el problema real.
10. Hallazgo: `TabPanel` desmontaba el panel inactivo, así que volver a la
    pestaña de una transcripción de 72 KB la reparseaba entera. Ahora los paneles
    inactivos siguen montados con `hidden`: volver a la transcripción bajó a
    ~58 ms. Sobre datos reales, abrir una reunión y su transcripción tarda
    ~156 ms (lectura + Markdown incluidos) y el informe ~130 ms.
11. Hallazgo: Playwright encontró dos botones «Transcribir» (la sección de la
    barra lateral y la acción del diálogo). Las aserciones de diálogo ahora se
    limitan a `getByRole('dialog')`.
12. `hasAnalysis` y `path` se añadieron al payload de `meetings`: las pestañas se
    construyen con indicadores y el front end no compone rutas por su cuenta.

### Fase 7 — Transcribir archivo — **hecha**

1. `core/file_transcription.py`: detecta el formato con `VIDEO_FORMATS`/`AUDIO_FORMATS`
   (los mismos del CLI legado), extrae el audio de un vídeo con FFmpeg a un WAV
   mono de 16 kHz, transcribe con `FasterWhisperTranscriber` —el modelo, el
   dispositivo y el glosario de las reuniones— y escribe **un solo** archivo en
   el formato pedido. Los intermedios del motor van a un directorio temporal, así
   que el destino sólo recibe `nombre_transcription.{txt,srt,vtt,json}`.
2. Los escritores (`format_timestamp`, `srt_text`, `vtt_text`, `json_text`) viven
   en ese módulo y `transcriptor.py` los importa: una sola implementación de la
   coma decimal del SRT y del `WEBVTT`. El CLI legado sigue funcionando con los
   mismos nombres (`write_srt`, `write_vtt`).
3. `TranscriptionResult` gana `segments` con `{start, end, text}` normalizados:
   sin eso, escribir subtítulos obligaba a reparsear el Markdown de segmentos.
4. Comando `files.transcribe` (`{path, format, outputDir?, model?, language?}`)
   con eventos `files.progress` y `files.complete`. Las validaciones —ruta,
   extensión, formato— ocurren **antes** de crear el worker: un `.txt` no debe
   esperar a que cargue el modelo para fallar. Corre en hilo trabajador y usa el
   mismo `state` que las reuniones, así que dos trabajos pesados no se solapan.
5. Pantalla **Transcribir**: zona de arrastrar y soltar (`webUtils.getPathForFile`
   en el preload, porque Electron quitó `File.path`), "Elegir archivo" con el
   diálogo nativo, formato, modelo, idioma, carpeta de destino con su propio
   diálogo, barra de progreso con tiempos y tarjeta de resultado con vista previa
   y "Abrir archivo" / "Mostrar en carpeta".
6. `app:open-path` ahora acepta además los archivos y carpetas que el usuario
   eligió en un diálogo nativo (`pickedPaths`): el resultado de una transcripción
   suelta puede vivir fuera del proyecto y aun así abrirse, sin abrir cualquier
   ruta que el renderer invente.
7. Verificación: **18 tests nuevos** (15 de `core/file_transcription.py`, 3 del
   comando) y un e2e que sustituye `dialog.showOpenDialog` dentro del proceso
   principal para recorrer el camino completo: elegir, transcribir un `.mp3` a
   SRT, ver el progreso y el resultado, y rechazar un `.txt`. Además, una prueba
   real con el modelo `base` en CPU: un `.m4a` real a SRT (56 segmentos) y a JSON,
   un `.mov` real extraído con FFmpeg a TXT, un `.txt` rechazado con el mensaje
   que lista los formatos y ningún temporal suelto en el destino.
8. Hallazgo: `WHISPER_GLOSSARY_PATH` relativo se resolvía contra el directorio
   del proceso, como le pasaba a `MEIK_OUTPUT_ROOT`. Ahora también se resuelve
   contra `PROJECT_ROOT`, y el e2e apunta el glosario a un archivo temporal para
   no editar el del repositorio.

### Fase 8 — Glosario y Ajustes — **hecha**

1. `screens/Glossary.tsx`: una fila por término, con el término y sus variantes
   separadas por comas (el formato de `core/config.py`), añadir y eliminar,
   guardar con `glossary.save` y recargar. El estado se compara con lo último que
   publicó el motor: la píldora dice **Guardado** o **Cambios sin guardar**, el
   botón de guardar se desactiva solo y una fila vacía todavía no cuenta como
   cambio. Avisa de términos repetidos y dice cuántos alimentan el prompt.
2. `screens/Settings.tsx`: la configuración efectiva en cuatro tarjetas —motor de
   voz, resumen, umbrales de captura y entorno— con el proveedor, los modelos,
   los umbrales en minutos y en dBFS, si FFmpeg está disponible, la ruta del log,
   la versión y el modo (simulado o real). Sólo lectura: **Abrir `.env`**,
   **Abrir log** y **Reiniciar el motor** para recoger un cambio del archivo.
   Escribir `.env` desde la ventana queda para más adelante: son proveedores,
   umbrales y rutas, y un formulario a medio validar es peor que el archivo.
3. `AppInfo` gana `envPath`, así que la ventana no compone rutas por su cuenta.
4. Verificación: **2 e2e nuevos**. El del glosario edita, guarda y comprueba el
   archivo real en disco, dos veces (añadir y eliminar); el de ajustes comprueba
   que lo que se ve coincide con lo que publica el motor, incluida la raíz de
   salida efectiva y el modo simulado.
5. Hallazgo: `Set-Content -Encoding utf8` de PowerShell 5.1 relee el archivo como
   ANSI y lo reescribe, así que los acentos quedan doblemente codificados (`Ã³`
   en lugar de `ó`). Se vio en la captura de pantalla del glosario, no en el
   typecheck, porque para TypeScript sigue siendo una cadena válida. Los archivos
   de la interfaz se editan con la herramienta de edición o con Python en UTF-8,
   nunca con `Set-Content`.

### Fase 9 — Empaquetado — **hecha**

1. `desktop/electron-builder.yml`: NSIS x64 sin asistente de un clic, con elección
   de carpeta, accesos en escritorio y menú de inicio, `productName: Quique`,
   `appId: com.meiklabs.transcriptor`, `icon: build/icon.ico` y salida en `dist/`.
   Sin certificado: electron-builder aplica icono y metadatos al `.exe` y omite
   la firma por su cuenta, así que Windows avisará una vez al instalar.
2. `files` mete `out/**`, el `package.json` y el icono dentro del asar;
   `extraResources` copia el motor **fuera** del asar, porque se lanza como otro
   proceso: `core/**/*.py`, `meik_daemon.py`, `whisper_glossary.txt`,
   `requirements.txt` y `.env.example`. `projectRoot()` ya devolvía
   `process.resourcesPath` cuando la app está empaquetada, así que el motor
   encontró su código sin cambios.
3. `pnpm dist` (instalador) y `pnpm dist:dir` (carpeta sin instalador).
4. Python — **v1 con venv local**, como estaba decidido: el instalador no lleva
   torch. El motor usa el intérprete de `MEIK_PYTHON` o el venv del proyecto, y
   cuando no hay ninguno la ventana muestra el onboarding con los comandos
   exactos. `load_config()` ahora lee también `PROJECT_ROOT/.env`, así un
   paquete puede llevar su configuración al lado del código.
5. FFmpeg sigue siendo externo (`libmp3lame` en `PATH`); Ajustes lo detecta y
   avisa, y el `ready` del motor lo reporta.
6. Verificación: `electron-builder --win --dir` produce
   `dist/win-unpacked/Quique.exe` con `resources/{core,meik_daemon.py,…}`, y un
   e2e nuevo (`e2e/packaged.spec.ts`) **lanza ese ejecutable empaquetado** con
   `MEIK_PYTHON` apuntando al venv del proyecto: la ventana abre, el motor
   arranca leyendo `resources/` y el título es «Quique». El instalador
   `dist/Quique-0.1.0-setup.exe` se genera (117 MB, casi todo Electron).
7. Decisión anotada para v2: `PyInstaller --onedir` del daemon como
   `extraResources/bin/meik-daemon.exe`. No se hizo: hay que medir tamaño y
   arranque antes de comprometerse, y hoy el venv local cubre el caso real.

### Fase 10 — CI, documentación y retiro de Tk — **hecha**

1. `.github/workflows/desktop.yml` (windows-latest): `pnpm --dir desktop install
   --frozen-lockfile`, `icons:check`, `typecheck`, `vitest run` y
   `electron-vite build` en cada push o PR que toque `desktop/`, `core/` o
   `meik_daemon.py`. Los e2e van en un job aparte que sólo corre a mano
   (`workflow_dispatch`), porque necesitan un venv con torch. El `ci.yml` de
   siempre sigue cubriendo Python.
2. README: la sección de escritorio dice qué hace cada pantalla, cómo se corre,
   cómo se empaqueta y que el motor sigue siendo Python.
3. `PLAN_MEJORAS_UI.md`: la frase «no se distribuye un instalador» deja de ser
   cierta; ahora distingue la ventana de Tkinter (código fuente + venv) de Quique
   (instalador NSIS con el motor en `resources/`).
4. `main.py`: `--gui` abre Electron —el ejecutable empaquetado si existe, si no el
   binario de `node_modules`— y `--legacy-gui` mantiene Tkinter. Si nada está
   construido, imprime los dos comandos de `pnpm` y no arranca nada a medias.
   `meeting_gui.py` queda marcado como legado en su docstring, sin borrar: sigue
   siendo la referencia de comportamiento y el respaldo.
5. Este documento queda con las diez fases cerradas y las decisiones anotadas en
   cada una.

## Paridad funcional (matriz de aceptación)

| Función actual en Tkinter | Pantalla nueva |
|---|---|
| Elegir salida WASAPI y micrófono | Captura → Fuentes de audio |
| Medidores en vivo + dBFS | Captura → medidores |
| Temporizador y estado de fase | Captura → cabecera |
| Checkboxes resumen/mejorada/auto-stop/pregunta de voz | Captura → opciones |
| Avisos de silencio, estancamiento, disco, tope | Captura → avisos |
| Iniciar / Detener y procesar | Captura → acciones |
| Popup al minimizar con tiempo | `CompactRecording` |
| Diálogo "¿Continúa la reunión?" | Diálogo |
| Lista de reuniones con duración | Reuniones |
| Ver transcripción / mejorada / informe / análisis | Detalle por pestañas |
| Renombrar reunión | Reuniones → diálogo |
| Transcribir audio pendiente | Reuniones → acción |
| Optimizar / Reintentar MP3 | Reuniones → acción con confirmación |
| Abrir carpeta de resultados | Captura y Reuniones |
| CRUD de glosario | Glosario |
| Abrir transcripción/informe con la app del sistema | Detalle → abrir externo |
| `python transcriptor.py video.mp4 --format srt` | Transcribir archivo |

## Riesgos y mitigaciones

| Riesgo | Prob. / impacto | Mitigación | Verificación |
|---|---|---|---|
| Un `print` del motor corrompe el protocolo | Media / Alta | `stdout` reservado; logs a `stderr`+archivo; test que parsea todas las líneas | Test de framing con `--fake` |
| El daemon muere por CUDA/torch y se pierde la sesión | Media / Alta | Proceso separado, reinicio con backoff, estado `error` visible, los archivos ya escritos quedan en `outputs/` | Matar el proceso a mitad de transcripción |
| Dos grabadores simultáneos (Tk + Electron) | Baja / Crítica | `acquire_single_instance()` compartido + `requestSingleInstanceLock()` de Electron | Abrir ambas y comprobar el bloqueo |
| Regresión en la GUI Tkinter al extraer el pipeline | Media / Alta | Re-exportar símbolos, DI en tiempo de llamada, no tocar tests | Suite completa (255 tests) verde |
| Transcripción larga sin cancelar (no existe cancel en `transcriber.py`) | Alta / Media | Progreso + tiempo transcurrido + estado explícito; cancelación real como mejora posterior en `core/` | Grabación de 30 min |
| Instalador gigante por torch/whisper | Alta / Media | v1 sin empaquetar Python; v2 con medición previa | Medir `dist/` |
| MP3 de 40 MB bloquea la UI al abrir | Media / Media | Protocolo `meik-audio://` con `Range`, `preload="metadata"` | Abrir `meeting_audio.mp3` real |
| Electron sin endurecer (XSS vía Markdown del informe) | Media / Alta | `contextIsolation`, sin `nodeIntegration`, CSP, sanitizar HTML del Markdown, `will-navigate` bloqueado | Revisión con `security-review` |
| Dependencia de FFmpeg en una instalación limpia | Media / Alta | Detección en Ajustes + aviso al optimizar; WAV se conserva (comportamiento actual) | Instalación sin FFmpeg |
| El usuario abre el proyecto desde otra ruta y el daemon usa otro `cwd` | Media / Media | `cwd` explícito = raíz del proyecto; raíz de salida desde `AppConfig` | Mover carpeta y reabrir |

## Criterios de aceptación

- `pnpm --dir desktop dev` abre la ventana con barra lateral y funciona con el
  motor real, sin tocar `core/` salvo lo descrito en la Fase 1.
- Grabar, detener y procesar produce `transcript_raw.md`, informe, análisis y
  MP3 exactamente como la GUI actual, con los mismos nombres de archivo.
- Los medidores reflejan señal real; un canal silencioso produce el mismo aviso
  que hoy.
- Minimizar durante la grabación muestra la ventana compacta; restaurar,
  detener o cerrar no deja ventanas huérfanas.
- Reuniones lista MP3 nuevos y WAV heredados con su duración; el detalle
  reproduce el audio con seek y muestra las cuatro pestañas cuando existen.
- Renombrar, transcribir y optimizar respetan las guardas de estado actuales.
- El glosario editado en la UI es el mismo archivo que recibe Whisper.
- Transcribir un archivo produce el formato elegido en la carpeta elegida, sin
  temporales huérfanos, y un formato no soportado falla con un mensaje claro.
- La app se identifica como **Quique**, con el logo del tejón y el acento
  `#6F3000` en la ventana, el icono y el instalador.
- `python -m unittest discover -s tests`, `ruff` y `mypy` siguen verdes, más
  los tests nuevos del daemon y de la UI.
- La app aparece agrupada bajo su icono en la barra de tareas de Windows.

## Orden recomendado y esfuerzo

| # | Fase | Días | Estado |
|---|---|---|---|
| 0 | Preparación (rama `quique`) | 0,5 | hecha |
| 1 | Núcleo sin UI | 1,5–2 | hecha |
| 2 | Daemon | 2 | hecha |
| 3 | Esqueleto Electron | 1,5 | hecha |
| 4 | Sistema de diseño | 1,5 | hecha |
| 5 | Captura | 2 | hecha |
| 6 | Reuniones | 2,5 | hecha |
| 7 | Transcribir archivo | 1,5 | hecha |
| 8 | Glosario y Ajustes | 1,5 | hecha |
| 9 | Empaquetado | 2–3 | hecha |
| 10 | CI y docs | 1 | hecha |
| | **Total** | **~17,5–20 días** | |

Las fases 1–2 no cambian nada visible y desbloquean todo lo demás; conviene
cerrarlas y verificarlas antes de escribir la primera pantalla. La sección
Transcribir (Fase 7) puede moverse antes de Reuniones si se quiere una victoria
temprana: depende sólo de las fases 2, 3 y 4.

Verificación final de la rama: **287 tests de Python** (`unittest`), `ruff` y
`mypy` limpios; **114 tests de vitest** más 1 skip; **8 e2e de Playwright**,
incluido el del paquete; `icons:check` coherente con el logo; instalador NSIS
generado y ejecutado.

## Decisiones tomadas (2026-11-26)

| Decisión | Resuelto |
|---|---|
| Rama de trabajo | `graba` renombrada a `legacy`; nuevo trabajo en `quique` |
| GUI Tkinter | Se mantiene, pero **se renombra su entrada a legado**: `--gui` pasa a lanzar Electron y Tkinter queda detrás de `--legacy-gui` |
| Empaquetado de Python | v1 con venv local y `MEIK_PYTHON` configurable; sin Python embebido |
| Transcriptor de archivos | **Sí entra en v1**, como sección "Transcribir" (Fase 7), reimplementado sobre `core/` |
| Acento visual | `#6F3000`, tomado del logo `quique-logo.svg` |
| Nombre del producto | **Quique** (vendor Meik Labs) |

Pendiente de confirmar sólo un detalle del rename: si `--gui` debe seguir
existiendo como alias de Electron (recomendado) o eliminarse en favor de un
único punto de entrada.

