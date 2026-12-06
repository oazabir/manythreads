import { useState, type FormEvent } from 'react';
import type { AuthenticatedSession, MfaRequired } from '@manythreads/shared';
import { isApiError } from '../api/client';
import { fetchMfaPasskeyOptions, verifyMfa } from '../api/endpoints';
import { Alert, Field } from '../components/ui';
import { getPasskey, passkeysSupported } from './passkey';

/** What a second step may answer with (the server lists the ones this person has). */
export function SecondStep({ step, onDone, onCancel }: { step: MfaRequired; onDone: (s: AuthenticatedSession) => void; onCancel: () => void }) {
  const hasTotp = step.methods.includes('totp');
  const hasPasskey = step.methods.includes('passkey') && passkeysSupported();
  const hasRecovery = step.methods.includes('recovery');
  const [using, setUsing] = useState<'totp' | 'recovery'>(hasTotp ? 'totp' : 'recovery');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function finish(body: Parameters<typeof verifyMfa>[0]) {
    setError(null);
    setBusy(true);
    try {
      const r = await verifyMfa(body);
      if ('mfaRequired' in r) throw new Error('unexpected');
      onDone(r);
    } catch (e) {
      setError(isApiError(e) ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void finish(using === 'totp' ? { challenge: step.challenge, code } : { challenge: step.challenge, recoveryCode: code });
  }

  async function signInPasskey() {
    setError(null);
    setBusy(true);
    try {
      // the options came with the password answer; ask again when they are gone (a reload of the step keeps the challenge, not the options)
      const options = step.passkeyOptions ?? (await fetchMfaPasskeyOptions(step.challenge)).passkeyOptions;
      const answer = await getPasskey(options);
      if (!answer) return;
      await finish({ challenge: step.challenge, passkey: answer });
    } catch (e) {
      setError(isApiError(e) ? e.message : 'The passkey did not work. Try again or use a code.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mfa-step" data-testid="second-step">
      <p className="auth-lede">Enter the code from your authenticator app{hasPasskey ? ', or use a passkey' : ''}.</p>
      {hasPasskey ? (
        <button type="button" className="btn primary" data-testid="second-step-passkey" disabled={busy} onClick={() => void signInPasskey()}>Use a passkey</button>
      ) : null}
      {hasTotp || hasRecovery ? (
        <form onSubmit={submit} noValidate>
          <Field
            label={using === 'totp' ? 'Six-digit code' : 'Recovery code'}
            name="code"
            inputMode={using === 'totp' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            className="mfa-code-input"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            autoFocus
          />
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={busy || code.trim() === ''}>Sign in</button>
            {using === 'totp' && hasRecovery ? <button type="button" className="linkish" onClick={() => { setUsing('recovery'); setCode(''); setError(null); }}>Use a recovery code</button> : null}
            {using === 'recovery' && hasTotp ? <button type="button" className="linkish" onClick={() => { setUsing('totp'); setCode(''); setError(null); }}>Use the app instead</button> : null}
          </div>
        </form>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      <button type="button" className="linkish" onClick={onCancel}>Back to sign in</button>
    </div>
  );
}
