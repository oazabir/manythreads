# identity-password

Username and password sign-in (SPEC section 4): the password form, password change and reset, email verification by
mailed link, the one-time first-admin bootstrap link, and the session endpoints. Code: `packages/plugins/identity-password`.
Schemas: `packages/shared/src/api/auth/`. The cookie, rotation and expiry belong to the server's session service
(`packages/server/src/session`); this plugin decides who may have a session. Events: `identity.session.signed_in`,
`identity.session.sign_in_failed`, `identity.session.signed_out`, `identity.password.changed`, `identity.password.reset`,
`identity.password.admin_set`, `identity.email.verified`, `identity.workspace.bootstrapped`.

| Route | What it does |
|---|---|
| `GET /api/bootstrap/:token`, `POST /api/bootstrap/:token` | First-admin bootstrap. An empty database prints a one-time URL; the POST creates the workspace, the owner and a password. Used, expired or unknown tokens are 410. |
| `POST /api/auth/password/sign-in` | Email and password. Minimum 8 characters at every place a password is set. Unknown email and wrong password give the same 401; five failures per email and address lock that pair for 15 minutes, and 25 failures per email from any address lock the account for 15 minutes (a completed password reset lifts it); 30 requests a minute per address. All in memory, per replica; every credential route's limit is in [docs/deploy/rate-limits.md](../deploy/rate-limits.md). |
| `POST /api/auth/sign-out`, `POST /api/auth/sign-out-everywhere`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:id` | Session management; writes need the CSRF header. |
| `GET /api/session` | Public. Anonymous: the sign-in methods. Signed in: person, workspace, role, teams and methods. |
| `POST /api/auth/password/change` | Needs the current password; ends every other session. |
| `POST /api/auth/password/reset-request`, `POST /api/auth/password/reset` | Mailed single-use link; the request never reveals whether the address exists. |
| `POST /api/auth/email/verify-request`, `POST /api/auth/email/verify` | Verifies an address; only a verified address is exclusive to its person. |
| `PATCH /api/account` | The person's own display name. |

## Break-glass: the password form for members

There is **one switch**: `workspaces.settings.passwordForMembers`, written by `PATCH /api/workspace` (Settings, General or
Sign-in methods). Nothing else decides it; the `password` row of `auth_providers` is not consulted.

- On (the default): everyone may use the password form.
- Off **and at least one single sign-on provider enabled**: a member (or guest) with the right password gets 403 "Password
  sign-in is turned off for members of this workspace", the failure is audited with reason `method_disabled`, and the
  anonymous `GET /api/session` no longer lists `password`, so the sign-in page shows the single sign-on buttons and a
  "sign in with a password" link only for admins.
- **Owners and admins always may** sign in with a password and always see `password` in their own session, so a broken
  provider never locks everyone out.
- The setting never bites without a working provider: `PATCH /api/workspace` answers 409 when asked to turn it off with no
  enabled provider, and sign-in treats it as on if the last provider is later removed or disabled.

Tests: `packages/plugins/identity-password/test/identity.test.ts` (break-glass), `packages/plugins/teams/test/workspace-settings.test.ts`
(the 409), `e2e/identity/break-glass.spec.ts` (the admin flips the switch in the real settings screen).

## A made-up password must be changed first (server rule)

The first administrator's password made by the installer (and one made by `reset-password --generate`) is marked *must change*. The session says so (`mustChangePassword`), and the **server** enforces it, not only the sign-in screen: while the mark is set, a signed-in session may read itself (`GET /api/session`), change the password (`POST /api/auth/password/change`) and sign out (`POST /api/auth/sign-out`, `.../sign-out-everywhere`); every other `/api/` route answers `403` with the code `password_change_required` and a plain sentence. Public routes (sign-in, reset) keep their own credentials and are not affected. The rule lives in `mustChangeRefusal` (`packages/server/src/session/authenticate.ts`), run in the server's request hook after the sign-in check; a development header actor has no session and is not affected. Test: `packages/server/test/first-admin.test.ts`.

## A second sign-in step and passkeys (P46-14)

**What a person can add** (Account, Security; `GET /api/auth/mfa` lists them): an authenticator app (`POST /api/auth/mfa/totp/begin`, then `.../confirm` with one correct code; six digits, 30 seconds, HMAC-SHA1, one step either side; RFC 6238) and passkeys (`POST /api/auth/passkeys/register/options`, then `.../register/verify`; WebAuthn, no attestation, the screen lock or fingerprint is required, `residentKey: preferred`). The first factor also makes ten one-time recovery codes, shown once; only their sha256 is kept. Removing a factor and making new codes ask for the password again. Tables (kernel migration `0020_mfa`, system role only): `mfa_factors` (the TOTP secret is an `app.secrets` row, never a column; a passkey keeps its public key and signature counter), `mfa_recovery_codes`, `mfa_challenges` (sha256 of a token, 5 minutes, 5 wrong tries).

**Signing in.** A password sign-in for a person with a factor answers `{ authenticated: false, mfaRequired: true, challenge, methods, passkeyOptions? }` and sets no cookie. `POST /api/auth/mfa/verify` takes the challenge with a `code`, a `recoveryCode` or a `passkey` answer and then starts the session. A code is accepted once (the last accepted time step is stored); a challenge allows 5 wrong tries; 10 wrong second steps per person in 15 minutes lock the second step for 15 minutes. A passkey can also sign in alone (`POST /api/auth/passkeys/sign-in/options` and `.../verify`, a discoverable credential; no email or password), which counts as both proofs. A signature counter that does not rise is refused (a cloned device). The relying party is the host of `MANYTHREADS_PUBLIC_URL` and the only accepted origin is that URL's origin.

**Required for everyone.** The workspace setting `mfaRequired` (`PATCH /api/workspace`, shown under Settings, Sign-in methods; audited as `workspace.settings.updated`) holds back every person who has a password and no factor, in the same way as the made-up first password: the session says `mfaSetupRequired`, and the **server** answers `403 mfa_setup_required` to every `/api/` route but the session read, `/api/auth/mfa/*`, `/api/auth/passkeys/*`, the password change and sign-out (`mfaSetupRefusal`, `packages/server/src/session/authenticate.ts`). The web app shows the set-up screen instead of the app. It holds for sessions that were open when the switch was turned on, the admin who turned it on included. The last factor cannot be removed while it is on (409). People who sign in only through single sign-on are not held to it: their identity provider has its own second step.

**Audit.** `identity.mfa.changed` (factor added or removed, recovery codes made, a second step refused, locked); sign-ins by passkey are `identity.session.signed_in` with `method: passkey`. Rate limits are in `docs/deploy/rate-limits.md`.

**Session lifetime.** The idle limit is now 72 hours (`MANYTHREADS_SESSION_IDLE_MINUTES`, was 30 minutes); the absolute limit stays 30 days.

Tests: `test/totp.test.ts` (RFC 6238 vectors), `test/mfa.test.ts` (app, recovery codes, the required switch and the server rule), `test/passkeys.test.ts` (a software authenticator makes real WebAuthn answers: save, sign in alone, second step, replay, wrong origin, cloned counter), `test/rls/tables.test.ts`; web: `clients/web/test/mfa-ui.test.ts`.
