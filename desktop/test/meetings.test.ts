import { describe, expect, it } from 'vitest'
import {
  audioUrl,
  documentKinds,
  formatDuration,
  formatMeetingDay,
  formatMeetingTime,
  groupByMonth,
  matchesMeeting,
  monthLabel,
} from '../src/renderer/src/lib/meetings'
import type { MeetingSummary } from '../src/shared/protocol'

function meeting(overrides: Partial<MeetingSummary> = {}): MeetingSummary {
  return {
    dir: '20261126_091017',
    path: 'C:\\outputs\\20261126_091017',
    title: 'Revisión del trimestre',
    date: '2026-11-26T09:10:17',
    durationSeconds: 4177,
    hasTranscript: true,
    hasReport: true,
    hasImproved: false,
    hasAnalysis: true,
    audio: 'meeting_audio.mp3',
    tracks: ['microphone_raw.mp3'],
    ...overrides,
  }
}

describe('formatMeetingDay', () => {
  const now = new Date('2026-11-26T18:00:00')

  it('names the two days worth naming', () => {
    expect(formatMeetingDay('2026-11-26T09:10:17', now)).toBe('hoy')
    expect(formatMeetingDay('2026-11-25T23:59:00', now)).toBe('ayer')
  })

  it('falls back to a short date', () => {
    expect(formatMeetingDay('2026-11-20T08:33:48', now)).toBe('20 nov')
    expect(formatMeetingDay('2025-01-05T08:00:00', now)).toBe('5 ene')
  })

  it('survives a date the engine could not derive', () => {
    expect(formatMeetingDay('no-date', now)).toBe('—')
  })
})

describe('formatMeetingTime', () => {
  it('pads to two digits', () => {
    expect(formatMeetingTime('2026-11-26T09:10:17')).toBe('09:10')
    expect(formatMeetingTime('2026-11-26T00:05:00')).toBe('00:05')
  })
})

describe('formatDuration', () => {
  it('picks the unit that reads best', () => {
    expect(formatDuration(45)).toBe('45 s')
    expect(formatDuration(720)).toBe('12 min')
    expect(formatDuration(4177)).toBe('1 h 09 min')
    expect(formatDuration(3600)).toBe('1 h 00 min')
  })

  it('shows a dash when the audio could not be measured', () => {
    expect(formatDuration(null)).toBe('—')
    expect(formatDuration(0)).toBe('—')
    expect(formatDuration(Number.NaN)).toBe('—')
  })
})

describe('groupByMonth', () => {
  it('keeps the order and starts a new group when the month changes', () => {
    const meetings = [
      meeting({ dir: 'a', date: '2026-11-26T09:10:00' }),
      meeting({ dir: 'b', date: '2026-11-20T08:33:00' }),
      meeting({ dir: 'c', date: '2026-10-31T20:00:00' }),
    ]

    const groups = groupByMonth(meetings)

    expect(groups.map((group) => group.label)).toEqual(['Noviembre 2026', 'Octubre 2026'])
    expect(groups[0]?.meetings.map((item) => item.dir)).toEqual(['a', 'b'])
    expect(groups[1]?.meetings.map((item) => item.dir)).toEqual(['c'])
  })

  it('has nothing to group when there is nothing', () => {
    expect(groupByMonth([])).toEqual([])
    expect(monthLabel('no-date')).toBe('Sin fecha')
  })
})

describe('documentKinds', () => {
  it('lists only the documents that exist, in reading order', () => {
    expect(documentKinds(meeting())).toEqual(['transcript', 'report', 'analysis'])
    expect(documentKinds(meeting({ hasImproved: true }))).toEqual(['transcript', 'improved', 'report', 'analysis'])
    expect(documentKinds(meeting({ hasTranscript: false, hasReport: false, hasAnalysis: false }))).toEqual([])
  })
})

describe('audioUrl', () => {
  it('encodes both segments so a folder with spaces or accents survives', () => {
    expect(audioUrl('20261126_091017', 'meeting_audio.mp3')).toBe(
      'meik-audio://audio/20261126_091017/meeting_audio.mp3',
    )
    expect(audioUrl('reunión de prueba', 'a b.mp3')).toBe('meik-audio://audio/reuni%C3%B3n%20de%20prueba/a%20b.mp3')
  })
})

describe('matchesMeeting', () => {
  it('matches the title without accents or case', () => {
    expect(matchesMeeting(meeting(), 'REVISION')).toBe(true)
    expect(matchesMeeting(meeting({ title: 'Reunión de socios' }), 'reunion')).toBe(true)
  })

  it('matches the date the row shows and the folder name', () => {
    expect(matchesMeeting(meeting(), 'hoy')).toBe(true)
    expect(matchesMeeting(meeting(), 'noviembre')).toBe(true)
    expect(matchesMeeting(meeting(), '20261126')).toBe(true)
  })

  it('requires every word and rejects a miss', () => {
    expect(matchesMeeting(meeting(), 'revision trimestre')).toBe(true)
    expect(matchesMeeting(meeting(), 'revision pensiones')).toBe(false)
  })

  it('keeps everything when the filter is empty', () => {
    expect(matchesMeeting(meeting(), '   ')).toBe(true)
  })
})
