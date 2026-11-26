import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { StatusPill, ToastHost } from './components/Feedback'
import { EmptyState } from './components/Surfaces'
import { IconBook, IconMeetings, IconMicrophone, IconSettings, IconWave } from './components/Icons'
import { Shell, useWorkspaceShortcuts, type NavItem } from './components/Navigation'
import { SearchDialog, type SearchItem } from './components/SearchDialog'
import { useEngine } from './state/useEngine'
import { Capture } from './screens/Capture'
import { Meetings } from './screens/Meetings'
import { formatMeetingDay, matchesMeeting } from './lib/meetings'
import type { EngineStatus } from '../../shared/protocol'

interface Section {
  id: string
  label: string
  icon: ReactElement
  title: string
  /** What the section will do; the screen itself lands in the phase named below. */
  description: string
  phase: string
}

const SECTIONS: Section[] = [
  {
    id: 'capture',
    label: 'Captura',
    icon: <IconMicrophone />,
    title: 'Captura',
    description: 'Elegir las fuentes de audio, ver los medidores en vivo y grabar la reunión.',
    phase: 'Fase 5',
  },
  {
    id: 'meetings',
    label: 'Reuniones',
    icon: <IconMeetings />,
    title: 'Reuniones',
    description: 'La biblioteca con transcripción, informe, análisis y el audio de cada reunión.',
    phase: 'Fase 6',
  },
  {
    id: 'transcribe',
    label: 'Transcribir',
    icon: <IconWave />,
    title: 'Transcribir un archivo',
    description: 'Un audio o vídeo suelto a TXT, SRT, VTT o JSON, con el mismo motor de las reuniones.',
    phase: 'Fase 7',
  },
  {
    id: 'glossary',
    label: 'Glosario',
    icon: <IconBook />,
    title: 'Glosario',
    description: 'Los términos que corrigen la transcripción antes de generar el resumen.',
    phase: 'Fase 8',
  },
  {
    id: 'settings',
    label: 'Ajustes',
    icon: <IconSettings />,
    title: 'Ajustes',
    description: 'Modelo, dispositivo, proveedor de resumen y umbrales de la captura.',
    phase: 'Fase 8',
  },
]

const COMPONENTS_PAGE = '?dev=1'

export function App() {
  const engine = useEngine()
  const [active, setActive] = useState('capture')
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 900)
  const [searching, setSearching] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [openRequest, setOpenRequest] = useState<{ dir: string; token: number } | null>(null)
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchToken = useRef(0)

  const toggleSidebar = () => setCollapsed((current) => !current)
  useWorkspaceShortcuts({ onToggleSidebar: toggleSidebar, onSearch: () => setSearching(true) })

  const section = SECTIONS.find((item) => item.id === active) ?? SECTIONS[0]!
  const navItems: NavItem[] = SECTIONS.map((item) => ({ id: item.id, label: item.label, icon: item.icon }))

  // Full-text search inside the transcripts, debounced: the engine reads every
  // transcript on disk, so a keystroke should not trigger a scan.
  const onSearchQuery = (query: string) => {
    setSearchQuery(query)
    if (searchTimer.current) clearTimeout(searchTimer.current)
    if (query.trim().length < 3) return
    searchTimer.current = setTimeout(() => {
      void engine.send('meetings.search', { query: query.trim() })
    }, 250)
  }

  useEffect(() => () => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
  }, [])

  const openMeeting = (dir: string) => {
    searchToken.current += 1
    setOpenRequest({ dir, token: searchToken.current })
    setActive('meetings')
  }

  const searchItems: SearchItem[] = useMemo(() => {
    const items: SearchItem[] = [
      ...SECTIONS.map((item) => ({ id: `section:${item.id}`, label: item.label, hint: 'Sección', icon: item.icon })),
      { id: 'components', label: 'Componentes', hint: 'Página de estilo' },
    ]
    if (!searchQuery.trim()) return items

    // The locally loaded list answers instantly; the engine's results add the
    // meetings whose transcript matched and a snippet to show why.
    const known = new Set<string>()
    for (const meeting of (engine.meetings?.meetings ?? []).filter((entry) => matchesMeeting(entry, searchQuery))) {
      known.add(meeting.dir)
      items.push({
        id: `meeting:${meeting.dir}`,
        label: meeting.title,
        hint: formatMeetingDay(meeting.date),
        icon: <IconMeetings />,
      })
    }
    const remote = engine.search?.query === searchQuery.trim() ? engine.search.results : []
    for (const result of remote) {
      if (known.has(result.dir)) continue
      items.push({
        id: `meeting:${result.dir}`,
        label: result.title,
        hint: result.snippet ?? 'En la transcripción',
        icon: <IconMeetings />,
      })
    }
    return items
  }, [engine.meetings, engine.search, searchQuery])

  const chooseSearchItem = (id: string) => {
    if (id === 'components') window.location.search = COMPONENTS_PAGE
    else if (id.startsWith('section:')) setActive(id.slice('section:'.length))
    else if (id.startsWith('meeting:')) openMeeting(id.slice('meeting:'.length))
  }

  const openComponents = () => {
    window.location.search = COMPONENTS_PAGE
  }

  return (
    <>
      <Shell
        items={navItems}
        active={active}
        onSelect={setActive}
        title={section.title}
        subtitle={section.description}
        collapsed={collapsed}
        onToggleSidebar={toggleSidebar}
        onSearch={() => setSearching(true)}
        status={<EnginePill status={engine.status} />}
        sidebarFooter={
          <div className="flex items-center justify-between gap-2">
            <span>Quique 0.1.0</span>
            <button
              type="button"
              onClick={openComponents}
              className="rounded px-1 text-[11.5px] underline decoration-dotted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            >
              Componentes
            </button>
          </div>
        }
      >
        {engine.status.kind === 'failed' ? (
          <div className="mx-auto w-full max-w-[860px] px-6 py-8">
            <EmptyState
              icon={<IconSettings />}
              title="No se pudo iniciar el motor"
              description={engine.status.message}
              action={
                <button
                  type="button"
                  onClick={() => void engine.restart()}
                  className="rounded-lg bg-primary px-3 py-1.5 text-[12.5px] font-medium text-primary-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  Reintentar
                </button>
              }
            />
          </div>
        ) : section.id === 'capture' ? (
          <Capture engine={engine} />
        ) : section.id === 'meetings' ? (
          <Meetings engine={engine} openRequest={openRequest} />
        ) : (
          <div className="mx-auto w-full max-w-[860px] px-6 py-8">
            <EmptyState
              icon={section.icon}
              title={`${section.title} llega en la ${section.phase}`}
              description={section.description}
            />
          </div>
        )}
      </Shell>

      <SearchDialog
        open={searching}
        onClose={() => setSearching(false)}
        items={searchItems}
        onQueryChange={onSearchQuery}
        onSelect={chooseSearchItem}
      />
      <ToastHost />
    </>
  )
}

export function EnginePill({ status }: { status: EngineStatus }) {
  switch (status.kind) {
    case 'ready':
      return <StatusPill tone="ok">Motor listo</StatusPill>
    case 'starting':
      return <StatusPill tone="live">Iniciando motor…</StatusPill>
    case 'failed':
      return <StatusPill tone="danger">Motor detenido</StatusPill>
    default:
      return <StatusPill tone="idle">Motor parado</StatusPill>
  }
}
