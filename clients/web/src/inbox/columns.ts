/*
 * The Columns layout of the Threads view: thread views side by side, THREAD_COLUMNS_SHOWN of them across the width, the rest reached by scrolling right.
 * Pure rules, so they are tested without a browser; the component (ThreadColumns.tsx) only measures and draws.
 */

/** How many thread views fit across the width at once. */
export const THREAD_COLUMNS_SHOWN = 3;
/** The narrowest a column is drawn: on a narrower strip fewer than three show, never a squeezed thread. */
export const THREAD_COLUMN_MIN = 320;

/** The width of one column for a strip `stripWidth` wide. */
export const columnWidth = (stripWidth: number): number => Math.max(THREAD_COLUMN_MIN, Math.floor(stripWidth / THREAD_COLUMNS_SHOWN));

/**
 * The columns that are at least partly inside the window of `viewWidth` pixels that starts `scrollLeft` pixels in, as the first and last index (inclusive); `null`
 * when there are none. A column nobody has scrolled to is not loaded, so opening the layout reads three threads, not fifty.
 */
export function visibleColumns(a: { scrollLeft: number; viewWidth: number; colWidth: number; total: number }): { from: number; to: number } | null {
  if (a.total <= 0 || a.viewWidth <= 0) return null;
  const w = Math.max(1, a.colWidth);
  const left = Math.max(0, a.scrollLeft);
  const from = Math.min(a.total - 1, Math.floor(left / w));
  const to = Math.min(a.total - 1, Math.max(from, Math.ceil((left + a.viewWidth) / w) - 1));
  return { from, to };
}

/** Whether the person has come within a column of the end of what is loaded (the last but one is in view), so the next page of threads is read before they get there. */
export function nearEnd(a: { scrollLeft: number; viewWidth: number; colWidth: number; total: number }): boolean {
  const w = Math.max(1, a.colWidth);
  return a.scrollLeft + a.viewWidth >= (a.total - 2) * w;
}
