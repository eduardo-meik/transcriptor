import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CaptureLevelsPayload,
  CaptureNoticesPayload,
  CaptureSavedPayload,
  CommandName,
  CommandPayloads,
  DevicesPayload,
  DocumentPayload,
  EngineStatus,
  EventName,
  FailedPayload,
  FileCompletePayload,
  FileProgressPayload,
  GlossaryPayload,
  MeetingCompletePayload,
  MeetingsPayload,
  OptimizationReport,
  ProgressPayload,
  ReadyPayload,
  SearchPayload,
  SettingsPayload,
  StatePayload,
  VoicePromptPayload,
} from '../../../shared/protocol'

export interface EngineLogEntry {
  id: number
  name: EventName
  text: string
}

export interface EngineSnapshot {
  status: EngineStatus
  ready: ReadyPayload | null
  state: StatePayload | null
  devices: DevicesPayload | null
  settings: SettingsPayload | null
  levels: CaptureLevelsPayload | null
  notices: CaptureNoticesPayload | null
  saved: CaptureSavedPayload | null
  progress: ProgressPayload | null
  complete: MeetingCompletePayload | null
  lastFailure: FailedPayload | null
  voicePrompt: VoicePromptPayload | null
  meetings: MeetingsPayload | null
  document: DocumentPayload | null
  search: SearchPayload | null
  transcribeComplete: { outputDir: string; transcript: string } | null
  optimizeComplete: { outputDir: string; optimization: OptimizationReport } | null
  fileProgress: FileProgressPayload | null
  fileComplete: FileCompletePayload | null
  glossary: GlossaryPayload | null
  log: EngineLogEntry[]
  restart: () => Promise<void>
  dismissVoicePrompt: () => void
  send: <K extends CommandName>(cmd: K, payload?: CommandPayloads[K]) => Promise<boolean>
}

const MAX_LOG = 40

/**
 * One subscription to the engine for the whole app. The main process owns the
 * child process; this only mirrors what it publishes so several screens can read
 * the same status without re-subscribing.
 */
