import type { DocumentKind, MeetingSummary } from '../../../shared/protocol'

/**
 * Formatting and grouping for the meeting library. Everything here is pure and
 * takes `now` as a parameter so the tests do not depend on the clock or the
 * machine's locale date.
 */

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
]

const SHORT_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

export const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  transcript: 'Transcripción',
  improved: 'Mejorada',
  report: 'Informe',
  analysis: 'Análisis',
}

/** The daemon sends a naive ISO local timestamp; keep it in local time. */
export function parseMeetingDate(iso: string): Date | null {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** "hoy", "ayer" or "26 nov", the way a mail client labels a row. */
export function formatMeetingDay(iso: string, now: Date = new Date()): string {
  const date = parseMeetingDate(iso)
  if (!date) return '—'
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (days === 0) return 'hoy'
  if (days === 1) return 'ayer'
  return `${date.getDate()} ${SHORT_MONTHS[date.getMonth()]}`
}

export function formatMeetingTime(iso: string): string {
  const date = parseMeetingDate(iso)
  if (!date) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** Compact duration for a list row: "45 s", "12 min", "1 h 04 min". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '—'
  const total = Math.round(seconds)
  if (total < 60) return `${total} s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return `${hours} h ${String(minutes % 60).padStart(2, '0')} min`
}

export function monthLabel(iso: string): string {
  const date = parseMeetingDate(iso)
  if (!date) return 'Sin fecha'
  const month = MONTHS[date.getMonth()] ?? ''
  return `${month.charAt(0).toUpperCase()}${month.slice(1)} ${date.getFullYear()}`
}

export interface MeetingGroup {
  label: string
  meetings: MeetingSummary[]
}

/** Newest first, split into month headings; the input is already sorted. */
export function groupByMonth(meetings: MeetingSummary[]): MeetingGroup[] {
  const groups: MeetingGroup[] = []
  for (const meeting of meetings) {
    const label = monthLabel(meeting.date)
    const last = groups.at(-1)
    if (last && last.label === label) last.meetings.push(meeting)
    else groups.push({ label, meetings: [meeting] })
  }
  return groups
}

/** The tabs a meeting can show, in the order they are worth reading. */
export function documentKinds(meeting: MeetingSummary): DocumentKind[] {
  const kinds: DocumentKind[] = []
  if (meeting.hasTranscript) kinds.push('transcript')
  if (meeting.hasImproved) kinds.push('improved')
  if (meeting.hasReport) kinds.push('report')
  if (meeting.hasAnalysis) kinds.push('analysis')
  return kinds
}

/**
 * Where the `<audio>` element points. The main process serves this scheme with
 * range support, so seeking works and the renderer never sees a real path.
 */
export function audioUrl(dir: string, file: string): string {
  return `meik-audio://audio/${encodeURIComponent(dir)}/${encodeURIComponent(file)}`
}

/** Filter for the list and the palette: title, formatted date or folder name. */
export function matchesMeeting(meeting: MeetingSummary, query: string): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const haystack = [
    meeting.title,
    meeting.dir,
    formatMeetingDay(meeting.date),
    formatMeetingTime(meeting.date),
    monthLabel(meeting.date),
  ]
    .join(' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  return words.every((word) => haystack.includes(word.normalize('NFD').replace(/[\u0300-\u036f]/g, '')))
}
