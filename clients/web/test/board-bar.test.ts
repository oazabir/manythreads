import { describe, expect, it } from 'vitest';
import { DONE_SHOWN, boardWho, cardPasses, shownCards } from '../src/screens/boards/board';

const card = (title: string, ownerId: string | null) => ({ title, ownerId }) as never;

describe('the board bar (P42-10)', () => {
  it('reads whose cards from the address, and an unknown word is everyone', () => {
    expect(boardWho('mine')).toBe('mine');
    expect(boardWho('none')).toBe('none');
    expect(boardWho('all')).toBe('all');
    expect(boardWho('nope')).toBe('all');
    expect(boardWho(null)).toBe('all');
  });
  it('matches every typed word against the title, in any case', () => {
    expect(cardPasses(card('Fix the Canary rollout', null), 'canary fix', 'all', 'me')).toBe(true);
    expect(cardPasses(card('Fix the Canary rollout', null), 'canary dashboard', 'all', 'me')).toBe(false);
    expect(cardPasses(card('Anything', null), '   ', 'all', null)).toBe(true);
  });
  it('Mine shows the reader\'s own cards, and nothing while the reader is not known', () => {
    expect(cardPasses(card('a', 'me'), '', 'mine', 'me')).toBe(true);
    expect(cardPasses(card('a', 'other'), '', 'mine', 'me')).toBe(false);
    expect(cardPasses(card('a', null), '', 'mine', 'me')).toBe(false);
    expect(cardPasses(card('a', 'me'), '', 'mine', null)).toBe(false);
  });
  it('No owner shows the cards nobody holds', () => {
    expect(cardPasses(card('a', null), '', 'none', 'me')).toBe(true);
    expect(cardPasses(card('a', 'me'), '', 'none', 'me')).toBe(false);
  });
  it('Done keeps its newest ten until asked, and every other column shows all', () => {
    const cards = Array.from({ length: 25 }, (_, i) => i);
    expect(shownCards('done', cards, { older: false, filtering: false })).toEqual({ shown: cards.slice(0, DONE_SHOWN), hidden: 15 });
    expect(shownCards('done', cards, { older: true, filtering: false }).hidden).toBe(0);
    expect(shownCards('done', cards, { older: false, filtering: true }).shown).toHaveLength(25);
    expect(shownCards('done', cards.slice(0, 10), { older: false, filtering: false }).hidden).toBe(0);
    expect(shownCards('open', cards, { older: false, filtering: false }).shown).toHaveLength(25);
  });
});
