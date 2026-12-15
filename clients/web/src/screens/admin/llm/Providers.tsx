import { useState, type FormEvent } from 'react';
import { LlmProviderKind, type LlmProvider } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { createLlmProvider, deleteLlmProvider, updateLlmProvider } from '../../../api/endpoints';
import { Alert, Field, Notice, Time, Toggle } from '../../../components/ui';
import { DEFAULT_PRESET_ID, PRESET_GROUPS, presetById, presetsIn } from './providerPresets';

/*
 * Workspace → LLM → Model providers (SPEC §10.1, PLAN P5-06/P5-08). Where the calls go and how they authenticate.
 *
 * The key is write-only: it is sent once, stored by the kernel's secret service, and never read back — the row says only
 * whether one is stored (`hasSecret`). Clearing it is an empty field on an edit, which is the one way to remove a
 * credential without deleting the provider.
 *
 * "Runs inside this deployment — never egress" is the admin's word that an endpoint (an in-cluster Service, a model on the same network) is
 * local: the platform does not guess it from a host name. It is what lets the gate's classifier use a model (SPEC §7.3: never a remote provider),
 * what the air-gapped preset accepts, and what the strict-egress allowlist does not apply to. A loopback endpoint is local without it.
 *
 * "Add a provider" starts from a list of known providers (`providerPresets.ts`): choosing one fills in the name, kind, base URL, API version and the local flag, and links to
 * the page where that provider hands out a key. Every field stays editable; "Custom" leaves them empty and shows the kind.
 *
 * A disabled provider stays configured but is skipped when the gateway rebuilds the model list, so turning one off is
 * how an admin takes a provider out of service without losing its endpoint.
 */

const KINDS = LlmProviderKind.options;

const kindLabel: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  azure: 'Azure OpenAI',
  bedrock: 'Amazon Bedrock',
  google: 'Google',
  ollama: 'Ollama (local)',
  openai_compatible: 'OpenAI-compatible',
};

