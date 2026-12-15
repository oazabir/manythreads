import { describe, expect, it } from 'vitest';
import type { GetWorkspaceHttpsResponse } from '@manythreads/shared';
import { allOptions, appHostPattern, statusTone, statusWord } from './commands';
import { certificateLeft, httpsBanner, httpsVerdict } from './verdict';

type H = Parameters<typeof httpsBanner>[0];
const NOW = Date.parse('2026-12-15T12:00:00Z');
const day = (n: number): string => new Date(NOW + n * 86_400_000).toISOString();
const passed = (id: GetWorkspaceHttpsResponse['checks'][number]['id']) => ({ id, status: 'ok' as const, detail: '' });
const base = (over: Partial<H> = {}): H => ({
  mode: 'letsencrypt',
  origin: null,
  wildcard: false,
  acmeServer: 'production',
  checks: [passed('public-url'), { id: 'wildcard', status: 'skipped', detail: '' }, passed('client-ip'), passed('proxy-match')],
  seenAs: { clientIp: '203.0.113.9', viaCloudflare: false },
  certificate: { issuer: "Let's Encrypt (R11)", validFrom: day(-30), validTo: day(60), trusted: true },
  ...over,
});
const withCheck = (id: GetWorkspaceHttpsResponse['checks'][number]['id'], status: 'warn' | 'fail'): H['checks'] =>
  base().checks.map((c) => (c.id === id ? { ...c, status } : c));

describe('httpsVerdict (read by the Setup checklist too)', () => {
  it('is fine when every check passed or was skipped', () => {
    expect(httpsVerdict(base().checks)).toEqual({ ok: true, failing: [], ids: [], checked: 3 });
  });
  it('lists, by plain title and id, each check that is a warning or a failure', () => {
    const v = httpsVerdict(withCheck('proxy-match', 'warn').map((c) => (c.id === 'public-url' ? { ...c, status: 'fail' as const } : c)));
    expect(v.ok).toBe(false);
    expect(v.ids).toEqual(['public-url', 'proxy-match']);
    expect(v.failing).toEqual(['Public address works over HTTPS', 'Request path matches the chosen mode']);
  });
  it('says nothing was checked when everything was skipped', () => {
    expect(httpsVerdict([{ id: 'public-url', status: 'skipped' }])).toEqual({ ok: true, failing: [], ids: [], checked: 0 });
  });
});

describe('the verdict banner', () => {
  it('resolves "set to Let’s Encrypt" against "this request came through Cloudflare" and recommends Cloudflare', () => {
    const b = httpsBanner(base({ seenAs: { clientIp: '203.0.113.9', viaCloudflare: true }, checks: withCheck('proxy-match', 'warn') }), NOW);
    expect(b.tone).toBe('warn');
    expect(b.title).toBe("This install is set to Let's Encrypt, but your request came through Cloudflare");
    expect(b.recommended).toBe('cloudflare-strict');
  });
  it('explains the opposite case without recommending a mode', () => {
    const b = httpsBanner(base({ mode: 'cloudflare', origin: 'strict', checks: withCheck('proxy-match', 'warn') }), NOW);
    expect(b.title).toContain('set to Cloudflare, but your request did not come through Cloudflare');
    expect(b.recommended).toBeNull();
  });
  it('puts a failing public address first', () => {
    const b = httpsBanner(base({ seenAs: { clientIp: 'x', viaCloudflare: true }, checks: withCheck('public-url', 'fail') }), NOW);
    expect(b.tone).toBe('bad');
    expect(b.title).toContain('does not work over HTTPS');
  });
  it('speaks about the certificate: expired, soon, not trusted, test server', () => {
    const cert = (validTo: string, trusted = true) => ({ issuer: 'CA', validFrom: day(-90), validTo, trusted });
    expect(httpsBanner(base({ certificate: cert(day(-3)) }), NOW)).toMatchObject({ tone: 'bad', title: 'The certificate has expired' });
    expect(httpsBanner(base({ certificate: cert(day(5)) }), NOW).title).toBe('The certificate ends in 5 days');
    expect(httpsBanner(base({ certificate: cert(day(60), false) }), NOW).title).toBe('This server does not trust the certificate');
    expect(httpsBanner(base({ acmeServer: 'staging' }), NOW).title).toBe('Let’s Encrypt is in test mode');
  });
  it('recommends a mode when there is no HTTPS, by how this request arrived', () => {
    expect(httpsBanner(base({ mode: 'none', acmeServer: null, certificate: null }), NOW).recommended).toBe('letsencrypt');
    expect(httpsBanner(base({ mode: 'none', acmeServer: null, certificate: null, seenAs: { clientIp: 'x', viaCloudflare: true } }), NOW).recommended).toBe('cloudflare-strict');
  });
  it('is calm when everything passed, and suggests Full (strict) for Flexible', () => {
    expect(httpsBanner(base(), NOW)).toMatchObject({ tone: 'info', title: 'HTTPS is set up and working', recommended: null });
    const flexible = httpsBanner(base({ mode: 'cloudflare', origin: 'flexible', seenAs: { clientIp: 'x', viaCloudflare: true } }), NOW);
    expect(flexible.recommended).toBe('cloudflare-strict');
  });
  it('still works for an older server that sends no certificate', () => {
    const older = base();
    delete older.certificate;
    expect(httpsBanner(older, NOW).title).toBe('HTTPS is set up and working');
  });
});

describe('the words and the commands', () => {
  it('draws a status with a word and a tone', () => {
    expect(['ok', 'warn', 'fail', 'skipped'].map((s) => statusWord(s as 'ok'))).toEqual(['Passed', 'Needs attention', 'Failed', 'Skipped']);
    expect(['ok', 'warn', 'fail', 'skipped'].map((s) => statusTone(s as 'ok'))).toEqual(['ok', 'warn', 'bad', 'off']);
  });
  it('offers all four modes, flags the one in use, and has a command for each, Let’s Encrypt included', () => {
    const o = allOptions({ mode: 'letsencrypt', origin: null, wildcard: false, acmeServer: 'production', appsRouting: 'path' });
    expect(o.map((x) => x.id)).toEqual(['cloudflare-strict', 'cloudflare-flexible', 'letsencrypt', 'none']);
    expect(o.filter((x) => x.current).map((x) => x.id)).toEqual(['letsencrypt']);
    expect(o.find((x) => x.id === 'letsencrypt')?.command).toBe('tools/devbox/deploy.sh --tls letsencrypt --acme-email you@example.com');
    expect(o.find((x) => x.id === 'letsencrypt')?.replace).toContain('you@example.com');
    expect(o.every((x) => x.command.startsWith('tools/devbox/deploy.sh --tls '))).toBe(true);
  });
  it('says how long a certificate has left', () => {
    expect(certificateLeft(day(42), NOW)).toBe('42 days left');
    expect(certificateLeft(day(1), NOW)).toBe('1 day left');
    expect(certificateLeft(day(-2), NOW)).toBe('expired 2 days ago');
    expect(certificateLeft('nonsense', NOW)).toBe('');
  });
  it('writes an app address by path or by host', () => {
    expect(appHostPattern('mt.example.com', 'path')).toBe('https://mt.example.com/apps/<team>/<app>/');
    expect(appHostPattern(null)).toBeNull();
  });
});
