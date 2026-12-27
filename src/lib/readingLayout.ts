import type { Document, ReadingEntry, ReadingItem } from './types'

/** Where something is being moved: just before `before` (null = the end) in a
 * folder, or in the main list when `folderId` is null. */
export interface MoveTarget {
  folderId: number | null
  before: ReadingItem | null
}

/** A layout entry with its documents filled in, ready to render. */
export type ResolvedEntry =
  | { kind: 'doc'; doc: Document }
  | { kind: 'folder'; id: number; name: string; collapsed: boolean; docs: Document[] }

export function itemKey(item: ReadingItem): string {
  return `${item.kind}:${item.id}`
}

export function parseItemKey(key: string): ReadingItem {
  const at = key.indexOf(':')
  const id = key.slice(at + 1)
  return key.slice(0, at) === 'folder' ? { kind: 'folder', id: Number(id) } : { kind: 'doc', id }
}

function sameItem(a: ReadingItem, b: ReadingItem | null): boolean {
  return b !== null && a.kind === b.kind && a.id === b.id
}

const asDoc = (id: string): ReadingItem => ({ kind: 'doc', id })

/** Fills in the documents. The layout reloads a moment after a document starts
 * or stops being read; until then, newcomers show on top (where they're headed)
 * and anything no longer being read is left out. */
export function resolveLayout(layout: ReadingEntry[], reading: Document[]): ResolvedEntry[] {
  const unplaced = new Map(reading.map(d => [d.id, d]))
  const take = (id: string): Document[] => {
    const doc = unplaced.get(id)
    unplaced.delete(id)
    return doc ? [doc] : []
  }
  const placed = layout.flatMap((e): ResolvedEntry[] =>
    e.kind === 'doc'
      ? take(e.id).map(doc => ({ kind: 'doc', doc }))
      : [{ kind: 'folder', id: e.id, name: e.name, collapsed: e.collapsed, docs: e.docIds.flatMap(take) }]
  )
  return [...[...unplaced.values()].map((doc): ResolvedEntry => ({ kind: 'doc', doc })), ...placed]
}

function insertBefore<T>(list: T[], value: T, isBefore: (t: T) => boolean): T[] {
  const at = list.findIndex(isBefore)
  return at === -1 ? [...list, value] : [...list.slice(0, at), value, ...list.slice(at)]
}

/** The layout after a move. Mirrors `reading_layout::move_item` on the Rust
 * side, so a drop shows immediately rather than after the round trip. */
export function moveItem(
  layout: ReadingEntry[],
  item: ReadingItem,
  { folderId, before }: MoveTarget
): ReadingEntry[] {
  if (sameItem(item, before)) return layout
  const moving: ReadingEntry | undefined =
    item.kind === 'doc' ? item : layout.find(e => sameItem(item, e))
  if (!moving) return layout

  const rest = layout
    .filter(e => !sameItem(item, e))
    .map(e => (e.kind === 'folder' ? { ...e, docIds: e.docIds.filter(id => !sameItem(item, asDoc(id))) } : e))

  if (folderId === null) return insertBefore(rest, moving, e => sameItem(e, before))
  if (item.kind === 'folder') return layout
  return rest.map(e =>
    e.kind === 'folder' && e.id === folderId
      ? { ...e, docIds: insertBefore(e.docIds, item.id, id => sameItem(asDoc(id), before)) }
      : e
  )
}

/** Where one press of ↑ or ↓ takes an item, or null at the end of the road.
 * Books step into and out of open folders, and past closed ones. */
export function stepTarget(
  layout: ReadingEntry[],
  item: ReadingItem,
  direction: 'up' | 'down'
): MoveTarget | null {
  const up = direction === 'up'
  const topAt = layout.findIndex(e => sameItem(item, e))

  if (topAt === -1) {
    // Inside a folder: swap with a neighbour, or step out at either edge.
    const folderAt = layout.findIndex(e => e.kind === 'folder' && e.docIds.some(id => id === item.id))
    const folder = layout[folderAt]
    if (folder?.kind !== 'folder') return null
    const at = folder.docIds.findIndex(id => id === item.id)
    if (up) {
      return at > 0
        ? { folderId: folder.id, before: asDoc(folder.docIds[at - 1]) }
        : { folderId: null, before: folder }
    }
    if (at === folder.docIds.length - 1) return { folderId: null, before: layout[folderAt + 1] ?? null }
    const afterNext = folder.docIds[at + 2]
    return { folderId: folder.id, before: afterNext === undefined ? null : asDoc(afterNext) }
  }

  const neighbour = layout[up ? topAt - 1 : topAt + 1]
  if (!neighbour) return null
  if (item.kind === 'doc' && neighbour.kind === 'folder' && !neighbour.collapsed) {
    const first = neighbour.docIds[0]
    return { folderId: neighbour.id, before: up || first === undefined ? null : asDoc(first) }
  }
  return { folderId: null, before: up ? neighbour : (layout[topAt + 2] ?? null) }
}
