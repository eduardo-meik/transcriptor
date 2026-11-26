import { useEffect, useState } from 'react'
import { Button } from '../components/Button'
import { StatusPill } from '../components/Feedback'
import { IconAlert, IconFolder, IconRefresh, IconSettings } from '../components/Icons'
import { Card, DescriptionRow, Skeleton } from '../components/Surfaces'
import type { AppInfo } from '../../../shared/protocol'
import type { EngineSnapshot } from '../state/useEngine'

function minutes(seconds: number): string {
  const value = seconds / 60
  return Number.isInteger(value) ? `${value} min` : `${value.toFixed(1)} min`
}

/**
 * The effective configuration, read-only. v1 does not write `.env` from the
 * window: the values are spread over providers, thresholds and paths, and a
 * half-validated form is worse than opening the file in the editor.
 */
export function Settings({ engine }: { engine: EngineSnapshot }) {
  const [info, setInfo] = useState<AppInfo | null>(null)

  useEffect(() => {
    if (engine.status.kind !== 'ready') return
    if (!engine.settings) void engine.send('settings.get')
    void window.meik.app.info().then(setInfo)
  }, [engine.status.kind, engine.settings, engine])

  const settings = engine.settings

  return (
    <div className="mx-auto w-full max-w-[820px] space-y-4 px-6 py-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void engine.send('settings.get')}>
          <IconRefresh size={13} /> Recargar
        </Button>
        <Button size="sm" onClick={() => void engine.restart()}>
          <IconRefresh size={13} /> Reiniciar el motor
        </Button>
        <div className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => void window.meik.app.openPath(info?.envPath ?? '')} disabled={!info}>
          <IconFolder size={13} /> Abrir .env
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void window.meik.app.openPath(info?.logPath ?? '')}
          disabled={!info}
        >
          <IconFolder size={13} /> Abrir log
        </Button>
      </div>

      {!settings ? (
        <Card title="Ajustes">
          <Skeleton lines={8} />
        </Card>
      ) : (
        <>
          <Card title="Motor de voz" subtitle="Cómo se transcribe el audio">
            <DescriptionRow label="Modelo">{settings.whisperModel}</DescriptionRow>
            <DescriptionRow label="Dispositivo">{settings.device}</DescriptionRow>
            <DescriptionRow label="Cómputo">{settings.computeType}</DescriptionRow>
            <DescriptionRow label="Idioma">{settings.language}</DescriptionRow>
            <DescriptionRow label="Hablantes">
              {settings.diarization ? 'Con diarización (WhisperX)' : 'Sin diarización'}
            </DescriptionRow>
          </Card>

          <Card title="Resumen" subtitle="A dónde va el texto de la transcripción">
            <DescriptionRow label="Proveedor">{settings.provider}</DescriptionRow>
            <DescriptionRow label="OpenRouter" mono>
              {settings.openrouterModel}
            </DescriptionRow>
            <DescriptionRow label="Anthropic" mono>
              {settings.anthropicModel}
            </DescriptionRow>
            <DescriptionRow label="Google" mono>
              {settings.googleModel}
            </DescriptionRow>
            <DescriptionRow label="Transcripción mejorada">
              {settings.cleanupSupported ? 'Disponible' : 'No disponible con este proveedor'}
            </DescriptionRow>
            <p className="mt-2 flex gap-1.5 text-[11.5px] text-muted">
              <IconAlert size={14} className="mt-0.5 shrink-0" />
              La transcripción es local. Sólo el resumen envía texto al proveedor.
            </p>
          </Card>

          <Card title="Captura" subtitle="Cuándo avisar y cuándo detenerse">
            <DescriptionRow label="Detección de silencio">{minutes(settings.thresholds.silenceAutostopSeconds)}</DescriptionRow>
            <DescriptionRow label="Pregunta de voz">{minutes(settings.thresholds.voicePromptSeconds)}</DescriptionRow>
            <DescriptionRow label="Estancamiento de salida">
              {settings.thresholds.loopbackStallSeconds} s
            </DescriptionRow>
            <DescriptionRow label="Aviso sin voz de la reunión">
              {minutes(settings.thresholds.systemVoiceNoticeSeconds)}
            </DescriptionRow>
            <DescriptionRow label="Duración máxima">
              {settings.thresholds.maxRecordingSeconds > 0 ? minutes(settings.thresholds.maxRecordingSeconds) : 'Sin tope'}
            </DescriptionRow>
            <DescriptionRow label="Disco mínimo">
              {settings.thresholds.minFreeDiskGb} GB ({settings.thresholds.criticalFreeDiskGb} GB crítico)
            </DescriptionRow>
            <DescriptionRow label="Umbral de silencio" mono>
              {settings.levels.silencePeak} ({Math.round(20 * Math.log10(settings.levels.silencePeak))} dBFS)
            </DescriptionRow>
            <DescriptionRow label="Umbral de señal baja" mono>
              {settings.levels.veryLowPeak} ({Math.round(20 * Math.log10(settings.levels.veryLowPeak))} dBFS)
            </DescriptionRow>
          </Card>

          <Card title="Entorno" subtitle="Lo que la app necesita del sistema">
            <DescriptionRow label="Carpeta de reuniones" mono>
              {settings.outputRoot}
            </DescriptionRow>
            <DescriptionRow label="FFmpeg">
              {settings.ffmpeg ? (
                <StatusPill tone="ok">Disponible</StatusPill>
              ) : (
                <StatusPill tone="warn">No encontrado en PATH</StatusPill>
              )}
            </DescriptionRow>
            <DescriptionRow label="Registro" mono>
              {settings.logPath ?? '—'}
            </DescriptionRow>
            {info && (
              <>
                <DescriptionRow label="Versión">{info.version}</DescriptionRow>
                <DescriptionRow label="Protocolo">{`meik/${info.protocol}`}</DescriptionRow>
                <DescriptionRow label="Raíz" mono>
                  {info.root}
                </DescriptionRow>
                <DescriptionRow label="Python">{engine.ready?.python ?? '—'}</DescriptionRow>
                <DescriptionRow label="Modo">{info.fake ? 'Motor simulado (MEIK_FAKE)' : 'Motor real'}</DescriptionRow>
              </>
            )}
            {!settings.ffmpeg && (
              <p className="mt-2 flex gap-1.5 text-[11.5px] text-warn">
                <IconAlert size={14} className="mt-0.5 shrink-0" />
                Sin FFmpeg no se pueden generar MP3 ni transcribir vídeo. Instálalo y añade `libmp3lame` al PATH.
              </p>
            )}
          </Card>

          <p className="flex items-center gap-1.5 px-1 text-[11.5px] text-muted">
            <IconSettings size={13} /> Estos valores vienen de `.env`. En esta versión se editan en el archivo.
          </p>
        </>
      )}
    </div>
  )
}
