import { describe, expect, it } from 'vitest';
import { findMatches, hitsInPiece, MATCH_LIMIT, pageText } from '../src/viewers/pdf/search';

// P41-03: searching a PDF. A page's text comes in pieces, and a match may cross them.

describe('searching a PDF', () => {
  const pages = [
    pageText([{ str: 'The Rel' }, { str: 'ease ', hasEOL: false }, { str: 'checklist', hasEOL: true }, {}, { str: 'for the release' }]),
    pageText([{ str: 'No match here' }]),
    pageText([{ str: 'RELEASE' }]),
  ];

  it('finds words across pieces and lines, whatever their case', () => {
    expect(findMatches(pages, 'release').map((m) => [m.page, m.start])).toEqual([[1, 4], [1, 30], [3, 0]]);
    expect(findMatches(pages, 'checklist for')).toHaveLength(1);
    expect(findMatches(pages, '  ')).toEqual([]);
  });

  it('says which part of each piece a match covers', () => {
    const matches = findMatches(pages, 'release').filter((m) => m.page === 1);
    expect(hitsInPiece(pages[0]!, 0, matches)).toEqual([[4, 7, 0]]);
    expect(hitsInPiece(pages[0]!, 1, matches)).toEqual([[0, 4, 0]]);
    expect(hitsInPiece(pages[0]!, 3, matches)).toEqual([[8, 15, 1]]);
  });

  it('keeps places right beside a letter whose small form is longer', () => {
    const odd = [pageText([{ str: 'İ then word' }])];
    expect(findMatches(odd, 'word')[0]).toMatchObject({ start: 7, end: 11 });
  });

  it('stops at a fixed number of matches', () => {
    expect(findMatches([pageText([{ str: 'a'.repeat(MATCH_LIMIT + 50) }])], 'a')).toHaveLength(MATCH_LIMIT);
  });
});
