import { describe, expect, it } from 'vitest';
import { actorNamer } from '../src/screens/files/store';

const NOBODY = { byActor: () => undefined };
type Member = Parameters<typeof actorNamer>[1][number];
const nadia = { actorId: 'a-nadia', personId: 'p-nadia', displayName: 'Nadia', avatar: null } as unknown as Member;

describe('who changed a file', () => {
  it('names a person of one of the teams when the screen has no roster (Personal files, no team in the address)', () => {
    expect(actorNamer(NOBODY, [nadia], [])('a-nadia')).toEqual({ id: 'a-nadia', name: 'Nadia', kind: 'person', avatar: null, personId: 'p-nadia' });
  });

  it('names a bot, and says "A bot" only for an actor no list knows', () => {
    const who = actorNamer(NOBODY, [nadia], [{ actorId: 'a-bot', name: 'Scribe', avatar: null }]);
    expect(who('a-bot')?.name).toBe('Scribe');
    expect(who('a-else')?.name).toBe('A bot');
    expect(who(null)).toBeNull();
  });
});
