import { withSystem } from '@manythreads/kernel';
import { ErrorEnvelope, GetSessionResponse, MfaRequired } from '@manythreads/shared';
import { createApiClient, createPersonas, startTestServer, NADIA, OMAR, PERSONA_PASSWORD, PRIYA, RAFI, SAMEERA, TARIQ, type TestServer } from '@manythreads/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepOf, totpAt } from '../src/mfa/totp.ts';

const errorOf = async (res: Response) => ErrorEnvelope.parse(await res.json()).error;
type Client = ReturnType<typeof createApiClient>;

let s: TestServer;
beforeAll(async () => {
  s = await startTestServer({ publicUrl: 'https://manythreads.example' });
  await createPersonas(s.db);
}, 120_000);
afterAll(async () => {
  await s.close();
});

async function sql<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withSystem(async (tx) => (await tx.query(text, values)).rows as T[], { pool: s.pools.system });
}

const signedIn = async (email: string): Promise<Client> => {
  const c = createApiClient(s.url);
  expect((await c.signIn(email, PERSONA_PASSWORD)).status).toBe(200);
  return c;
};
const sessionOf = async (c: Client) => GetSessionResponse.parse(await (await c.get('/api/session')).json());

/** Adds an authenticator app for a signed-in person, as the browser does: begin, then confirm with the code of the current step. */
async function addTotp(c: Client): Promise<{ secret: string; recoveryCodes: string[]; id: string }> {
  const begin = await c.post('/api/auth/mfa/totp/begin', { label: 'Phone' });
  expect(begin.status).toBe(200);
  const { id, secret, otpauthUrl } = (await begin.json()) as { id: string; secret: string; otpauthUrl: string };
  expect(otpauthUrl).toContain(`secret=${secret}`);
  const confirm = await c.post('/api/auth/mfa/totp/confirm', { id, code: totpAt(secret, stepOf(new Date())) });
  expect(confirm.status).toBe(200);
  const out = (await confirm.json()) as { factor: { kind: string; label: string }; recoveryCodes: string[] | null };
  expect(out.factor).toMatchObject({ kind: 'totp', label: 'Phone' });
  return { secret, id, recoveryCodes: out.recoveryCodes ?? [] };
}

