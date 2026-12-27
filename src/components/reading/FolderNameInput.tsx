import { useRef, useState } from 'react'

/** Inline name field: Enter or clicking away saves, Esc or a blank name cancels. */
export function FolderNameInput({
  initial = '',
  onSave,
  onCancel,
}: {
  initial?: string
  onSave: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initial)
  // Enter and Esc unmount the field, which can fire blur on the way out.
  const done = useRef(false)

  function finish(save: boolean) {
    if (done.current) return
    done.current = true
    const trimmed = name.trim()
    if (save && trimmed && trimmed !== initial) onSave(trimmed)
    else onCancel()
  }

  return (
    <input
      autoFocus
      value={name}
      maxLength={120}
      placeholder="Folder name"
      aria-label="Folder name"
      onFocus={e => e.target.select()}
      onChange={e => setName(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={e => {
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
      className="flex-1 min-w-0 px-2 py-1 rounded-md border border-border bg-background text-sm focus:outline-none focus:ring-1 focus:ring-ring"
    />
  )
}
