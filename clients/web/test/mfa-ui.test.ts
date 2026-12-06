import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setTransport } from '../src/api/client';
import * as api from '../src/api/endpoints';
import { createMockTransport } from '../src/api/mock';
import { QrCode } from '../src/auth/QrCode';
import { markPasskeyOffer, neverOfferPasskey, takePasskeyOffer } from '../src/auth/offer';

/** Storage the way a browser has it, for the code that remembers "offer a passkey once". */
function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe('the passkey offer after a password sign-in', () => {
  beforeEach(() => {
    vi.stubGlobal('sessionStorage', fakeStorage());
    vi.stubGlobal('localStorage', fakeStorage());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is made once, only after a sign-in marked it', () => {
    expect(takePasskeyOffer('p1')).toBe(false);
    markPasskeyOffer();
    expect(takePasskeyOffer('p1')).toBe(true);
    expect(takePasskeyOffer('p1')).toBe(false);
  });

  it('is never made again to a person who said so, but still to another person on the same browser', () => {
    neverOfferPasskey('p1');
    markPasskeyOffer();
    expect(takePasskeyOffer('p1')).toBe(false);
    markPasskeyOffer();
    expect(takePasskeyOffer('p2')).toBe(true);
  });
});

describe('the QR code', () => {
  it('draws the text as rectangles, with a quiet border, and builds no HTML from the text', () => {
    const html = renderToStaticMarkup(createElement(QrCode, { text: 'otpauth://totp/x?secret=<script>', label: 'scan me' }));
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="scan me"');
    expect(html).toContain('mfa-qr-plate');
    expect(html).not.toContain('<script>');
    expect((html.match(/<rect/g) ?? []).length).toBeGreaterThan(50);
  });
});

describe('the mock server speaks the second-step contract', () => {
  beforeEach(() => setTransport(createMockTransport({ latencyMs: 0 })));

  it('lists nothing, refuses a wrong code, and the first factor brings ten recovery codes', async () => {
    expect(await api.fetchMfa()).toMatchObject({ factors: [], recoveryCodesLeft: 0, required: false });
    const { id, secret, otpauthUrl } = await api.beginTotp('Authenticator app');
    expect(otpauthUrl).toContain(secret);
    await expect(api.confirmTotp({ id, code: '000000' })).rejects.toMatchObject({ status: 400 });
    const done = await api.confirmTotp({ id, code: '123456' });
    expect(done.recoveryCodes).toHaveLength(10);
    expect((await api.fetchMfa()).factors).toHaveLength(1);
  });

  it('the admin switch is part of the workspace settings', async () => {
    const s = await api.fetchSession();
    if (!s.authenticated) throw new Error('expected a session');
    expect((await api.fetchWorkspace()).workspace.mfaRequired).toBe(false);
    expect((await api.updateWorkspace({ mfaRequired: true })).workspace.mfaRequired).toBe(true);
  });
});