describe('an authenticator app', () => {
  it('starts as nothing, counts only after one correct code, and the first one brings ten recovery codes', async () => {
    const c = await signedIn(NADIA.email);
    expect(await (await c.get('/api/auth/mfa')).json()).toMatchObject({ factors: [], recoveryCodesLeft: 0, required: false, hasPassword: true });

    const begin = (await (await c.post('/api/auth/mfa/totp/begin', {})).json()) as { id: string; secret: string };
    // not confirmed yet: no factor, and a wrong code does not make it one
    expect(((await (await c.get('/api/auth/mfa')).json()) as { factors: unknown[] }).factors).toEqual([]);
    const wrong = await c.post('/api/auth/mfa/totp/confirm', { id: begin.id, code: '000000' });
    expect(wrong.status).toBe(400);
    expect((await errorOf(wrong)).message).toContain('not right');

    const done = await addTotp(c);
    expect(done.recoveryCodes).toHaveLength(10);
    const status = (await (await c.get('/api/auth/mfa')).json()) as { factors: Array<Record<string, unknown>>; recoveryCodesLeft: number };
    expect(status.recoveryCodesLeft).toBe(10);
    expect(status.factors).toHaveLength(1);
    // nothing secret is shown back
    expect(JSON.stringify(status)).not.toContain(done.secret);
    expect(Object.keys(status.factors[0]!).sort()).toEqual(['createdAt', 'id', 'kind', 'label', 'lastUsedAt']);
    // the secret is stored sealed, never in the factor row
    const rows = await sql<{ secret_id: string | null }>("SELECT secret_id FROM app.mfa_factors WHERE kind = 'totp'");
    expect(rows[0]?.secret_id).toBeTruthy();
    expect(JSON.stringify(await sql('SELECT * FROM app.mfa_factors'))).not.toContain(done.secret);
  });

  it('is asked for after the password: no session until the second step is done, a code works once, a wrong one does not', async () => {
    const setup = await signedIn(RAFI.email);
    const { secret } = await addTotp(setup);

    const c = createApiClient(s.url);
    const res = await c.signIn(RAFI.email, PERSONA_PASSWORD);
    expect(res.status).toBe(200);
    const open = MfaRequired.parse(await res.json());
    expect(open.methods).toEqual(['totp', 'recovery']);
    expect(c.lastSetCookies.some((x) => x.includes('session='))).toBe(false);
    expect((await c.get('/api/auth/sessions')).status).toBe(401);

    const wrong = await c.post('/api/auth/mfa/verify', { challenge: open.challenge, code: '123456' });
    expect(wrong.status).toBe(401);
    expect((await errorOf(wrong)).message).toContain('not right');

    // the setup already used the current step, so the next one is what a person would type
    const code = totpAt(secret, stepOf(new Date()) + 1);
    const ok = await c.post('/api/auth/mfa/verify', { challenge: open.challenge, code });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ authenticated: true, person: { email: RAFI.email } });
    expect((await sessionOf(c)).authenticated).toBe(true);

    // the same code again, on a new sign-in, is refused (it was used)
    const again = createApiClient(s.url);
    const open2 = MfaRequired.parse(await (await again.signIn(RAFI.email, PERSONA_PASSWORD)).json());
    expect((await again.post('/api/auth/mfa/verify', { challenge: open2.challenge, code })).status).toBe(401);
    // and the challenge that was used cannot be used again
    expect((await c.post('/api/auth/mfa/verify', { challenge: open.challenge, code: totpAt(secret, stepOf(new Date()) + 1) })).status).toBe(401);
  });

  it('a challenge allows five wrong tries and then ends; a made-up one is refused the same way', async () => {
    const setup = await signedIn(SAMEERA.email);
    const { secret } = await addTotp(setup);
    const c = createApiClient(s.url);
    const open = MfaRequired.parse(await (await c.signIn(SAMEERA.email, PERSONA_PASSWORD)).json());
    for (let i = 0; i < 5; i++) expect((await c.post('/api/auth/mfa/verify', { challenge: open.challenge, code: '111111' })).status).toBe(401);
    // even the right code no longer helps: the challenge is used up
    expect((await c.post('/api/auth/mfa/verify', { challenge: open.challenge, code: totpAt(secret, stepOf(new Date()) + 1) })).status).toBe(401);
    expect((await c.post('/api/auth/mfa/verify', { challenge: 'not-a-challenge', code: '123456' })).status).toBe(401);
    const failed = await sql<{ n: number }>("SELECT count(*)::int AS n FROM app.events WHERE type = 'identity.mfa.changed' AND payload ->> 'action' = 'second_step_failed'");
    expect(failed[0]!.n).toBeGreaterThanOrEqual(5);
  });

  it('a recovery code stands in once, in any case and with or without the dash', async () => {
    const setup = await signedIn(PRIYA.email);
    const { recoveryCodes } = await addTotp(setup);
    const first = recoveryCodes[0]!;
    const c = createApiClient(s.url);
    const open = MfaRequired.parse(await (await c.signIn(PRIYA.email, PERSONA_PASSWORD)).json());
    const ok = await c.post('/api/auth/mfa/verify', { challenge: open.challenge, recoveryCode: first.toUpperCase().replace('-', ' ') });
    expect(ok.status).toBe(200);
    const status = (await (await c.get('/api/auth/mfa')).json()) as { recoveryCodesLeft: number };
    expect(status.recoveryCodesLeft).toBe(9);
    const c2 = createApiClient(s.url);
    const open2 = MfaRequired.parse(await (await c2.signIn(PRIYA.email, PERSONA_PASSWORD)).json());
    expect((await c2.post('/api/auth/mfa/verify', { challenge: open2.challenge, recoveryCode: first })).status).toBe(401);
    expect((await c2.post('/api/auth/mfa/verify', { challenge: open2.challenge, recoveryCode: recoveryCodes[1] })).status).toBe(200);
  });

  it('removing it, and making new recovery codes, ask for the password and end the second step', async () => {
    const c = await signedIn(TARIQ.email);
    const { id, recoveryCodes } = await addTotp(c);
    const bad = await c.post(`/api/auth/mfa/factors/${id}/remove`, { password: 'wrong-password-123' });
    expect(bad.status).toBe(400);
    expect((await c.post('/api/auth/mfa/recovery-codes', { password: 'wrong-password-123' })).status).toBe(400);
    const fresh = (await (await c.post('/api/auth/mfa/recovery-codes', { password: PERSONA_PASSWORD })).json()) as { recoveryCodes: string[] };
    expect(fresh.recoveryCodes).toHaveLength(10);
    expect(fresh.recoveryCodes).not.toContain(recoveryCodes[0]);
    expect((await c.post(`/api/auth/mfa/factors/${id}/remove`, { password: PERSONA_PASSWORD })).status).toBe(200);
    expect(await (await c.get('/api/auth/mfa')).json()).toMatchObject({ factors: [], recoveryCodesLeft: 0 });
    // a sign-in is a plain password sign-in again
    expect(await (await createApiClient(s.url).signIn(TARIQ.email, PERSONA_PASSWORD)).json()).toMatchObject({ authenticated: true });
    const actions = await sql<{ a: string }>("SELECT payload ->> 'action' AS a FROM app.events WHERE type = 'identity.mfa.changed' ORDER BY id");
    expect(actions.map((r) => r.a)).toEqual(expect.arrayContaining(['factor_added', 'factor_removed', 'recovery_codes_made']));
  });

  it('needs a session', async () => {
    const c = createApiClient(s.url);
    expect((await c.get('/api/auth/mfa')).status).toBe(401);
    expect((await c.post('/api/auth/mfa/totp/begin', {})).status).toBe(401);
    expect((await c.post('/api/auth/passkeys/register/options', {})).status).toBe(401);
  });
});

