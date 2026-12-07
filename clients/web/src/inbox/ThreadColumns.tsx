import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { ThreadInboxItem } from '@manythreads/shared';
import { ThreadBody } from '../channels/ThreadPanel';
import { ColumnGripIcon, ColumnLeftIcon, ColumnRightIcon } from '../shell/icons';
import { useDragOrder } from './reorder';
import { THREAD_COLUMNS_SHOWN, THREAD_COLUMN_MIN, nearEnd, visibleColumns } from './columns';

const NO_MOVE = (): void => undefined;

/** One column: the whole thread view (header, messages, composer) of one thread. Drawn only once the person has scrolled to it, and then kept. */
const Column = memo(function Column({ rootId, index, total, onStep }: { rootId: string; index: number; total: number; onStep?: ((rootId: string, step: -1 | 1) => void) | undefined }) {
  return (
    <section className="thcol" data-testid="thread-column" data-root-id={rootId} aria-label={`Thread ${index + 1} of ${total}`}>
      {onStep ? <Grip rootId={rootId} first={index === 0} last={index === total - 1} onStep={onStep} /> : null}
      <ThreadBody rootId={rootId} variant="main" />
    </section>
  );
});

/** The bar over a column in the person's own order: drag it to put the column somewhere else, or press an arrow to move it one place. */
function Grip({ rootId, first, last, onStep }: { rootId: string; first: boolean; last: boolean; onStep: (rootId: string, step: -1 | 1) => void }) {
  return (
    <div className="thcol-grip" data-testid="thread-column-grip">
      <button type="button" className="thcol-step" aria-label="Move this thread left" title="Move left" disabled={first} onClick={() => onStep(rootId, -1)}><ColumnLeftIcon /></button>
      <span className="thcol-drag" draggable="true" title="Drag to move this thread" aria-hidden="true"><ColumnGripIcon /></span>
      <button type="button" className="thcol-step" aria-label="Move this thread right" title="Move right" disabled={last} onClick={() => onStep(rootId, 1)}><ColumnRightIcon /></button>
    </div>
  );
}

/**
 * The Columns layout (owner, 2026-12-06): the threads of the list as thread views side by side, three across, and the rest to the right. A thread is loaded when the
 * person scrolls to it, and when they come near the last one loaded the next page of the list is read (`onMore`), so a long list is never fetched at once.
 */
export function ThreadColumns({
  items,
  hasMore,
  busy,
  failed,
  onMore,
  label,
  reorder,
}: {
  items: readonly ThreadInboxItem[];
  hasMore: boolean;
  busy: boolean;
  failed: boolean;
  onMore: () => void;
  label: string;
  /** The Bookmarked list in the person's own order (owner, 2026-12-07): the grip of a column drags it, and its arrows move it a place. */
  reorder?: { onMove: (id: string, target: string, after: boolean) => void; onStep: (rootId: string, step: -1 | 1) => void };
}) {
  const strip = useRef<HTMLDivElement>(null);
  // the threads whose column has been scrolled to: loaded once, kept (a thread being typed in is not thrown away by scrolling back). Empty at first: the first measure draws what is in view, so a list that is still
  // being put in order never loads (and so never marks as read) a thread that ends up off screen.
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(() => new Set());
  const total = items.length;
  useDragOrder(strip, { enabled: reorder !== undefined, axis: 'x', onMove: reorder?.onMove ?? NO_MOVE });

  const measure = useCallback((): void => {
    const el = strip.current;
    if (!el) return;
    const first = el.querySelector<HTMLElement>('.thcol');
    const colWidth = first?.getBoundingClientRect().width || Math.max(THREAD_COLUMN_MIN, el.clientWidth / THREAD_COLUMNS_SHOWN);
    const a = { scrollLeft: el.scrollLeft, viewWidth: el.clientWidth, colWidth, total };
    const seen = visibleColumns(a);
    if (seen) {
      const ids = items.slice(seen.from, seen.to + 1).map((i) => i.rootMessageId);
      setDrawn((d) => (ids.every((id) => d.has(id)) ? d : new Set([...d, ...ids])));
    }
    if (hasMore && !busy && !failed && nearEnd(a)) onMore();
  }, [items, total, hasMore, busy, failed, onMore]);

  // after every change of the list and while scrolling: the strip may be short (few threads) or the page just arrived
  useEffect(() => {
    measure();
  }, [measure]);
  const frame = useRef(0);
  const onScroll = (): void => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(measure);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useEffect(() => {
    const el = strip.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div className="thcols" ref={strip} onScroll={onScroll} data-testid="thread-columns" role="region" aria-label={label} tabIndex={0}>
      {items.map((it, i) =>
        drawn.has(it.rootMessageId) ? (
          <Column key={it.rootMessageId} rootId={it.rootMessageId} index={i} total={total} onStep={reorder?.onStep} />
        ) : (
          <div key={it.rootMessageId} className="thcol thcol-pending" data-testid="thread-column-pending" data-root-id={it.rootMessageId} aria-hidden="true">
            <p className="thcol-pending-title" data-vt-mask>{it.title}</p>
          </div>
        ),
      )}
      {hasMore ? (
        <div className="thcol thcol-pending" data-testid="thread-column-more">
          <button type="button" className="btn s" disabled={busy} onClick={onMore}>{busy ? 'Loading…' : failed ? 'Could not load, try again' : 'Show more threads'}</button>
        </div>
      ) : null}
    </div>
  );
}
