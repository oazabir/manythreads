import { useState, type FormEvent } from 'react';
import type { MfaFactor, MfaStatus } from '@manythreads/shared';
import { isApiError } from '../api/client';
import { beginTotp, confirmTotp, fetchMfa, fetchPasskeyRegisterOptions, newRecoveryCodes, registerPasskey, removeMfaFactor } from '../api/endpoints';
import { useQuery } from '../app/useQuery';
import { QueryView } from '../components/states';
import { Alert, Field, Notice, PasswordToggle, Time } from '../components/ui';
import { createPasskey, passkeyLabel, passkeysSupported } from './passkey';
import { QrCode } from './QrCode';
import { RecoveryCodes } from './RecoveryCodes';

const failure = (e: unknown): string => (isApiError(e) ? e.message : 'Something went wrong. Try again.');

type Mode = { kind: 'idle' } | { kind: 'totp'; id: string; secret: string; url: string } | { kind: 'codes'; codes: string[] } | { kind: 'remove'; factor: MfaFactor } | { kind: 'new-codes' };

/**
 * The person's second sign-in factors: the list, "Add an authenticator app", "Add a passkey", removing one and making new recovery codes. Used on Account, Security and
 * (with `onReady`) on the screen a person gets when the workspace requires a second step and they have none.
 */
