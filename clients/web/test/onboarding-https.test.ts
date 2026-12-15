import { beforeEach, describe, expect, it } from 'vitest';
import { forgetHttpsAttention, httpsAttention, readHttpsAttention } from '../src/screens/onboarding/httpsFact';

const check = (status: 'ok' | 'warn' | 'fail' | 'skipped') => ({ id: 'public-url' as const, status, detail: 'x' });

describe('how many Domain and HTTPS checks need attention', () => {
  it('counts the failed and the warned, not the passed or the skipped', () => {
    expect(httpsAttention({ checks: [check('ok'), check('skipped')] })).toBe(0);
    expect(httpsAttention({ checks: [check('fail'), check('warn'), check('ok')] })).toBe(2);
  });
});

describe('the kept count', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as unknown as Storage;
  });

  it('runs the checks once, then answers from the kept count for ten minutes', async () => {
    let calls = 0;
    const read = () => {
      calls += 1;
      return Promise.resolve({ checks: [check('fail')] });
    };
    expect(await readHttpsAttention(read, 1000)).toBe(1);
    expect(await readHttpsAttention(read, 1000 + 9 * 60_000)).toBe(1);
    expect(calls).toBe(1);
    expect(await readHttpsAttention(read, 1000 + 11 * 60_000)).toBe(1);
    expect(calls).toBe(2);
  });

  it('reads again after the count is forgotten, and gives null (go by the address) when the checks cannot be read', async () => {
    let calls = 0;
    const read = () => {
      calls += 1;
      return Promise.resolve({ checks: [] });
    };
    await readHttpsAttention(read, 1);
    forgetHttpsAttention();
    await readHttpsAttention(read, 2);
    expect(calls).toBe(2);
    forgetHttpsAttention();
    expect(await readHttpsAttention(() => Promise.reject(new Error('404')), 3)).toBeNull();
  });
});
