import { useEffect, useRef, useState } from 'react';
import { copyText } from '../../channels/messageActions';

/** A small "Copy" button that says "Copied" for two seconds, or "Select and copy" when the browser refuses (the text stays selectable). */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'refused'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const copy = async (): Promise<void> => {
    setState((await copyText(text)) ? 'done' : 'refused');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2000);
  };
  return (
    <button type="button" className="btn https-copy" aria-label={`Copy ${label}`} onClick={() => void copy()}>
      {state === 'done' ? 'Copied' : state === 'refused' ? 'Select and copy' : 'Copy'}
    </button>
  );
}
