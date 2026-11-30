import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
// The legacy build runs on the WebViews the Capacitor and Tauri shells use (the modern one needs very recent engine features).
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
// The worker is a file of this build (an asset of our origin), never a CDN.
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { ViewerProps } from '../kernel/viewers';
import { ViewerMessage } from './common';
import { baseName } from './mime';
import { AddIcon, SubtractIcon } from '../shell/icons';
import { PdfPage, pageScale, type Size } from './pdf/PdfPage';
import { findMatches, MATCH_LIMIT, pageText, type Match, type PageText } from './pdf/search';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Where the character maps, standard fonts and picture decoders are served (set by the build: vite.pdfjs.ts). */
declare const __PDFJS_ASSETS__: string | undefined;
const ASSETS = typeof __PDFJS_ASSETS__ === 'string' ? __PDFJS_ASSETS__ : null;

const ZOOMS = [50, 75, 100, 125, 150, 200, 300];
/** Pages drawn on each side of the one in view. */
const AROUND = 2;
const NONE: readonly Match[] = [];

/**
 * PDF with pdf.js: the pages in one scrolling column, with text that can be selected and searched. Toolbar:
 * `[< 3/12 >] [- 100% +] [search] [download]`. 100% fits a page to the width of the viewer. The document is read from `url` with the session
 * cookie (same origin); nothing here leaves the page.
 */
