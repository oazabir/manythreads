import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, newTotpSecret, otpauthUrl, stepOf, totpAt, verifyTotp } from '../src/mfa/totp.ts';
import { hashRecoveryCode, newRecoveryCode, normalizeRecoveryCode } from '../src/mfa/recovery.ts';

// RFC 6238 appendix B: the SHA-1 secret "12345678901234567890"; the RFC lists eight digits, a six-digit code is the last six.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const RFC_VECTORS: Array<[number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

describe('totp', () => {
  it('base32 round-trips', () => {
    expect(base32Decode(RFC_SECRET).toString()).toBe('12345678901234567890');
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Encode(base32Decode(s))).toBe(s);
    expect(base32Decode(s.toLowerCase().replace(/(.{4})/g, '$1 ')).length).toBe(20);
  });

  it.each(RFC_VECTORS)('matches the RFC 6238 value at %i seconds', (seconds, code) => {
    expect(totpAt(RFC_SECRET, Math.floor(seconds / 30))).toBe(code);
  });

  it('accepts the step before, this one and the step after, and nothing further', () => {
    const now = new Date(1_700_000_000_000);
    const step = stepOf(now);
    for (const d of [-1, 0, 1]) expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + d), now, null)).toBe(step + d);
    for (const d of [-2, 2, 10]) expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + d), now, null)).toBeNull();
  });

  it('refuses a step that was accepted already, and older ones, but not a later one', () => {
    const now = new Date(1_700_000_000_000);
    const step = stepOf(now);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 1), now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step + 1), now, step)).toBe(step + 1);
  });

  it('refuses anything that is not six digits, with or without spaces', () => {
    const now = new Date(1_700_000_000_000);
    const code = totpAt(RFC_SECRET, stepOf(now));
    expect(verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now, null)).toBe(stepOf(now));
    for (const bad of ['', '12345', '1234567', 'abcdef', `${code}x`]) expect(verifyTotp(RFC_SECRET, bad, now, null)).toBeNull();
  });

  it('writes the link an authenticator app reads', () => {
    const url = otpauthUrl('ABCDEFGH', 'omar@example.com', 'manythreads');
    expect(url).toBe('otpauth://totp/manythreads:omar%40example.com?secret=ABCDEFGH&issuer=manythreads&algorithm=SHA1&digits=6&period=30');
  });
});

describe('recovery codes', () => {
  it('look like xxxxx-xxxxx from letters and digits without look-alikes, and differ', () => {
    const codes = new Set(Array.from({ length: 200 }, newRecoveryCode));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(c).toMatch(/^[a-hj-km-np-z2-9]{5}-[a-hj-km-np-z2-9]{5}$/);
  });

  it('are compared without case, spaces or the dash', () => {
    expect(normalizeRecoveryCode(' AbCdE-fGhJk ')).toBe('abcdefghjk');
    expect(hashRecoveryCode('abcde-fghjk').equals(hashRecoveryCode('ABCDE FGHJK'))).toBe(true);
    expect(hashRecoveryCode('abcde-fghjk').equals(hashRecoveryCode('abcde-fghjm'))).toBe(false);
  });
});
