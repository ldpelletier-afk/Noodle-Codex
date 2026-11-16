# Plan: built-in reader (PDF and EPUB)

Status: Phase 0 (compatibility spike) in progress.

## Goal

Open PDFs and EPUBs inside Codex, with the reading position saved on every
page turn. It should work the same on macOS and Windows, with nothing extra to
install. The existing options — Skim (macOS), SumatraPDF (Windows) and the
system default app — stay available in Settings → Opening PDFs.

Why: automatic page tracking currently depends on an external reader that
reports its page (Skim) or saves it somewhere Codex can read (SumatraPDF).
Edge, Preview, Apple Books and Acrobat offer neither. A reader Codex controls
works for every user and also covers EPUB, which neither Skim nor SumatraPDF
integration can.

## Approach

| Job | Library | Notes |
|---|---|---|
| PDFs | pdf.js (`pdfjs-dist`, 6.5.x, Apache-2.0) | Virtual scrolling, search, thumbnails, outline, page labels |
| EPUBs | foliate-js (1.0.x, MIT) | Reflowable layout, standard position codes (CFIs). epub.js (0.3.x, BSD-2) is the fallback |

Both run in the web view Tauri already provides (WKWebView on macOS, WebView2
on Windows), so no new native dependencies are needed for reading.

### How it fits the existing app

- **Progress.** The existing page-based logic (`progress_state`) is reused. For
  EPUBs the position is stored on a 0–1000 scale in `current_page` /
  `page_count`, so "unread / reading / finished" and every progress bar keep
  working; the UI shows a percentage instead of page numbers for EPUBs. A new
  `position` column holds the exact EPUB location (CFI) so reopening lands on
  the same line. Finished when the end is reached.
- **Database.** Two new columns via the existing `ALTER TABLE` migration list:
  `format TEXT NOT NULL DEFAULT 'pdf'` and `position TEXT`.
- **Library.** The scanner accepts `.epub`. Metadata (title, creators,
  language, date, publisher, identifiers, subjects) comes from the package
  file inside the EPUB; the cover image is extracted and scaled to a
  thumbnail. Editing metadata for EPUBs stays in Codex's catalog only; writing
  into the EPUB is out of scope.
- **Windows file locks.** The built-in reader doesn't hold the file open, so
  the "file is open in another app" rename problem doesn't apply to books read
  inside Codex.
- **Keys.** On a book's detail page ← still goes back to the library. Inside
  the reader ←/→ turn pages and Esc goes back.
- **Loading files.** Documents load through Tauri's asset protocol (streaming,
  range requests). Its scope is currently `$HOME/**`; files on external drives
  need each tracked folder added to the scope at runtime.

## Phases

| Phase | Deliverable | Verification |
|---|---|---|
| 0. Spike | Answers to the compatibility questions below | Real runs in the Tauri web view on macOS and on a Windows runner |
| 1. PDF reader | Reader route: continuous scroll, zoom, thumbnails, outline, search, page labels, saved and restored position, "open in another app" kept | Mock-backend browser tests plus real-app runs |
| 2. EPUB | Scanning, metadata, covers, EPUB reader (font size, themes, contents, search), saved position | Rust tests on generated EPUBs, plus real-app runs |
| 3. Highlights and notes | PDF highlights saved into the file as standard annotations; EPUB highlights stored in Codex; macOS import of existing Skim notes | Rust tests for the safe file write, plus real-app runs |
| 4. Optional | Reading time per book; other formats foliate-js supports (MOBI, AZW3, CBZ) | |

### Phase 0 questions (the gate for everything else)

1. Does pdf.js 6.x run in the macOS and Windows web views — including on the
   oldest macOS Codex supports?
2. Does foliate-js load and render an EPUB in the same web views?
3. Does a very large PDF (the 1,189-page Hlobil collection) open quickly and
   stay responsive, and how much memory does it use?
4. Do files outside `$HOME` (external drives) load once their folder is added
   to the asset scope at runtime, and do they fail before that?

## Risks

- **Compatibility.** pdf.js 6.x is recent; an older macOS web view may lack
  features it needs. Phase 0 answers this first.
- **Copy-protected EPUBs** (Adobe, Kindle) can't be read. Detect them
  (`META-INF/encryption.xml` with non-font algorithms) and say so.
- **Security.** Rendering untrusted files raises the stakes: disable PDF
  scripting, sandbox EPUB pages (no scripts, no remote content), and replace
  the app's currently empty content security policy with a real one.
- **Test coverage.** Browser tests with a mocked backend can't catch problems
  specific to WKWebView or WebView2, so every phase also needs real-app runs on
  both platforms.
- **Installer size.** Expect growth from ~9 MB to roughly 15–20 MB (an
  estimate, to be measured in Phase 1).
- **Printed vs. PDF page numbers.** Compilations like the Hlobil PDF have
  printed page numbers that differ from the PDF's page index; use pdf.js page
  labels in the UI.

## Open decisions

1. Should the built-in reader become the default for everyone, including
   existing installs, or only for new installs? (Making it the default would
   replace Skim for the maintainer until switched back in Settings.)
2. Are highlights and notes (Phase 3) committed now, or decided after Phases
   1–2?
