/**
 * The `meik/1` wire protocol, mirrored from `meik_daemon.py`.
 *
 * One JSON object per line each way: commands carry `{cmd, payload}` and events
 * carry `{event, payload}`. Everything the front end knows about the engine
 * passes through these types, so a change in the daemon shows up here first.
 */
export const PROTOCOL_VERSION = 1

export type EngineState =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'stopping'
  | 'processing'
  | 'complete'
  | 'error'

export type EnginePhase = 'saving' | 'transcribing' | 'summarizing' | 'optimizing' | null

export interface DeviceInfo {
  index: number
  name: string
  isDefault: boolean
}

export interface OptimizationReport {
  converted: string[]
  warnings: string[]
}

export interface Capabilities {
  loopback: string
  diarization: boolean
  cleanup: boolean
  fake: boolean
}

export interface ReadyPayload {
  protocol: number
  appVersion: string
  python: string
  outputRoot: string
  capabilities: Capabilities
}

export interface StatePayload {
  state: EngineState
  phase: EnginePhase
  title: string
  detail: string
}

export interface DevicesPayload {
  loopback: DeviceInfo[]
  microphones: DeviceInfo[]
  errors: string[]
}

export interface CaptureStartedPayload {
  systemName: string
  outputDir: string
}

export interface CaptureLevelsPayload {
  elapsed: number
  system: number
  microphone: number
  peaks: { system: number; microphone: number }
  silenceSeconds: number
  stalledSeconds: number
  voiceSilenceSeconds: number
  freeDiskGb: number | null
}

export interface CaptureNoticesPayload {
  notice: string | null
  popup: string | null
}

export interface CaptureSavedPayload {
  audioPath: string
  warnings: string[]
}

export interface ProgressPayload {
  processedSeconds: number
  totalSeconds: number
}

export interface VoicePromptPayload {
  silenceSeconds: number
}

export interface MeetingCompletePayload {
  outputDir: string
  transcript: string
  report: string | null
  analysis: string | null
  optimization: OptimizationReport
  autoStopNotice: string | null
}

export interface FailedPayload {
  message: string
  optimization?: OptimizationReport
}

export interface MeetingSummary {
  dir: string
  /** Absolute folder, so the renderer never joins paths itself. */
  path: string
  title: string
  date: string
  durationSeconds: number | null
  hasTranscript: boolean
  hasReport: boolean
  hasImproved: boolean
  hasAnalysis: boolean
  audio: string | null
  tracks: string[]
}

export interface MeetingsPayload {
  outputRoot: string
  meetings: MeetingSummary[]
}

export type DocumentKind = 'transcript' | 'improved' | 'report' | 'analysis'

export interface DocumentPayload {
  dir: string
  kind: DocumentKind
  path: string
  text: string
}

export interface SearchResult {
  dir: string
  title: string
  date: string
  snippet: string | null
}

export interface SearchPayload {
  query: string
  results: SearchResult[]
}

export interface GlossaryEntry {
  term: string
  variants: string[]
}

export interface GlossaryPayload {
  path: string
  entries: GlossaryEntry[]
}

export interface SettingsPayload {
  outputRoot: string
  language: string
  whisperModel: string
  device: string
  computeType: string
  diarization: boolean
  provider: string
  anthropicModel: string
  googleModel: string
  openrouterModel: string
  cleanupSupported: boolean
  thresholds: {
    silenceAutostopSeconds: number
    voicePromptSeconds: number
    loopbackStallSeconds: number
    systemVoiceNoticeSeconds: number
    maxRecordingSeconds: number
    minFreeDiskGb: number
    criticalFreeDiskGb: number
  }
  /** Linear amplitudes that decide "silent" and "very quiet" in the meters. */
  levels: { silencePeak: number; veryLowPeak: number }
  logPath: string | null
  ffmpeg: boolean
}

export interface FileProgressPayload {
  processedSeconds: number
  totalSeconds: number
}

export interface FileCompletePayload {
  source: string
  output: string
  outputDir: string
  format: FileOutputFormat
  text: string
}

/** Every event the daemon can emit, keyed by name. */
export interface EventPayloads {
  ready: ReadyPayload
  state: StatePayload
  devices: DevicesPayload
  'capture.started': CaptureStartedPayload
  'capture.levels': CaptureLevelsPayload
  'capture.notices': CaptureNoticesPayload
  'capture.saved': CaptureSavedPayload
  progress: ProgressPayload
  'voice.prompt': VoicePromptPayload
  'voice.dismiss': Record<string, never>
  'meeting.complete': MeetingCompletePayload
  failed: FailedPayload
  'optimize.complete': { outputDir: string; optimization: OptimizationReport }
  'transcribe.complete': { outputDir: string; transcript: string }
  meetings: MeetingsPayload
  document: DocumentPayload
  search: SearchPayload
  glossary: GlossaryPayload
  settings: SettingsPayload
  'files.progress': FileProgressPayload
  'files.complete': FileCompletePayload
}

