// TEMPORARY — Phase 0 compatibility spike for the built-in reader
// (docs/plans/built-in-reader.md). Runs automatically inside the real app
// window when started with CODEX_SPIKE_OUT set, then writes a JSON report and
// quits. Deleted in Phase 1.
import { useEffect, useState } from 'react'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import modernWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import legacyWorker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'

interface Config {
  out: string
  bigPdf: string | null
  outsidePdf: string | null
  epub: string | null
  platform: string
}
interface Result {
  name: string
  ok: boolean
  ms?: number
  detail?: unknown
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const g = globalThis as any
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
// A window that isn't visible gets no animation frames; fall back to a timer
// so the test can finish and report that, instead of hanging.
let rafFallbacks = 0
const raf = () =>
  new Promise<number>(r => {
    let done = false
    requestAnimationFrame(t => {
      if (!done) {
        done = true
        r(t)
      }
    })
    setTimeout(() => {
      if (!done) {
        done = true
        rafFallbacks++
        r(performance.now())
      }
    }, 250)
  })
const dirname = (p: string) => p.replace(/[\\/][^\\/]*$/, '')

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`timed out: ${what}`)), ms))])
}

async function step(results: Result[], name: string, fn: () => Promise<unknown>, timeout = 45_000) {
  const t0 = performance.now()
  try {
    const detail = await withTimeout(fn(), timeout, name)
    results.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail })
  } catch (e) {
    results.push({ name, ok: false, ms: Math.round(performance.now() - t0), detail: String((e as Error)?.stack ?? e).slice(0, 600) })
  }
  // Leave a trail on disk after every step.
  await invoke('spike_progress', {
    json: JSON.stringify({ at: new Date().toISOString(), rafFallbacks, results }),
  }).catch(() => {})
}

function featureReport() {
  const has = (v: unknown) => typeof v === 'function'
  return {
    userAgent: navigator.userAgent,
    features: {
      'Promise.withResolvers': has(g.Promise.withResolvers),
      'Array.fromAsync': has(g.Array.fromAsync),
      structuredClone: has(g.structuredClone),
      'Object.hasOwn': has(g.Object.hasOwn),
      'Array.prototype.at': has((Array.prototype as any).at),
      'Map.groupBy': has(g.Map.groupBy),
      'URL.canParse': has(g.URL.canParse),
      'Uint8Array.fromBase64': has(g.Uint8Array.fromBase64),
      'Uint8Array.prototype.toHex': has(g.Uint8Array.prototype.toHex),
      'Iterator helpers': has(g.Iterator?.prototype?.map),
      'Intl.Segmenter': typeof g.Intl?.Segmenter === 'function',
      OffscreenCanvas: typeof g.OffscreenCanvas === 'function',
      DecompressionStream: typeof g.DecompressionStream === 'function',
      'ReadableStream async iteration': Symbol.asyncIterator in g.ReadableStream.prototype,
      'CSS :has()': CSS.supports('selector(:has(a))'),
      'CSS @container': CSS.supports('container-type: inline-size'),
      'module workers': typeof g.Worker === 'function',
    },
  }
}

// ── pdf.js ────────────────────────────────────────────────────────────────

async function renderPage(doc: any, n: number) {
  const page = await doc.getPage(n)
  const viewport = page.getViewport({ scale: 1.5 })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  await page.render({ canvasContext: canvas.getContext('2d')!, canvas, viewport }).promise
  // Count non-white pixels, to prove something was actually drawn.
  const px = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
  let ink = 0
  for (let i = 0; i < px.length; i += 4) if (px[i] < 200) ink++
  return { size: `${canvas.width}x${canvas.height}`, inkPixels: ink }
}

async function pdfDocumentTest(lib: any, worker: string, url: string) {
  lib.GlobalWorkerOptions.workerSrc = worker
  const t0 = performance.now()
  const task = lib.getDocument({ url })
  const doc = await task.promise
  const open = Math.round(performance.now() - t0)
  const t1 = performance.now()
  const first = await renderPage(doc, 1)
  const firstMs = Math.round(performance.now() - t1)
  const mid = Math.max(1, Math.floor(doc.numPages * 0.75))
  const t2 = performance.now()
  const random = await renderPage(doc, mid)
  const randomMs = Math.round(performance.now() - t2)
  const outline = await doc.getOutline()
  const labels = await doc.getPageLabels()
  const out = {
    pages: doc.numPages,
    openMs: open,
    firstPageMs: firstMs,
    firstPage: first,
    randomPage: mid,
    randomPageMs: randomMs,
    randomPageRender: random,
    outlineTopLevel: outline?.length ?? 0,
    hasPageLabels: !!labels,
  }
  await task.destroy()
  return out
}

