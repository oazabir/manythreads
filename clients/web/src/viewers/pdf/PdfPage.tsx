import { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { hitsInPiece, pageText, type Match } from './search';

export type Size = { width: number; height: number };

/** The widest a page is drawn at 100%, in screen pixels per PDF point: beyond this a page on a wide screen is only bigger, not easier to read. */
const FIT_LIMIT = 1.5;
/** The most pixels of one canvas (a browser refuses a larger one). */
const PIXEL_LIMIT = 16_000_000;

export const pageScale = (size: Size, room: number, zoom: number): number => Math.min((room - 2) / size.width, FIT_LIMIT) * (zoom / 100);

type Props = {
  doc: PDFDocumentProxy;
  number: number;
  /** The page's size at scale 1: the first page's until this one has been read. */
  size: Size;
  scale: number;
  /** Close to what is on screen: only these pages are drawn. */
  near: boolean;
  current: boolean;
  label: string;
  /** The search matches on this page, and which of them is the one jumped to (its place in `matches`, or -1). */
  matches: readonly Match[];
  active: number;
  onSize: (page: number, size: Size) => void;
  onFailed: () => void;
  onActive: (element: HTMLElement) => void;
};

/** One page: the picture on a canvas and, over it, the text to select and search. */
export function PdfPage({ doc, number, size, scale, near, current, label, matches, active, onSize, onFailed, onActive }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<{ divs: HTMLElement[]; pieces: ReturnType<typeof pageText> } | null>(null);

  useEffect(() => {
    const el = canvas.current;
    const over = layer.current;
    if (!near || !el || !over || scale <= 0) return;
    let alive = true;
    let task: RenderTask | null = null;
    let words: TextLayer | null = null;
    void doc
      .getPage(number)
      .then(async (page) => {
        if (!alive) return;
        const base = page.getViewport({ scale: 1 });
        onSize(number, { width: base.width, height: base.height });
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(PIXEL_LIMIT / (viewport.width * viewport.height)));
        const device = page.getViewport({ scale: scale * ratio });
        el.width = Math.floor(device.width);
        el.height = Math.floor(device.height);
        task = page.render({ canvas: el, viewport: device });
        await task.promise;
        if (!alive) return;
        el.dataset['rendered'] = String(number);
        const content = await page.getTextContent();
        if (!alive) return;
        over.replaceChildren();
        words = new TextLayer({ textContentSource: content, container: over, viewport });
        await words.render();
        if (alive) setText({ divs: words.textDivs, pieces: pageText(content.items as Array<{ str?: string; hasEOL?: boolean }>) });
      })
      .catch((err: unknown) => {
        if (alive && !(err instanceof Error && (err.name === 'RenderingCancelledException' || err.name === 'AbortException'))) onFailed();
      });
    return () => {
      alive = false;
      task?.cancel();
      words?.cancel();
      setText(null);
    };
  }, [doc, number, scale, near, onSize, onFailed]);

  // a page far from view gives its pixels back
  useEffect(() => {
    const el = canvas.current;
    if (near || !el) return;
    el.width = 0;
    el.height = 0;
    delete el.dataset['rendered'];
    layer.current?.replaceChildren();
  }, [near]);

  useEffect(() => {
    if (!text) return;
    let on: HTMLElement | null = null;
    text.divs.forEach((div, i) => {
      const piece = text.pieces.pieces[i];
      if (piece === undefined) return;
      const hits = hitsInPiece(text.pieces, i, matches);
      if (hits.length === 0) {
        if (div.firstElementChild) div.textContent = piece;
        return;
      }
      const parts: Array<Node | string> = [];
      let at = 0;
      for (const [from, to, match] of hits) {
        const hit = document.createElement('span');
        hit.className = match === active ? 'pdf-hit on' : 'pdf-hit';
        hit.textContent = piece.slice(from, to);
        if (match === active) on ??= hit;
        parts.push(piece.slice(at, from), hit);
        at = to;
      }
      div.replaceChildren(...parts, piece.slice(at));
    });
    if (on) onActive(on);
  }, [text, matches, active, onActive]);

  const width = Math.floor(size.width * scale);
  const height = Math.floor(size.height * scale);
  return (
    <div className="pdf-sheet" data-page={number} style={{ width, height, ['--total-scale-factor' as string]: scale }}>
      <canvas ref={canvas} className="pdf-canvas" {...(current ? { 'data-testid': 'pdf-canvas' } : {})} role="img" aria-label={`Page ${number} of ${label}`} />
      <div ref={layer} className="pdf-text" />
    </div>
  );
}
