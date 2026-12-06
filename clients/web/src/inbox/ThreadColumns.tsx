import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { ThreadInboxItem } from '@manythreads/shared';
import { ThreadBody } from '../channels/ThreadPanel';
import { THREAD_COLUMNS_SHOWN, THREAD_COLUMN_MIN, nearEnd, visibleColumns } from './columns';

/** One column: the whole thread view (header, messages, composer) of one thread. Drawn only once the person has scrolled to it, and then kept. */
const Column = memo(function Column({ rootId, index, total }: { rootId: string; index: number; total: number }) {
  return (
    <section className="thcol" data-testid="thread-column" data-root-id={rootId} aria-label={`Thread ${index + 1} of ${total}`}>
      <ThreadBody rootId={rootId} variant="main" />
    </section>
  );
});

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
}: {
  items: readonly ThreadInboxItem[];
  hasMore: boolean;
  busy: boolean;
  failed: boolean;
  onMore: () => void;
  label: string;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // the threads whose column has been scrolled to: loaded once, kept (a thread being typed in is not thrown away by scrolling back). Empty at first: the first measure draws what is in view, so a list that is still
  // being put in order never loads (and so never marks as read) a thread that ends up off screen.
  const [drawn, setDrawn] = useState<ReadonlySet<string>>(() => new Set());
  const total = items.length;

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
          <Column key={it.rootMessageId} rootId={it.rootMessageId} index={i} total={total} />
        ) : (
          <div key={it.rootMessageId} className="thcol thcol-pending" data-testid="thread-column-pending" aria-hidden="true">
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
