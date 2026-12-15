import { useEffect, useState, type ReactNode } from 'react';

/**
 * Operations screens (P56-01): a Save button that lives inside the card it saves, and says why it is off. `saved` is a flag that clears itself after a
 * moment, so "Saved." is a short note beside the button and never a permanent line.
 */
export function useFlash(ms = 2500): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return [on, setOn];
}

export function SaveRow({ changed, invalid = false, blockedReason, busy, saved, saveTestId, className = 'ops-actions', children }: {
  changed: boolean;
  /** why nothing can be saved at all right now (the boxes are locked); shown instead of "No changes" */
  blockedReason?: string;
  invalid?: boolean;
  busy: boolean;
  saved: boolean;
  saveTestId?: string;
  className?: string;
  /** more buttons beside Save */
  children?: ReactNode;
}) {
  const off = !changed || invalid || busy || blockedReason !== undefined;
  const note = blockedReason ?? (saved && !changed ? 'Saved.' : invalid ? 'Fix the problem above to save.' : !changed ? 'No changes to save.' : '');
  return (
    <div className={className}>
      <button type="submit" className="btn primary" data-testid={saveTestId} disabled={off}>{busy ? 'Saving…' : 'Save'}</button>
      {children}
      <span className="ops-note" role="status">{note}</span>
    </div>
  );
}