async function pdfViewerTest(url: string, memory: () => Promise<number>) {
  const lib = await import('pdfjs-dist')
  lib.GlobalWorkerOptions.workerSrc = modernWorker
  g.pdfjsLib = lib // pdf_viewer.mjs reads this at load time
  const { PDFViewer, EventBus, PDFLinkService } = await import('pdfjs-dist/web/pdf_viewer.mjs')

  const container = document.createElement('div')
  container.style.cssText = 'position:absolute;left:0;top:0;width:900px;height:650px;overflow:auto;background:#555;z-index:-1'
  const viewerEl = document.createElement('div')
  viewerEl.className = 'pdfViewer'
  container.append(viewerEl)
  document.body.append(container)

  const memBefore = await memory()
  const eventBus = new EventBus()
  const linkService = new PDFLinkService({ eventBus })
  const viewer = new PDFViewer({ container, viewer: viewerEl, eventBus, linkService } as any)
  linkService.setViewer(viewer)

  const task = lib.getDocument({ url })
  const doc = await task.promise
  const inited = new Promise(r => eventBus.on('pagesinit', r))
  viewer.setDocument(doc)
  linkService.setDocument(doc, null)
  await inited
  viewer.currentScaleValue = 'page-width'

  const rendered = new Set<number>()
  eventBus.on('pagerendered', (e: any) => rendered.add(e.pageNumber))

  // Jump far into the document and time until that page has drawn.
  const target = Math.max(2, Math.floor(doc.numPages * 0.8))
  const t0 = performance.now()
  const drawn = new Promise<void>(res => {
    const h = (e: any) => {
      if (e.pageNumber === target) {
        eventBus.off('pagerendered', h)
        res()
      }
    }
    eventBus.on('pagerendered', h)
  })
  viewer.currentPageNumber = target
  await drawn
  const jumpMs = Math.round(performance.now() - t0)

  // Scroll continuously for 3 s and watch frame pacing.
  const deltas: number[] = []
  let last = await raf()
  const end = performance.now() + 3000
  while (performance.now() < end) {
    container.scrollTop += 350
    const now = await raf()
    deltas.push(now - last)
    last = now
  }
  deltas.sort((a, b) => a - b)
  const pct = (q: number) => Math.round(deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * q))])

  await sleep(500)
  const memAfter = await memory()
  const out = {
    pages: doc.numPages,
    jumpToPage: target,
    jumpMs,
    pagesRenderedDuringTest: rendered.size,
    frames: deltas.length,
    frameMsMedian: pct(0.5),
    frameMsP95: pct(0.95),
    frameMsMax: pct(1),
    memoryBeforeMB: memBefore,
    memoryAfterMB: memAfter,
    memoryGrowthMB: Math.round((memAfter - memBefore) * 10) / 10,
  }
  viewer.setDocument(null as any)
  await task.destroy()
  container.remove()
  return out
}

// ── asset protocol ────────────────────────────────────────────────────────

async function probeFetch(url: string, range?: string) {
  try {
    const r = await fetch(url, range ? { headers: { Range: range } } : undefined)
    const body = await r.arrayBuffer()
    return {
      status: r.status,
      contentRange: r.headers.get('content-range'),
      acceptRanges: r.headers.get('accept-ranges'),
      bytes: body.byteLength,
    }
  } catch (e) {
    return { error: String(e) }
  }
}

// ── foliate-js (EPUB) ─────────────────────────────────────────────────────

async function epubTest(url: string) {
  await import('foliate-js/view.js')
  const view: any = document.createElement('foliate-view')
  view.style.cssText = 'position:absolute;left:0;top:0;width:800px;height:600px;z-index:-1;background:#fff'
  document.body.append(view)

  const blob = await (await fetch(url)).blob()
  const file = new File([blob], 'spike.epub', { type: 'application/epub+zip' })

  // The renderer can fire several relocate events while it lays out, so wait
  // until the view's location satisfies a condition and then holds still.
  const settle = async (v: any, ok: (loc: any) => boolean, what: string) => {
    const deadline = performance.now() + 10_000
    let stableSince = 0
    let lastCfi = ''
    while (performance.now() < deadline) {
      const loc = v.lastLocation
      if (loc && ok(loc)) {
        if (loc.cfi === lastCfi) {
          if (performance.now() - stableSince > 600) return loc
        } else {
          lastCfi = loc.cfi
          stableSince = performance.now()
        }
      }
      await sleep(100)
    }
    throw new Error(`never settled: ${what} (last fraction ${v.lastLocation?.fraction})`)
  }

  await view.open(file)
  await view.init({ showTextStart: true })
  const start = await settle(view, () => true, 'start')

  const meta = view.book.metadata
  const title = typeof meta?.title === 'string' ? meta.title : JSON.stringify(meta?.title)

  await view.goToFraction(0.5)
  const half = await settle(view, l => l.fraction > 0.3, 'jump to 50%')

  // Reopen at the saved position code, like Codex would after a restart.
  const savedCfi = half.cfi as string
  view.close?.()
  view.remove()

  const view2: any = document.createElement('foliate-view')
  view2.style.cssText = view.style.cssText
  document.body.append(view2)
  await view2.open(file)
  await view2.init({ lastLocation: savedCfi })
  const back = await settle(view2, () => true, 'restore')

  // Search inside the book.
  let hits = 0
  try {
    for await (const r of view2.search({ query: 'chapter', matchCase: false, matchWholeWords: false, matchDiacritics: false })) {
      if (r === 'done') break
      if (r.subitems || r.cfi) hits += r.subitems ? r.subitems.length : 1
    }
  } catch (e) {
    hits = -1
  }

  const out = {
    title,
    sections: view2.book.sections?.length,
    tocItems: view2.book.toc?.length,
    renderer: view2.renderer?.tagName?.toLowerCase(),
    startFraction: Math.round(start.fraction * 1000) / 1000,
    halfFraction: Math.round(half.fraction * 1000) / 1000,
    savedCfi,
    restoredFraction: Math.round(back.fraction * 1000) / 1000,
    jumpedPastStart: half.fraction > start.fraction + 0.3,
    restoredWithinOnePercent: Math.abs(back.fraction - half.fraction) < 0.01,
    searchHits: hits,
  }
  view2.remove()
  return out
}

