-- 0020_mfa: second sign-in factors and passkeys. Forward-only: never edit this file once applied.
--
-- mfa_factors      one row per way a person proves it is them after the password: an authenticator app (`totp`, its secret is an envelope-encrypted
--                  app.secrets row, never stored here) or a passkey (`passkey`, a WebAuthn credential: its public key and signature counter). A
--                  totp row stays unverified (verified_at NULL) until the person typed one correct code; an unverified row is not a factor.
-- mfa_recovery_codes   ten one-time codes per person for the day the device is lost; only the sha256 of each is kept.
-- mfa_challenges   a step in the middle of a sign-in or a registration: "the password was right, the second step is open" (purpose `signin`), or the
--                  random WebAuthn challenge a browser must sign (purposes `passkey_register`, `passkey_signin`). Only the sha256 of the token is stored;
--                  the row lives a few minutes and allows a few wrong tries.
-- Whether the workspace makes a second factor mandatory is `workspaces.settings.mfaRequired` (no column).
--
-- All three are system-only: the sign-in plugin reads and writes them as the system actor after checking who is asking, so no person or bot
-- transaction has any privilege on them (the same rule as session_tokens).

CREATE TABLE app.mfa_factors (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  person_id     uuid NOT NULL REFERENCES app.people (id) ON DELETE CASCADE,
  kind          text NOT NULL CHECK (kind IN ('totp', 'passkey')),
  label         text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  secret_id     uuid,
  credential_id text,
  public_key    bytea,
  counter       bigint NOT NULL DEFAULT 0,
  transports    text[] NOT NULL DEFAULT '{}',
  created_at    timestamptz NOT NULL DEFAULT now(),
  verified_at   timestamptz,
  last_used_at  timestamptz,
  -- the time step of the last accepted code, so a code cannot be used twice
  last_step     bigint,
  CHECK ((kind = 'totp' AND secret_id IS NOT NULL AND credential_id IS NULL) OR (kind = 'passkey' AND credential_id IS NOT NULL AND public_key IS NOT NULL AND secret_id IS NULL))
);
CREATE INDEX mfa_factors_person ON app.mfa_factors (person_id);
CREATE UNIQUE INDEX mfa_factors_credential ON app.mfa_factors (credential_id) WHERE credential_id IS NOT NULL;
COMMENT ON TABLE app.mfa_factors IS 'rls: system — S: a person''s authenticator apps and passkeys (the TOTP secret is an app.secrets row); no privilege for manythreads_app.';

CREATE TABLE app.mfa_recovery_codes (
  person_id  uuid NOT NULL REFERENCES app.people (id) ON DELETE CASCADE,
  code_hash  bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at    timestamptz,
  PRIMARY KEY (person_id, code_hash)
);
COMMENT ON TABLE app.mfa_recovery_codes IS 'rls: system — S: sha256 of one-time recovery codes; no privilege for manythreads_app.';

CREATE TABLE app.mfa_challenges (
  token_hash   bytea PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  person_id    uuid REFERENCES app.people (id) ON DELETE CASCADE,
  purpose      text NOT NULL CHECK (purpose IN ('signin', 'passkey_register', 'passkey_signin')),
  webauthn     text,
  tries        integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL
);
CREATE INDEX mfa_challenges_expires ON app.mfa_challenges (expires_at);
COMMENT ON TABLE app.mfa_challenges IS 'rls: system — S: an open second step of a sign-in or a passkey challenge, by sha256 of its token; no privilege for manythreads_app.';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['mfa_factors', 'mfa_recovery_codes', 'mfa_challenges'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON app.%I FOR ALL USING (app.is_system()) WITH CHECK (app.is_system())', t || '_system', t);
    EXECUTE format('REVOKE ALL ON app.%I FROM PUBLIC, manythreads_app', t);
  END LOOP;
END $$;