export function ProvidersSection({ providers, reload }: { providers: LlmProvider[]; reload: () => void }) {
  const first = presetById(DEFAULT_PRESET_ID);
  const [presetId, setPresetId] = useState(first.id);
  const [name, setName] = useState(first.name);
  const [kind, setKind] = useState<(typeof KINDS)[number]>(first.kind);
  const [apiKey, setApiKey] = useState('');
  const [apiBase, setApiBase] = useState(first.apiBase);
  const [apiVersion, setApiVersion] = useState(first.apiVersion);
  const [isLocal, setIsLocal] = useState(first.local);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const preset = presetById(presetId);

  /** Fill the form from a known provider. A name the admin typed themselves is kept; the name of the previous preset is replaced. */
  function choose(id: string) {
    const next = presetById(id);
    setName((current) => (current.trim() === '' || current === preset.name ? next.name : current));
    setPresetId(next.id);
    setKind(next.kind);
    setApiBase(next.apiBase);
    setApiVersion(next.apiVersion);
    setIsLocal(next.local);
  }

  function fail(err: unknown) {
    setNote(null);
    setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      await createLlmProvider({
        name: name.trim(),
        kind,
        // A blank field is omitted rather than sent empty: the schema refuses an empty URL or an empty key.
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(apiBase.trim() ? { apiBase: apiBase.trim() } : {}),
        ...(apiVersion.trim() ? { apiVersion: apiVersion.trim() } : {}),
        ...(isLocal ? { local: true } : {}),
      });
      setName(preset.name);
      setApiKey('');
      setApiBase(preset.apiBase);
      setApiVersion(preset.apiVersion);
      setIsLocal(preset.local);
      setNote('Provider added. The gateway is being brought in line.');
      reload();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(provider: LlmProvider, enabled: boolean) {
    setError(null);
    setNote(null);
    try {
      await updateLlmProvider(provider.id, { enabled });
      setNote(`${provider.name} is ${enabled ? 'on' : 'off'}.`);
      reload();
    } catch (err) {
      fail(err);
    }
  }

  async function setLocal(provider: LlmProvider, local: boolean) {
    setError(null);
    setNote(null);
    try {
      await updateLlmProvider(provider.id, { local });
      setNote(`${provider.name} ${local ? 'runs inside this deployment' : 'is treated as outside this deployment'}.`);
      reload();
    } catch (err) {
      fail(err);
    }
  }

  async function remove(provider: LlmProvider) {
    setError(null);
    setNote(null);
    try {
      await deleteLlmProvider(provider.id);
      setNote(`${provider.name} removed.`);
      reload();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <section className="block" aria-labelledby="llm-providers">
      <h2 className="bh" id="llm-providers">Model providers</h2>
      <div className="block-body">
        {error ? <Alert>{error}</Alert> : null}
        {note ? <Notice>{note}</Notice> : null}
        {providers.length === 0 ? (
          <p className="faint" data-testid="llm-no-providers">No provider yet. Add one before binding an alias.</p>
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="llm-providers">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Key</th>
                  <th scope="col" title="Runs inside this deployment — never egress">Local</th>
                  <th scope="col">On</th>
                  <th scope="col"><span className="faint">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.id} data-provider={p.name}>
                    <td data-label="Name">{p.name}</td>
                    <td data-label="Kind" className="d-cell">{kindLabel[p.kind] ?? p.kind}</td>
                    <td data-label="Endpoint" className="d-cell">
                      {p.apiBase ? <span className="mono">{p.apiBase}</span> : <span className="faint">provider default</span>}
                      {p.apiVersion ? <span className="faint"> · {p.apiVersion}</span> : null}
                    </td>
                    <td data-label="Key">
                      {p.hasSecret ? <span className="kind h">stored</span> : <span className="kind ru">none</span>}
                    </td>
                    <td data-label="Local">
                      <Toggle label={`${p.name} runs inside this deployment`} checked={p.local} onChange={(v) => void setLocal(p, v)} />
                    </td>
                    <td data-label="On">
                      <Toggle label={`${p.name} enabled`} checked={p.enabled} onChange={(v) => void toggle(p, v)} />
                    </td>
                    <td data-label="Actions" className="d-cell">
                      <button type="button" className="btn" onClick={() => void remove(p)}>Remove</button>
                      <span className="faint"> · updated <Time iso={p.updatedAt} /></span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="faint" data-testid="llm-local-warning">
          Changing a provider's base URL clears "Runs inside this deployment" unless you tick it again in the same change.
        </p>

        <form className="stack-form" onSubmit={add} noValidate data-testid="llm-add-provider">
          <h3 className="sh">Add a provider</h3>
          <div className="form-grid">
            <div className="fld">
              <label htmlFor="llm-provider-preset">Provider</label>
              <select id="llm-provider-preset" data-testid="llm-provider-preset" value={presetId} onChange={(e) => choose(e.target.value)}>
                {PRESET_GROUPS.map((group) => (
                  <optgroup key={group} label={group}>
                    {presetsIn(group).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                  </optgroup>
                ))}
              </select>
              <p className="fld-hint">Picking one fills in the rest. You can still change any field.</p>
            </div>
            <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Anthropic (production)" />
            {preset.id === 'custom' ? (
              <div className="fld">
                <label htmlFor="llm-provider-kind">Kind</label>
                <select id="llm-provider-kind" value={kind} onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}>
                  {KINDS.map((k) => <option key={k} value={k}>{kindLabel[k] ?? k}</option>)}
                </select>
                <p className="fld-hint">How the gateway talks to it. Pick OpenAI-compatible for most other services.</p>
              </div>
            ) : null}
            <Field
              label="API key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              hint={
                <>
                  {preset.keyRequired ? 'Stored once and never shown again.' : 'Stored once and never shown again. Leave empty for a keyless endpoint.'}
                  {preset.keyUrl ? (
                    <>
                      {' '}
                      <a href={preset.keyUrl} target="_blank" rel="noopener noreferrer" data-testid="llm-provider-key-link">Get a key from {preset.label}</a>
                    </>
                  ) : null}
                </>
              }
            />
            <Field
              label="Base URL"
              type="url"
              value={apiBase}
              onChange={(e) => setApiBase(e.target.value)}
              placeholder={preset.basePlaceholder ?? ''}
              hint={preset.apiBase ? `${preset.label}'s own address. Change it only for a proxy.` : 'Empty uses the provider\'s own address.'}
            />
            {preset.id === 'azure' || preset.id === 'custom' ? (
              <Field label="API version" value={apiVersion} onChange={(e) => setApiVersion(e.target.value)} hint="Azure needs one; most kinds do not." />
            ) : null}
          </div>
          {preset.note ? <p className="faint" data-testid="llm-provider-note">{preset.note}</p> : null}
          <label className="check" htmlFor="llm-provider-local">
            <input
              id="llm-provider-local"
              type="checkbox"
              data-testid="llm-provider-local"
              checked={isLocal}
              onChange={(e) => setIsLocal(e.target.checked)}
            />{' '}
            Runs inside this deployment — never egress
          </label>
          <p className="faint">Only for endpoints you host inside this deployment.</p>
          <p className="faint">Tick it for a model you host yourself (an in-cluster Service, a machine on your network). The gate's classifier and the air-gapped preset use only such a model.</p>
          <button type="submit" className="btn primary" disabled={busy || name.trim() === ''}>Add provider</button>
        </form>
      </div>
    </section>
  );
}
