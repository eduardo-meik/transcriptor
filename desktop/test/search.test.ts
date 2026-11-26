import { describe, expect, it } from 'vitest'
import { filterSearchItems, normalizeSearchText } from '../src/renderer/src/lib/search'

const ITEMS = [
  { id: 'capture', label: 'Captura' },
  { id: 'meetings', label: 'Reuniones' },
  { id: 'glossary', label: 'Glosario', hint: 'Términos técnicos' },
  { id: 'rename', label: 'Cambiar nombre de la reunión', hint: 'Acción' },
]

describe('normalizeSearchText', () => {
  it('ignores case and accents', () => {
    expect(normalizeSearchText('Reunión')).toBe('reunion')
    expect(normalizeSearchText('  TÉRMINOS  ')).toBe('terminos')
  })
})

describe('filterSearchItems', () => {
  it('keeps everything for an empty query', () => {
    expect(filterSearchItems(ITEMS, '')).toHaveLength(ITEMS.length)
    expect(filterSearchItems(ITEMS, '   ')).toHaveLength(ITEMS.length)
  })

  it('matches without accents and regardless of case', () => {
    const found = filterSearchItems(ITEMS, 'REUNION')
    expect(found.map((item) => item.id)).toEqual(['meetings', 'rename'])
  })

  it('matches the hint as well as the label', () => {
    expect(filterSearchItems(ITEMS, 'terminos').map((item) => item.id)).toEqual(['glossary'])
  })

  it('requires every word of the query', () => {
    expect(filterSearchItems(ITEMS, 'cambiar accion').map((item) => item.id)).toEqual(['rename'])
    expect(filterSearchItems(ITEMS, 'cambiar glosario')).toHaveLength(0)
  })

  it('returns nothing when no item matches', () => {
    expect(filterSearchItems(ITEMS, 'zzz')).toEqual([])
  })
})
