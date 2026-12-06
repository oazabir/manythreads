import type { HttpResponse, Lockout } from '@manythreads/sdk';
import { HttpError, lockedError } from '@manythreads/sdk';
import {
  BeginTotpRequest,
  BeginTotpResponse,
  ConfirmFactorResponse,
  ConfirmTotpRequest,
  MfaPasskeyOptionsRequest,
  MfaPasskeyOptionsResponse,
  MfaStatus,
  NewRecoveryCodesResponse,
  RemoveFactorRequest,
  RemoveFactorResponse,
  SignInOutcome,
  VerifyMfaRequest,
  abuseLimit,
  beginTotpRoute,
  confirmTotpRoute,
  getMfaRoute,
  mfaPasskeyOptionsRoute,
  newRecoveryCodesRoute,
  removeFactorRoute,
  verifyMfaRoute,
} from '@manythreads/shared';
import type { PluginTx } from '@manythreads/sdk';
import { errorBody, requireSession, type Ctx } from '../accounts.ts';
import { emitAudit } from '../audit.ts';
import { normalizeRecoveryCode } from '../mfa/recovery.ts';
import { startSession } from '../mfa/session.ts';
import {
  bumpChallenge,
  closeChallenge,
  factorById,
  findChallenge,
  makeRecoveryCodes,
  recoveryCodesLeft,
  setChallengeWebauthn,
  spendRecoveryCode,
  toView,
  verifiedFactors,
  workspaceRequiresMfa,
} from '../mfa/store.ts';
import { newTotpSecret, otpauthUrl, verifyTotp } from '../mfa/totp.ts';
import { authenticationOptions, relyingParty, verifyAuthentication } from '../mfa/webauthn.ts';

export interface MfaLocks {
  /** Wrong second-step answers per person. */
  secondStep: Lockout;
  /** Wrong codes while adding a factor, per person. */
  confirm: Lockout;
  /** Wrong passwords while removing a factor or making recovery codes, per person. */
  password: Lockout;
}

/** Checks the person's password inside the open transaction (the caller holds a lock on the guesses). */
async function passwordIs(ctx: Ctx, tx: PluginTx, personId: string, password: string, wrong: Lockout): Promise<void> {
  const row = await tx.query<{ hash: string }>('SELECT hash FROM app.password_credentials WHERE person_id = $1', [personId]);
  const hash = row.rows[0]?.hash;
  if (!hash) throw new HttpError(400, 'validation_failed', 'This account has no password, so there is nothing to confirm it with.');
  if (!(await ctx.identity.verifyPassword(hash, password))) {
    wrong.fail(personId);
    throw new HttpError(400, 'validation_failed', 'Your password is incorrect.');
  }
}

const fresh = (ctx: Ctx, req: { ip?: string }) => ({ now: ctx.runtime.now(), ip: req.ip ?? null });

/**
 * The second sign-in step and the person's own factors.
 *
 * - `GET /api/auth/mfa` lists the factors and says whether the workspace requires one.
 * - `POST /api/auth/mfa/totp/begin|confirm` adds an authenticator app: the secret is made and stored sealed, and counts only after one correct code.
 * - `POST /api/auth/mfa/factors/:id/remove` and `POST /api/auth/mfa/recovery-codes` ask for the password again. A person the workspace obliges keeps at least one factor.
 * - `POST /api/auth/mfa/verify` finishes a sign-in: a code from the app, a recovery code, or a passkey answer. A challenge allows 5 wrong tries; 10 wrong per person in
 *   15 minutes lock the second step for 15 minutes. A code is accepted once only.
 */
