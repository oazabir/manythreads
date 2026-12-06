import { z } from 'zod';
import type { ApiRoute } from '../client/route.ts';
import { AuthenticatedSession } from './session.ts';

/**
 * Second sign-in step (an authenticator app, a passkey or a recovery code) and passkeys.
 *
 * Sign-in with a password answers `AuthenticatedSession` when the person has no second factor, and `MfaRequired` when they have one: no session exists yet; the browser
 * sends the `challenge` back with a code (`POST /api/auth/mfa/verify`) or with a passkey assertion. A passkey can also sign a person in on its own
 * (`POST /api/auth/passkeys/sign-in/*`): it proves the device and, with the screen lock, the person, so no second step follows.
 */
export const MfaFactorKind = z.enum(['totp', 'passkey']);
export type MfaFactorKind = z.infer<typeof MfaFactorKind>;

/** What the browser may use for the open second step. `recovery` is a one-time code. */
export const MfaMethod = z.enum(['totp', 'passkey', 'recovery']);
export type MfaMethod = z.infer<typeof MfaMethod>;

/** The password was right and a second step is open. No session cookie is set. */
export const MfaRequired = z.object({
  authenticated: z.literal(false),
  mfaRequired: z.literal(true),
  /** An opaque token for the next call; it lives a few minutes. */
  challenge: z.string().min(1),
  methods: z.array(MfaMethod).min(1),
  /** WebAuthn request options (JSON) for `navigator.credentials.get`, present when the person has a passkey. */
  passkeyOptions: z.record(z.string(), z.unknown()).optional(),
});
export type MfaRequired = z.infer<typeof MfaRequired>;

/** What password sign-in answers: a session, or the open second step. */
export const SignInOutcome = z.union([AuthenticatedSession, MfaRequired]);
export type SignInOutcome = z.infer<typeof SignInOutcome>;

/** One registered factor, as its owner sees it. Never carries a secret, a key or a credential id. */
export const MfaFactor = z.object({
  id: z.string().uuid(),
  kind: MfaFactorKind,
  label: z.string(),
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
});
export type MfaFactor = z.infer<typeof MfaFactor>;

export const MfaStatus = z.object({
  factors: z.array(MfaFactor),
  recoveryCodesLeft: z.number().int().nonnegative(),
  /** The workspace requires every person who signs in with a password to have a second factor. */
  required: z.boolean(),
  /** The person has a password (a person who only uses single sign-on has the identity provider's own second step). */
  hasPassword: z.boolean(),
});
export type MfaStatus = z.infer<typeof MfaStatus>;
export const getMfaRoute = { method: 'GET', path: '/api/auth/mfa' } as const satisfies ApiRoute;

/** Step 1 of adding an authenticator app: a new secret, shown once as text and as an `otpauth://` link for a QR code. */
export const BeginTotpRequest = z.strictObject({ label: z.string().trim().min(1).max(80).default('Authenticator app') });
export type BeginTotpRequest = z.infer<typeof BeginTotpRequest>;
export const BeginTotpResponse = z.object({ id: z.string().uuid(), secret: z.string(), otpauthUrl: z.string() });
export type BeginTotpResponse = z.infer<typeof BeginTotpResponse>;
export const beginTotpRoute = { method: 'POST', path: '/api/auth/mfa/totp/begin' } as const satisfies ApiRoute;

/** Step 2: one correct code proves the app has the secret. The first factor a person adds also makes their recovery codes (shown once). */
export const ConfirmTotpRequest = z.strictObject({ id: z.string().uuid(), code: z.string().trim().min(6).max(12) });
export type ConfirmTotpRequest = z.infer<typeof ConfirmTotpRequest>;
export const ConfirmFactorResponse = z.object({ factor: MfaFactor, recoveryCodes: z.array(z.string()).nullable() });
export type ConfirmFactorResponse = z.infer<typeof ConfirmFactorResponse>;
export const confirmTotpRoute = { method: 'POST', path: '/api/auth/mfa/totp/confirm' } as const satisfies ApiRoute;

