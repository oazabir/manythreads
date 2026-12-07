import { useId, useState } from 'react';
import type { BotRunner, GetPodNetworkResponse, PodNetworkRunner, RunnerNetworkChoice } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { Dialog } from '../../../components/Dialog';
import { setRunnerNetwork } from './api';
import { networkLine, RUNNER_CHOICES, runnerNetworkSavedWords } from './pod-network';

/**
 * The Network row of a Claude Code or Codex runner (P47-10): follow the workspace's choice, or have open internet or closed internet (allowed sites only) of its own.
 * The sites themselves are listed once, in Pod network on this page.
 */
export function NetworkDialog({ runner, current, onClose, onDone }: { runner: BotRunner; current: PodNetworkRunner; onClose: () => void; onDone: (next: GetPodNetworkResponse, text: string) => void }) {
  const [choice, setChoice] = useState<RunnerNetworkChoice>(current.network);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const name = useId();

  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const next = await setRunnerNetwork(runner.id, choice);
      onDone(next, runnerNetworkSavedWords(runner.label, choice, next.setting.default));
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Network for ${runner.label}`}
      onClose={onClose}
      testId="runner-network-dialog"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>{error ? 'Close' : 'Cancel'}</button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || choice === current.network} data-testid="runner-network-save">Save</button>
        </>
      }
    >
      <p className="dlg-text" data-testid="runner-network-now">Now: {networkLine(current)}.</p>
      <fieldset className="rn-teams">
        <legend>What this runner&rsquo;s pods may reach</legend>
        {RUNNER_CHOICES.map((c) => (
          <div key={c.value} className="rn-teams-opt">
            <label className="check">
              <input type="radio" name={name} checked={choice === c.value} disabled={busy} onChange={() => setChoice(c.value)} data-testid={`runner-network-${c.value}`} /> {c.label}
            </label>
            <span className="fld-hint">{c.hint}</span>
          </div>
        ))}
      </fieldset>
      {current.note ? <p className="fld-hint rn-warn" data-testid="runner-network-note">{current.note}</p> : null}
      {error ? <p className="dlg-error" role="alert">{error}</p> : null}
    </Dialog>
  );
}
