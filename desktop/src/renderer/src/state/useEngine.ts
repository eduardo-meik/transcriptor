import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CaptureLevelsPayload,
  CommandName,
  CommandPayloads,
  DevicesPayload,
  EngineStatus,
  EventName,
  ReadyPayload,
  SettingsPayload,
  StatePayload,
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
  log: EngineLogEntry[]
  restart: () => Promise<void>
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
        case 'settings':
          setSettings(frame.payload)
          append(frame.event, `${frame.payload.provider} · ${frame.payload.whisperModel}`)
          return
        case 'capture.levels':
          setLevels(frame.payload)
          return
        case 'failed':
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
    setStatus(await window.meik.engine.restart())
  }, [])

  const send = useCallback(
    <K extends CommandName>(cmd: K, payload?: CommandPayloads[K]) => window.meik.engine.send(cmd, payload),
    [],
  )

  return { status, ready, state, devices, settings, levels, log, restart, send }
}