export function useEngine(): EngineSnapshot {
  const [status, setStatus] = useState<EngineStatus>({ kind: 'stopped' })
  const [ready, setReady] = useState<ReadyPayload | null>(null)
  const [state, setState] = useState<StatePayload | null>(null)
  const [devices, setDevices] = useState<DevicesPayload | null>(null)
  const [settings, setSettings] = useState<SettingsPayload | null>(null)
  const [levels, setLevels] = useState<CaptureLevelsPayload | null>(null)
  const [notices, setNotices] = useState<CaptureNoticesPayload | null>(null)
  const [saved, setSaved] = useState<CaptureSavedPayload | null>(null)
  const [progress, setProgress] = useState<ProgressPayload | null>(null)
  const [complete, setComplete] = useState<MeetingCompletePayload | null>(null)
  const [lastFailure, setLastFailure] = useState<FailedPayload | null>(null)
  const [voicePrompt, setVoicePrompt] = useState<VoicePromptPayload | null>(null)
  const [meetings, setMeetings] = useState<MeetingsPayload | null>(null)
  const [document, setDocument] = useState<DocumentPayload | null>(null)
  const [search, setSearch] = useState<SearchPayload | null>(null)
  const [transcribeComplete, setTranscribeComplete] = useState<{ outputDir: string; transcript: string } | null>(null)
  const [optimizeComplete, setOptimizeComplete] = useState<{
    outputDir: string
    optimization: OptimizationReport
  } | null>(null)
  const [fileProgress, setFileProgress] = useState<FileProgressPayload | null>(null)
  const [fileComplete, setFileComplete] = useState<FileCompletePayload | null>(null)
  const [glossary, setGlossary] = useState<GlossaryPayload | null>(null)
  const [log, setLog] = useState<EngineLogEntry[]>([])
  const nextId = useRef(0)

  const append = useCallback((name: EventName, text: string) => {
    nextId.current += 1
    setLog((current) => [{ id: nextId.current, name, text }, ...current].slice(0, MAX_LOG))
  }, [])

  useEffect(() => {
    void window.meik.engine.status().then(setStatus)

    const offStatus = window.meik.engine.onStatus(setStatus)
    const offEvent = window.meik.engine.onEvent((frame) => {
      switch (frame.event) {
        case 'ready':
          setReady(frame.payload)
          append(frame.event, `motor ${frame.payload.appVersion} · Python ${frame.payload.python}`)
          return
        case 'state':
          setState(frame.payload)
          append(frame.event, `${frame.payload.state}${frame.payload.phase ? ` · ${frame.payload.phase}` : ''}`)
          return
        case 'devices':
          setDevices(frame.payload)
          append(frame.event, `${frame.payload.loopback.length} salidas · ${frame.payload.microphones.length} micrófonos`)
          return
        case 'glossary':
          setGlossary(frame.payload)
          append(frame.event, `${frame.payload.entries.length} términos`)
          return
        case 'settings':
          setSettings(frame.payload)
          append(frame.event, `${frame.payload.provider} · ${frame.payload.whisperModel}`)
          return
        case 'capture.levels':
          setLevels(frame.payload)
          return
        case 'capture.notices':
          setNotices(frame.payload)
          return
        case 'capture.saved':
          setSaved(frame.payload)
          setNotices(null)
          append(frame.event, frame.payload.warnings.length === 0 ? 'sin avisos' : frame.payload.warnings[0]!)
          return
        case 'progress':
          setProgress(frame.payload)
          return
        case 'meeting.complete':
          setComplete(frame.payload)
          setProgress(null)
          append(frame.event, frame.payload.outputDir)
          return
        case 'voice.prompt':
          setVoicePrompt(frame.payload)
          return
        case 'voice.dismiss':
          setVoicePrompt(null)
          return
        case 'meetings':
          setMeetings(frame.payload)
          append(frame.event, `${frame.payload.meetings.length} reuniones`)
          return
        case 'document':
          setDocument(frame.payload)
          append(frame.event, `${frame.payload.kind} · ${frame.payload.dir}`)
          return
        case 'search':
          setSearch(frame.payload)
          append(frame.event, `${frame.payload.results.length} coincidencias`)
          return
        case 'transcribe.complete':
          setTranscribeComplete(frame.payload)
          append(frame.event, frame.payload.outputDir)
          return
        case 'optimize.complete':
          setOptimizeComplete(frame.payload)
          append(frame.event, frame.payload.outputDir)
          return
        case 'files.progress':
          setFileProgress(frame.payload)
          return
        case 'files.complete':
          setFileComplete(frame.payload)
          setFileProgress(null)
          append(frame.event, frame.payload.output)
          return
        case 'failed':
          setLastFailure(frame.payload)
          append(frame.event, frame.payload.message)
          return
        default:
          append(frame.event, '')
      }
    })

    // The main process starts the engine right after creating the window; this
    // covers a renderer that mounts late and is a no-op when it is already up.
    void window.meik.engine.start().then(setStatus)

    return () => {
      offStatus()
      offEvent()
    }
  }, [append])

  const restart = useCallback(async () => {
    setReady(null)
    setState(null)
    setDevices(null)
    setSettings(null)
    setLevels(null)
    setNotices(null)
    setSaved(null)
    setProgress(null)
    setComplete(null)
    setLastFailure(null)
    setVoicePrompt(null)
    setMeetings(null)
    setDocument(null)
    setSearch(null)
    setTranscribeComplete(null)
    setOptimizeComplete(null)
    setFileProgress(null)
    setFileComplete(null)
    setGlossary(null)
    setStatus(await window.meik.engine.restart())
  }, [])

  const dismissVoicePrompt = useCallback(() => setVoicePrompt(null), [])

  const send = useCallback(
    <K extends CommandName>(cmd: K, payload?: CommandPayloads[K]) => window.meik.engine.send(cmd, payload),
    [],
  )

  return {
    status,
    ready,
    state,
    devices,
    settings,
    levels,
    notices,
    saved,
    progress,
    complete,
    lastFailure,
    voicePrompt,
    meetings,
    document,
    search,
    transcribeComplete,
    optimizeComplete,
    fileProgress,
    fileComplete,
    glossary,
    log,
    restart,
    dismissVoicePrompt,
    send,
  }
}
