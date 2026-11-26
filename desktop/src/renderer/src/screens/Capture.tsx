import { useEffect, useRef } from 'react'
import { Button } from '../components/Button'
import { StatusPill } from '../components/Feedback'
import { Select, Switch, type SelectOption } from '../components/Form'
import { IconAlert, IconFolder, IconMicrophone, IconWave } from '../components/Icons'
import { Meter } from '../components/Meter'
import { Dialog } from '../components/Overlay'
import { Card, DescriptionRow, EmptyState } from '../components/Surfaces'
import { formatClock, progressPercent } from '../lib/levels'
import { useCapture } from '../state/useCapture'
import type { EngineSnapshot } from '../state/useEngine'
import type { DeviceInfo, EngineState } from '../../../shared/protocol'

const STATE_LABEL: Record<EngineState, string> = {
  idle: 'LISTO PARA GRABAR',
  starting: 'INICIANDO CAPTURA',
  recording: 'GRABANDO',
  stopping: 'GUARDANDO AUDIO',
  processing: 'TRANSCRIBIENDO',
  complete: 'REUNIÓN LISTA',
  error: 'ERROR',
}

const TONE: Record<EngineState, 'idle' | 'ok' | 'warn' | 'danger' | 'live'> = {
  idle: 'idle',
  starting: 'live',
  recording: 'live',
  stopping: 'warn',
  processing: 'warn',
  complete: 'ok',
  error: 'danger',
}