export default function PdfViewer({ path, url, data, downloadUrl }: ViewerProps & { data?: Uint8Array | undefined; downloadUrl?: string | undefined }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(new Map());
  const [jumping, setJumping] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; matches: Match[] } | null>(null);
  const [at, setAt] = useState(0);
  const holder = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  /** Where a jump left the scroll position: that scroll event is not the person scrolling. */
  const placed = useRef<number | null>(null);
  const texts = useRef<PageText[]>([]);
  const wantedHit = useRef(false);

  useEffect(() => {
    if (!url && !data) {
      setError('This PDF has no address to load from.');
      return;
    }
    let alive = true;
    texts.current = [];
    const task = getDocument({
      // bytes already here are copied: pdf.js hands its buffer to the worker, and these are read again when the viewer starts over
      ...(data ? { data: data.slice() } : { url: url ?? '', withCredentials: true }),
      ...(ASSETS ? { cMapUrl: `${ASSETS}cmaps/`, cMapPacked: true, standardFontDataUrl: `${ASSETS}standard_fonts/`, wasmUrl: `${ASSETS}wasm/` } : {}),
    });
    task.promise.then(
      async (d) => {
        const first = (await d.getPage(1)).getViewport({ scale: 1 });
        if (!alive) return;
        setSizes(new Map([[1, { width: first.width, height: first.height }]]));
        setDoc(d);
      },
    ).catch((err: unknown) => {
      if (alive) setError(err instanceof Error && err.name === 'PasswordException' ? 'This PDF is protected by a password. Download it to open it.' : 'This PDF could not be opened.');
    });
    return () => {
      alive = false;
      void task.destroy();
    };
  }, [url, data]);

  // measure the holder: 100% means "fit the width"
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [error]);

  const pages = doc?.numPages ?? 0;
  const first = sizes.get(1);

  const scrollTo = useCallback((n: number) => {
    const el = holder.current;
    const sheet = el?.querySelector<HTMLElement>(`[data-page="${String(n)}"]`);
    if (!el || !sheet) return;
    el.scrollTop += sheet.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
    placed.current = el.scrollTop;
  }, []);
  const go = (n: number): void => {
    const to = Math.min(Math.max(1, n), Math.max(1, pages));
    setPage(to);
    scrollTo(to);
  };

  const onScroll = (): void => {
    const el = holder.current;
    if (!el || el.scrollTop === placed.current) return;
    placed.current = null;
    const top = el.getBoundingClientRect().top;
    // the first page of which at least half (or half a screen) is still below the top edge
    for (const sheet of el.querySelectorAll<HTMLElement>('[data-page]')) {
      const box = sheet.getBoundingClientRect();
      if (box.bottom - top > Math.min(box.height, el.clientHeight) / 2) {
        setPage(Number(sheet.dataset['page']));
        return;
      }
    }
  };

  // a new width or zoom keeps the page in view
  const pageRef = useRef(page);
  pageRef.current = page;
  useEffect(() => {
    if (pageRef.current > 1) scrollTo(pageRef.current);
  }, [zoom, width, scrollTo]);

  const onSize = useCallback((n: number, size: Size) => {
    setSizes((old) => {
      const had = old.get(n);
      if (had && had.width === size.width && had.height === size.height) return old;
      return new Map(old).set(n, size);
    });
  }, []);
  const onFailed = useCallback(() => setError('This page could not be drawn.'), []);
  const onActive = useCallback((hit: HTMLElement) => {
    const el = holder.current;
    if (!el || !wantedHit.current) return;
    wantedHit.current = false;
    const box = hit.getBoundingClientRect();
    const frame = el.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) el.scrollTop += box.top - frame.top - el.clientHeight / 3;
    el.scrollLeft += Math.max(0, box.right - frame.right + 16);
  }, []);

  // search: the text of every page is read once, then each query is matched against it
  useEffect(() => {
    const wanted = query.trim();
    if (!doc || !wanted) {
      setFound(null);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        for (let n = texts.current.length + 1; n <= doc.numPages && alive; n++) {
          const content = await (await doc.getPage(n)).getTextContent();
          texts.current[n - 1] = pageText(content.items as Array<{ str?: string; hasEOL?: boolean }>);
        }
        if (!alive) return;
        const matches = findMatches(texts.current, wanted);
        // start from the page being read
        const from = Math.max(0, matches.findIndex((m) => m.page >= pageRef.current));
        setFound({ query: wanted, matches });
        setAt(from);
        setJumping(true);
      })().catch(() => alive && setFound({ query: wanted, matches: [] }));
    }, 250);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [doc, query]);

  const matches = found?.matches ?? NONE;
  useEffect(() => {
    const match = matches[at];
    if (!jumping || !match) return;
    setJumping(false);
    wantedHit.current = true;
    if (match.page !== pageRef.current) {
      setPage(match.page);
      scrollTo(match.page);
    }
  }, [jumping, matches, at, scrollTo]);

  const byPage = useMemo(() => {
    const map = new Map<number, Match[]>();
    for (const m of matches) map.set(m.page, [...(map.get(m.page) ?? []), m]);
    return map;
  }, [matches]);

  const step = (dir: 1 | -1): void => {
    if (matches.length === 0) return;
    setAt((at + dir + matches.length) % matches.length);
    setJumping(true);
  };

  if (error) return <ViewerMessage title={error} tone="alert">{url ? <a href={downloadUrl ?? url} download={baseName(path)}>Download it</a> : null}</ViewerMessage>;
  const zoomBy = (dir: 1 | -1) => {
    const i = ZOOMS.indexOf(zoom);
    setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + dir))] ?? 100);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      search.current?.select();
      return;
    }
    // in a field, or on a page wider than the viewer, the arrow keys move as usual
    const el = holder.current;
    if (e.target instanceof HTMLInputElement || (el && el.scrollWidth > el.clientWidth)) return;
    if (e.key === 'ArrowRight') go(page + 1);
    else if (e.key === 'ArrowLeft') go(page - 1);
  };
  return (
    <div className="vw pdf" data-testid="viewer-pdf" data-pages={pages} onKeyDown={onKeyDown}>
      <div className="pdf-bar" role="toolbar" aria-label="PDF controls">
        <button type="button" className="btn sm" aria-label="Previous page" disabled={page <= 1} onClick={() => go(page - 1)}>&lt;</button>
        <span className="pdf-page" data-testid="pdf-page" aria-live="polite">{doc ? `${page}/${pages}` : '…'}</span>
        <button type="button" className="btn sm" aria-label="Next page" disabled={!doc || page >= pages} onClick={() => go(page + 1)}>&gt;</button>
        {pages > 2 ? (
          <form className="pdf-jump" onSubmit={(e) => { e.preventDefault(); const field = e.currentTarget.elements.namedItem('page') as HTMLInputElement; const n = Number(field.value); if (Number.isInteger(n) && n > 0) go(n); field.value = ''; }}>
            <input name="page" className="pdf-field" inputMode="numeric" aria-label="Go to page" placeholder="Page" autoComplete="off" />
          </form>
        ) : null}
        <span className="pdf-gap" />
        <button type="button" className="btn sm" aria-label="Zoom out" disabled={zoom <= ZOOMS[0]!} onClick={() => zoomBy(-1)}><SubtractIcon size={14} /></button>
        <button type="button" className="pdf-zoom" data-testid="pdf-zoom" title="Fit to width" onClick={() => setZoom(100)}>{zoom}%</button>
        <button type="button" className="btn sm" aria-label="Zoom in" disabled={zoom >= ZOOMS[ZOOMS.length - 1]!} onClick={() => zoomBy(1)}><AddIcon size={14} /></button>
        <span className="pdf-gap" />
        <form className="pdf-search" role="search" onSubmit={(e) => { e.preventDefault(); step(1); }}>
          <input ref={search} type="search" className="pdf-field" aria-label="Search in this PDF" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); step(-1); } }} />
          {found && found.query === query.trim() ? (
            <>
              <span className="pdf-count" data-testid="pdf-count" role="status">{matches.length === 0 ? 'No matches' : `${at + 1} of ${matches.length}${matches.length === MATCH_LIMIT ? '+' : ''}`}</span>
              <button type="button" className="btn sm" aria-label="Previous match" disabled={matches.length === 0} onClick={() => step(-1)}>↑</button>
              <button type="submit" className="btn sm" aria-label="Next match" disabled={matches.length === 0}>↓</button>
            </>
          ) : null}
        </form>
        <span className="pdf-gap" />
        {url ? <a className="btn sm" href={downloadUrl ?? url} download={baseName(path)}>Download</a> : null}
      </div>
      <div className="pdf-holder" ref={holder} aria-busy={!doc} tabIndex={0} aria-label={`Pages of ${baseName(path)}`} onScroll={onScroll}>
        {doc && first && width > 0
          ? Array.from({ length: pages }, (_, i) => {
              const n = i + 1;
              const size = sizes.get(n) ?? first;
              const here = byPage.get(n) ?? NONE;
              const active = here === NONE ? -1 : here.indexOf(matches[at]!);
              return <PdfPage key={n} doc={doc} number={n} size={size} scale={pageScale(size, width - 16, zoom)} near={Math.abs(n - page) <= AROUND} current={n === page} label={baseName(path)} matches={here} active={active} onSize={onSize} onFailed={onFailed} onActive={onActive} />;
            })
          : null}
      </div>
    </div>
  );
}
