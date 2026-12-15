import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The one way this page says a change took effect: a short "Saved" beside the thing that changed, gone after about two seconds.
 * `flash(key)` shows it for `key` (a detector, a rule or a team); `SavedNote` draws it.
 */
export function useFlash(ms = 2000): { current: string | null; flash: (key: string) => void } {
  const [current, setCurrent] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const flash = useCallback(
    (key: string) => {
      if (timer.current) clearTimeout(timer.current);
      setCurrent(key);
      timer.current = setTimeout(() => setCurrent(null), ms);
    },
    [ms],
  );
  return { current, flash };
}

/** The live region stays in the page (empty) so a screen reader announces "Saved" when it appears. */
export function SavedNote({ show }: { show: boolean }) {
  return (
    <span role="status" className="faint gr-saved">
      {show ? 'Saved' : ''}
    </span>
  );
}
