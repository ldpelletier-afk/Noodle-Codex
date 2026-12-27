import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Folder, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { DragHandle, type HandleActions } from './DragHandle'
import { FolderNameInput } from './FolderNameInput'
import { itemKey, type ResolvedEntry } from '@/lib/readingLayout'
import { cn } from '@/lib/utils'
import type { ReadingItem } from '@/lib/types'

export function ReadingFolderGroup({
  folder,
  handle,
  dragging,
  dropInto,
  onToggle,
  onRename,
  onDelete,
  className,
  children,
}: {
  folder: Extract<ResolvedEntry, { kind: 'folder' }>
  handle: HandleActions
  /** This folder is the one being dragged. */
  dragging: boolean
  /** A book being dragged would land in here. */
  dropInto: boolean
  onToggle: () => void
  onRename: (name: string) => void
  onDelete: () => void
  className?: string
  children: ReactNode
}) {
  const [renaming, setRenaming] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const item: ReadingItem = { kind: 'folder', id: folder.id }
  const open = !folder.collapsed

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  return (
    <section
      data-item={itemKey(item)}
      data-first-doc={folder.docs[0]?.id}
      aria-label={folder.name}
      className={cn(
        'relative rounded-xl border border-border bg-muted/40 transition-[opacity,box-shadow]',
        menuOpen && 'z-20',
        dragging && 'opacity-40',
        dropInto && 'ring-2 ring-primary/60',
        className
      )}
    >
      <div data-folder-header className="flex items-center gap-1.5 px-2 py-2">
        <DragHandle item={item} label={folder.name} actions={handle} className="h-8" />

        {renaming ? (
          <FolderNameInput
            initial={folder.name}
            onSave={name => {
              setRenaming(false)
              onRename(name)
            }}
            onCancel={() => setRenaming(false)}
          />
        ) : (
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            title={open ? 'Hide what’s in this folder' : 'Show what’s in this folder'}
            className="flex-1 min-w-0 h-8 px-1.5 flex items-center gap-2 text-left rounded-md hover:bg-muted transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn('w-4 h-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
            />
            <Folder className="w-4 h-4 shrink-0 text-primary" />
            <span className="text-sm font-medium truncate">{folder.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{folder.docs.length}</span>
          </button>
        )}

        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen(o => !o)}
            aria-label={`Options for ${folder.name}`}
            aria-expanded={menuOpen}
            title="Folder options"
            className="w-8 h-8 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
          {menuOpen && (
            <div className="absolute right-0 top-full mt-1 w-36 p-1 rounded-lg border border-border bg-popover shadow-lg text-sm">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  setRenaming(true)
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-muted transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  onDelete()
                }}
                title="Its books go back to the main list"
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-destructive hover:bg-muted transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete folder
              </button>
            </div>
          )}
        </div>
      </div>

      {open && (
        <div data-folder-body className="flex flex-col gap-3 px-3 pb-3">
          {folder.docs.length > 0 ? (
            children
          ) : (
            <p className="py-4 rounded-lg border border-dashed border-border text-center text-xs text-muted-foreground">
              Drag books here by their ⠿ handle.
            </p>
          )}
        </div>
      )}
    </section>
  )
}
