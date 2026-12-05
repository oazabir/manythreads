import { createHash, timingSafeEqual } from 'node:crypto';
import { BACKUP_JOB_TOKEN_PATTERN } from '@manythreads/shared';

/** The token in `Authorization: Bearer mtb_…`, or null when the header is missing or not shaped like one. */
export function bearerJobToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  const m = /^Bearer (\S+)$/.exec(value ?? '');
  return m?.[1] !== undefined && BACKUP_JOB_TOKEN_PATTERN.test(m[1]) ? m[1] : null;
}

const digest = (s: string): Buffer => createHash('sha256').update(s).digest();

/** True when `given` is the token the chart put in the install (MANYTHREADS_BACKUP_TOKEN). An install without one accepts nothing. */
export function tokenMatches(given: string, configured: string | undefined): boolean {
  const want = (configured ?? '').trim();
  if (!BACKUP_JOB_TOKEN_PATTERN.test(want)) return false;
  return timingSafeEqual(digest(given), digest(want));
}
