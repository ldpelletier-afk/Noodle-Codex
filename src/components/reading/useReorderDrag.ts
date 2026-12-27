import { useCallback, useEffect, useRef, useState } from 'react'
import { itemKey, parseItemKey, type MoveTarget } from '@/lib/readingLayout'
import type { ReadingItem } from '@/lib/types'

/** Pointer travel before a press on the handle becomes a drag. */
const THRESHOLD = 4
/** Distance from the scroll area's edges at which dragging scrolls it. */
const SCROLL_EDGE = 64

export interface Drop extends MoveTarget {
  /** Where to draw the insertion line, relative to the list. Null when
   * dropping into a folder with no visible books to land between. */
  line: { top: number; left: number; width: number } | null
}

/** Finds where an item dropped at height `y` would go, from the rows as they
 * are on screen: `data-item` marks books and folders, `data-folder-header` and
 * `data-folder-body` a folder's two parts. */
function dropAt(list: HTMLElement, item: ReadingItem, y: number): Drop | null {
  const origin = list.getBoundingClientRect()
  const itemsOf = (el: Element) =>
    [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.item)

  /** The gap at `index` among `rows`, all in the same container. */
  const gap = (rows: HTMLElement[], index: number, folderId: number | null): Drop => {
    const next = rows[index]?.getBoundingClientRect()
    const prev = rows[index - 1]?.getBoundingClientRect()
    const beside = (next ?? prev)!
    const at = next && prev ? (prev.bottom + next.top) / 2 : next ? next.top - 6 : prev!.bottom + 6
    return {
      folderId,
      before: rows[index] ? parseItemKey(rows[index].dataset.item!) : null,
      line: { top: at - origin.top, left: beside.left - origin.left, width: beside.width },
    }
  }

  const top = itemsOf(list)
  if (top.length === 0) return null

  for (const [i, el] of top.entries()) {
    const box = el.getBoundingClientRect()
    if (y > box.bottom) continue
    if (y < box.top) return gap(top, i, null)

    const target = parseItemKey(el.dataset.item!)
    if (target.kind !== 'folder' || item.kind === 'folder') {
      return gap(top, y < (box.top + box.bottom) / 2 ? i : i + 1, null)
    }

    // A book over a folder: its edges mean beside it, the rest means into it.
    const header = el.querySelector('[data-folder-header]')!.getBoundingClientRect()
    const edge = header.height / 4
    if (y < box.top + edge) return gap(top, i, null)
    if (y > box.bottom - edge) return gap(top, i + 1, null)

    const body = el.querySelector('[data-folder-body]')
    const rows = body ? itemsOf(body) : []
    if (rows.length > 0) {
      const at = rows.findIndex(row => {
        const r = row.getBoundingClientRect()
        return y < (r.top + r.bottom) / 2
      })
      return gap(rows, at === -1 ? rows.length : at, target.id)
    }
    // Closed or empty: goes on top of whatever is inside.
    const first = el.dataset.firstDoc
    return { folderId: target.id, before: first ? { kind: 'doc', id: first } : null, line: null }
  }
  return gap(top, top.length, null)
}

/** Drag-to-reorder for the Currently reading list. Built on pointer events:
 * HTML5 drag and drop doesn't work in Tauri's Windows webview while the
 * window accepts file drops. */
export function useReorderDrag(onMove: (item: ReadingItem, target: MoveTarget) => void) {
  const listRef = useRef<HTMLDivElement>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<{ item: ReadingItem; label: string } | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const onMoveRef = useRef(onMove)
  onMoveRef.current = onMove
  const stop = useRef<(() => void) | null>(null)

  useEffect(() => () => stop.current?.(), [])

  const start = useCallback((e: React.PointerEvent<HTMLElement>, item: ReadingItem, label: string) => {
    if (e.button !== 0 || !e.isPrimary) return
    stop.current?.()

    const { pointerId, clientX: startX, clientY: startY } = e
    let x = startX
    let y = startY
    let active = false
    let target: Drop | null = null
    let frame = 0

    // One pass per frame rather than per event: scrolling near an edge has to
    // carry on while the pointer is held still.
    const tick = () => {
      const scroller = document.getElementById('app-main')
      if (scroller) {
        const { top, bottom } = scroller.getBoundingClientRect()
        const past = Math.min(0, y - top - SCROLL_EDGE) + Math.max(0, y - bottom + SCROLL_EDGE)
        if (past) scroller.scrollTop += Math.max(-1, Math.min(1, past / SCROLL_EDGE)) * 14
      }
      if (ghostRef.current) {
        ghostRef.current.style.transform = `translate(${x + 14}px, ${y - 18}px)`
      }
      const next = listRef.current && dropAt(listRef.current, item, y)
      if (JSON.stringify(next) !== JSON.stringify(target)) {
        target = next
        setDrop(next)
      }
      frame = requestAnimationFrame(tick)
    }

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      // The button came up somewhere we couldn't see it.
      if (ev.buttons === 0) return finish()
      x = ev.clientX
      y = ev.clientY
      if (!active && Math.hypot(x - startX, y - startY) >= THRESHOLD) {
        active = true
        document.body.classList.add('reordering')
        setDragging({ item, label })
        frame = requestAnimationFrame(tick)
      }
    }
    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const final = active && listRef.current ? dropAt(listRef.current, item, ev.clientY) : null
      finish()
      if (final) onMoveRef.current(item, { folderId: final.folderId, before: final.before })
    }
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') finish()
    }
    const finish = () => {
      stop.current = null
      cancelAnimationFrame(frame)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('keydown', onKeyDown)
      document.body.classList.remove('reordering')
      setDragging(null)
      setDrop(null)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('keydown', onKeyDown)
    stop.current = finish
  }, [])

  return {
    listRef,
    ghostRef,
    start,
    dragging,
    drop,
    isDragging: (item: ReadingItem) => !!dragging && itemKey(dragging.item) === itemKey(item),
  }
}
