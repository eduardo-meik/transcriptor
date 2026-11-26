import { useEffect, useMemo, useState } from 'react'
import { AudioPlayer } from '../components/AudioPlayer'
import { Button } from '../components/Button'
import { StatusPill } from '../components/Feedback'
import { TextInput } from '../components/Form'
import { IconAlert, IconCopy, IconFolder, IconPencil, IconRefresh, IconWave } from '../components/Icons'
import { Markdown } from '../components/Markdown'
import { ConfirmDialog, Dialog } from '../components/Overlay'
import { Card, EmptyState, Skeleton } from '../components/Surfaces'
import { Tabs, TabPanel } from '../components/Tabs'
import { audioUrl, DOCUMENT_TITLES, formatDuration, formatMeetingDay, formatMeetingTime } from '../lib/meetings'
import { cx } from '../lib/cx'
import { useMeetings, type MeetingsController } from '../state/useMeetings'
import type { EngineSnapshot } from '../state/useEngine'
import type { MeetingSummary } from '../../../shared/protocol'

export interface MeetingsProps {
  engine: EngineSnapshot
  /** A meeting to open, typically chosen from the Ctrl+K palette. */
  openRequest?: { dir: string; token: number } | null
}

/** The library: every meeting on the left, the selected one on the right. */
export function Meetings({ engine, openRequest }: MeetingsProps) {
  const library = useMeetings(engine)
  const [renaming, setRenaming] = useState(false)
  const [confirming, setConfirming] = useState<'transcribe' | 'optimize' | null>(null)

  const selected = library.selected

  // The palette can ask for any meeting; the token makes a repeat work.
  useEffect(() => {
    if (openRequest) library.select(openRequest.dir)
  }, [openRequest?.token])

  return (
    <div className="flex h-full min-h-0">
      <LibraryList library={library} />

      <div className="min-w-0 flex-1 overflow-auto">
        {selected ? (
          <MeetingDetail
            meeting={selected}
            library={library}
            onRename={() => setRenaming(true)}
            onTranscribe={() => setConfirming('transcribe')}
            onOptimize={() => setConfirming('optimize')}
          />
        ) : (
          <EmptyState
            className="h-full"
            icon={<IconWave />}
            title={library.meetings.length === 0 ? 'Todavía no hay reuniones' : 'Elige una reunión'}
            description={
              library.meetings.length === 0
                ? 'Graba una reunión desde Captura y aparecerá aquí con su transcripción, su informe y su audio.'
                : 'Selecciona una reunión de la lista para leer su transcripción, el informe y el análisis.'
            }
          />
        )}
      </div>

      <RenameDialog
        key={selected?.dir ?? 'none'}
        open={renaming && selected !== null}
        title={selected?.title ?? ''}
        onCancel={() => setRenaming(false)}
        onConfirm={async (title) => {
          if (selected) await library.rename(selected.dir, title)
          setRenaming(false)
        }}
      />

      <ConfirmDialog
        open={confirming === 'transcribe'}
        title="Transcribir el audio guardado"
        description={
          selected?.hasTranscript
            ? 'Esta reunión ya tiene transcripción; el motor se negará a sobrescribirla.'
            : 'El motor transcribirá el audio guardado y añadirá la transcripción y el informe a la carpeta.'
        }
        confirmLabel="Transcribir"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (selected) void library.transcribe(selected.dir)
          setConfirming(null)
        }}
      />

      <ConfirmDialog
        open={confirming === 'optimize'}
        title="Convertir el audio a MP3"
        description="Se convertirán los WAV de la carpeta a MP3 y se borrarán los WAV que se validen. Los que fallen se conservan."
        confirmLabel="Convertir"
        onCancel={() => setConfirming(null)}
        onConfirm={() => {
          if (selected) void library.optimize(selected.dir)
          setConfirming(null)
        }}
      />
    </div>
  )
}

