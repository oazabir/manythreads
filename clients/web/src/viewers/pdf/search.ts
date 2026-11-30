// Finding words in a PDF (P41-03). A page's text comes from pdf.js as pieces (one per run of letters), so a match may cross pieces.

export type PageText = { /** The pieces as pdf.js gives them. */ pieces: readonly string[]; /** The pieces joined, with a space where a line ends. */ text: string; /** Where each piece starts in `text`. */ starts: readonly number[] };
export type Match = { page: number; start: number; end: number };

/** The most matches kept: a search for one letter in a long book stops here. */
export const MATCH_LIMIT = 1_000;

export function pageText(items: ReadonlyArray<{ str?: string; hasEOL?: boolean }>): PageText {
  const pieces: string[] = [];
  const starts: number[] = [];
  let text = '';
  for (const item of items) {
    if (item.str === undefined) continue;
    pieces.push(item.str);
    starts.push(text.length);
    text += item.str;
    if (item.hasEOL) text += ' ';
  }
  return { pieces, starts, text };
}

/** Same length as the input (a letter whose small form is longer keeps its own), so a place in one is a place in the other. */
const fold = (s: string): string => {
  const low = s.toLowerCase();
  return low.length === s.length ? low : Array.from(s, (c) => (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join('');
};

export function findMatches(pages: readonly PageText[], query: string): Match[] {
  const wanted = fold(query.trim());
  const found: Match[] = [];
  if (!wanted) return found;
  for (let p = 0; p < pages.length && found.length < MATCH_LIMIT; p++) {
    const text = fold(pages[p]!.text);
    for (let at = text.indexOf(wanted); at >= 0 && found.length < MATCH_LIMIT; at = text.indexOf(wanted, at + wanted.length)) {
      found.push({ page: p + 1, start: at, end: at + wanted.length });
    }
  }
  return found;
}

/** The parts of one piece that belong to a match: `[from, to, index of the match]`, in order. */
export function hitsInPiece(text: PageText, piece: number, matches: readonly Match[]): Array<[number, number, number]> {
  const start = text.starts[piece]!;
  const end = start + text.pieces[piece]!.length;
  const hits: Array<[number, number, number]> = [];
  matches.forEach((m, i) => {
    const from = Math.max(m.start, start);
    const to = Math.min(m.end, end);
    if (from < to) hits.push([from - start, to - start, i]);
  });
  return hits;
}
