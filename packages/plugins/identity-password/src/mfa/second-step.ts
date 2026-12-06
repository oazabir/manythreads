import type { PluginTx } from '@manythreads/sdk';
import type { MfaMethod, MfaRequired } from '@manythreads/shared';
import type { Ctx } from '../accounts.ts';
import { openChallenge, recoveryCodesLeft, verifiedFactors } from './store.ts';
import { authenticationOptions, relyingParty } from './webauthn.ts';

/**
 * The password was right: when the person has a second factor, open the second step and say what may answer it. Null when they have none (the caller signs them in).
 * The challenge row carries the WebAuthn challenge too, so a passkey answer is checked against the one this call made.
 */
export async function openSecondStep(ctx: Ctx, tx: PluginTx, workspaceId: string, personId: string): Promise<MfaRequired | null> {
  const factors = await verifiedFactors(tx, personId);
  if (factors.length === 0) return null;
  const methods: MfaMethod[] = [];
  if (factors.some((f) => f.kind === 'totp')) methods.push('totp');
  const passkeys = factors.filter((f) => f.kind === 'passkey');
  let passkeyOptions: Record<string, unknown> | undefined;
  let webauthn: string | null = null;
  if (passkeys.length > 0) {
    methods.push('passkey');
    const options = await authenticationOptions(relyingParty(ctx.runtime.publicUrl), passkeys);
    webauthn = options.challenge;
    passkeyOptions = options as unknown as Record<string, unknown>;
  }
  if ((await recoveryCodesLeft(tx, personId)) > 0) methods.push('recovery');
  const challenge = await openChallenge(tx, ctx.runtime.now(), { workspaceId, personId, purpose: 'signin', webauthn });
  return { authenticated: false, mfaRequired: true, challenge, methods, ...(passkeyOptions ? { passkeyOptions } : {}) };
}
