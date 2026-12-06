import { createHash, randomBytes } from 'node:crypto';
import type { PluginTx } from '@manythreads/sdk';
import type { MfaFactor, MfaFactorKind } from '@manythreads/shared';
import { RECOVERY_CODE_COUNT, hashRecoveryCode, newRecoveryCode } from './recovery.ts';

/** How long an open second step or a passkey challenge lives, and how many wrong answers one challenge allows. */
export const CHALLENGE_MINUTES = 5;
export const CHALLENGE_TRIES = 5;

export type ChallengePurpose = 'signin' | 'passkey_register' | 'passkey_signin';

const sha = (text: string): Buffer => createHash('sha256').update(text).digest();

export interface ChallengeRow {
  tokenHash: Buffer;
  workspaceId: string;
  personId: string | null;
  purpose: ChallengePurpose;
  webauthn: string | null;
  tries: number;
}

/** Opens a challenge and returns its token (shown to the browser once; only the hash is kept). Old rows are swept on the way. */
export async function openChallenge(
  tx: PluginTx,
  now: Date,
  input: { workspaceId: string; personId: string | null; purpose: ChallengePurpose; webauthn?: string | null },
): Promise<string> {
  await tx.query('DELETE FROM app.mfa_challenges WHERE expires_at <= $1', [now]);
  const token = randomBytes(32).toString('base64url');
  await tx.query(
    `INSERT INTO app.mfa_challenges (token_hash, workspace_id, person_id, purpose, webauthn, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [sha(token), input.workspaceId, input.personId, input.purpose, input.webauthn ?? null, now, new Date(now.getTime() + CHALLENGE_MINUTES * 60_000)],
  );
  return token;
}

/** The live challenge for a token and purpose, or null (unknown, expired, used up, or of another purpose). */
export async function findChallenge(tx: PluginTx, now: Date, token: string, purpose: ChallengePurpose): Promise<ChallengeRow | null> {
  const res = await tx.query<{ token_hash: Buffer; workspace_id: string; person_id: string | null; purpose: ChallengePurpose; webauthn: string | null; tries: number }>(
    `SELECT token_hash, workspace_id, person_id, purpose, webauthn, tries FROM app.mfa_challenges
      WHERE token_hash = $1 AND purpose = $2 AND expires_at > $3 AND tries < $4`,
    [sha(token), purpose, now, CHALLENGE_TRIES],
  );
  const r = res.rows[0];
  return r ? { tokenHash: r.token_hash, workspaceId: r.workspace_id, personId: r.person_id, purpose: r.purpose, webauthn: r.webauthn, tries: r.tries } : null;
}

export const bumpChallenge = (tx: PluginTx, row: ChallengeRow): Promise<unknown> => tx.query('UPDATE app.mfa_challenges SET tries = tries + 1 WHERE token_hash = $1', [row.tokenHash]);
export const closeChallenge = (tx: PluginTx, row: ChallengeRow): Promise<unknown> => tx.query('DELETE FROM app.mfa_challenges WHERE token_hash = $1', [row.tokenHash]);
/** Sets (or replaces) the WebAuthn challenge a second step expects, so a browser may ask for options again. */
export const setChallengeWebauthn = (tx: PluginTx, row: ChallengeRow, webauthn: string): Promise<unknown> => tx.query('UPDATE app.mfa_challenges SET webauthn = $2 WHERE token_hash = $1', [row.tokenHash, webauthn]);

export interface FactorRow {
  id: string;
  workspaceId: string;
  personId: string;
  kind: MfaFactorKind;
  label: string;
  secretId: string | null;
  credentialId: string | null;
  publicKey: Buffer | null;
  counter: number;
  transports: string[];
  createdAt: Date;
  verifiedAt: Date | null;
  lastUsedAt: Date | null;
  lastStep: number | null;
}

type RawFactor = {
  id: string;
  workspace_id: string;
  person_id: string;
  kind: MfaFactorKind;
  label: string;
  secret_id: string | null;
  credential_id: string | null;
  public_key: Buffer | null;
  counter: string;
  transports: string[];
  created_at: Date;
  verified_at: Date | null;
  last_used_at: Date | null;
  last_step: string | null;
};

const COLUMNS = 'id, workspace_id, person_id, kind, label, secret_id, credential_id, public_key, counter, transports, created_at, verified_at, last_used_at, last_step';
const toFactor = (r: RawFactor): FactorRow => ({
  id: r.id,
  workspaceId: r.workspace_id,
  personId: r.person_id,
  kind: r.kind,
  label: r.label,
  secretId: r.secret_id,
  credentialId: r.credential_id,
  publicKey: r.public_key,
  counter: Number(r.counter),
  transports: r.transports,
  createdAt: r.created_at,
  verifiedAt: r.verified_at,
  lastUsedAt: r.last_used_at,
  lastStep: r.last_step === null ? null : Number(r.last_step),
});

/** The person's factors that count (a totp the person never confirmed does not). */
export async function verifiedFactors(tx: PluginTx, personId: string): Promise<FactorRow[]> {
  const res = await tx.query<RawFactor>(`SELECT ${COLUMNS} FROM app.mfa_factors WHERE person_id = $1 AND verified_at IS NOT NULL ORDER BY created_at, id`, [personId]);
  return res.rows.map(toFactor);
}

export async function factorById(tx: PluginTx, personId: string, id: string): Promise<FactorRow | null> {
  const res = await tx.query<RawFactor>(`SELECT ${COLUMNS} FROM app.mfa_factors WHERE person_id = $1 AND id = $2`, [personId, id]);
  return res.rows[0] ? toFactor(res.rows[0]) : null;
}

export async function factorByCredential(tx: PluginTx, credentialId: string): Promise<FactorRow | null> {
  const res = await tx.query<RawFactor>(`SELECT ${COLUMNS} FROM app.mfa_factors WHERE credential_id = $1 AND verified_at IS NOT NULL`, [credentialId]);
  return res.rows[0] ? toFactor(res.rows[0]) : null;
}

export const toView = (f: FactorRow): MfaFactor => ({ id: f.id, kind: f.kind, label: f.label, createdAt: f.createdAt.toISOString(), lastUsedAt: f.lastUsedAt?.toISOString() ?? null });

export async function recoveryCodesLeft(tx: PluginTx, personId: string): Promise<number> {
  const res = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM app.mfa_recovery_codes WHERE person_id = $1 AND used_at IS NULL', [personId]);
  return res.rows[0]?.n ?? 0;
}

/** Replaces the person's recovery codes with a new set and returns the codes (the only time they are readable). */
export async function makeRecoveryCodes(tx: PluginTx, personId: string, now: Date): Promise<string[]> {
  await tx.query('DELETE FROM app.mfa_recovery_codes WHERE person_id = $1', [personId]);
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  for (const code of codes) {
    await tx.query('INSERT INTO app.mfa_recovery_codes (person_id, code_hash, created_at) VALUES ($1, $2, $3)', [personId, hashRecoveryCode(code), now]);
  }
  return codes;
}

/** Spends one recovery code. False when it is wrong or was used already (one UPDATE decides, so two tabs cannot both use it). */
export async function spendRecoveryCode(tx: PluginTx, personId: string, code: string, now: Date): Promise<boolean> {
  const res = await tx.query('UPDATE app.mfa_recovery_codes SET used_at = $3 WHERE person_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING 1', [personId, hashRecoveryCode(code), now]);
  return res.rows.length > 0;
}

/** Whether the workspace makes a second factor mandatory. */
export async function workspaceRequiresMfa(tx: PluginTx, workspaceId: string): Promise<boolean> {
  const res = await tx.query<{ v: string | null }>("SELECT settings ->> 'mfaRequired' AS v FROM app.workspaces WHERE id = $1", [workspaceId]);
  return res.rows[0]?.v === 'true';
}

export async function hasPasskey(tx: PluginTx, personId: string): Promise<boolean> {
  const res = await tx.query("SELECT 1 FROM app.mfa_factors WHERE person_id = $1 AND kind = 'passkey' AND verified_at IS NOT NULL LIMIT 1", [personId]);
  return res.rows.length > 0;
}
