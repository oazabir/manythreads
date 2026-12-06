import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { MfaStatus } from '@manythreads/shared';
import { signOut } from '../api/endpoints';
import { useSessionState } from '../app/session';
import { MfaManager } from '../auth/MfaManager';
import { AuthFrame } from '../components/frames';

/**
 * Shown instead of the app while the workspace requires a second sign-in step and the person has none (the server holds every other call back until they do).
 * It is the same manager as Account, Security; the screen goes away as soon as one factor exists.
 */
export function MfaSetup({ email }: { email: string }) {
  const { refresh, setSession } = useSessionState();
  const navigate = useNavigate();
  const [done, setDone] = useState(false);

  function changed(status: MfaStatus) {
    if (status.factors.length > 0) setDone(true);
  }

  return (
    <AuthFrame
      title="Set up a second sign-in step"
      lede={`Your workspace requires one. You are signed in as ${email}. Add an authenticator app or a passkey to go on.`}
      footer={
        <button type="button" className="linkish" onClick={() => void signOut().finally(() => { setSession(null); navigate('/sign-in', { replace: true }); })}>
          Sign out
        </button>
      }
    >
      <div data-testid="mfa-setup">
        <MfaManager onChanged={changed} />
        {done ? (
          <div className="form-actions">
            <button type="button" className="btn primary" data-testid="mfa-setup-continue" onClick={refresh}>Continue</button>
          </div>
        ) : null}
      </div>
    </AuthFrame>
  );
}
