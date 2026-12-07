import { describe, expect, it } from 'vitest';
import { applyOrder, moveBeside, moveStep } from '../src/inbox/reorder';

const ids = ['a', 'b', 'c', 'd'];

describe('moving a thread in the Bookmarked list', () => {
  it('puts a thread before or after another', () => {
    expect(moveBeside(ids, 'd', 'b', false)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveBeside(ids, 'a', 'c', true)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveBeside(ids, 'a', 'd', true)).toEqual(['b', 'c', 'd', 'a']);
    expect(moveBeside(ids, 'd', 'a', false)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('answers the same array when nothing moves', () => {
    expect(moveBeside(ids, 'b', 'a', true)).toBe(ids);
    expect(moveBeside(ids, 'a', 'b', false)).toBe(ids);
    expect(moveBeside(ids, 'a', 'a', true)).toBe(ids);
    expect(moveBeside(ids, 'x', 'a', true)).toBe(ids);
  });

  it('moves one place up or down, and stops at the ends', () => {
    expect(moveStep(ids, 'c', -1)).toEqual(['a', 'c', 'b', 'd']);
    expect(moveStep(ids, 'c', 1)).toEqual(['a', 'b', 'd', 'c']);
    expect(moveStep(ids, 'a', -1)).toBe(ids);
    expect(moveStep(ids, 'd', 1)).toBe(ids);
  });

  it('puts rows in the order given, keeping later rows after them', () => {
    const rows = ['a', 'b', 'c', 'd', 'e'].map((rootMessageId) => ({ rootMessageId }));
    expect(applyOrder(rows, ['c', 'a']).map((r) => r.rootMessageId)).toEqual(['c', 'a', 'b', 'd', 'e']);
    expect(applyOrder(rows, null)).toBe(rows);
  });
});
