import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DocumentKind, DocumentPayload, MeetingSummary } from '../../../shared/protocol'
import { documentKinds, groupByMonth, matchesMeeting, type MeetingGroup } from '../lib/meetings'
import { copyText } from '../lib/clipboard'
import type { EngineSnapshot } from '../state/useEngine'

export interface MeetingsController {
  meetings: MeetingSummary[]
  outputRoot: string | null
  filter: string
  setFilter: (value: string) => void
  groups: MeetingGroup[]
  /** Meetings matching the filter, in list order. */
  filtered: MeetingSummary[]
  selected: MeetingSummary | null
  selectedDir: string | null
  select: (dir: string | null) => void
  activeKind: DocumentKind | null
  setActiveKind: (kind: DocumentKind) => void
  document: DocumentPayload | null
  /** Every document read so far, keyed by `dir:kind`. */
  documents: Record<string, DocumentPayload>
  loadingDocument: boolean
  /** True while the engine transcribes or optimizes, across the whole app. */
  busy: boolean
  busyLabel: string | null
  refresh: () => void
  rename: (dir: string, title: string) => Promise<void>
  transcribe: (dir: string) => Promise<void>
  optimize: (dir: string) => Promise<void>
  openFolder: (meeting: MeetingSummary) => Promise<void>
  copyDocument: () => Promise<boolean>
  /** True for a couple of seconds after a successful copy. */
  copied: boolean
}

function documentKey(dir: string, kind: DocumentKind): string {
  return `${dir}:${kind}`
}

/**
 * The meeting library: the list the engine publishes, the document cache and the
 * actions that change a folder on disk.
 *
 * Documents are cached per `dir:kind` because switching tabs should not ask the
 * engine again, and dropped per folder after a transcribe or an optimize, because
 * those commands rewrite exactly the files the cache holds.
 */
export function useMeetings(engine: EngineSnapshot): MeetingsController {
  const { send, status, state, meetings: payload, document, transcribeComplete, optimizeComplete } = engine
  const [filter, setFilter] = useState('')
  const [selectedDir, setSelectedDir] = useState<string | null>(null)
  const [activeKind, setActiveKindState] = useState<DocumentKind | null>(null)
  const [documents, setDocuments] = useState<Record<string, DocumentPayload>>({})
  const [pending, setPending] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const ready = status.kind === 'ready'
  const requested = useRef(false)

  useEffect(() => {
    if (!ready) {
      requested.current = false
      return
    }
    if (requested.current) return
    requested.current = true
    void send('meetings.list')
  }, [ready, send])

  const meetings = payload?.meetings ?? []
  const outputRoot = payload?.outputRoot ?? null

  // Keep the previous selection when it still exists; otherwise take the newest.
  const selected = useMemo(() => {
    if (selectedDir) {
      const found = meetings.find((meeting) => meeting.dir === selectedDir)
      if (found) return found
    }
    return null
  }, [meetings, selectedDir])

  const kinds = selected ? documentKinds(selected) : []

  // A tab that no longer exists (or a new meeting) falls back to the first one.
  useEffect(() => {
    if (kinds.length === 0) return
    if (activeKind && kinds.includes(activeKind)) return
    setActiveKindState(kinds[0]!)
  }, [selected?.dir, kinds.join(','), activeKind])

  const currentKey = selected && activeKind ? documentKey(selected.dir, activeKind) : null
  const cached = currentKey ? documents[currentKey] ?? null : null

  useEffect(() => {
    if (!selected || !activeKind || !currentKey) return
    if (documents[currentKey]) return
    setPending(currentKey)
    void send('meetings.read', { dir: selected.dir, kind: activeKind })
    // The cache is read, not depended on: the `document` event fills it.
  }, [selected?.dir, activeKind, currentKey, send])

  // The engine answers one document at a time; keep the last few around.
  useEffect(() => {
    if (!document) return
    setDocuments((current) => ({ ...current, [documentKey(document.dir, document.kind)]: document }))
    setPending((current) => (current === documentKey(document.dir, document.kind) ? null : current))
  }, [document])

  // Transcribing and optimizing rewrite documents and flags: refresh both.
  const lastTranscribed = useRef<string | null>(null)
  useEffect(() => {
    if (!transcribeComplete || lastTranscribed.current === transcribeComplete.outputDir) return
    lastTranscribed.current = transcribeComplete.outputDir
    setDocuments((current) => dropDirectory(current, transcribeComplete.outputDir))
    void send('meetings.list')
  }, [transcribeComplete, send])

  const lastOptimized = useRef<string | null>(null)
  useEffect(() => {
    if (!optimizeComplete || lastOptimized.current === optimizeComplete.outputDir) return
    lastOptimized.current = optimizeComplete.outputDir
    void send('meetings.list')
  }, [optimizeComplete, send])

  // A capture that just finished is a meeting that just appeared.
  const lastComplete = useRef<string | null>(null)
  useEffect(() => {
    const completed = engine.complete
    if (!completed || lastComplete.current === completed.outputDir) return
    lastComplete.current = completed.outputDir
    void send('meetings.list')
  }, [engine.complete, send])

  const setActiveKind = useCallback((kind: DocumentKind) => setActiveKindState(kind), [])

  const filtered = useMemo(
    () => (filter.trim() ? meetings.filter((meeting) => matchesMeeting(meeting, filter)) : meetings),
    [meetings, filter],
  )
  const groups = useMemo(() => groupByMonth(filtered), [filtered])

  const busy = state?.state === 'processing' || state?.state === 'recording' || state?.state === 'stopping'
  const busyLabel =
    state?.state === 'recording'
      ? 'Hay una captura en curso'
      : state?.state === 'processing'
        ? state.title
        : null

  const refresh = useCallback(() => {
    void send('meetings.list')
  }, [send])

  const rename = useCallback(
    async (dir: string, title: string) => {
      const trimmed = title.trim()
      if (!trimmed) return
      setDocuments((current) => dropDirectory(current, dir))
      await send('meetings.rename', { dir, title: trimmed })
    },
    [send],
  )

  const transcribe = useCallback(
    async (dir: string) => {
      await send('meetings.transcribe', { dir })
    },
    [send],
  )

  const optimize = useCallback(
    async (dir: string) => {
      await send('meetings.optimize', { dir })
    },
    [send],
  )

  const openFolder = useCallback(async (meeting: MeetingSummary) => {
    await window.meik.app.openPath(meeting.path)
  }, [])

  const copyDocument = useCallback(async () => {
    if (!cached) return false
    const ok = await copyText(cached.text)
    if (ok) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
    return ok
  }, [cached])

  return {
    meetings,
    outputRoot,
    filter,
    setFilter,
    groups,
    filtered,
    selected,
    selectedDir: selected?.dir ?? null,
    select: setSelectedDir,
    activeKind,
    setActiveKind,
    document: cached,
    documents,
    loadingDocument: Boolean(pending),
    busy,
    busyLabel,
    refresh,
    rename,
    transcribe,
    optimize,
    openFolder,
    copyDocument,
    copied,
  }
}

/** Forget the cached documents of one folder, whose files just changed. */
function dropDirectory(
  documents: Record<string, DocumentPayload>,
  directory: string,
): Record<string, DocumentPayload> {
  // The engine reports absolute paths for the completed command, while the cache
  // is keyed by folder name.
  const name = directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory
  const next: Record<string, DocumentPayload> = {}
  for (const [key, value] of Object.entries(documents)) {
    if (!key.startsWith(`${name}:`)) next[key] = value
  }
  return next
}
