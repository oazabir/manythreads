import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';

/*
 * Stay at the newest message while the reader is at the bottom (owner, 2026-12-06: the default for every thread view and chat, everywhere). One rule, used by the thread
 * view (channels/ThreadPanel.tsx) and by the Chat page (screens/chat/ChatColumn.tsx):
 *  - while `stuckRef` is true the list is pinned to its bottom after every render AND whenever anything in it changes size (an image arrives, a code block is drawn,
 *    an answer streams in, a run card opens): a render alone is not enough, because a row can grow without the list being drawn again;
 *  - the reader scrolling away (further than `threshold` px from the bottom) lets go; scrolling back to the bottom takes the pin again;
 *  - the scroll event our own pin causes is not the reader leaving: it carries the position the pin left, and if the rows grew a moment after the pin the list is
 *    pinned again instead of being let go.
 */
export function useStickToBottom(
  scroller: RefObject<HTMLElement | null>,
  stuckRef: MutableRefObject<boolean>,
  opts: { active: boolean; threshold: number; onStuck?: (stuck: boolean) => void },
): { pin: (el: HTMLElement) => void; onScroll: (el: HTMLElement) => void } {
  // Where the last pin left the list: the scroll event that pin causes carries this position.
  const pinnedTop = useRef(-1);
  const pin = useCallback((el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    pinnedTop.current = el.scrollTop;
  }, []);
  const { threshold, onStuck, active } = opts;
  const onScroll = useCallback(
    (el: HTMLElement) => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (stuckRef.current && el.scrollTop === pinnedTop.current && distance > 0) {
        pin(el);
        return;
      }
      pinnedTop.current = -1;
      const next = distance < threshold;
      if (onStuck) onStuck(next);
      else stuckRef.current = next;
    },
    [stuckRef, pin, threshold, onStuck],
  );

  // after every render of the list's owner
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stuckRef.current) pin(el);
  });

  // and whenever the list or one of its rows changes size without a render
  useEffect(() => {
    if (!active) return;
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (stuckRef.current) pin(el);
    });
    ro.observe(el);
    const watchRows = (): void => {
      for (const row of el.children) ro.observe(row);
    };
    watchRows();
    const rows = new MutationObserver(watchRows);
    rows.observe(el, { childList: true });
    return () => {
      ro.disconnect();
      rows.disconnect();
    };
  }, [active, pin, scroller, stuckRef]);

  return { pin, onScroll };
}
