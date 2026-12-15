import { describe, expect, it } from 'vitest';
import { disconnectAll } from './disconnectAll';

const people = [
  { connectionId: 'a', connector: 'google' },
  { connectionId: 'b', connector: 'microsoft' },
  { connectionId: 'c', connector: 'google' },
];

describe('disconnectAll', () => {
  it('disconnects only the sign-ins of the named service', async () => {
    const seen: string[] = [];
    const r = await disconnectAll('google', () => Promise.resolve({ people }), (id) => { seen.push(id); return Promise.resolve(); });
    expect(seen).toEqual(['a', 'c']);
    expect(r).toEqual({ done: 2, failed: 0 });
  });
  it('counts a failure and carries on with the rest', async () => {
    const r = await disconnectAll('google', () => Promise.resolve({ people }), (id) => (id === 'a' ? Promise.reject(new Error('no')) : Promise.resolve()));
    expect(r).toEqual({ done: 1, failed: 1 });
  });
});
