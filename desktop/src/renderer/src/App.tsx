import { useState, type ReactElement } from 'react'
import { StatusPill, ToastHost } from './components/Feedback'
import { EmptyState } from './components/Surfaces'
import { IconBook, IconMeetings, IconMicrophone, IconSettings, IconWave } from './components/Icons'
import { Shell, useWorkspaceShortcuts, type NavItem } from './components/Navigation'
import { SearchDialog, type SearchItem } from './components/SearchDialog'
import { useEngine } from './state/useEngine'
import { Capture } from './screens/Capture'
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

  const toggleSidebar = () => setCollapsed((current) => !current)
  useWorkspaceShortcuts({ onToggleSidebar: toggleSidebar, onSearch: () => setSearching(true) })

  const section = SECTIONS.find((item) => item.id === active) ?? SECTIONS[0]!
  const navItems: NavItem[] = SECTIONS.map((item) => ({ id: item.id, label: item.label, icon: item.icon }))
  const searchItems: SearchItem[] = [
    ...SECTIONS.map((item) => ({ id: item.id, label: item.label, hint: 'Sección', icon: item.icon })),
    { id: 'components', label: 'Componentes', hint: 'Página de estilo' },
  ]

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
        onSelect={(id) => {
          if (id === 'components') openComponents()
          else setActive(id)
        }}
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
