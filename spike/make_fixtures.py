#!/usr/bin/env python3
"""TEMPORARY — test files for the Phase 0 reader spike (docs/plans/built-in-reader.md).

    make_fixtures.py OUT_DIR [--big-pages N]

Writes into OUT_DIR:
  big.pdf      N pages (default 1200) of dense text, with an outline and page labels
  small.pdf    3 pages
  spike.epub   a valid EPUB 3 with a cover, nav document and 8 chapters
No third-party packages needed.
"""
import struct
import sys
import zipfile
import zlib
from pathlib import Path

LOREM = ("Chapter text for the reader spike. Reading position should survive a restart, "
         "and the page you stop on should be the page you return to. ") * 6


def pdf_escape(s: str) -> str:
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def make_pdf(path: Path, pages: int, outline: bool = True):
    objs: list[bytes] = []  # object i is objs[i-1]

    def add(b: bytes) -> int:
        objs.append(b)
        return len(objs)

    font = add(b"<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>")
    pages_id = len(objs) + 1 + pages * 2 + 0  # reserved below; fixed after we know ids
    page_ids, content_ids = [], []
    # Reserve ids: contents then page objects, then Pages, Outlines, Catalog.
    # We build in order so we can refer to ids that already exist, and patch Parent later.
    for n in range(1, pages + 1):
        lines = [f"BT /F1 11 Tf 54 740 Td 13 TL (Page {n} of {pages}) Tj T* T*"]
        for i in range(48):
            lines.append(f"({pdf_escape(LOREM[: 95 + (i * 7) % 40])}) Tj T*")
        lines.append("ET")
        body = "\n".join(lines).encode()
        content_ids.append(add(b"<< /Length %d >>\nstream\n" % len(body) + body + b"\nendstream"))
    pages_id = len(objs) + pages + 1
    for n in range(pages):
        page_ids.append(add(
            b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 612 792] /Contents %d 0 R "
            b"/Resources << /Font << /F1 %d 0 R >> >> >>" % (pages_id, content_ids[n], font)))
    kids = b" ".join(b"%d 0 R" % p for p in page_ids)
    assert add(b"<< /Type /Pages /Kids [%s] /Count %d >>" % (kids, pages)) == pages_id

    extra = b""
    if outline:
        step = max(1, pages // 10)
        targets = list(range(0, pages, step))[:10]
        base = len(objs) + 1
        out_root = base + len(targets)
        for i, t in enumerate(targets):
            nxt = b" /Next %d 0 R" % (base + i + 1) if i + 1 < len(targets) else b""
            prv = b" /Prev %d 0 R" % (base + i - 1) if i > 0 else b""
            add(b"<< /Title (Section %d) /Parent %d 0 R /Dest [%d 0 R /XYZ 0 792 0]%s%s >>"
                % (i + 1, out_root, page_ids[t], prv, nxt))
        assert add(b"<< /Type /Outlines /First %d 0 R /Last %d 0 R /Count %d >>"
                   % (base, base + len(targets) - 1, len(targets))) == out_root
        extra = b" /Outlines %d 0 R" % out_root
    # Roman numerals for the first 2 pages, then decimal from 1 — like real compilations.
    labels = b"/PageLabels << /Nums [0 << /S /r >> 2 << /S /D /St 1 >>] >>" if pages > 2 else b""
    catalog = add(b"<< /Type /Catalog /Pages %d 0 R%s %s >>" % (pages_id, extra, labels))

    out = bytearray(b"%PDF-1.7\n")
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        out += b"%010d 00000 n \n" % off
    out += b"trailer\n<< /Size %d /Root %d 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, catalog, xref)
    path.write_bytes(bytes(out))


def png(w: int, h: int, rgb) -> bytes:
    def chunk(t, d):
        c = struct.pack(">I", len(d)) + t + d
        return c + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def make_epub(path: Path, chapters: int = 8):
    ch_files = [f"ch{i}.xhtml" for i in range(1, chapters + 1)]
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml",
                   '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
                   compress_type=zipfile.ZIP_DEFLATED)
        manifest = "".join(f'<item id="c{i}" href="{f}" media-type="application/xhtml+xml"/>' for i, f in enumerate(ch_files, 1))
        spine = "".join(f'<itemref idref="c{i}"/>' for i in range(1, chapters + 1))
        z.writestr("OEBPS/content.opf",
                   '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">'
                   '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:spike-0001</dc:identifier>'
                   '<dc:title>Spike Test Book</dc:title><dc:creator>Test Author</dc:creator><dc:language>en</dc:language>'
                   '<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta><meta name="cover" content="cover-img"/></metadata>'
                   '<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>'
                   '<item id="cover-img" href="cover.png" media-type="image/png" properties="cover-image"/>'
                   f'{manifest}</manifest><spine>{spine}</spine></package>', compress_type=zipfile.ZIP_DEFLATED)
        toc = "".join(f'<li><a href="{f}">Chapter {i}</a></li>' for i, f in enumerate(ch_files, 1))
        z.writestr("OEBPS/nav.xhtml",
                   '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">'
                   f'<head><title>Contents</title></head><body><nav epub:type="toc"><ol>{toc}</ol></nav></body></html>',
                   compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/cover.png", png(200, 300, (60, 90, 160)), compress_type=zipfile.ZIP_STORED)
        for i, f in enumerate(ch_files, 1):
            paras = "".join(f"<p>{LOREM} (chapter {i}, paragraph {p})</p>" for p in range(1, 31))
            z.writestr(f"OEBPS/{f}",
                       '<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml">'
                       f'<head><title>Chapter {i}</title></head><body><h1>Chapter {i}</h1>{paras}</body></html>',
                       compress_type=zipfile.ZIP_DEFLATED)


if __name__ == "__main__":
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    big = int(sys.argv[sys.argv.index("--big-pages") + 1]) if "--big-pages" in sys.argv else 1200
    make_pdf(out / "big.pdf", big)
    make_pdf(out / "small.pdf", 3, outline=False)
    make_epub(out / "spike.epub")
    for f in sorted(out.iterdir()):
        print(f"{f.name}: {f.stat().st_size / 1024:.0f} KB")
