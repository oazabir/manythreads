import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { FactorRow } from './store.ts';

/**
 * Passkeys (WebAuthn). The relying party is this site: its id is the host name of `MANYTHREADS_PUBLIC_URL` and the only origin accepted is that URL's origin,
 * so a passkey made here never answers for a look-alike site. We ask for no attestation (nothing says which maker built the device) and always require the
 * screen lock or fingerprint (`userVerification: 'required'`), so a passkey alone is a full sign-in and a safe second step.
 */
export interface RelyingParty {
  id: string;
  name: string;
  origin: string;
}

export function relyingParty(publicUrl: string, name = 'manythreads'): RelyingParty {
  const url = new URL(publicUrl);
  return { id: url.hostname, name, origin: url.origin };
}

export const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

export async function registrationOptions(rp: RelyingParty, user: { id: string; email: string; name: string }, existing: readonly FactorRow[]) {
  return generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    attestationType: 'none',
    excludeCredentials: existing.filter((f) => f.credentialId).map((f) => ({ id: f.credentialId!, transports: f.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
}

export async function verifyRegistration(rp: RelyingParty, response: unknown, expectedChallenge: string) {
  const result = await verifyRegistrationResponse({
    response: response as RegistrationResponseJSON,
    expectedChallenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    requireUserVerification: true,
  });
  if (!result.verified || !result.registrationInfo) return null;
  const { credential } = result.registrationInfo;
  return { credentialId: credential.id, publicKey: Buffer.from(credential.publicKey), counter: credential.counter, transports: (credential.transports ?? []) as string[] };
}

export async function authenticationOptions(rp: RelyingParty, allow: readonly FactorRow[]) {
  return generateAuthenticationOptions({
    rpID: rp.id,
    userVerification: 'required',
    // none listed: a discoverable credential (the browser offers the passkeys it holds for this site)
    allowCredentials: allow.filter((f) => f.credentialId).map((f) => ({ id: f.credentialId!, transports: f.transports as never })),
  });
}

/** The new signature counter when the answer is a good one from this credential, else null. */
export async function verifyAuthentication(rp: RelyingParty, response: unknown, expectedChallenge: string, factor: FactorRow): Promise<number | null> {
  const result = await verifyAuthenticationResponse({
    response: response as AuthenticationResponseJSON,
    expectedChallenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.id,
    credential: { id: factor.credentialId!, publicKey: new Uint8Array(factor.publicKey!), counter: factor.counter, transports: factor.transports as never },
    requireUserVerification: true,
  });
  return result.verified ? result.authenticationInfo.newCounter : null;
}
