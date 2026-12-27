import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { BookOpen, FolderPlus } from 'lucide-react'
import { AppShell } from '@/components/AppShell'
import type { HandleActions } from '@/components/reading/DragHandle'
import { FolderNameInput } from '@/components/reading/FolderNameInput'
import { ReadingFolderGroup } from '@/components/reading/ReadingFolderGroup'
import { ReadingRow } from '@/components/reading/ReadingRow'
import { useReorderDrag } from '@/components/reading/useReorderDrag'
import { useLibrary } from '@/contexts/LibraryContext'
import { itemKey, resolveLayout, stepTarget } from '@/lib/readingLayout'
import { useReadingLayout } from '@/lib/useReadingLayout'
import type { Document } from '@/lib/types'

export function CurrentlyReadingPage() {
  const { documents, loading: libraryLoading } = useLibrary()
  const reading = useMemo(() => documents.filter(d => d.status === 'in_progress'), [documents])
  const { layout, current, move, setCollapsed, createFolder, renameFolder, deleteFolder } =
    useReadingLayout(reading)
  const entries = useMemo(() => resolveLayout(layout ?? [], reading), [layout, reading])
  const loading = libraryLoading || layout === null

  const [naming, setNaming] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const drag = useReorderDrag(move)

  // Rows fade in when the page opens, but not each time one is moved.
  const [entering, setEntering] = useState(true)
  useEffect(() => {
    if (loading) return
    const timer = setTimeout(() => setEntering(false), 800)
    return () => clearTimeout(timer)
  }, [loading])

  // Moving a row in the DOM drops its focus; give it back so that ↑ / ↓ can be
  // pressed repeatedly.
  const refocus = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!refocus.current) return
    const handle = document.querySelector<HTMLElement>(`[data-handle="${CSS.escape(refocus.current)}"]`)
    refocus.current = null
    handle?.focus()
    handle?.scrollIntoView({ block: 'nearest' })
  }, [entries])

  const handle: HandleActions = {
    onDragStart: drag.start,
    onStep(item, label, direction) {
      const target = stepTarget(current(), item, direction)
      if (!target) return
      refocus.current = itemKey(item)
      move(item, target)
      const folder = current().find(e => e.kind === 'folder' && e.id === target.folderId)
      setAnnouncement(
        `Moved ${label} ${direction}${folder?.kind === 'folder' ? `, in folder ${folder.name}` : ''}.`
      )
    },
  }

  let shown = 0
  const entrance = () => {
    const delay = `${Math.min(shown++, 20) * 25}ms`
    return entering ? { className: 'animate-card-appear', style: { animationDelay: delay } } : {}
  }
  const row = (doc: Document) => (
    <ReadingRow
      key={doc.id}
      doc={doc}
      handle={handle}
      dragging={drag.isDragging({ kind: 'doc', id: doc.id })}
      {...entrance()}
    />
  )

  return (
    <AppShell>
      <div className="max-w-4xl mx-auto px-5 md:px-8 py-6">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl">Currently reading</h1>
            <p className="text-sm text-muted-foreground mt-0.5">
              {loading
                ? 'Loading…'
                : reading.length === 0
                  ? 'Nothing in progress right now.'
                  : `${reading.length} document${reading.length === 1 ? '' : 's'} in progress.`}
            </p>
          </div>
          {!loading && (entries.length > 0 || naming) && (
            <button
              type="button"
              onClick={() => setNaming(true)}
              className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border text-xs font-medium hover:bg-muted transition-colors"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              New folder
            </button>
          )}
        </div>

        {naming && (
          <div className="flex items-center gap-2 mb-3 px-3.5 py-2 rounded-xl border border-border bg-muted/40">
            <FolderPlus className="w-4 h-4 shrink-0 text-primary" />
            <FolderNameInput
              onSave={name => {
                setNaming(false)
                createFolder(name)
              }}
              onCancel={() => setNaming(false)}
            />
          </div>
        )}

        {loading ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-28 rounded-xl bg-muted animate-pulse" />
            ))}
          </div>
        ) : entries.length === 0 ? (
          <EmptyState />
        ) : (
          <div ref={drag.listRef} className="relative flex flex-col gap-3">
            {entries.map(e =>
              e.kind === 'doc' ? (
                row(e.doc)
              ) : (
                <ReadingFolderGroup
                  key={`folder:${e.id}`}
                  folder={e}
                  handle={handle}
                  dragging={drag.isDragging({ kind: 'folder', id: e.id })}
                  dropInto={drag.drop?.folderId === e.id}
                  onToggle={() => setCollapsed(e.id, !e.collapsed)}
                  onRename={name => renameFolder(e.id, name)}
                  onDelete={() => deleteFolder(e.id)}
                  className={entrance().className}
                >
                  {e.docs.map(row)}
                </ReadingFolderGroup>
              )
            )}
            {drag.drop?.line && (
              <div
                className="absolute z-10 h-0.5 -mt-px rounded-full bg-primary pointer-events-none"
                style={drag.drop.line}
              />
            )}
          </div>
        )}
      </div>

      {drag.dragging && (
        <div
          ref={drag.ghostRef}
          className="fixed top-0 left-0 z-50 max-w-xs px-3 py-2 rounded-lg border border-border bg-popover shadow-lg text-sm font-medium truncate pointer-events-none"
          // Off screen until the first frame puts it by the pointer.
          style={{ transform: 'translate(-100vw, 0)' }}
        >
          {drag.dragging.label}
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
    </AppShell>
  )
}

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center text-center py-24">
      <div className="w-14 h-14 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mb-4">
        <BookOpen className="w-7 h-7" />
      </div>
      <h2 className="font-display text-lg mb-1.5">Nothing in progress</h2>
      <p className="text-sm text-muted-foreground max-w-sm mb-5">
        Open a PDF from your library, or set one to "Reading" on its page, and it will show up
        here with your place in it.
      </p>
      <Link
        to="/"
        className="px-4 py-2 rounded-xl bg-primary text-primary-foreground text-sm font-medium hover:opacity-90 transition-opacity"
      >
        Browse library
      </Link>
    </div>
  )
}
