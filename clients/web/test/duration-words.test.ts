import { describe, expect, it } from 'vitest';
import { durationWords } from '../src/lib/duration-words';

describe('durationWords', () => {
  it.each([
    [-1000, '0 s'],
    [0, '0 s'],
    [42_000, '42 s'],
    [59_499, '59 s'],
    [59_500, '1 min'],
    [60_000, '1 min'],
    [65_000, '1 min 5 s'],
    [3_599_499, '59 min 59 s'],
    [3_599_500, '1 h'],
    [3_600_000, '1 h'],
    [3_659_000, '1 h'],
    [3_720_000, '1 h 2 min'],
    [3_725_000, '1 h 2 min'],
  ])('formats %i milliseconds as %s', (ms, expected) => {
    expect(durationWords(ms)).toBe(expected);
  });
});
