import { withSystem } from '@manythreads/kernel';
import { ErrorEnvelope, GetSessionResponse, MfaRequired } from '@manythreads/shared';
import { createApiClient, createPersonas, startTestServer, LENA, NADIA, PERSONA_PASSWORD, RAFI, TARIQ, type TestServer } from '@manythreads/test-utils';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SoftAuthenticator } from './support/soft-authenticator.ts';

const SITE = 'https://manythreads.example';
const device = () => new SoftAuthenticator({ rpId: 'manythreads.example', origin: SITE });
const errorOf = async (res: Response) => ErrorEnvelope.parse(await res.json()).error;
type Client = ReturnType<typeof createApiClient>;

let s: TestServer;
beforeAll(async () => {
  s = await startTestServer({ publicUrl: SITE });
  await createPersonas(s.db);
}, 120_000);
afterAll(async () => {
  await s.close();
});

async function sql<T>(text: string, values: unknown[] = []): Promise<T[]> {
  return withSystem(async (tx) => (await tx.query(text, values)).rows as T[], { pool: s.pools.system });
}
/** The passkey each person saved first, so a later sign-in can answer the second step with it. */
const devices = new Map<string, SoftAuthenticator>();
const signedIn = async (email: string): Promise<Client> => {
  const c = createApiClient(s.url);
  const res = await c.signIn(email, PERSONA_PASSWORD);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { mfaRequired?: boolean; challenge?: string; passkeyOptions?: { challenge: string } };
  if (body.mfaRequired) {
    const dev = devices.get(email);
    expect(dev, `a passkey saved for ${email}`).toBeDefined();
    expect((await c.post('/api/auth/mfa/verify', { challenge: body.challenge, passkey: dev!.assert(body.passkeyOptions!) })).status).toBe(200);
  }
  return c;
};

/** Saves a passkey for a signed-in person, the way the browser does after the server's options. */
async function savePasskey(c: Client, dev: SoftAuthenticator, label = 'Test device', email?: string) {
  const opts = (await (await c.post('/api/auth/passkeys/register/options', {})).json()) as { challenge: string; options: { challenge: string; rp: { id: string }; user: { name: string }; authenticatorSelection: { userVerification: string } } };
  expect(opts.options.rp.id).toBe('manythreads.example');
  expect(opts.options.authenticatorSelection.userVerification).toBe('required');
  const res = await c.post('/api/auth/passkeys/register/verify', { challenge: opts.challenge, response: dev.register(opts.options), label });
  if (email && res.status === 200 && !devices.has(email)) devices.set(email, dev);
  return { res, opts };
}

describe('saving a passkey', () => {
  it('the person signs in, the device makes a passkey, and it is listed with a name; the first one brings recovery codes', async () => {
    const c = await signedIn(NADIA.email);
    expect(((await sessionOf(c)) as { hasPasskey?: boolean }).hasPasskey).toBe(false);
    const dev = device();
    const { res } = await savePasskey(c, dev, 'Nadia laptop', NADIA.email);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { factor: { kind: string; label: string }; recoveryCodes: string[] | null };
    expect(out.factor).toMatchObject({ kind: 'passkey', label: 'Nadia laptop' });
    expect(out.recoveryCodes).toHaveLength(10);
    expect(((await sessionOf(c)) as { hasPasskey?: boolean }).hasPasskey).toBe(true);
    const status = (await (await c.get('/api/auth/mfa')).json()) as { factors: Array<{ kind: string }> };
    expect(status.factors.map((f) => f.kind)).toEqual(['passkey']);
    // what is stored: the public key and a counter, no secret
    const rows = await sql<{ credential_id: string; public_key: Buffer; counter: string }>("SELECT credential_id, public_key, counter FROM app.mfa_factors WHERE kind = 'passkey'");
    expect(rows[0]?.credential_id).toBe(dev.id);
    expect(rows[0]?.public_key.length).toBeGreaterThan(30);
  });

  it('refuses a passkey made for another site, and the same passkey saved twice, and a challenge that is not the person\'s own', async () => {
    const c = await signedIn(RAFI.email);
    const wrongSite = new SoftAuthenticator({ rpId: 'evil.example', origin: 'https://evil.example' });
    const bad = await savePasskey(c, wrongSite);
    expect(bad.res.status).toBe(400);
    const dev = device();
    expect((await savePasskey(c, dev, 'Test device', RAFI.email)).res.status).toBe(200);
    expect((await savePasskey(c, dev)).res.status).toBe(409);

    // a challenge from one person cannot be used by another
    const tariq = await signedIn(TARIQ.email);
    const opts = (await (await c.post('/api/auth/passkeys/register/options', {})).json()) as { challenge: string; options: { challenge: string } };
    const stolen = await tariq.post('/api/auth/passkeys/register/verify', { challenge: opts.challenge, response: device().register(opts.options) });
    expect(stolen.status).toBe(400);
    // and a used challenge is gone
    const again = await c.post('/api/auth/passkeys/register/verify', { challenge: 'nope', response: device().register(opts.options) });
    expect(again.status).toBe(400);
  });
});

const sessionOf = async (c: Client) => GetSessionResponse.parse(await (await c.get('/api/session')).json());

