import { useState, type FormEvent } from 'react';
import type { LlmProvider } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { updateLlmProvider } from '../../../api/endpoints';
import { Dialog } from '../../../components/Dialog';
import { Field } from '../../../components/ui';
import { formOf, providerPatch } from './providerEdit';

/**
 * Edit a model provider (P56-01): its name, base URL, API version and "Local", and a new key. The stored key is never shown and never read back; typing a new one replaces it,
 * and "Remove the stored key" clears it. Only the fields that changed are sent.
 */
export function ProviderEditDialog({ provider, onClose, onSaved }: { provider: LlmProvider; onClose: () => void; onSaved: (text: string) => void }) {
  const [form, setForm] = useState(() => formOf(provider));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = providerPatch(provider, form);
  const set = (change: Partial<typeof form>): void => setForm({ ...form, ...change });
  const showVersion = provider.kind === 'azure' || provider.apiVersion !== null;

  async function save(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (patch === null) return;
    setBusy(true);
    setError(null);
    try {
      await updateLlmProvider(provider.id, patch);
      onSaved(`${patch.name ?? provider.name} is saved. The gateway is being brought in line.`);
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Edit ${provider.name}`}
      onClose={busy ? () => undefined : onClose}
      testId="llm-provider-edit"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="llm-provider-edit-form" className="btn primary" disabled={busy || patch === null} data-testid="llm-provider-edit-save">
            {busy ? 'Saving…' : patch === null ? 'No changes' : 'Save'}
          </button>
        </>
      }
    >
      <form id="llm-provider-edit-form" className="stack-form bm-edit" onSubmit={(e) => void save(e)} noValidate>
        <Field label="Name" value={form.name} onChange={(e) => set({ name: e.target.value })} maxLength={80} />
        <Field
          label="Base URL"
          type="url"
          value={form.apiBase}
          onChange={(e) => set({ apiBase: e.target.value })}
          hint="Empty uses the provider's own address. Changing the address asks for the Local answer again, so check the box below."
        />
        {showVersion ? <Field label="API version" value={form.apiVersion} onChange={(e) => set({ apiVersion: e.target.value })} /> : null}
        <Field
          label="New API key"
          type="password"
          autoComplete="new-password"
          value={form.newKey}
          onChange={(e) => set({ newKey: e.target.value, removeKey: false })}
          placeholder={provider.hasSecret ? 'Leave empty to keep the stored key' : 'No key is stored'}
          hint={provider.hasSecret ? 'A key is stored and is never shown. Typing a new one replaces it at once.' : 'Stored once and never shown again.'}
        />
        {provider.hasSecret ? (
          <label className="check" htmlFor="llm-provider-remove-key">
            <input id="llm-provider-remove-key" type="checkbox" checked={form.removeKey && form.newKey.trim() === ''} disabled={form.newKey.trim() !== ''} onChange={(e) => set({ removeKey: e.target.checked })} /> Remove the stored key
          </label>
        ) : null}
        <label className="check" htmlFor="llm-provider-edit-local">
          <input id="llm-provider-edit-local" type="checkbox" checked={form.local} onChange={(e) => set({ local: e.target.checked })} data-testid="llm-provider-edit-local" /> Local: runs inside this deployment, nothing leaves it
        </label>
        {error ? <p className="alert" role="alert">{error}</p> : null}
      </form>
    </Dialog>
  );
}
