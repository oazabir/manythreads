import { useState } from 'react';
import { isApiError } from '../api/client';
import { fetchPasskeyRegisterOptions, registerPasskey } from '../api/endpoints';
import { useSession, useSessionState } from '../app/session';
import { Dialog } from '../components/Dialog';
import { Alert } from '../components/ui';
import { neverOfferPasskey, takePasskeyOffer } from './offer';
import { RecoveryCodes } from './RecoveryCodes';
import { createPasskey, passkeyLabel, passkeysSupported } from './passkey';

/**
 * Right after a password sign-in, a person who has no passkey is asked once whether to save one on this device. "Not now" closes it; "Don't ask again" remembers that
 * for this person in this browser. Account, Security always has the same button.
 */
export function PasskeyOffer() {
  const session = useSession();
  const { refresh } = useSessionState();
  const eligible = passkeysSupported() && session.hasPasskey === false && session.mfaSetupRequired !== true && session.mustChangePassword !== true;
  const [open, setOpen] = useState(() => eligible && takePasskeyOffer(session.person.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);

  if (!open) return null;

  async function save() {
    setError(null);
    setBusy(true);
    try {
      const { challenge, options } = await fetchPasskeyRegisterOptions();
      const response = await createPasskey(options);
      if (!response) return;
      const r = await registerPasskey({ challenge, response, label: passkeyLabel() });
      refresh();
      if (r.recoveryCodes) setCodes(r.recoveryCodes);
      else setOpen(false);
    } catch (e) {
      setError(isApiError(e) ? e.message : 'The passkey could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (codes) {
    return (
      <Dialog title="Your recovery codes" onClose={() => setOpen(false)} testId="passkey-codes">
        <RecoveryCodes codes={codes} onDone={() => setOpen(false)} />
      </Dialog>
    );
  }

  return (
    <Dialog
      title="Save a passkey?"
      onClose={() => setOpen(false)}
      testId="passkey-offer"
      footer={
        <>
          <button type="button" className="btn quiet" onClick={() => { neverOfferPasskey(session.person.id); setOpen(false); }}>Don’t ask again</button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>Not now</button>
          <button type="button" className="btn primary" data-autofocus data-testid="passkey-save" disabled={busy} onClick={() => void save()}>Save a passkey</button>
        </>
      }
    >
      <p>Next time, sign in with your fingerprint, face or screen lock instead of typing your password. The passkey stays on your device.</p>
      {error ? <Alert>{error}</Alert> : null}
    </Dialog>
  );
}
