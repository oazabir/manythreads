import { useState } from 'react';

/** The ten one-time recovery codes, shown once. The person copies or downloads them and says they kept them before the list goes away. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([`manythreads recovery codes\nEach works once.\n\n${text}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'manythreads-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mfa-codes" data-testid="recovery-codes">
      <p className="note-row">
        Keep these somewhere safe. Each one signs you in once if you lose your device, and this is the only time they are shown.
      </p>
      <ul className="mfa-code-grid">
        {codes.map((c) => (
          <li key={c}><code>{c}</code></li>
        ))}
      </ul>
      <div className="form-actions">
        <button type="button" className="btn" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="btn" onClick={download}>Download</button>
        <button type="button" className="btn primary" data-testid="recovery-saved" onClick={onDone}>I have saved them</button>
      </div>
    </div>
  );
}
