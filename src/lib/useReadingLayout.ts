import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createReadingFolder,
  deleteReadingFolder,
  getReadingLayout,
  moveReadingItem,
  renameReadingFolder,
  setReadingFolderCollapsed,
} from '@/lib/api'
import { moveItem, type MoveTarget } from '@/lib/readingLayout'
import { useToast } from '@/contexts/ToastContext'
import type { Document, ReadingEntry, ReadingItem } from '@/lib/types'

/** The Currently reading page's arrangement, and the ways to change it. Moves
 * and show/hide apply immediately and are saved in the background. */
export function useReadingLayout(reading: Document[]) {
  const { toast } = useToast()
  const [layout, setLayout] = useState<ReadingEntry[] | null>(null)
  // The same value, readable by a second quick change before React re-renders.
  const latest = useRef<ReadingEntry[]>([])
  // Only the most recent request may set the layout, so that an earlier one's
  // reply can't briefly undo a change made since.
  const request = useRef(0)

  const show = useCallback((next: ReadingEntry[]) => {
    latest.current = next
    setLayout(next)
  }, [])

  async function save(change: Promise<ReadingEntry[]>, failure: string) {
    const mine = ++request.current
    try {
      const saved = await change
      if (mine === request.current) show(saved)
    } catch (e) {
      toast.error(`${failure}: ${e}`)
      // Put back whatever is really stored.
      const stored = await getReadingLayout().catch(() => null)
      if (stored && mine === request.current) show(stored)
    }
  }

  // Load at first, and again whenever a document starts or stops being read.
  const readingIds = useMemo(() => reading.map(d => d.id).sort().join('\n'), [reading])
  useEffect(() => {
    const mine = ++request.current
    getReadingLayout()
      .then(l => mine === request.current && show(l))
      .catch(e => {
        toast.error(`Couldn't load your folders: ${e}`)
        // Still show the books, just without their arrangement.
        setLayout(l => l ?? [])
      })
  }, [readingIds, show])

  return {
    layout,
    /** The layout as of the last change, even one not rendered yet. */
    current: () => latest.current,
    move(item: ReadingItem, target: MoveTarget) {
      const next = moveItem(latest.current, item, target)
      if (next === latest.current) return
      show(next)
      save(moveReadingItem(item, target.folderId, target.before), "Couldn't move it")
    },
    setCollapsed(id: number, collapsed: boolean) {
      show(latest.current.map(e => (e.kind === 'folder' && e.id === id ? { ...e, collapsed } : e)))
      save(setReadingFolderCollapsed(id, collapsed), "Couldn't save that")
    },
    createFolder: (name: string) => save(createReadingFolder(name), "Couldn't create the folder"),
    renameFolder: (id: number, name: string) =>
      save(renameReadingFolder(id, name), "Couldn't rename the folder"),
    deleteFolder: (id: number) => save(deleteReadingFolder(id), "Couldn't delete the folder"),
  }
}