export type EventName = keyof EventPayloads

/**
 * One inbound frame, correlated with its payload. A `switch` on `event`
 * narrows `payload`, which a plain `(event, payload)` pair cannot do.
 */
export type EngineEvent = { [K in EventName]: { event: K; payload: EventPayloads[K] } }[EventName]

/**
 * The preload only forwards these names, so a compromised renderer cannot ask
 * the main process to relay an arbitrary channel.
 */
export const EVENT_NAMES: readonly EventName[] = [
  'ready',
  'state',
  'devices',
  'capture.started',
  'capture.levels',
  'capture.notices',
  'capture.saved',
  'progress',
  'voice.prompt',
  'voice.dismiss',
  'meeting.complete',
  'failed',
  'optimize.complete',
  'transcribe.complete',
  'meetings',
  'document',
  'search',
  'glossary',
  'settings',
  'files.progress',
  'files.complete',
]

export function isEventName(value: unknown): value is EventName {
  return typeof value === 'string' && (EVENT_NAMES as readonly string[]).includes(value)
}

export interface CaptureOptions {
  summary: boolean
  cleanup: boolean
  silenceStop: boolean
  voicePrompt: boolean
}

export type FileOutputFormat = 'txt' | 'srt' | 'vtt' | 'json'

/** The extensions the engine can transcribe and the formats it can write. */
export const FILE_INPUT_EXTENSIONS: readonly string[] = [
  '.mp4',
  '.mov',
  '.m4v',
  '.avi',
  '.mkv',
  '.flv',
  '.wmv',
  '.webm',
  '.3gp',
  '.mp3',
  '.wav',
  '.m4a',
  '.flac',
  '.ogg',
  '.opus',
  '.wma',
  '.aac',
  '.alac',
]

export const FILE_OUTPUT_FORMATS: readonly FileOutputFormat[] = ['txt', 'srt', 'vtt', 'json']

/** Payload accepted by each command; `undefined` when the command takes none. */
export interface CommandPayloads {
  hello: undefined
  'state.get': undefined
  'devices.list': undefined
  'capture.start': {
    loopbackIndex: number
    loopbackName?: string
    micIndex: number
    options?: Partial<CaptureOptions>
  }
  'capture.stop': undefined
  'capture.voiceAnswer': { continue: boolean }
  'meetings.list': undefined
  'meetings.read': { dir: string; kind: DocumentKind }
  'meetings.rename': { dir: string; title: string }
  'meetings.transcribe': { dir: string }
  'meetings.optimize': { dir: string }
  'meetings.search': { query: string }
  'glossary.list': undefined
  'glossary.save': { entries: GlossaryEntry[] }
  'settings.get': undefined
  'files.transcribe': {
    path: string
    format: FileOutputFormat
    outputDir?: string
    /** Model size override; the engine's configured one when omitted. */
    model?: string
    language?: string
  }
  'app.quit': undefined
}

export type CommandName = keyof CommandPayloads

export const COMMAND_NAMES: readonly CommandName[] = [
  'hello',
  'state.get',
  'devices.list',
  'capture.start',
  'capture.stop',
  'capture.voiceAnswer',
  'meetings.list',
  'meetings.read',
  'meetings.rename',
  'meetings.transcribe',
  'meetings.optimize',
  'meetings.search',
  'glossary.list',
  'glossary.save',
  'settings.get',
  'files.transcribe',
  'app.quit',
]

export function isCommandName(value: unknown): value is CommandName {
  return typeof value === 'string' && (COMMAND_NAMES as readonly string[]).includes(value)
}

/** Lifecycle of the `meik_daemon.py` child process, as the window sees it. */
export type EngineStatus =
  | { kind: 'starting'; command: string }
  | { kind: 'ready'; ready: ReadyPayload; command: string }
  | { kind: 'stopped' }
  | { kind: 'failed'; message: string; command: string }

export interface AppInfo {
  version: string
  protocol: number
  root: string
  /** Absolute path of `.env`, so the window never joins paths itself. */
  envPath: string
  fake: boolean
  titleBarHeight: number
  logPath: string
}
