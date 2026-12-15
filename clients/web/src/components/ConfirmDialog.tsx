import { useState, type ReactNode } from 'react';
import { Dialog } from './Dialog';

/**
 * One confirmation for a step that is hard to undo (P56-01): says what will happen, names what it happens to, and has a Cancel that is the
 * safe default (it takes focus). `danger` draws the confirm button red; `typeToConfirm` asks for a word to be typed first (archiving a team).
 * `onConfirm` may be async: the dialog stays open and shows `Working…` until it settles; a thrown error is shown inside the dialog.
 */
export function ConfirmDialog({ title, children, confirmLabel, danger = true, typeToConfirm, onConfirm, onCancel, testId }: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** the exact text the person must type before the confirm button works */
  typeToConfirm?: string;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  testId?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ready = !typeToConfirm || typed.trim() === typeToConfirm;
  const go = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.');
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={title}
      onClose={busy ? () => undefined : onCancel}
      testId={testId ?? 'confirm-dialog'}
      footer={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy} data-autofocus data-testid="confirm-cancel">Cancel</button>
          <button type="button" className={`btn ${danger ? 'danger' : 'primary'}`} onClick={() => void go()} disabled={busy || !ready} data-testid="confirm-yes">
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-body">{children}</div>
      {typeToConfirm ? (
        <div className="fld confirm-type">
          <label htmlFor="confirm-type-input">Type <b>{typeToConfirm}</b> to confirm</label>
          <input id="confirm-type-input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-testid="confirm-type" />
        </div>
      ) : null}
      {error ? <p className="alert" role="alert">{error}</p> : null}
    </Dialog>
  );
}
