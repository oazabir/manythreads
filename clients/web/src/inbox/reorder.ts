import { useEffect, type RefObject } from 'react';

/*
 * Putting the threads of the Bookmarked list in an order of the person's own (owner, 2026-12-07): by dragging a row (List, Grid) or a column's grip (Columns), and by "Move up" and
 * "Move down" in a row's Actions menu (a phone and the keyboard have no drag). Pure rules here, so they are tested without a browser; `useDragOrder` only listens.
 */

/** `ids` with `id` taken out and put before `target` (or after it when `after`). The same array when nothing moves. */
export function moveBeside(ids: readonly string[], id: string, target: string, after: boolean): readonly string[] {
  if (id === target || !ids.includes(id) || !ids.includes(target)) return ids;
  const rest = ids.filter((x) => x !== id);
  const at = rest.indexOf(target) + (after ? 1 : 0);
  const next = [...rest.slice(0, at), id, ...rest.slice(at)];
  return next.every((x, i) => x === ids[i]) ? ids : next;
}

/** `ids` with `id` one place up (`-1`) or down (`1`); the same array at an end. */
export function moveStep(ids: readonly string[], id: string, step: -1 | 1): readonly string[] {
  const i = ids.indexOf(id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  const next = [...ids];
  next[i] = ids[j]!;
  next[j] = id;
  return next;
}

/** The rows in the order of `order` (the ids the person arranged); a row `order` does not name (a page that came later) stays after them, in the order it had. */
export function applyOrder<T extends { rootMessageId: string }>(items: readonly T[], order: readonly string[] | null): readonly T[] {
  if (!order) return items;
  const rank = new Map(order.map((id, i) => [id, i]));
  return items
    .map((it, i) => ({ it, i }))
    .sort((a, b) => (rank.get(a.it.rootMessageId) ?? order.length + a.i) - (rank.get(b.it.rootMessageId) ?? order.length + b.i))
    .map((x) => x.it);
}

/**
 * Drag and drop inside `box`: whatever carries `data-root-id` is a place to drop, and a drag starts only on an element that is `draggable` (a row, or a column's grip). While one is
 * over a place its half nearer the pointer is marked with `data-drop="before"` or `"after"` (the style draws the line); this edits attributes, not state, so a long list does not
 * render on every move. Only a drag that began here is answered: a file dropped on the list is left to whoever wants it.
 */
export function useDragOrder(box: RefObject<HTMLElement | null>, opts: { enabled: boolean; axis: 'x' | 'y'; onMove: (id: string, target: string, after: boolean) => void }): void {
  const { enabled, axis, onMove } = opts;
  useEffect(() => {
    const el = box.current;
    if (!el || !enabled) return;
    let dragging: string | null = null;
    let marked: HTMLElement | null = null;
    const place = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>('[data-root-id]') : null);
    const clear = (): void => {
      marked?.removeAttribute('data-drop');
      marked = null;
    };
    const after = (e: DragEvent, p: HTMLElement): boolean => {
      const r = p.getBoundingClientRect();
      return axis === 'y' ? e.clientY > r.top + r.height / 2 : e.clientX > r.left + r.width / 2;
    };
    const onStart = (e: DragEvent): void => {
      const p = place(e.target);
      if (!p || !(e.target instanceof HTMLElement) || e.target.getAttribute('draggable') !== 'true') return;
      dragging = p.dataset['rootId'] ?? null;
      if (!dragging || !e.dataTransfer) return;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragging);
      p.setAttribute('data-dragging', 'true');
    };
    const onOver = (e: DragEvent): void => {
      if (!dragging) return;
      const p = place(e.target);
      if (!p || p.dataset['rootId'] === dragging) {
        clear();
        return;
      }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      if (marked !== p) clear();
      marked = p;
      p.setAttribute('data-drop', after(e, p) ? 'after' : 'before');
    };
    const onDrop = (e: DragEvent): void => {
      const p = place(e.target);
      const id = dragging;
      if (!id || !p) return;
      e.preventDefault();
      const target = p.dataset['rootId'];
      const side = after(e, p);
      finish();
      if (target && target !== id) onMove(id, target, side);
    };
    const finish = (): void => {
      clear();
      el.querySelector('[data-dragging]')?.removeAttribute('data-dragging');
      dragging = null;
    };
    const onLeave = (e: DragEvent): void => {
      if (!(e.relatedTarget instanceof Node) || !el.contains(e.relatedTarget)) clear();
    };
    el.addEventListener('dragstart', onStart);
    el.addEventListener('dragover', onOver);
    el.addEventListener('dragleave', onLeave);
    el.addEventListener('drop', onDrop);
    el.addEventListener('dragend', finish);
    return () => {
      el.removeEventListener('dragstart', onStart);
      el.removeEventListener('dragover', onOver);
      el.removeEventListener('dragleave', onLeave);
      el.removeEventListener('drop', onDrop);
      el.removeEventListener('dragend', finish);
      finish();
    };
  }, [box, enabled, axis, onMove]);
}
