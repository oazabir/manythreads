import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The "Saved" note beside a control that saves the moment it is changed (P56-01): `flash(key)` shows it for `key`, and it clears itself after about two seconds.
 * `<SavedNote on={saved === key} />` draws it. The note is a polite status line, so a screen reader hears that the change went through.
 */
export function useSaved(ms = 2000): { saved: string | null; flash: (key: string) => void } {
  const [saved, setSaved] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const flash = useCallback(
    (key: string) => {
      if (timer.current !== null) clearTimeout(timer.current);
      setSaved(key);
      timer.current = setTimeout(() => setSaved(null), ms);
    },
    [ms],
  );
  return { saved, flash };
}

export function SavedNote({ on, text = 'Saved' }: { on: boolean; text?: string }) {
  return (
    <span role="status" className="faint bm-saved" data-testid="saved-note">
      {on ? text : ''}
    </span>
  );
}
