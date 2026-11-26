import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, IconButton } from '../components/Button'
import { StatusPill } from '../components/Feedback'
import { TextInput } from '../components/Form'
import { IconAlert, IconBook, IconClose, IconPlus, IconRefresh } from '../components/Icons'
import { Card, DescriptionRow, EmptyState } from '../components/Surfaces'
import type { GlossaryEntry } from '../../../shared/protocol'
import type { EngineSnapshot } from '../state/useEngine'

interface Row {
  id: number
  term: string
  /** Comma-separated, the way `core/config.py` stores the variants. */
  variants: string
}

function rowsFrom(entries: GlossaryEntry[], nextId: () => number): Row[] {
  return entries.map((entry) => ({ id: nextId(), term: entry.term, variants: entry.variants.join(', ') }))
}

function entriesFrom(rows: Row[]): GlossaryEntry[] {
  return rows
    .map((row) => ({
      term: row.term.trim(),
      variants: row.variants
        .split(',')
        .map((variant) => variant.trim())
        .filter(Boolean),
    }))
    .filter((entry) => entry.term.length > 0)
}

/** The words that bias the transcription, and the list the prompt is built from. */
export function Glossary({ engine }: { engine: EngineSnapshot }) {
  const [rows, setRows] = useState<Row[]>([])
  const [loaded, setLoaded] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nextId = useRef(1)
  const requested = useRef(false)

  const newId = () => {
    const id = nextId.current
    nextId.current += 1
    return id
  }

  useEffect(() => {
    if (engine.status.kind !== 'ready' || requested.current) return
    requested.current = true
    void engine.send('glossary.list')
  }, [engine])

  // The engine's answer is the baseline: anything different is unsaved work.
  useEffect(() => {
    if (!engine.glossary) return
    const fresh = rowsFrom(engine.glossary.entries, newId)
    setRows(fresh)
    setLoaded(JSON.stringify(entriesFrom(fresh)))
    setSaving(false)
  }, [engine.glossary])

  useEffect(() => {
    if (engine.lastFailure) {
      setSaving(false)
      setError(engine.lastFailure.message)
    }
  }, [engine.lastFailure])

  const current = useMemo(() => entriesFrom(rows), [rows])
  const dirty = JSON.stringify(current) !== loaded
  const duplicates = useMemo(() => {
    const seen = new Set<string>()
    const repeated = new Set<string>()
    for (const entry of current) {
      const key = entry.term.toLowerCase()
      if (seen.has(key)) repeated.add(entry.term)
      seen.add(key)
    }
    return [...repeated]
  }, [current])

  const update = (id: number, patch: Partial<Row>) => {
    setError(null)
    setRows((list) => list.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const save = async () => {
    setSaving(true)
    setError(null)
    const ok = await engine.send('glossary.save', { entries: current })
    if (!ok) setSaving(false)
  }

  return (
    <div className="mx-auto w-full max-w-[820px] space-y-4 px-6 py-6">
      <Card
        title="Glosario"
        subtitle="Los términos que la transcripción debe reconocer"
        actions={
          <>
            <Button size="sm" onClick={() => void engine.send('glossary.list')} disabled={saving}>
              <IconRefresh size={13} /> Recargar
            </Button>
            <Button size="sm" variant="primary" onClick={() => void save()} disabled={!dirty || saving}>
              {saving ? 'Guardando…' : 'Guardar'}
            </Button>
          </>
        }
      >
        {engine.glossary ? (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <StatusPill tone={dirty ? 'warn' : 'ok'}>
                {dirty ? 'Cambios sin guardar' : 'Guardado'}
              </StatusPill>
              <span className="text-[11.5px] text-muted">
                {current.length} {current.length === 1 ? 'término alimenta' : 'términos alimentan'} el prompt de
                Whisper
              </span>
            </div>

            {rows.length === 0 ? (
              <EmptyState
                icon={<IconBook />}
                title="El glosario está vacío"
                description="Añade los nombres propios, siglas y productos que la transcripción debe escribir bien."
              />
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_1.4fr_26px] gap-2 text-[10.5px] font-semibold uppercase tracking-wide text-muted">
                  <span>Término</span>
                  <span>Variantes (separadas por comas)</span>
                  <span />
                </div>
                {rows.map((row) => (
                  <div key={row.id} className="grid grid-cols-[1fr_1.4fr_26px] items-center gap-2">
                    <TextInput
                      label="Término"
                      hideLabel
                      value={row.term}
                      onChange={(value) => update(row.id, { term: value })}
                      placeholder="Dynasub"
                      disabled={saving}
                    />
                    <TextInput
                      label="Variantes"
                      hideLabel
                      value={row.variants}
                      onChange={(value) => update(row.id, { variants: value })}
                      placeholder="dina sub, dinasur"
                      disabled={saving}
                    />
                    <IconButton
                      label={`Eliminar ${row.term || 'término'}`}
                      onClick={() => {
                        setError(null)
                        setRows((list) => list.filter((item) => item.id !== row.id))
                      }}
                      disabled={saving}
                    >
                      <IconClose size={14} />
                    </IconButton>
                  </div>
                ))}
              </div>
            )}

            <div className="mt-3">
              <Button size="sm" onClick={() => setRows((list) => [...list, { id: newId(), term: '', variants: '' }])} disabled={saving}>
                <IconPlus size={13} /> Añadir término
              </Button>
            </div>

            {duplicates.length > 0 && (
              <p className="mt-3 flex items-center gap-1.5 text-[12px] text-warn">
                <IconAlert size={14} /> Repetido: {duplicates.join(', ')}.
              </p>
            )}
            {error && (
              <p className="mt-3 flex items-center gap-1.5 text-[12px] text-danger">
                <IconAlert size={14} /> {error}
              </p>
            )}

            <div className="mt-4 border-t border-line pt-3">
              <DescriptionRow label="Archivo" mono>
                {engine.glossary.path}
              </DescriptionRow>
            </div>
          </>
        ) : (
          <p className="py-6 text-center text-[12px] text-muted">Leyendo el glosario…</p>
        )}
      </Card>
    </div>
  )
}