/** Removing a factor and making new recovery codes ask for the password again (a stolen session alone cannot strip the second step). */
export const RemoveFactorRequest = z.strictObject({ password: z.string().min(1).max(1024) });
export type RemoveFactorRequest = z.infer<typeof RemoveFactorRequest>;
export const RemoveFactorResponse = z.object({ ok: z.literal(true) });
export type RemoveFactorResponse = z.infer<typeof RemoveFactorResponse>;
export const removeFactorRoute = { method: 'POST', path: '/api/auth/mfa/factors/:id/remove' } as const satisfies ApiRoute;

export const NewRecoveryCodesResponse = z.object({ recoveryCodes: z.array(z.string()) });
export type NewRecoveryCodesResponse = z.infer<typeof NewRecoveryCodesResponse>;
export const newRecoveryCodesRoute = { method: 'POST', path: '/api/auth/mfa/recovery-codes' } as const satisfies ApiRoute;

/** The second step of a sign-in: exactly one of a code from the app, a recovery code, or a passkey assertion. */
export const VerifyMfaRequest = z
  .strictObject({
    challenge: z.string().min(1).max(200),
    code: z.string().trim().min(6).max(12).optional(),
    recoveryCode: z.string().trim().min(8).max(40).optional(),
    passkey: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => [v.code, v.recoveryCode, v.passkey].filter((x) => x !== undefined).length === 1, { message: 'Send one code, one recovery code or one passkey answer.' });
export type VerifyMfaRequest = z.infer<typeof VerifyMfaRequest>;
export const verifyMfaRoute = { method: 'POST', path: '/api/auth/mfa/verify' } as const satisfies ApiRoute;

/** Passkey options for a challenge that is open already (the second step), so a browser that dropped the first answer can ask again. */
export const MfaPasskeyOptionsRequest = z.strictObject({ challenge: z.string().min(1).max(200) });
export type MfaPasskeyOptionsRequest = z.infer<typeof MfaPasskeyOptionsRequest>;
export const MfaPasskeyOptionsResponse = z.object({ passkeyOptions: z.record(z.string(), z.unknown()) });
export type MfaPasskeyOptionsResponse = z.infer<typeof MfaPasskeyOptionsResponse>;
export const mfaPasskeyOptionsRoute = { method: 'POST', path: '/api/auth/mfa/passkey-options' } as const satisfies ApiRoute;

/** Saving a passkey after a sign-in: the browser asks for options, makes the credential, and sends the answer back with a name for it. */
export const PasskeyRegisterOptionsResponse = z.object({ challenge: z.string(), options: z.record(z.string(), z.unknown()) });
export type PasskeyRegisterOptionsResponse = z.infer<typeof PasskeyRegisterOptionsResponse>;
export const passkeyRegisterOptionsRoute = { method: 'POST', path: '/api/auth/passkeys/register/options' } as const satisfies ApiRoute;

export const PasskeyRegisterRequest = z.strictObject({
  challenge: z.string().min(1).max(200),
  response: z.record(z.string(), z.unknown()),
  label: z.string().trim().min(1).max(80).default('Passkey'),
});
export type PasskeyRegisterRequest = z.infer<typeof PasskeyRegisterRequest>;
export const passkeyRegisterRoute = { method: 'POST', path: '/api/auth/passkeys/register/verify' } as const satisfies ApiRoute;

/** Sign in with a passkey alone (no email, no password). */
export const PasskeySignInOptionsResponse = PasskeyRegisterOptionsResponse;
export const passkeySignInOptionsRoute = { method: 'POST', path: '/api/auth/passkeys/sign-in/options' } as const satisfies ApiRoute;
export const PasskeySignInRequest = z.strictObject({ challenge: z.string().min(1).max(200), response: z.record(z.string(), z.unknown()) });
export type PasskeySignInRequest = z.infer<typeof PasskeySignInRequest>;
export const passkeySignInRoute = { method: 'POST', path: '/api/auth/passkeys/sign-in/verify' } as const satisfies ApiRoute;
