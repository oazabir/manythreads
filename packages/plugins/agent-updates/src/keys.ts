import { createHash, randomBytes } from 'node:crypto';
import { AGENT_UPDATER_KEY_PATTERN } from '@manythreads/shared';

// The updater's key: made here, shown once, kept only as a SHA-256 hash. 256 random bits, so a plain hash is the right tool (nothing to stretch).

export const newUpdaterKey = (): string => `mtu_${randomBytes(32).toString('hex')}`;
export const hashKey = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');

/** `Authorization: Bearer mtu_...` to the key, or null. The shape check comes first, so a malformed string never reaches the database. */
export function bearerUpdaterKey(header: string | undefined): string | null {
  const m = /^Bearer[ \t]+(\S+)[ \t]*$/.exec(header ?? '');
  return m && AGENT_UPDATER_KEY_PATTERN.test(m[1]!) ? m[1]! : null;
}