function LibraryList({ library }: { library: MeetingsController }) {
  const total = library.meetings.length

  return (
    <div className="flex w-[304px] shrink-0 flex-col border-r border-line bg-chrome">
      <div className="shrink-0 border-b border-line px-2.5 py-2">
        <input
          value={library.filter}
          onChange={(event) => library.setFilter(event.target.value)}
          placeholder="Filtrar por título o fecha"
          aria-label="Filtrar reuniones"
          className="h-[28px] w-full rounded-lg border border-line bg-bg px-2 text-[12.5px] text-ink outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-1.5">
        {total === 0 && (
          <p className="px-2 py-6 text-center text-[12px] text-muted">
            {library.busy ? 'Esperando al motor…' : 'Sin reuniones guardadas'}
          </p>
        )}
        {total > 0 && library.filtered.length === 0 && (
          <p className="px-2 py-6 text-center text-[12px] text-muted">Ninguna reunión coincide.</p>
        )}

        {library.groups.map((group) => (
          <section key={group.label} className="mb-1">
            <h2 className="px-2 pt-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              {group.label}
            </h2>
            <ul className="space-y-0.5">
              {group.meetings.map((meeting) => (
                <li key={meeting.dir}>
                  <button
                    type="button"
                    onClick={() => library.select(meeting.dir)}
                    aria-current={meeting.dir === library.selectedDir ? 'true' : undefined}
                    className={cx(
                      'w-full rounded-lg px-2 py-1.5 text-left transition-colors duration-[var(--dur-micro)]',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent',
                      meeting.dir === library.selectedDir
                        ? 'bg-accent-soft text-accent'
                        : 'hover:bg-control',
                    )}
                  >
                    <span className="block truncate text-[12.5px] font-medium">{meeting.title}</span>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                      <span className="truncate">
                        {formatMeetingDay(meeting.date)} · {formatMeetingTime(meeting.date)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 tabular-nums">{formatDuration(meeting.durationSeconds)}</span>
                      {!meeting.hasTranscript && (
                        <span className="shrink-0 rounded bg-warn-soft px-1 text-[10px] font-medium text-warn">
                          sin transcribir
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="flex shrink-0 items-center justify-between border-t border-line px-2.5 py-1.5 text-[11.5px] text-muted">
        <span>
          {library.filtered.length === total ? `${total} reuniones` : `${library.filtered.length} de ${total}`}
        </span>
        <Button size="sm" variant="ghost" onClick={library.refresh} disabled={library.busy}>
          <IconRefresh size={13} /> Actualizar
        </Button>
      </div>
    </div>
  )
}

interface DetailProps {
  meeting: MeetingSummary
  library: MeetingsController
  onRename: () => void
  onTranscribe: () => void
  onOptimize: () => void
}

function MeetingDetail({ meeting, library, onRename, onTranscribe, onOptimize }: DetailProps) {
  const tabs = useMemo(
    () =>
      [
        meeting.hasTranscript ? { id: 'transcript' as const } : null,
        meeting.hasImproved ? { id: 'improved' as const } : null,
        meeting.hasReport ? { id: 'report' as const } : null,
        meeting.hasAnalysis ? { id: 'analysis' as const } : null,
      ].filter((tab): tab is { id: keyof typeof DOCUMENT_TITLES } => tab !== null),
    [meeting],
  )

  const active = tabs.some((tab) => tab.id === library.activeKind) ? library.activeKind : tabs[0]?.id

  // Converting only makes sense while a WAV is still there.
  const hasWav =
    meeting.audio?.toLowerCase().endsWith('.wav') === true ||
    meeting.tracks.some((track) => track.toLowerCase().endsWith('.wav'))

  return (
    <article className="mx-auto w-full max-w-[820px] px-6 py-5">
      <header>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-snug text-heading">{meeting.title}</h2>
            <p className="mt-1 text-[12px] text-muted">
              {formatMeetingDay(meeting.date)} · {formatMeetingTime(meeting.date)} ·{' '}
              {formatDuration(meeting.durationSeconds)}
              {meeting.audio ? ` · ${meeting.audio.endsWith('.mp3') ? 'MP3' : 'WAV'}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" onClick={onRename}>
              <IconPencil size={13} /> Renombrar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void library.openFolder(meeting)}>
              <IconFolder size={13} /> Abrir carpeta
            </Button>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {meeting.hasTranscript ? (
            <StatusPill tone="ok">Transcripción</StatusPill>
          ) : (
            <StatusPill tone="warn">Sin transcribir</StatusPill>
          )}
          {meeting.hasImproved && <StatusPill tone="idle">Mejorada</StatusPill>}
          {meeting.hasReport && <StatusPill tone="idle">Informe</StatusPill>}
          {meeting.hasAnalysis && <StatusPill tone="idle">Análisis</StatusPill>}
        </div>

        {meeting.audio && (
          <div className="mt-3 rounded-xl border border-line bg-card px-3 py-2">
            <AudioPlayer src={audioUrl(meeting.dir, meeting.audio)} label={meeting.title} />
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {!meeting.hasTranscript && (
            <Button size="sm" variant="primary" onClick={onTranscribe} disabled={library.busy}>
              <IconWave size={13} /> Transcribir audio
            </Button>
          )}
          <Button size="sm" onClick={onOptimize} disabled={library.busy || !hasWav}>
            Convertir a MP3
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void library.copyDocument()} disabled={!library.document}>
            <IconCopy size={13} /> {library.copied ? 'Copiado' : 'Copiar'}
          </Button>
          {library.busyLabel && (
            <span className="ml-1 inline-flex items-center gap-1.5 text-[11.5px] text-warn">
              <IconAlert size={13} /> {library.busyLabel}
            </span>
          )}
        </div>
      </header>

      {tabs.length === 0 ? (
        <Card className="mt-4">
          <EmptyState
            icon={<IconWave />}
            title="Esta reunión solo tiene audio"
            description="Transcribe el audio para obtener la transcripción, el informe y el análisis."
          />
        </Card>
      ) : (
        <div className="mt-4">
          <Tabs
            label="Documentos de la reunión"
            items={tabs.map((tab) => ({ id: tab.id, label: DOCUMENT_TITLES[tab.id] }))}
            value={active ?? tabs[0]!.id}
            onChange={(id) => library.setActiveKind(id as keyof typeof DOCUMENT_TITLES)}
          />
          {tabs.map((tab) => {
            const panel = library.documents[`${meeting.dir}:${tab.id}`]
            return (
              <TabPanel key={tab.id} id={tab.id} value={active ?? tabs[0]!.id}>
                <div className="py-3">
                  {panel ? (
                    <Markdown
                      text={panel.text}
                      preserveLines={tab.id === 'transcript' || tab.id === 'improved'}
                    />
                  ) : tab.id === active && library.loadingDocument ? (
                    <Skeleton lines={6} />
                  ) : tab.id === active ? (
                    <p className="text-[12.5px] text-muted">No se pudo leer el documento.</p>
                  ) : null}
                </div>
              </TabPanel>
            )
          })}
        </div>
      )}
    </article>
  )
}

function RenameDialog({
  open,
  title,
  onCancel,
  onConfirm,
}: {
  open: boolean
  title: string
  onCancel: () => void
  onConfirm: (title: string) => Promise<void> | void
}) {
  // The parent keys this component by folder, so a new meeting starts fresh.
  const [value, setValue] = useState(title)

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Renombrar reunión"
      description="El nombre se guarda en la carpeta de la reunión."
      width={440}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button variant="primary" onClick={() => void onConfirm(value)} disabled={!value.trim()}>
            Guardar
          </Button>
        </>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void onConfirm(value)
        }}
      >
        <TextInput label="Nombre" value={value} onChange={setValue} autoFocus maxLength={120} />
      </form>
    </Dialog>
  )
}
