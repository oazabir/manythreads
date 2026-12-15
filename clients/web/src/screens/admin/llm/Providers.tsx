import { useState, type FormEvent } from 'react';
import { LlmProviderKind, type LlmAlias, type LlmProvider } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { createLlmProvider, deleteLlmProvider, updateLlmProvider } from '../../../api/endpoints';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { StatusBadge } from '../../../components/StatusBadge';
import { formatStamp } from '../../../components/when';
import { Alert, Field, Notice, Toggle } from '../../../components/ui';
import { ProviderEditDialog } from './ProviderEditDialog';
import { aliasesOnProvider, removeWords, turnOffWords } from './providerEdit';
import { DEFAULT_PRESET_ID, PRESET_GROUPS, presetById, presetsIn } from './providerPresets';
import { SavedNote, useSaved } from './useSaved';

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
 * A provider row has an Edit button (name, base URL, API version, a new key, Local), and switching one off or removing one asks first and names the aliases that depend on it.
 * A switch in the table saves the moment it is pressed and says "Saved" beside the row. "Local" is the one word for "runs inside this deployment".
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

export function ProvidersSection({ providers, aliases, reload }: { providers: LlmProvider[]; aliases: LlmAlias[]; reload: () => void }) {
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
  const [editing, setEditing] = useState<LlmProvider | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'off' | 'remove'; provider: LlmProvider } | null>(null);
  // the form is folded away while there is a provider to look at: it is not an edit form for the rows above it
  const [adding, setAdding] = useState(providers.length === 0);
  const { saved, flash } = useSaved();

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
      setAdding(false);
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
      flash(provider.id);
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
      flash(provider.id);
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
          <p className="faint llm-help" data-testid="llm-no-providers">No provider yet. Add one before binding an alias.</p>
        ) : (
          <div className="table-wrap">
            <table className="table" data-testid="llm-providers">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Key</th>
                  <th scope="col" title="Local: runs inside this deployment, nothing leaves it">Local</th>
                  <th scope="col">On</th>
                  <th scope="col">Updated</th>
                  <th scope="col"><span className="faint">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {providers.map((p) => (
                  <tr key={p.id} data-provider={p.name}>
                    <td data-label="Name">{p.name}</td>
                    <td data-label="Kind" className="d-cell">{kindLabel[p.kind] ?? p.kind}</td>
                    <td data-label="Endpoint" className="d-cell wrap-any">
                      {p.apiBase ? <span className="mono">{p.apiBase}</span> : <span className="faint">provider default</span>}
                      {p.apiVersion ? <span className="faint"> · {p.apiVersion}</span> : null}
                    </td>
                    <td data-label="Key">
                      {p.hasSecret ? (
                        <StatusBadge tone="ok">Key stored</StatusBadge>
                      ) : p.local || p.apiBase ? (
                        <StatusBadge tone="info" title="An endpoint you host yourself often needs no key">No key needed</StatusBadge>
                      ) : (
                        <StatusBadge tone="warn" title="This provider has no key yet. Open Edit to add one.">No key</StatusBadge>
                      )}
                    </td>
                    <td data-label="Local">
                      <Toggle label={`${p.name} runs inside this deployment`} checked={p.local} onChange={(v) => void setLocal(p, v)} />
                    </td>
                    <td data-label="On">
                      <Toggle label={`${p.name} enabled`} checked={p.enabled} onChange={(v) => (v ? void toggle(p, true) : setConfirm({ kind: 'off', provider: p }))} />
                    </td>
                    <td data-label="Updated" className="d-cell">{formatStamp(p.updatedAt)}</td>
                    <td data-label="Actions" className="d-cell">
                      <div className="bm-actions">
                        <button type="button" className="btn sm" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`} data-testid="llm-provider-edit-open">Edit</button>
                        <button type="button" className="btn sm danger-quiet" onClick={() => setConfirm({ kind: 'remove', provider: p })} aria-label={`Remove ${p.name}`}>Remove</button>
                        <SavedNote on={saved === p.id} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="faint llm-help" data-testid="llm-local-warning">
          Local means the model runs inside this deployment and nothing leaves it. Changing a provider's base URL clears Local unless you tick it again in the same change.
          A switch in the table saves as soon as you press it.
        </p>

        <div>
          <button type="button" className="btn" aria-expanded={adding} aria-controls="llm-add-provider-form" onClick={() => setAdding(!adding)} data-testid="llm-add-provider-open">
            {adding ? 'Hide the form' : 'Add a provider'}
          </button>
        </div>

        {adding ? (
        <form id="llm-add-provider-form" className="stack-form" onSubmit={add} noValidate data-testid="llm-add-provider">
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
          {preset.note ? <p className="faint llm-help" data-testid="llm-provider-note">{preset.note}</p> : null}
          <label className="check" htmlFor="llm-provider-local">
            <input
              id="llm-provider-local"
              type="checkbox"
              data-testid="llm-provider-local"
              checked={isLocal}
              onChange={(e) => setIsLocal(e.target.checked)}
            />{' '}
            Local: runs inside this deployment, nothing leaves it
          </label>
          <p className="fld-hint">Tick it only for a model you host yourself (a service in this cluster, a machine on your network). Only such a model may run the safety check, and the Air-gapped guard allows only such models.</p>
          <div className="form-actions">
            <button type="submit" className="btn primary" disabled={busy || name.trim() === ''}>Add provider</button>
            {providers.length > 0 ? <button type="button" className="btn" onClick={() => setAdding(false)} disabled={busy}>Cancel</button> : null}
          </div>
        </form>
        ) : null}

        {editing ? (
          <ProviderEditDialog
            provider={editing}
            onClose={() => setEditing(null)}
            onSaved={(text) => {
              setEditing(null);
              setError(null);
              setNote(text);
              reload();
            }}
          />
        ) : null}
        {confirm ? (
          <ConfirmDialog
            title={confirm.kind === 'off' ? `Switch off ${confirm.provider.name}?` : `Remove ${confirm.provider.name}?`}
            confirmLabel={confirm.kind === 'off' ? 'Switch off' : 'Remove provider'}
            danger
            testId="llm-provider-confirm"
            onCancel={() => setConfirm(null)}
            onConfirm={async () => {
              if (confirm.kind === 'off') await toggle(confirm.provider, false);
              else await remove(confirm.provider);
              setConfirm(null);
            }}
          >
            <p data-testid="llm-provider-confirm-text">
              {confirm.kind === 'off' ? turnOffWords(confirm.provider, aliasesOnProvider(confirm.provider, aliases)) : removeWords(confirm.provider, aliasesOnProvider(confirm.provider, aliases))}
            </p>
          </ConfirmDialog>
        ) : null}
      </div>
    </section>
  );
}
