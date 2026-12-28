import type { Person } from '../../shared/types'

const letters = new Intl.Collator('tr', { numeric: true })
const byName = (a: Person, b: Person) => letters.compare(a.username, b.username)
/** Sırası henüz bilinmeyenler iki yönde de sonda kalır. */
const byFollow = (direction: 1 | -1) => (a: Person, b: Person) =>
  a.rank === null || b.rank === null ? Number(a.rank === null) - Number(b.rank === null) || byName(a, b) : (a.rank - b.rank) * direction

/** Instagram takip tarihini değil, yalnızca takip sırasını veriyor. */
export const SORTS = {
  az: { label: 'A → Z', compare: byName },
  za: { label: 'Z → A', compare: (a: Person, b: Person) => byName(b, a) },
  newest: { label: 'En yeni takip', compare: byFollow(1) },
  oldest: { label: 'En eski takip', compare: byFollow(-1) }
}
export type Sort = keyof typeof SORTS

const KEY = 'kisi-siralamasi'
export const savedSort = (): Sort => {
  const saved = localStorage.getItem(KEY)
  return saved && saved in SORTS ? (saved as Sort) : 'az'
}
export const saveSort = (sort: Sort) => localStorage.setItem(KEY, sort)
