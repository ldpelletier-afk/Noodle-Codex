import { GripVertical } from 'lucide-react'
import { itemKey } from '@/lib/readingLayout'
import { cn } from '@/lib/utils'
import type { ReadingItem } from '@/lib/types'

export interface HandleActions {
  onDragStart: (e: React.PointerEvent<HTMLElement>, item: ReadingItem, label: string) => void
  onStep: (item: ReadingItem, label: string, direction: 'up' | 'down') => void
}

/** The ⠿ grip: drag it, or focus it and press ↑ / ↓. */
export function DragHandle({
  item,
  label,
  actions,
  className,
}: {
  item: ReadingItem
  label: string
  actions: HandleActions
  className?: string
}) {
  return (
    <button
      type="button"
      data-handle={itemKey(item)}
      aria-label={`Move ${label}. Press the up or down arrow key.`}
      title="Drag to rearrange, or click and press ↑ ↓"
      onPointerDown={e => {
        // WebKit doesn't focus a button on click, and the arrow keys need it.
        // Without scrolling, which would shift the list under the pointer.
        e.currentTarget.focus({ preventScroll: true })
        actions.onDragStart(e, item, label)
      }}
      onKeyDown={e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
        e.preventDefault()
        actions.onStep(item, label, e.key === 'ArrowUp' ? 'up' : 'down')
      }}
      className={cn(
        'shrink-0 w-6 flex items-center justify-center rounded-md text-muted-foreground/60 hover:text-foreground hover:bg-muted transition-colors cursor-grab touch-none select-none focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        className
      )}
    >
      <GripVertical className="w-4 h-4" />
    </button>
  )
}
