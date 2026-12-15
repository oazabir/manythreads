import type { GetWorkspaceHttpsResponse, HttpsCheckId } from '@manythreads/shared';
import { formatStamp } from '../../components/when';
import { CHECK_TITLES, currentTitle, type HttpsModeInfo, type SwitchOption } from './commands';

/*
 * The one reading of the HTTPS checks, shared by Settings > Domain & HTTPS and the Setup checklist's "Address and HTTPS" step, so the two pages cannot
 * disagree (they did: Setup said "done" while this page showed failing checks). Pure, so a test reads it without a browser.
 */

type Check = Pick<GetWorkspaceHttpsResponse['checks'][number], 'id' | 'status'>;

export type HttpsVerdict = {
  /** No check needs attention: none is `warn` or `fail`. A skipped check does not count against it. */
  ok: boolean;
  /** The plain titles of the checks that need attention ("Public address works over HTTPS"), in page order. */
  failing: string[];
  /** The same checks by id. */
  ids: HttpsCheckId[];
  /** How many checks actually ran (not skipped). Zero means there was nothing to check, for example with no HTTPS set up. */
  checked: number;
};

export function httpsVerdict(checks: readonly Check[]): HttpsVerdict {
  const bad = checks.filter((c) => c.status === 'warn' || c.status === 'fail');
  return {
    ok: bad.length === 0,
    failing: bad.map((c) => CHECK_TITLES[c.id]),
    ids: bad.map((c) => c.id),
    checked: checks.filter((c) => c.status !== 'skipped').length,
  };
}

export type HttpsBanner = {
  tone: 'info' | 'warn' | 'bad';
  title: string;
  text: string;
  /** The mode to move to, when the facts point at one; the page marks that option "Recommended". */
  recommended: SwitchOption['id'] | null;
};

type BannerInput = HttpsModeInfo & Pick<GetWorkspaceHttpsResponse, 'checks' | 'seenAs'> & { certificate?: GetWorkspaceHttpsResponse['certificate'] };

const DAY_MS = 86_400_000;
const SOON_DAYS = 14;

/**
 * The verdict at the top of the page, from facts only: what the install is set to (`mode`), how this very request reached the server (`seenAs`, from
 * Cloudflare's own headers), what each check found, and the certificate. The first thing that is wrong wins; everything else stays listed under Checks.
 */
export function httpsBanner(h: BannerInput, now: number = Date.now()): HttpsBanner {
  const set = currentTitle(h);
  const check = (id: HttpsCheckId): Check | undefined => h.checks.find((c) => c.id === id);
  const verdict = httpsVerdict(h.checks);
  const viaCloudflare = h.seenAs.viaCloudflare;
  const cert = h.certificate ?? null;
  const left = cert ? Math.floor((Date.parse(cert.validTo) - now) / DAY_MS) : null;

  if (check('public-url')?.status === 'fail') {
    return { tone: 'bad', title: 'The public address does not work over HTTPS', text: 'Visitors cannot open the site securely. The first check below says what went wrong.', recommended: null };
  }
  if (cert && left !== null && left < 0) {
    return { tone: 'bad', title: 'The certificate has expired', text: `The certificate from ${cert.issuer} ended on ${formatStamp(cert.validTo)}. Visitors see a warning until it is renewed.`, recommended: null };
  }
  if (h.mode !== 'cloudflare' && viaCloudflare) {
    return {
      tone: 'warn',
      title: `This install is set to ${set}, but your request came through Cloudflare`,
      text: 'Visitors most likely arrive through Cloudflare too, so the certificate and address settings here do not match how people reach the site. Switch to Cloudflare, Full (strict), below. To serve visitors directly instead, set the DNS record to "DNS only" (grey cloud) in Cloudflare.',
      recommended: 'cloudflare-strict',
    };
  }
  if (h.mode === 'cloudflare' && !viaCloudflare) {
    return {
      tone: 'warn',
      title: 'This install is set to Cloudflare, but your request did not come through Cloudflare',
      text: 'If you opened this page by a private or direct address, that is expected. If visitors should arrive through Cloudflare, check that the DNS record is proxied (orange cloud). If they should not, switch to Let’s Encrypt, below.',
      recommended: null,
    };
  }
  if (h.mode === 'letsencrypt' && h.acmeServer === 'staging') {
    return { tone: 'warn', title: 'Let’s Encrypt is in test mode', text: 'Its test certificates are not trusted by browsers, so visitors see a warning. Run the Let’s Encrypt command below again without --acme-staging.', recommended: null };
  }
  if (cert && !cert.trusted) {
    return { tone: 'warn', title: 'This server does not trust the certificate', text: `The certificate from ${cert.issuer} is not accepted by this server’s own list of trusted issuers. Browsers may warn too.`, recommended: null };
  }
  if (!verdict.ok) {
    return {
      tone: 'warn',
      title: verdict.failing.length === 1 ? 'One check needs attention' : `${verdict.failing.length} checks need attention`,
      text: `${verdict.failing.join('; ')}. The details are under Checks.`,
      recommended: null,
    };
  }
  if (cert && left !== null && left <= SOON_DAYS) {
    return { tone: 'warn', title: `The certificate ends in ${left} ${left === 1 ? 'day' : 'days'}`, text: `It is from ${cert.issuer} and ends on ${formatStamp(cert.validTo)}. It should renew by itself; if it does not, visitors will see a warning.`, recommended: null };
  }
  if (h.mode === 'none') {
    return {
      tone: 'warn',
      title: 'This install does not use HTTPS',
      text: 'Plain HTTP is fine for a trial on a private network, not for a site people reach over the internet.',
      recommended: viaCloudflare ? 'cloudflare-strict' : 'letsencrypt',
    };
  }
  if (h.mode === 'cloudflare' && h.origin === 'flexible') {
    return {
      tone: 'info',
      title: 'HTTPS works, but the last hop is not encrypted',
      text: 'Cloudflare talks plain HTTP to this install. Full (strict) encrypts that hop too.',
      recommended: 'cloudflare-strict',
    };
  }
  return { tone: 'info', title: 'HTTPS is set up and working', text: `Visitors reach this workspace over HTTPS (${set}). All checks that apply passed.`, recommended: null };
}

/** How long a certificate has left, in words: "42 days left", "ends today", "expired 3 days ago". */
export function certificateLeft(validTo: string, now: number = Date.now()): string {
  const days = Math.floor((Date.parse(validTo) - now) / DAY_MS);
  if (Number.isNaN(days)) return '';
  if (days < 0) return `expired ${-days} ${-days === 1 ? 'day' : 'days'} ago`;
  if (days === 0) return 'ends today';
  return `${days} ${days === 1 ? 'day' : 'days'} left`;
}
