import { createHash, randomBytes } from 'node:crypto';

/** Ten one-time codes of the form `xxxxx-xxxxx` (ten letters and digits without look-alikes: about 50 bits each), kept only as sha256. */
const CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
export const RECOVERY_CODE_COUNT = 10;

export function newRecoveryCode(): string {
  const bytes = randomBytes(10);
  let s = '';
  for (const b of bytes) s += CHARS[b % CHARS.length];
  return `${s.slice(0, 5)}-${s.slice(5)}`;
}

/** What is compared: the code in lower case without spaces or dashes, so a person may type it as they like. */
export const normalizeRecoveryCode = (code: string): string => code.toLowerCase().replace(/[\s-]/g, '');
export const hashRecoveryCode = (code: string): Buffer => createHash('sha256').update(normalizeRecoveryCode(code)).digest();
