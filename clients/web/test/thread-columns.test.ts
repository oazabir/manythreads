import { describe, expect, it } from 'vitest';
import { THREAD_COLUMNS_SHOWN, THREAD_COLUMN_MIN, columnWidth, nearEnd, visibleColumns } from '../src/inbox/columns';

describe('the Columns layout of the Threads view', () => {
  it('shows three thread views across a wide strip, and never squeezes one below its minimum', () => {
    expect(THREAD_COLUMNS_SHOWN).toBe(3);
    expect(columnWidth(1200)).toBe(400);
    expect(columnWidth(600)).toBe(THREAD_COLUMN_MIN);
  });

  it('draws only the columns that are in view: the first three at the start, the next ones as the strip scrolls right', () => {
    const base = { viewWidth: 1200, colWidth: 400, total: 50 };
    expect(visibleColumns({ ...base, scrollLeft: 0 })).toEqual({ from: 0, to: 2 });
    // half a column to the right: the fourth column is partly in view
    expect(visibleColumns({ ...base, scrollLeft: 200 })).toEqual({ from: 0, to: 3 });
    expect(visibleColumns({ ...base, scrollLeft: 400 })).toEqual({ from: 1, to: 3 });
    expect(visibleColumns({ ...base, scrollLeft: 4000 })).toEqual({ from: 10, to: 12 });
  });

  it('keeps to the columns there are', () => {
    expect(visibleColumns({ scrollLeft: 0, viewWidth: 1200, colWidth: 400, total: 2 })).toEqual({ from: 0, to: 1 });
    expect(visibleColumns({ scrollLeft: 99_999, viewWidth: 1200, colWidth: 400, total: 5 })).toEqual({ from: 4, to: 4 });
    expect(visibleColumns({ scrollLeft: 0, viewWidth: 1200, colWidth: 400, total: 0 })).toBeNull();
    expect(visibleColumns({ scrollLeft: 0, viewWidth: 0, colWidth: 400, total: 5 })).toBeNull();
  });

  it('asks for the next page of threads a column before the person gets to the last one', () => {
    const base = { viewWidth: 1200, colWidth: 400, total: 50 };
    expect(nearEnd({ ...base, scrollLeft: 0 })).toBe(false);
    expect(nearEnd({ ...base, scrollLeft: 17_000 })).toBe(false);
    expect(nearEnd({ ...base, scrollLeft: 18_000 })).toBe(true);
    // a short list fits on the screen: the next page is asked for at once
    expect(nearEnd({ viewWidth: 1200, colWidth: 400, total: 3, scrollLeft: 0 })).toBe(true);
  });
});
