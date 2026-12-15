import { describe, expect, it } from 'vitest';
import { plural } from '../src/screens/rosterWords';

describe('rosterWords', () => {
  it('pluralises', () => {
    expect([0, 1, 2].map((n) => plural(n, 'person', 'people'))).toEqual(['0 people', '1 person', '2 people']);
    expect([0, 1, 2].map((n) => plural(n, 'bot', 'bots'))).toEqual(['0 bots', '1 bot', '2 bots']);
    expect([0, 1, 2].map((n) => plural(n, 'channel', 'channels'))).toEqual(['0 channels', '1 channel', '2 channels']);
  });
});