/** The capture screen: sources, meters, options and the run of a meeting. */
export function Capture({ engine }: { engine: EngineSnapshot }) {
  const capture = useCapture(engine)

  const state = engine.state?.state ?? 'idle'
  const recording = state === 'recording'
  const working = state === 'starting' || state === 'recording' || state === 'stopping' || state === 'processing'
  const title = engine.state?.title || STATE_LABEL[state]
  const detail =
    engine.state?.detail ||
    (state === 'idle' ? 'Elige las fuentes de audio y revisa los medidores antes de empezar.' : '')

  const elapsed = engine.levels?.elapsed ?? 0
  const progress = engine.progress
  const progressValue = progress ? progressPercent(progress.processedSeconds, progress.totalSeconds) : 0

  const silencePeak = engine.settings?.levels.silencePeak ?? 0.0005
  const veryLowPeak = engine.settings?.levels.veryLowPeak ?? 0.01

  const loopbackOptions = deviceOptions(capture.loopback, 'Sin salidas de audio')
  const microphoneOptions = deviceOptions(capture.microphones, 'Sin micrófonos')

  // The finished meeting is what the user came for; bring it into view instead
  // of leaving it below three cards of setup.
  const result = useRef<HTMLDivElement>(null)
  const complete = engine.complete
  useEffect(() => {
    if (complete) result.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [complete])

  return (
    <div className="mx-auto w-full max-w-[880px] space-y-4 px-6 py-6">
      <Card bodyClassName="p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <StatusPill tone={TONE[state]}>{title}</StatusPill>
            <p className="mt-2 text-[12.5px] text-written">{detail || '\u00a0'}</p>
          </div>
          <div className="shrink-0 text-right">
            <p
              role="timer"
              aria-label="Tiempo de grabación"
              className="font-mono text-[34px] font-semibold leading-none tabular-nums text-heading"
            >
              {formatClock(elapsed)}
            </p>
            <p className="mt-1 text-[11.5px] text-muted">
              {recording ? 'grabando' : state === 'complete' ? 'terminada' : state === 'idle' ? 'en espera' : 'procesando'}
            </p>
          </div>
        </div>

        {working && state !== 'recording' && state !== 'starting' && (
          <div className="mt-3">
            <div
              role="progressbar"
              aria-label="Progreso del procesamiento"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressValue)}
              className="h-1.5 overflow-hidden rounded-full bg-control"
            >
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-[var(--dur-surface)] ease-out"
                style={{ width: `${progress ? progressValue : 100}%`, opacity: progress ? 1 : 0.35 }}
              />
            </div>
            {progress && (
              <p className="mt-1 text-[11.5px] text-muted tabular-nums">
                {Math.round(progressValue)}% · {formatClock(progress.processedSeconds)} de{' '}
                {formatClock(progress.totalSeconds)}
              </p>
            )}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <Button variant="primary" onClick={() => void capture.start()} disabled={!capture.canStart}>
            {state === 'complete' ? 'Grabar otra reunión' : 'Iniciar grabación'}
          </Button>
          <Button onClick={() => void capture.stop()} disabled={!capture.canStop}>
            Detener y procesar
          </Button>
          <div className="flex-1" />
          <Button variant="ghost" onClick={() => void capture.openResults()} disabled={!engine.ready}>
            <IconFolder size={14} /> Abrir carpeta de resultados
          </Button>
        </div>
      </Card>

      {engine.notices?.notice && (
        <Notice tone="warn" text={engine.notices.notice} />
      )}
      {engine.saved && engine.saved.warnings.length > 0 && (
        <Notice tone="warn" title="La captura puede estar incompleta" items={engine.saved.warnings} />
      )}
      {engine.lastFailure && <Notice tone="danger" title="El motor falló" text={engine.lastFailure.message} />}

      <Card
        title="Fuentes de audio"
        subtitle="Lo que se escucha por la salida y tu micrófono"
        actions={
          <Button size="sm" onClick={() => void capture.refreshDevices()} disabled={working}>
            Actualizar
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label="Audio de la reunión"
            value={capture.loopbackIndex === null ? '' : String(capture.loopbackIndex)}
            onChange={(event) => selectDevice(event.target.value, capture.selectLoopback)}
            options={loopbackOptions}
            disabled={working || capture.loopback.length === 0}
            hint="Selecciona la salida donde suena la reunión."
          />
          <Select
            label="Tu micrófono"
            value={capture.microphoneIndex === null ? '' : String(capture.microphoneIndex)}
            onChange={(event) => selectDevice(event.target.value, capture.selectMicrophone)}
            options={microphoneOptions}
            disabled={working || capture.microphones.length === 0}
            hint="Tu voz se graba en una pista aparte."
          />
        </div>
        {capture.errors.length > 0 && (
          <ul className="mt-3 space-y-1">
            {capture.errors.map((error) => (
              <li key={error} className="flex gap-1.5 text-[12px] text-warn">
                <IconAlert size={14} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Medidores" subtitle={recording ? 'Nivel en vivo de cada pista' : 'Se activan al grabar'}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Meter
            label="Audio de la reunión"
            description="Lo que se escucha por la salida seleccionada"
            amplitude={engine.levels?.system ?? 0}
            sessionPeak={engine.levels?.peaks.system ?? 0}
            silencePeak={silencePeak}
            veryLowPeak={veryLowPeak}
            active={recording}
          />
          <Meter
            label="Tu micrófono"
            description="Tu voz y el dispositivo de entrada"
            amplitude={engine.levels?.microphone ?? 0}
            sessionPeak={engine.levels?.peaks.microphone ?? 0}
            silencePeak={silencePeak}
            veryLowPeak={veryLowPeak}
            active={recording}
          />
        </div>
      </Card>

      <Card title="Opciones de la sesión" subtitle="Se aplican a esta grabación">
        <div className="space-y-1">
          <Switch
            checked={capture.options.summary}
            onChange={(value) => capture.setOption('summary', value)}
            label="Generar resumen y análisis al terminar"
            description={
              engine.settings
                ? `Envía la transcripción a ${engine.settings.provider}.`
                : 'Envía la transcripción al proveedor configurado.'
            }
            disabled={working}
          />
          {capture.cleanupAvailable && (
            <Switch
              checked={capture.options.cleanup}
              onChange={(value) => capture.setOption('cleanup', value)}
              label="Guardar transcripción mejorada"
              description="Corrige la transcripción con el glosario antes de resumir."
              disabled={working}
            />
          )}
          <Switch
            checked={capture.options.silenceStop}
            onChange={(value) => capture.setOption('silenceStop', value)}
            label={`Detener tras ${formatMinutes(engine.settings?.thresholds.silenceAutostopSeconds)} sin audio`}
            description="Evita que una reunión olvidada siga grabando silencio."
            disabled={working}
          />
          <Switch
            checked={capture.options.voicePrompt}
            onChange={(value) => capture.setOption('voicePrompt', value)}
            label={`Preguntar si la reunión continúa tras ${formatMinutes(engine.settings?.thresholds.voicePromptSeconds)} sin voz`}
            description="Una pausa larga no debería terminar la reunión sola."
            disabled={working}
          />
        </div>
      </Card>

      {engine.complete && (
        <div ref={result}>
          <Card title="Resultado de la reunión" subtitle={engine.complete.outputDir}>
            {engine.complete.autoStopNotice && (
              <p className="mb-2 text-[12px] text-warn">{engine.complete.autoStopNotice}</p>
            )}
            <DescriptionRow label="Transcripción" mono>
              {engine.complete.transcript}
            </DescriptionRow>
            <DescriptionRow label="Informe" mono>
              {engine.complete.report ?? '—'}
            </DescriptionRow>
            <DescriptionRow label="Análisis" mono>
              {engine.complete.analysis ?? '—'}
            </DescriptionRow>
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => void window.meik.app.openPath(engine.complete!.outputDir)}>
                <IconFolder size={14} /> Abrir carpeta
              </Button>
              {engine.complete.transcript && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void window.meik.app.openPath(engine.complete!.transcript)}
                >
                  Abrir transcripción
                </Button>
              )}
            </div>
            {engine.complete.optimization.warnings.length > 0 && (
              <ul className="mt-3 space-y-1">
                {engine.complete.optimization.warnings.map((warning) => (
                  <li key={warning} className="text-[12px] text-warn">
                    {warning}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {engine.status.kind === 'ready' && !recording && state === 'idle' && capture.loopback.length === 0 && (
        <Card>
          <EmptyState
            icon={<IconMicrophone />}
            title="No hay una salida de audio disponible"
            description="Comprueba que Windows tenga un dispositivo de reproducción activo y pulsa Actualizar."
          />
        </Card>
      )}

      <Dialog
        open={engine.voicePrompt !== null}
        onClose={() => void capture.answerVoice(true)}
        title="¿Continúa la reunión?"
        description={`No se detecta voz desde hace ${formatClock(engine.voicePrompt?.silenceSeconds ?? 0)}. La grabación sigue en curso.`}
        width={420}
        footer={
          <>
            <Button variant="ghost" onClick={() => void capture.answerVoice(false)}>
              Detener y procesar
            </Button>
            <Button variant="primary" onClick={() => void capture.answerVoice(true)}>
              Sí, continúa
            </Button>
          </>
        }
      >
        <p className="flex items-center gap-2 text-[12.5px] text-written">
          <IconWave size={16} className="shrink-0 text-muted" />
          Si sigues grabando, se volverá a preguntar tras otra pausa igual de larga.
        </p>
      </Dialog>
    </div>
  )
}

function Notice({
  tone,
  title,
  text,
  items,
}: {
  tone: 'warn' | 'danger'
  title?: string
  text?: string
  items?: string[]
}) {
  const classes =
    tone === 'danger' ? 'border-danger/40 bg-danger-soft text-danger' : 'border-warn/40 bg-warn-soft text-warn'
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${classes}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {title && <p className="text-[12.5px] font-medium">{title}</p>}
      {text && <p className="text-[12px]">{text}</p>}
      {items && (
        <ul className="mt-1 space-y-0.5">
          {items.map((item) => (
            <li key={item} className="text-[12px]">
              {item}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function deviceOptions(devices: DeviceInfo[], emptyLabel: string): SelectOption[] {
  if (devices.length === 0) return [{ value: '', label: emptyLabel, disabled: true }]
  return devices.map((device) => ({
    value: String(device.index),
    label: device.isDefault ? `${device.name} · predeterminado` : device.name,
  }))
}

function selectDevice(value: string, select: (index: number) => void): void {
  if (value === '') return
  select(Number(value))
}

function formatMinutes(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return '— min'
  const minutes = seconds / 60
  return Number.isInteger(minutes) ? `${minutes} min` : `${minutes.toFixed(1)} min`
}