// ── page ──────────────────────────────────────────────────────────────────

export function SpikePage() {
  const [log, setLog] = useState<string>('starting…')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const cfg = await invoke<Config | null>('spike_config')
      if (!cfg) {
        setLog('Not a spike run (CODEX_SPIKE_OUT is not set).')
        return
      }
      const results: Result[] = []
      const memory = () => invoke<number>('spike_memory')
      const tick = () => setLog(results.map(r => `${r.ok ? 'ok  ' : 'FAIL'} ${r.name} (${r.ms} ms)`).join('\n'))

      results.push({
        name: 'environment',
        ok: true,
        detail: {
          platform: cfg.platform,
          visibility: document.visibilityState,
          hasFocus: document.hasFocus(),
          window: `${innerWidth}x${innerHeight}`,
          ...featureReport(),
        },
      })
      await invoke('spike_progress', { json: JSON.stringify({ at: new Date().toISOString(), results }) }).catch(() => {})

      const bigUrl = cfg.bigPdf ? convertFileSrc(cfg.bigPdf) : null
      if (bigUrl) {
        await step(results, 'asset protocol: whole file inside $HOME', async () => probeFetch(bigUrl))
        tick()
        await step(results, 'asset protocol: range request inside $HOME', async () => probeFetch(bigUrl, 'bytes=0-99'))
        tick()
        await step(results, 'pdf.js (modern build): open + render', async () =>
          pdfDocumentTest(await import('pdfjs-dist'), modernWorker, bigUrl))
        tick()
        await step(results, 'pdf.js (legacy build): open + render', async () =>
          pdfDocumentTest(await import('pdfjs-dist/legacy/build/pdf.mjs'), legacyWorker, bigUrl))
        tick()
        await step(results, 'pdf.js viewer: jump + scroll on the big PDF', () => pdfViewerTest(bigUrl, memory), 90_000)
        tick()
      }

      if (cfg.outsidePdf) {
        const url = convertFileSrc(cfg.outsidePdf)
        await step(results, 'asset scope: file OUTSIDE $HOME, before allowing', async () => probeFetch(url))
        await step(results, 'asset scope: allow the folder at runtime', async () => {
          await invoke('spike_allow_dir', { path: dirname(cfg.outsidePdf!) })
          return 'allowed'
        })
        await step(results, 'asset scope: file OUTSIDE $HOME, after allowing', async () => probeFetch(url))
        await step(results, 'asset scope: range request OUTSIDE $HOME, after allowing', async () => probeFetch(url, 'bytes=0-99'))
        tick()
      }

      if (cfg.epub) {
        const url = convertFileSrc(cfg.epub)
        await step(results, 'foliate-js: open, paginate, save + restore position, search', () => epubTest(url), 60_000)
        tick()
      }

      if (cancelled) return
      const report = JSON.stringify({ finishedAt: new Date().toISOString(), rafFallbacks, results }, null, 2)
      setLog(report)
      await invoke('spike_report', { json: report })
    })().catch(async e => {
      setLog(`spike crashed: ${e}`)
      await invoke('spike_report', { json: JSON.stringify({ crashed: String(e?.stack ?? e) }) }).catch(() => {})
    })
    return () => {
      cancelled = true
    }
  }, [])

  return <pre style={{ padding: 16, fontSize: 12, whiteSpace: 'pre-wrap' }}>{log}</pre>
}