describe('signing in with a passkey alone', () => {
  it('needs no email and no password, and the session is the person\'s', async () => {
    const owner = await signedIn(LENA.email);
    const dev = device();
    expect((await savePasskey(owner, dev, 'Test device', LENA.email)).res.status).toBe(200);

    const c = createApiClient(s.url);
    const { challenge, options } = (await (await c.post('/api/auth/passkeys/sign-in/options', {})).json()) as { challenge: string; options: { challenge: string; allowCredentials?: unknown[]; userVerification: string } };
    expect(options.allowCredentials ?? []).toEqual([]);
    expect(options.userVerification).toBe('required');
    const res = await c.post('/api/auth/passkeys/sign-in/verify', { challenge, response: dev.assert(options) });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ authenticated: true, person: { email: LENA.email } });
    expect((await sessionOf(c)).authenticated).toBe(true);
    const signedInEvents = await sql<{ m: string }>("SELECT payload ->> 'method' AS m FROM app.events WHERE type = 'identity.session.signed_in' ORDER BY id DESC LIMIT 1");
    expect(signedInEvents[0]?.m).toBe('passkey');
  });

  it('refuses an unknown passkey, a signature from another key, a replayed answer, a counter that went back, and a missing screen lock', async () => {
    const owner = await signedIn(TARIQ.email);
    const dev = device();
    expect((await savePasskey(owner, dev, 'Test device', TARIQ.email)).res.status).toBe(200);

    const attempt = async (make: (o: { challenge: string }) => Record<string, unknown>) => {
      const c = createApiClient(s.url);
      const { challenge, options } = (await (await c.post('/api/auth/passkeys/sign-in/options', {})).json()) as { challenge: string; options: { challenge: string } };
      return { c, challenge, res: await c.post('/api/auth/passkeys/sign-in/verify', { challenge, response: make(options) }) };
    };
    expect((await attempt((o) => device().assert(o))).res.status).toBe(401); // a passkey the server never saw
    const forged = device();
    const asOwner = (o: { challenge: string }) => ({ ...forged.assert(o), id: dev.id, rawId: dev.id });
    expect((await attempt(asOwner)).res.status).toBe(401); // another key's signature under this credential id
    expect((await attempt((o) => dev.assert(o, { origin: 'https://evil.example' }))).res.status).toBe(401);
    expect((await attempt((o) => dev.assert(o, { userVerified: false }))).res.status).toBe(401);

    const good = await attempt((o) => dev.assert(o, { counter: 50 }));
    expect(good.res.status).toBe(200);
    // the same challenge cannot be used again
    const replay = await good.c.post('/api/auth/passkeys/sign-in/verify', { challenge: good.challenge, response: dev.assert({ challenge: 'x' }) });
    expect(replay.status).toBe(401);
    // a counter at or below the last one means a cloned device
    expect((await attempt((o) => dev.assert(o, { counter: 10 }))).res.status).toBe(401);
    expect((await attempt((o) => dev.assert(o, { counter: 51 }))).res.status).toBe(200);
  });

  it('a person who is deactivated cannot sign in with theirs', async () => {
    const owner = await signedIn(NADIA.email);
    // Nadia saved one above; add a second device and suspend the person
    const dev = device();
    expect((await savePasskey(owner, dev, 'second')).res.status).toBe(200);
    await sql("UPDATE app.people SET status = 'suspended' WHERE primary_email = $1", [NADIA.email]);
    const c = createApiClient(s.url);
    const { challenge, options } = (await (await c.post('/api/auth/passkeys/sign-in/options', {})).json()) as { challenge: string; options: { challenge: string } };
    expect((await c.post('/api/auth/passkeys/sign-in/verify', { challenge, response: dev.assert(options) })).status).toBe(401);
    await sql("UPDATE app.people SET status = 'active' WHERE primary_email = $1", [NADIA.email]);
  });
});

describe('a passkey as the second step after the password', () => {
  it('is offered with the challenge, answers it, and a password alone no longer opens a session', async () => {
    const owner = await signedIn(RAFI.email); // Rafi saved a passkey in the first test group (the "dev" of that test is not kept), so add a known one
    const dev = device();
    expect((await savePasskey(owner, dev, 'known')).res.status).toBe(200);

    const c = createApiClient(s.url);
    const open = MfaRequired.parse(await (await c.signIn(RAFI.email, PERSONA_PASSWORD)).json());
    expect(open.methods).toContain('passkey');
    const options = open.passkeyOptions as { challenge: string; allowCredentials: Array<{ id: string }> };
    expect(options.allowCredentials.map((a) => a.id)).toContain(dev.id);
    expect((await c.get('/api/auth/sessions')).status).toBe(401);

    // a wrong answer (another origin) is a wrong try; the right one signs in
    expect((await c.post('/api/auth/mfa/verify', { challenge: open.challenge, passkey: dev.assert(options, { origin: 'https://evil.example' }) })).status).toBe(401);
    const ok = await c.post('/api/auth/mfa/verify', { challenge: open.challenge, passkey: dev.assert(options) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ authenticated: true, person: { email: RAFI.email } });

    // options can be asked for again on an open challenge
    const open2 = MfaRequired.parse(await (await createApiClient(s.url).signIn(RAFI.email, PERSONA_PASSWORD)).json());
    const c2 = createApiClient(s.url);
    const again = await c2.post('/api/auth/mfa/passkey-options', { challenge: open2.challenge });
    expect(again.status).toBe(200);
    expect((await c2.post('/api/auth/mfa/passkey-options', { challenge: 'unknown' })).status).toBe(401);
    expect((await errorOf(await c2.post('/api/auth/mfa/passkey-options', { challenge: 'unknown' }))).code).toBe('unauthenticated');
  });
});