export function MfaManager({ onChanged }: { onChanged?: (status: MfaStatus) => void }) {
  const q = useQuery('account-mfa', fetchMfa);
  const [mode, setMode] = useState<Mode>({ kind: 'idle' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [shown, setShown] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function reload(): Promise<void> {
    q.reload();
    try {
      onChanged?.(await fetchMfa());
    } catch {
      /* the list reloads on its own */
    }
  }

  async function begin() {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const r = await beginTotp('Authenticator app');
      setCode('');
      setMode({ kind: 'totp', id: r.id, secret: r.secret, url: r.otpauthUrl });
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(e: FormEvent, id: string) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await confirmTotp({ id, code });
      setCode('');
      setMode(r.recoveryCodes ? { kind: 'codes', codes: r.recoveryCodes } : { kind: 'idle' });
      setNote('Authenticator app added.');
      await reload();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  async function addPasskey() {
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const { challenge, options } = await fetchPasskeyRegisterOptions();
      const response = await createPasskey(options);
      if (!response) return;
      const r = await registerPasskey({ challenge, response, label: passkeyLabel() });
      setMode(r.recoveryCodes ? { kind: 'codes', codes: r.recoveryCodes } : { kind: 'idle' });
      setNote('Passkey saved. You can use it to sign in.');
      await reload();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(e: FormEvent, factor: MfaFactor) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await removeMfaFactor(factor.id, password);
      setPassword('');
      setMode({ kind: 'idle' });
      setNote(`${factor.kind === 'passkey' ? 'Passkey' : 'Authenticator app'} removed.`);
      await reload();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  async function makeCodes(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await newRecoveryCodes(password);
      setPassword('');
      setMode({ kind: 'codes', codes: r.recoveryCodes });
      await reload();
    } catch (err) {
      setError(failure(err));
    } finally {
      setBusy(false);
    }
  }

  const passwordField = (
    <Field
      label="Your password"
      type={shown ? 'text' : 'password'}
      className="has-toggle"
      autoComplete="current-password"
      value={password}
      onChange={(e) => setPassword(e.target.value)}
      suffix={<PasswordToggle shown={shown} onToggle={() => setShown((v) => !v)} />}
    />
  );

  return (
    <QueryView q={q}>
      {(status) => (
        <div className="mfa" data-testid="mfa-manager">
          {status.required ? <Notice tone="warn">Your workspace requires a second sign-in step.</Notice> : null}
          {note ? <Notice>{note}</Notice> : null}
          {error ? <Alert>{error}</Alert> : null}

          {mode.kind === 'codes' ? <RecoveryCodes codes={mode.codes} onDone={() => setMode({ kind: 'idle' })} /> : null}

          {status.factors.length === 0 ? <p className="d" data-testid="mfa-none">No second step yet. Add an authenticator app or a passkey.</p> : (
            <ul className="rows" data-testid="mfa-factors">
              {status.factors.map((f) => (
                <li key={f.id} className="srow" data-testid="mfa-factor" data-kind={f.kind}>
                  <div>
                    <div>{f.kind === 'passkey' ? 'Passkey' : 'Authenticator app'} · {f.label}</div>
                    <div className="d">Added <Time iso={f.createdAt} />{f.lastUsedAt ? <> · last used <Time iso={f.lastUsedAt} /></> : null}</div>
                  </div>
                  <button type="button" className="btn" aria-label={`Remove ${f.label}`} onClick={() => { setError(null); setPassword(''); setMode({ kind: 'remove', factor: f }); }}>Remove</button>
                </li>
              ))}
            </ul>
          )}

          {mode.kind === 'remove' ? (
            <form className="sub-form" onSubmit={(e) => void remove(e, mode.factor)} noValidate aria-label="Remove a second step">
              <p className="note-row">Enter your password to remove “{mode.factor.label}”.</p>
              {passwordField}
              <div className="form-actions">
                <button type="submit" className="btn primary" disabled={busy || password === ''}>Remove</button>
                <button type="button" className="btn quiet" onClick={() => { setMode({ kind: 'idle' }); setPassword(''); }}>Cancel</button>
              </div>
            </form>
          ) : null}

          {mode.kind === 'totp' ? (
            <form className="sub-form" onSubmit={(e) => void confirm(e, mode.id)} noValidate aria-label="Add an authenticator app">
              <p className="note-row">Scan this with an authenticator app (Google Authenticator, 1Password, Authy…), or type the key in by hand. Then enter the six digits it shows.</p>
              <div className="mfa-enroll">
                <QrCode text={mode.url} label="QR code for your authenticator app" />
                <div>
                  <div className="d">Key</div>
                  <code className="mfa-secret" data-testid="mfa-secret">{mode.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
                </div>
              </div>
              <Field label="Six-digit code" inputMode="numeric" autoComplete="one-time-code" name="code" value={code} onChange={(e) => setCode(e.target.value)} />
              <div className="form-actions">
                <button type="submit" className="btn primary" disabled={busy || code.replace(/\s/g, '').length < 6}>Turn on</button>
                <button type="button" className="btn quiet" onClick={() => { setMode({ kind: 'idle' }); setError(null); }}>Cancel</button>
              </div>
            </form>
          ) : null}

          {mode.kind === 'new-codes' ? (
            <form className="sub-form" onSubmit={(e) => void makeCodes(e)} noValidate aria-label="New recovery codes">
              <p className="note-row">New codes replace the ones you have. Enter your password to make them.</p>
              {passwordField}
              <div className="form-actions">
                <button type="submit" className="btn primary" disabled={busy || password === ''}>Make new codes</button>
                <button type="button" className="btn quiet" onClick={() => { setMode({ kind: 'idle' }); setPassword(''); }}>Cancel</button>
              </div>
            </form>
          ) : null}

          {mode.kind === 'idle' || mode.kind === 'codes' ? (
            <div className="form-actions">
              <button type="button" className="btn" disabled={busy} data-testid="mfa-add-totp" onClick={() => void begin()}>Add an authenticator app</button>
              {passkeysSupported() ? <button type="button" className="btn" disabled={busy} data-testid="mfa-add-passkey" onClick={() => void addPasskey()}>Add a passkey</button> : null}
              {status.factors.length > 0 ? (
                <button type="button" className="btn quiet" onClick={() => { setError(null); setPassword(''); setMode({ kind: 'new-codes' }); }}>
                  New recovery codes ({status.recoveryCodesLeft} left)
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </QueryView>
  );
}
