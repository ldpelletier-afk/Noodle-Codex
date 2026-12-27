# Folders and manual order in Currently reading

**Goal:** group in-progress books into folders on the Currently reading page,
show or hide each folder's contents, and arrange books and folders by hand.

## Design (approved 2026-12-27)

- **Folders** are named on creation, and renamed or deleted from a ⋯ menu.
  Deleting one puts its books back in the main list where the folder was.
  Empty folders stay until deleted. A new folder goes at the top.
- **Show/hide** by clicking the folder's name; remembered between launches.
- **Rearrange** by dragging a ⠿ handle, or with ↑/↓ while the handle is
  focused. Books move into, out of, and within folders.
- **New books** go at the top of the main list. Opening a book already being
  read never moves it. This replaces "most recently read first".
- **Finished (or unread) books** lose their place; starting one again puts it
  back at the top.
- **First launch** seeds the order from the old most-recently-read sort.
- **Non-goals:** nested folders, a book in several folders, touching files on
  disk.

### Approaches considered

| | Trade-off |
|---|---|
| **SQLite tables (chosen)** | Survives renames, which change a document's id; cascades with deletes |
| `localStorage` | Less code, but a rename silently drops the book's place |

Dragging uses pointer events. HTML5 drag and drop doesn't fire inside the
Windows webview while Tauri's own file-drop handling is on.

## Plan

Constraints: no new dependencies; macOS and Windows.

### 1. Storage (`src-tauri/src/db.rs`, `model.rs`, `commands.rs`, `lib.rs`)

- Tables `reading_folders(id, name, collapsed, position)` and
  `reading_placements(doc_id, folder_id, position)`. Top-level books and
  folders share one position sequence.
- `set_reading_state` places a book at the top when it becomes `in_progress`
  and removes its placement otherwise, so every caller is covered.
- `sync_reading_placements` runs when the database opens: seeds the first
  launch, and repairs placements after a spell on an older version.
- Commands, each returning the whole layout: `get_reading_layout`,
  `create_reading_folder`, `rename_reading_folder`,
  `set_reading_folder_collapsed`, `delete_reading_folder`,
  `move_reading_item(item, folderId, before)`.
- Moves are expressed as "before this item" rather than a whole-list save, so
  a book that arrives mid-drag can't be overwritten.

### 2. Page (`src/pages/CurrentlyReadingPage.tsx`, `src/components/reading/`)

- `src/lib/readingLayout.ts`: pure layout functions.
- `src/lib/useReadingLayout.ts`: loads and changes the layout, optimistically.
- `ReadingRow`, `ReadingFolderGroup`, `DragHandle`, `useReorderDrag`.

### Review focus

- A renamed document keeps its folder and position.
- Deleting a folder never loses a book.
- A book that starts or finishes while the page is open.
- Reading several books before first visiting the page after upgrading.
- Dropping something back where it already was.