describe('a workspace that requires a second step', () => {
  const patch = (c: Client, body: unknown) => c.request('PATCH', '/api/workspace', { body });

  it('only an admin can switch it; a person without a factor then signs in but may only set one up; a person who has one is not stopped', async () => {
    const member = await signedIn(TARIQ.email); // no factor (removed in the test above)
    const omar = await signedIn(OMAR.email);
    expect((await patch(member, { mfaRequired: true })).status).toBe(404);

    const on = await patch(omar, { mfaRequired: true });
    expect(on.status).toBe(200);
    expect(((await on.json()) as { workspace: { mfaRequired: boolean } }).workspace.mfaRequired).toBe(true);
    const audit = await sql<{ changes: Record<string, unknown> }>("SELECT payload -> 'changes' AS changes FROM app.events WHERE type = 'workspace.settings.updated' ORDER BY id DESC LIMIT 1");
    expect(audit[0]?.changes).toEqual({ mfaRequired: true });

    // the session the member already had is held to it at once: reading itself and setting up are allowed, nothing else
    const session = await sessionOf(member);
    expect(session).toMatchObject({ authenticated: true, mfaSetupRequired: true });
    const blocked = await member.get('/api/workspace');
    expect(blocked.status).toBe(403);
    expect((await errorOf(blocked)).code).toBe('mfa_setup_required');
    expect((await member.get('/api/auth/mfa')).status).toBe(200);
    expect(await (await member.get('/api/auth/mfa')).json()).toMatchObject({ required: true });

    // a new sign-in is the same: the password works, the session is limited
    const fresh = await signedIn(TARIQ.email);
    expect((await fresh.get('/api/workspace')).status).toBe(403);

    // someone who set up a second step before is not stopped
    const rafi = createApiClient(s.url);
    const open = MfaRequired.parse(await (await rafi.signIn(RAFI.email, PERSONA_PASSWORD)).json());
    expect(open.methods).toContain('totp');

    // setting one up lifts the limit at once
    await addTotp(member);
    expect(await sessionOf(member)).toMatchObject({ authenticated: true, mfaSetupRequired: false });
    // no longer held back: a member is simply not allowed to read the admin settings (404), where before it was the second-step rule (403)
    expect((await member.get('/api/workspace')).status).toBe(404);
  });

  it('the admin is held to it too, cannot remove the last factor while it is on, and can switch it off once set up', async () => {
    const omar = await signedIn(OMAR.email);
    expect((await patch(omar, { mfaRequired: false })).status).toBe(403);
    const { id } = await addTotp(omar);
    const last = await omar.post(`/api/auth/mfa/factors/${id}/remove`, { password: PERSONA_PASSWORD });
    expect(last.status).toBe(409);
    expect((await errorOf(last)).message).toContain('requires a second sign-in step');
    const off = await patch(omar, { mfaRequired: false });
    expect(off.status).toBe(200);
    expect(((await off.json()) as { workspace: { mfaRequired: boolean } }).workspace.mfaRequired).toBe(false);
    // off again: a person who removes theirs is a plain password sign-in
    expect((await omar.post(`/api/auth/mfa/factors/${id}/remove`, { password: PERSONA_PASSWORD })).status).toBe(200);
    expect(await (await createApiClient(s.url).signIn(OMAR.email, PERSONA_PASSWORD)).json()).toMatchObject({ authenticated: true });
  });
});
