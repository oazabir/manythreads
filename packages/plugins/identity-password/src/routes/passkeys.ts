import type { HttpResponse } from '@manythreads/sdk';
import { HttpError, lockedError } from '@manythreads/sdk';
import {
  ConfirmFactorResponse,
  PasskeyRegisterOptionsResponse,
  PasskeyRegisterRequest,
  PasskeySignInOptionsResponse,
  PasskeySignInRequest,
  SignInOutcome,
  abuseLimit,
  passkeyRegisterOptionsRoute,
  passkeyRegisterRoute,
  passkeySignInOptionsRoute,
  passkeySignInRoute,
} from '@manythreads/shared';
import { errorBody, requireSession, type Ctx } from '../accounts.ts';
import { emitAudit } from '../audit.ts';
import { startSession } from '../mfa/session.ts';
import {
  closeChallenge,
  bumpChallenge,
  factorByCredential,
  findChallenge,
  makeRecoveryCodes,
  openChallenge,
  recoveryCodesLeft,
  toView,
  verifiedFactors,
  factorById,
} from '../mfa/store.ts';
import { authenticationOptions, registrationOptions, relyingParty, verifyAuthentication, verifyRegistration } from '../mfa/webauthn.ts';
import type { MfaLocks } from './mfa.ts';

/**
 * Passkeys: a person saves one while signed in (usually offered right after a password sign-in), and later signs in with it alone or uses it as the second step.
 * The browser does the cryptography (`navigator.credentials`); the server keeps the public key and a counter, never anything that could sign.
 */