export function registerMfaRoutes(ctx: Ctx, locks: MfaLocks): void {
  const rp = () => relyingParty(ctx.runtime.publicUrl);

  ctx.http.route({
    method: getMfaRoute.method,
    path: getMfaRoute.path,
    rateLimit: abuseLimit(getMfaRoute.method, getMfaRoute.path),
    schema: { response: MfaStatus },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = await ctx.identity.runAsSystem(
        async (tx) => {
          const factors = await verifiedFactors(tx, me.personId);
          const hasPassword = (await tx.query('SELECT 1 FROM app.password_credentials WHERE person_id = $1', [me.personId])).rows.length > 0;
          return {
            factors: factors.map(toView),
            recoveryCodesLeft: await recoveryCodesLeft(tx, me.personId),
            required: await workspaceRequiresMfa(tx, me.workspaceId),
            hasPassword,
          };
        },
        { workspaceId: me.workspaceId },
      );
      return { body };
    },
  });

  ctx.http.route({
    method: beginTotpRoute.method,
    path: beginTotpRoute.path,
    rateLimit: abuseLimit(beginTotpRoute.method, beginTotpRoute.path),
    schema: { body: BeginTotpRequest, response: BeginTotpResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = BeginTotpRequest.parse(req.body ?? {});
      const out = await ctx.identity.runAsSystem(
        async (tx) => {
          const person = await tx.query<{ primary_email: string }>('SELECT primary_email FROM app.people WHERE id = $1', [me.personId]);
          const email = person.rows[0]?.primary_email;
          if (!email) throw new HttpError(404, 'not_found', 'No such person.');
          // an authenticator app the person began and never confirmed is dropped, so the list does not collect abandoned ones
          const stale = await tx.query<{ secret_id: string }>("DELETE FROM app.mfa_factors WHERE person_id = $1 AND kind = 'totp' AND verified_at IS NULL RETURNING secret_id", [me.personId]);
          for (const s of stale.rows) await ctx.secrets.delete(tx, s.secret_id);
          const secret = newTotpSecret();
          const secretId = await ctx.secrets.put(tx, secret);
          const row = await tx.query<{ id: string }>(
            `INSERT INTO app.mfa_factors (workspace_id, person_id, kind, label, secret_id) VALUES ($1, $2, 'totp', $3, $4) RETURNING id`,
            [me.workspaceId, me.personId, body.label, secretId],
          );
          return { id: row.rows[0]!.id, secret, otpauthUrl: otpauthUrl(secret, email, 'manythreads') };
        },
        { workspaceId: me.workspaceId },
      );
      return { body: out };
    },
  });

  ctx.http.route({
    method: confirmTotpRoute.method,
    path: confirmTotpRoute.path,
    rateLimit: abuseLimit(confirmTotpRoute.method, confirmTotpRoute.path),
    schema: { body: ConfirmTotpRequest, response: ConfirmFactorResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = ConfirmTotpRequest.parse(req.body);
      const guess = locks.confirm.begin(me.personId);
      if (guess.locked) throw lockedError(guess, 'code guesses');
      try {
        const { now, ip } = fresh(ctx, req);
        const out = await ctx.identity.runAsSystem(
          async (tx) => {
            const factor = await factorById(tx, me.personId, body.id);
            if (!factor || factor.kind !== 'totp' || factor.verifiedAt || !factor.secretId) throw new HttpError(404, 'not_found', 'No authenticator app is waiting to be confirmed. Start again.');
            const secret = await ctx.secrets.get(tx, factor.secretId);
            const step = verifyTotp(secret, body.code, now, null);
            if (step === null) {
              locks.confirm.fail(me.personId);
              return null;
            }
            const first = (await verifiedFactors(tx, me.personId)).length === 0;
            await tx.query('UPDATE app.mfa_factors SET verified_at = $2, last_used_at = $2, last_step = $3 WHERE id = $1', [factor.id, now, step]);
            const recoveryCodes = first || (await recoveryCodesLeft(tx, me.personId)) === 0 ? await makeRecoveryCodes(tx, me.personId, now) : null;
            await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: me.workspaceId, personId: me.personId, action: 'factor_added', kind: 'totp', ip });
            const done = await factorById(tx, me.personId, factor.id);
            return { factor: toView(done!), recoveryCodes };
          },
          { workspaceId: me.workspaceId },
        );
        if (!out) throw new HttpError(400, 'validation_failed', 'That code is not right. Check the app and try the new one.');
        locks.confirm.reset(me.personId);
        return { body: out };
      } finally {
        locks.confirm.end(me.personId);
      }
    },
  });

  ctx.http.route({
    method: removeFactorRoute.method,
    path: removeFactorRoute.path,
    rateLimit: abuseLimit(removeFactorRoute.method, removeFactorRoute.path),
    schema: { body: RemoveFactorRequest, response: RemoveFactorResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = RemoveFactorRequest.parse(req.body);
      const id = String(req.params['id'] ?? '');
      const guess = locks.password.begin(me.personId);
      if (guess.locked) throw lockedError(guess, 'password guesses');
      try {
        const { ip } = fresh(ctx, req);
        await ctx.identity.runAsSystem(
          async (tx) => {
            await passwordIs(ctx, tx, me.personId, body.password, locks.password);
            // serialize with other changes of this person's factors
            await tx.query('SELECT id FROM app.people WHERE id = $1 FOR UPDATE', [me.personId]);
            const factor = await factorById(tx, me.personId, id);
            if (!factor) throw new HttpError(404, 'not_found', 'No such factor.');
            const others = (await verifiedFactors(tx, me.personId)).filter((f) => f.id !== factor.id);
            if (others.length === 0 && factor.verifiedAt && (await workspaceRequiresMfa(tx, me.workspaceId))) {
              throw new HttpError(409, 'conflict', 'Your workspace requires a second sign-in step, so keep at least one. Add another first, then remove this one.');
            }
            await tx.query('DELETE FROM app.mfa_factors WHERE id = $1', [factor.id]);
            if (factor.secretId) await ctx.secrets.delete(tx, factor.secretId);
            // the last factor gone: the recovery codes have nothing to recover
            if (others.length === 0) await tx.query('DELETE FROM app.mfa_recovery_codes WHERE person_id = $1', [me.personId]);
            if (factor.verifiedAt) await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: me.workspaceId, personId: me.personId, action: 'factor_removed', kind: factor.kind, ip });
          },
          { workspaceId: me.workspaceId },
        );
        locks.password.reset(me.personId);
        return { body: { ok: true } };
      } finally {
        locks.password.end(me.personId);
      }
    },
  });

  ctx.http.route({
    method: newRecoveryCodesRoute.method,
    path: newRecoveryCodesRoute.path,
    rateLimit: abuseLimit(newRecoveryCodesRoute.method, newRecoveryCodesRoute.path),
    schema: { body: RemoveFactorRequest, response: NewRecoveryCodesResponse },
    handler: async (req): Promise<HttpResponse> => {
      const me = requireSession(req);
      const body = RemoveFactorRequest.parse(req.body);
      const guess = locks.password.begin(me.personId);
      if (guess.locked) throw lockedError(guess, 'password guesses');
      try {
        const { now, ip } = fresh(ctx, req);
        const recoveryCodes = await ctx.identity.runAsSystem(
          async (tx) => {
            await passwordIs(ctx, tx, me.personId, body.password, locks.password);
            if ((await verifiedFactors(tx, me.personId)).length === 0) throw new HttpError(409, 'conflict', 'Add an authenticator app or a passkey first; recovery codes stand in for them.');
            const codes = await makeRecoveryCodes(tx, me.personId, now);
            await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: me.workspaceId, personId: me.personId, action: 'recovery_codes_made', kind: null, ip });
            return codes;
          },
          { workspaceId: me.workspaceId },
        );
        locks.password.reset(me.personId);
        return { body: { recoveryCodes } };
      } finally {
        locks.password.end(me.personId);
      }
    },
  });

  // ---- the second step of a sign-in (public: nobody has a session yet) ----

  ctx.http.route({
    method: mfaPasskeyOptionsRoute.method,
    path: mfaPasskeyOptionsRoute.path,
    public: true,
    rateLimit: abuseLimit(mfaPasskeyOptionsRoute.method, mfaPasskeyOptionsRoute.path),
    rateLimitBy: 'address',
    schema: { body: MfaPasskeyOptionsRequest, response: MfaPasskeyOptionsResponse },
    handler: async (req): Promise<HttpResponse> => {
      const body = MfaPasskeyOptionsRequest.parse(req.body);
      const out = await ctx.identity.runAsSystem(async (tx) => {
        const row = await findChallenge(tx, ctx.runtime.now(), body.challenge, 'signin');
        if (!row?.personId) return null;
        const passkeys = (await verifiedFactors(tx, row.personId)).filter((f) => f.kind === 'passkey');
        if (passkeys.length === 0) return null;
        const options = await authenticationOptions(rp(), passkeys);
        await setChallengeWebauthn(tx, row, options.challenge);
        return options as unknown as Record<string, unknown>;
      });
      if (!out) return { status: 401, body: errorBody('unauthenticated', 'This sign-in has expired. Start again.') };
      return { body: { passkeyOptions: out } };
    },
  });

  ctx.http.route({
    method: verifyMfaRoute.method,
    path: verifyMfaRoute.path,
    public: true,
    rateLimit: abuseLimit(verifyMfaRoute.method, verifyMfaRoute.path),
    rateLimitBy: 'address',
    schema: { body: VerifyMfaRequest, response: SignInOutcome },
    handler: async (req): Promise<HttpResponse> => {
      const body = VerifyMfaRequest.parse(req.body);
      const gone = { status: 401, body: errorBody('unauthenticated', 'This sign-in has expired. Start again.') } as const;
      const now = ctx.runtime.now();

      const row = await ctx.identity.runAsSystem((tx) => findChallenge(tx, now, body.challenge, 'signin'));
      if (!row?.personId) return gone;
      const personId = row.personId;
      const guess = locks.secondStep.begin(personId);
      if (guess.locked) throw lockedError(guess, 'second-step attempts');
      try {
        const outcome = await ctx.identity.runAsSystem(
          async (tx): Promise<'ok' | 'wrong' | 'gone'> => {
            // one winner per challenge: the row is read again under a lock, so two tabs cannot both spend it
            const lock = await tx.query('SELECT 1 FROM app.mfa_challenges WHERE token_hash = $1 AND expires_at > $2 AND tries < 5 FOR UPDATE', [row.tokenHash, now]);
            if (lock.rows.length === 0) return 'gone';
            const factors = await verifiedFactors(tx, personId);
            let good = false;
            if (body.code !== undefined) {
              for (const f of factors.filter((x) => x.kind === 'totp' && x.secretId)) {
                const step = verifyTotp(await ctx.secrets.get(tx, f.secretId!), body.code, now, f.lastStep);
                if (step !== null) {
                  const used = await tx.query('UPDATE app.mfa_factors SET last_step = $2, last_used_at = $3 WHERE id = $1 AND (last_step IS NULL OR last_step < $2) RETURNING 1', [f.id, step, now]);
                  good = used.rows.length > 0;
                  break;
                }
              }
            } else if (body.recoveryCode !== undefined) {
              if (normalizeRecoveryCode(body.recoveryCode).length >= 8) good = await spendRecoveryCode(tx, personId, body.recoveryCode, now);
            } else if (body.passkey !== undefined) {
              const credId = typeof body.passkey['id'] === 'string' ? body.passkey['id'] : '';
              const f = factors.find((x) => x.kind === 'passkey' && x.credentialId === credId);
              if (f && row.webauthn) {
                try {
                  const counter = await verifyAuthentication(rp(), body.passkey, row.webauthn, f);
                  if (counter !== null) {
                    await tx.query('UPDATE app.mfa_factors SET counter = $2, last_used_at = $3 WHERE id = $1', [f.id, counter, now]);
                    good = true;
                  }
                } catch {
                  good = false;
                }
              }
            }
            if (!good) {
              await bumpChallenge(tx, row);
              return 'wrong';
            }
            await closeChallenge(tx, row);
            return 'ok';
          },
          { workspaceId: row.workspaceId },
        );
        if (outcome === 'gone') return gone;
        if (outcome === 'wrong') {
          const tripped = locks.secondStep.fail(personId).locked;
          await ctx.identity.runAsSystem(
            async (tx) => {
              await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: row.workspaceId, personId, action: 'second_step_failed', kind: null, ip: req.ip });
              if (tripped) await emitAudit(ctx, tx, { type: 'identity.mfa.changed', workspaceId: row.workspaceId, personId, action: 'locked', kind: null, ip: req.ip });
            },
            { workspaceId: row.workspaceId },
          );
          return { status: 401, body: errorBody('unauthenticated', 'That code is not right. Try again, or use a recovery code.') };
        }
        locks.secondStep.reset(personId);
        return await startSession(ctx, req, { workspaceId: row.workspaceId, personId }, 'password');
      } finally {
        locks.secondStep.end(personId);
      }
    },
  });
}
