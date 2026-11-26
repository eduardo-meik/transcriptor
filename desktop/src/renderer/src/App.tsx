import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppInfo,
  DevicesPayload,
  EngineStatus,
  EventName,
  ReadyPayload,
  SettingsPayload,
  StatePayload,
} from '../../shared/protocol'

interface LogEntry {
  id: number
  name: EventName
  text: string
}

const MAX_LOG_ENTRIES = 40

/** Phase 3 shell: proves the engine is reachable and shows what it reports. */
export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [status, setStatus] = useState<EngineStatus>({ kind: 'stopped' })
  const [ready, setReady] = useState<ReadyPayload | null>(null)
  const [engineState, setEngineState] = useState<StatePayload | null>(null)
  const [devices, setDevices] = useState<DevicesPayload | null>(null)
  const [settings, setSettings] = useState<SettingsPayload | null>(null)
  const [log, setLog] = useState<LogEntry[]>([])
  const nextId = useRef(0)

  const append = useCallback((name: EventName, text: string) => {
    nextId.current += 1
    const entry = { id: nextId.current, name, text }
    setLog((current) => [entry, ...current].slice(0, MAX_LOG_ENTRIES))
  }, [])

  useEffect(() => {
    void window.meik.app.info().then(setInfo)
    void window.meik.engine.status().then(setStatus)

    const unsubscribeStatus = window.meik.engine.onStatus(setStatus)
    const unsubscribeEvent = window.meik.engine.onEvent((frame) => {
      switch (frame.event) {
        case 'ready':
          setReady(frame.payload)
          return
        case 'state':
          setEngineState(frame.payload)
          append(frame.event, `${frame.payload.state}${frame.payload.phase ? ` · ${frame.payload.phase}` : ''} — ${frame.payload.title}`)
          return
        case 'devices':
          setDevices(frame.payload)
          append(frame.event, `${frame.payload.loopback.length} salidas, ${frame.payload.microphones.length} micrófonos`)
          return
        case 'settings':
          setSettings(frame.payload)
          append(frame.event, `${frame.payload.provider} · ${frame.payload.whisperModel} · ${frame.payload.device}`)
          return
        case 'failed':
          append(frame.event, frame.payload.message)
          return
        case 'capture.levels':
          // Four times a second: shown live, never logged.
          return
        default:
          append(frame.event, JSON.stringify(frame.payload).slice(0, 160))
      }
    })

    // The main process starts the engine right after creating the window; this
    // covers a renderer that mounts late and is a no-op when it is already up.
    void window.meik.engine.start().then(setStatus)

    return () => {
      unsubscribeStatus()
      unsubscribeEvent()
    }
  }, [append])

  const restart = () => {
    setReady(null)
    setEngineState(null)
    void window.meik.engine.restart().then(setStatus)
  }

  const ask = async (cmd: 'devices.list' | 'state.get' | 'settings.get') => {
    const sent = await window.meik.engine.send(cmd)
    if (!sent) append('failed', `No se pudo enviar ${cmd}: el motor no está en marcha.`)
  }

  const isMac = window.meik.platform === 'darwin'

  return (
    <div className="flex h-full flex-col bg-bg text-ink">
      <header
        className="drag flex h-[52px] shrink-0 items-center gap-2.5 border-b border-line bg-chrome px-4"
        style={{ paddingRight: isMac ? 16 : 150 }}
      >
        <img src="./favicon.png" alt="" className="size-6 rounded-[6px]" />
        <span className="font-semibold">Quique</span>
        <span className="text-muted">· motor de reuniones</span>
        <div className="ml-auto flex items-center gap-2 no-drag">
          <StatusPill status={status} />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-auto p-5">
        {status.kind === 'failed' && <FailurePanel status={status} logPath={info?.logPath} onRetry={restart} />}

        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Motor" subtitle={info ? `Quique ${info.version} · protocolo ${info.protocol}` : undefined}>
            <Row label="Estado" value={status.kind} mono />
            {ready && (
              <>
                <Row label="Python" value={ready.python} mono />
                <Row label="Resultados" value={ready.outputRoot} mono />
                <Row
                  label="Capacidades"
                  value={[
                    ready.capabilities.loopback,
                    ready.capabilities.diarization ? 'diarización' : 'sin diarización',
                    ready.capabilities.cleanup ? 'limpieza' : 'sin limpieza',
                    ready.capabilities.fake ? 'modo fake' : 'modo real',
                  ].join(' · ')}
                />
              </>
            )}
            {info && <Row label="Raíz del proyecto" value={info.root} mono />}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button onClick={restart}>Reiniciar motor</Button>
              <Button onClick={() => void ask('state.get')}>Pedir estado</Button>
              <Button onClick={() => void ask('devices.list')}>Dispositivos</Button>
              <Button onClick={() => void ask('settings.get')}>Ajustes</Button>
            </div>
          </Card>

          <Card title="Sesión" subtitle="Lo último que publicó el motor">
            {engineState ? (
              <>
                <Row label="Estado" value={`${engineState.state}${engineState.phase ? ` · ${engineState.phase}` : ''}`} mono />
                <Row label="Título" value={engineState.title || '—'} />
                <Row label="Detalle" value={engineState.detail || '—'} />
              </>
            ) : (
              <Empty>Sin eventos de estado todavía.</Empty>
            )}
          </Card>

          <Card title="Dispositivos" subtitle={devices ? `${devices.loopback.length + devices.microphones.length} encontrados` : undefined}>
            {devices ? (
              <>
                <DeviceList label="Salida de la reunión" items={devices.loopback} />
                <DeviceList label="Micrófonos" items={devices.microphones} />
                {devices.errors.map((error) => (
                  <p key={error} className="mt-2 text-[12px] text-danger">
                    {error}
                  </p>
                ))}
              </>
            ) : (
              <Empty>Pulsa «Dispositivos» para consultarlos.</Empty>
            )}
          </Card>

          <Card title="Ajustes del motor" subtitle={settings?.ffmpeg ? 'FFmpeg disponible' : 'FFmpeg no encontrado'}>
            {settings ? (
              <>
                <Row label="Idioma" value={settings.language} mono />
                <Row label="Whisper" value={`${settings.whisperModel} · ${settings.device} · ${settings.computeType}`} mono />
                <Row label="Resumen" value={settings.provider} mono />
                <Row label="Log" value={settings.logPath ?? '—'} mono />
              </>
            ) : (
              <Empty>Pulsa «Ajustes» para leer la configuración.</Empty>
            )}
          </Card>
        </div>

        <Card className="mt-4" title="Eventos" subtitle={`${log.length} recientes`}>
          {log.length === 0 ? (
            <Empty>Sin eventos.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {log.map((entry) => (
                <li key={entry.id} className="flex gap-3 py-1.5 text-[12px]">
                  <span className="w-40 shrink-0 font-mono text-accent">{entry.name}</span>
                  <span className="min-w-0 break-words text-muted">{entry.text}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </main>
    </div>
  )
}

function StatusPill({ status }: { status: EngineStatus }) {
  const tone =
    status.kind === 'ready' ? 'accent' : status.kind === 'failed' ? 'danger' : 'muted'
  const label =
    status.kind === 'ready'
      ? `Motor listo · Python ${status.ready.python}`
      : status.kind === 'starting'
        ? 'Iniciando motor…'
        : status.kind === 'failed'
          ? 'Motor detenido'
          : 'Motor parado'
  const classes =
    tone === 'accent'
      ? 'bg-accent-soft text-accent'
      : tone === 'danger'
        ? 'bg-danger/10 text-danger'
        : 'bg-card text-muted'
  return <span className={`rounded-full px-3 py-1 text-[12px] font-medium ${classes}`}>{label}</span>
}

function FailurePanel({
  status,
  logPath,
  onRetry,
}: {
  status: Extract<EngineStatus, { kind: 'failed' }>
  logPath?: string
  onRetry: () => void
}) {
  return (
    <div className="mb-4 rounded-xl border border-danger/40 bg-danger/5 p-4">
      <h2 className="font-semibold text-danger">No se pudo iniciar el motor</h2>
      <p className="mt-1 text-muted">{status.message}</p>
      <p className="mt-3 text-[12px] text-muted">Comando que se intentó ejecutar:</p>
      <pre className="mt-1 overflow-auto rounded-lg bg-card p-2 font-mono text-[12px]">{status.command}</pre>
      <p className="mt-3 text-[12px] text-muted">
        Crea el entorno del proyecto y vuelve a intentarlo:
      </p>
      <pre className="mt-1 overflow-auto rounded-lg bg-card p-2 font-mono text-[12px]">
        {'python -m venv .venv\n.venv\\Scripts\\pip install -r requirements.txt'}
      </pre>
      {logPath && <p className="mt-3 break-all text-[12px] text-muted">El detalle queda en {logPath}</p>}
      <div className="mt-3">
        <Button onClick={onRetry}>Reintentar</Button>
      </div>
    </div>
  )
}

function Card({
  title,
  subtitle,
  className = '',
  children,
}: {
  title: string
  subtitle?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <section className={`rounded-xl border border-line bg-card p-4 ${className}`}>
      <header className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[13px] font-semibold">{title}</h2>
        {subtitle && <span className="truncate text-[12px] text-muted">{subtitle}</span>}
      </header>
      {children}
    </section>
  )
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex gap-3 py-0.5 text-[12px]">
      <span className="w-36 shrink-0 text-muted">{label}</span>
      <span className={`min-w-0 break-all ${mono ? 'font-mono' : ''}`}>{value}</span>
    </div>
  )
}

function DeviceList({ label, items }: { label: string; items: { index: number; name: string; isDefault: boolean }[] }) {
  return (
    <div className="mb-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      {items.length === 0 ? (
        <p className="text-[12px] text-muted">Ninguno.</p>
      ) : (
        <ul className="mt-1 space-y-0.5">
          {items.map((item) => (
            <li key={`${label}-${item.index}`} className="flex items-baseline gap-2 text-[12px]">
              <span className="font-mono text-muted">[{item.index}]</span>
              <span className="min-w-0 truncate">{item.name}</span>
              {item.isDefault && <span className="rounded bg-accent-soft px-1.5 text-[11px] text-accent">predeterminado</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-[12px] text-muted">{children}</p>
}

function Button({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="no-drag rounded-lg border border-line bg-float px-3 py-1.5 text-[12px] font-medium hover:bg-accent-soft hover:text-accent focus-visible:outline-2 focus-visible:outline-accent"
    >
      {children}
    </button>
  )
}
