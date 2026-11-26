/** Case- and accent-insensitive text, so "reunion" matches "Reunión". */
export function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

export interface Searchable {
  label: string
  hint?: string
}

/**
 * Keep the items whose label or hint contains every word of the query.
 * An empty query keeps everything, in the order given.
 */
export function filterSearchItems<T extends Searchable>(items: T[], query: string): T[] {
  const words = normalizeSearchText(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return items
  return items.filter((item) => {
    const haystack = normalizeSearchText(`${item.label} ${item.hint ?? ''}`)
    return words.every((word) => haystack.includes(word))
  })
}