export function registerPasskeyRoutes(ctx: Ctx, locks: MfaLocks): void {
  const rp = () => relyingParty(ctx.runtime.publicUrl);

  ctx.http.route({
    method: passkeyRegisterOptionsRoute.method,
    path: passkeyRegisterOptionsRoute.path,
    rateLimit: abuseLimit(passkeyRegisterOptionsRoute.method, passkeyRegisterOptionsRoute.path),
    schema: { response: PasskeyRegisterOptionsResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const out = await ctx.identity.runAsSystem(
        async (tx) => {
          const person = await tx.query<{ primary_email: string; display_name: string }>('SELECT primary_email, display_name FROM app.people WHERE id = $1', [me.personId]);
          const p = person.rows[0];
          if (!p) throw new HttpError(404, 'not_found', 'No such person.');
          const existing = (await verifiedFactors(tx, me.personId)).filter((f) => f.kind === 'passkey');
          const options = await registrationOptions(rp(), { id: me.personId, email: p.primary_email, name: p.display_name }, existing);
          const challenge = await openChallenge(tx, ctx.runtime.now(), { workspaceId: me.workspaceId, personId: me.personId, purpose: 'passkey_register', webauthn: options.challenge });
          return { challenge, options: options as unknown as Record<string, unknown> };
        },
        { workspaceId: me.workspaceId },
      );
      return { body: out };
    },
  });

  ctx.http.route({
    method: passkeyRegisterRoute.method,
    path: passkeyRegisterRoute.path,
    rateLimit: abuseLimit(passkeyRegisterRoute.method, passkeyRegisterRoute.path),
    schema: { body: PasskeyRegisterRequest, response: ConfirmFactorResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = PasskeyRegisterRequest.parse(req.body);
      const now = ctx.runtime.now();
      const out = await ctx.identity.runAsSystem(
        async (tx) => {
          const row = await findChallenge(tx, now, body.challenge, 'passkey_register');
          if (!row || row.personId !== me.personId || !row.webauthn) return 'expired' as const;
          let made: Awaited<ReturnType<typeof verifyRegistration>> = null;
          try {
            made = await verifyRegistration(rp(), body.response, row.webauthn);
          } catch {
            made = null;
          }
          if (!made) {
            await bumpChallenge(tx, row);
            return 'refused' as const;
          }
          await closeChallenge(tx, row);
          if (await factorByCredential(tx, made.credentialId)) return 'duplicate' as const;
          const first = (await verifiedFactors(tx, me.personId)).length === 0;
          const inserted = await tx.query<{ id: string }>(
            `INSERT INTO app.mfa_factors (workspace_id, person_id, kind, label, credential_id, public_key, counter, transports, verified_at, last_used_at)
             VALUES ($1, $2, 'passkey', $3, $4, $5, $6, $7, $8, $8) RETURNING id`,
            [me.workspaceId, me.personId, body.label, made.credentialId, made.publicKey, made.counter, made.transports, now],
          );
          const recoveryCodes = first || (await recoveryCodesLeft(tx, me.personId)) === 0 ? await makeRecoveryCodes(tx, me.personId, now) : null;
          await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: me.workspaceId, personId: me.personId, action: 'factor_added', kind: 'passkey', ip: req.ip });
          const factor = await factorById(tx, me.personId, inserted.rows[0]!.id);
          return { factor: toView(factor!), recoveryCodes };
        },
        { workspaceId: me.workspaceId },
      );
      if (out === 'expired') throw new HttpError(400, 'validation_failed', 'That passkey request has expired. Try again.');
      if (out === 'refused') throw new HttpError(400, 'validation_failed', 'This device did not make a usable passkey. Try again.');
      if (out === 'duplicate') throw new HttpError(409, 'conflict', 'This passkey is saved already.');
      return { body: out };
    },
  });

  ctx.http.route({
    method: passkeySignInOptionsRoute.method,
    path: passkeySignInOptionsRoute.path,
    public: true,
    rateLimit: abuseLimit(passkeySignInOptionsRoute.method, passkeySignInOptionsRoute.path),
    rateLimitBy: 'address',
    schema: { response: PasskeySignInOptionsResponse },
    handler: async (): Promise<HttpResponse> => {
      const out = await ctx.identity.runAsSystem(async (tx) => {
        // one workspace per instance today; the passkey names its own person, so the workspace is read from it at the verify step
        const ws = await tx.query<{ id: string }>('SELECT id FROM app.workspaces ORDER BY created_at, id LIMIT 1');
        const workspaceId = ws.rows[0]?.id;
        if (!workspaceId) return null;
        const options = await authenticationOptions(rp(), []);
        const challenge = await openChallenge(tx, ctx.runtime.now(), { workspaceId, personId: null, purpose: 'passkey_signin', webauthn: options.challenge });
        return { challenge, options: options as unknown as Record<string, unknown> };
      });
      if (!out) return { status: 404, body: errorBody('not_found', 'This site has no workspace yet.') };
      return { body: out };
    },
  });

  ctx.http.route({
    method: passkeySignInRoute.method,
    path: passkeySignInRoute.path,
    public: true,
    rateLimit: abuseLimit(passkeySignInRoute.method, passkeySignInRoute.path),
    rateLimitBy: 'address',
    schema: { body: PasskeySignInRequest, response: SignInOutcome },
    handler: async (req): Promise<HttpResponse> => {
      const body = PasskeySignInRequest.parse(req.body);
      const refused = { status: 401, body: errorBody('unauthenticated', 'That passkey did not work. Use your password instead.') } as const;
      const now = ctx.runtime.now();
      const credId = typeof body.response['id'] === 'string' ? body.response['id'] : '';
      const found = await ctx.identity.runAsSystem(async (tx) => {
        const row = await findChallenge(tx, now, body.challenge, 'passkey_signin');
        if (!row || !row.webauthn) return null;
        const factor = credId ? await factorByCredential(tx, credId) : null;
        const person = factor ? await tx.query<{ status: string }>('SELECT status FROM app.people WHERE id = $1', [factor.personId]) : null;
        return { row, factor, active: person?.rows[0]?.status === 'active' };
      });
      if (!found) return refused;
      const { row, factor } = found;
      if (!factor || !found.active) {
        await ctx.identity.runAsSystem((tx) => bumpChallenge(tx, row));
        return refused;
      }
      const guess = locks.secondStep.begin(factor.personId);
      if (guess.locked) throw lockedError(guess, 'passkey attempts');
      try {
        let counter: number | null = null;
        try {
          counter = await verifyAuthentication(rp(), body.response, row.webauthn!, factor);
        } catch {
          counter = null;
        }
        const ok = await ctx.identity.runAsSystem(
          async (tx) => {
            const live = await tx.query('SELECT 1 FROM app.mfa_challenges WHERE token_hash = $1 AND expires_at > $2 FOR UPDATE', [row.tokenHash, now]);
            if (live.rows.length === 0) return false;
            if (counter === null) {
              await bumpChallenge(tx, row);
              await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: factor.workspaceId, personId: factor.personId, action: 'second_step_failed', kind: 'passkey', ip: req.ip });
              return false;
            }
            await closeChallenge(tx, row);
            await tx.query('UPDATE app.mfa_factors SET counter = $2, last_used_at = $3 WHERE id = $1', [factor.id, counter, now]);
            return true;
          },
          { workspaceId: factor.workspaceId },
        );
        if (!ok) {
          if (counter === null) locks.secondStep.fail(factor.personId);
          return refused;
        }
        locks.secondStep.reset(factor.personId);
        return await startSession(ctx, req, { workspaceId: factor.workspaceId, personId: factor.personId }, 'passkey');
      } finally {
        locks.secondStep.end(factor.personId);
      }
    },
  });
}

