import { useId, useState } from 'react';
import { POD_NETWORK_HOSTS_MAX, type GetPodNetworkResponse, type PodNetworkMode, type PodNetworkSetting } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Alert, Notice } from '../../../components/ui';
import { savePodNetwork } from './api';
import { addProblem, allowedCount, closedSummary, closesNetwork, closeWarning, followers, hostsFromText, isChanged, NETWORK_WORDS, toggleGroup, withHosts, withoutHost } from './pod-network';

/*
 * Workspace > Runners > Pod network (P47-10): whether the pods of Claude Code and Codex runners have open internet or only the sites listed here, which predefined groups of sites
 * are allowed (their hosts are shown), and the admin's own sites. Edits are held in a draft until the card's Save, which is always there (greyed, with "No changes", until something changes); Discard goes back to
 * what is saved. Switching from open to closed asks first and says how many runners lose access. A runner may follow
 * this choice or have its own (the Network button on its row).
 */
export function PodNetworkSection({ data, onSaved }: { data: GetPodNetworkResponse; onSaved: (next: GetPodNetworkResponse, text: string) => void }) {
  const [draft, setDraft] = useState<PodNetworkSetting>(data.setting);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const modeName = useId();
  const addId = useId();
  const dirty = isChanged(data.setting, draft);
  const count = allowedCount(data, draft);

  const add = (): void => {
    const hosts = hostsFromText(typed);
    const p = addProblem(draft.hosts, hosts);
    setProblem(p);
    if (p !== null) return;
    setDraft({ ...draft, hosts: withHosts(draft.hosts, hosts) });
    setTyped('');
  };

  const save = async (): Promise<void> => {
    setAsking(false);
    setBusy(true);
    setError(null);
    try {
      const next = await savePodNetwork(draft);
      setDraft(next.setting);
      onSaved(next, NETWORK_WORDS.saved);
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const modes: Array<{ mode: PodNetworkMode; label: string; hint: string }> = [
    { mode: 'open', label: NETWORK_WORDS.open, hint: NETWORK_WORDS.openHint },
    { mode: 'closed', label: NETWORK_WORDS.closed, hint: NETWORK_WORDS.closedHint },
  ];

  return (
    <section className="block" aria-labelledby="rn-net-h" data-testid="pod-network">
      <h2 className="bh" id="rn-net-h">{NETWORK_WORDS.title}</h2>
      <div className="block-body">
        <p className="lede">{NETWORK_WORDS.lede}</p>
        {data.enforced ? null : <Notice tone="warn">{NETWORK_WORDS.notEnforced}</Notice>}
        {error ? <Alert>{error}</Alert> : null}

        <fieldset className="rn-teams" data-testid="pod-network-mode">
          <legend>For every pod, unless its runner chooses</legend>
          {modes.map((m) => (
            <div key={m.mode} className="rn-teams-opt">
              <label className="check">
                <input type="radio" name={modeName} checked={draft.default === m.mode} disabled={busy} onChange={() => setDraft({ ...draft, default: m.mode })} data-testid={`pod-network-${m.mode}`} /> {m.label}
              </label>
              <span className="fld-hint">{m.hint}</span>
            </div>
          ))}
          {draft.default === 'closed' ? <p className={count === 0 ? 'fld-hint rn-warn' : 'fld-hint'} data-testid="pod-network-summary">{closedSummary(count)}</p> : null}
        </fieldset>

        <fieldset className="rn-teams" data-testid="pod-network-groups">
          <legend>{NETWORK_WORDS.groups}</legend>
          <p className="fld-hint">{NETWORK_WORDS.groupsHint}</p>
          <ul className="rn-net-groups">
            {data.groups.map((g) => (
              <li key={g.id} className="rn-net-group" data-group={g.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={g.locked || draft.groups.includes(g.id)}
                    disabled={g.locked || busy}
                    onChange={(e) => setDraft({ ...draft, groups: toggleGroup(draft.groups, g.id, e.target.checked) })}
                    data-testid={`pod-network-group-${g.id}`}
                  />
                  <span className="rn-net-name">
                    <strong>{g.label}</strong>
                    {g.locked ? <span className="rn-net-tag">{NETWORK_WORDS.locked}</span> : null}
                  </span>
                </label>
                <span className="fld-hint">{g.locked ? NETWORK_WORDS.lockedHint : g.hint}</span>
                {g.hosts.length > 0 ? <span className="rn-net-hosts mono">{g.hosts.join('  ')}</span> : null}
              </li>
            ))}
          </ul>
        </fieldset>

        <fieldset className="rn-teams" data-testid="pod-network-own">
          <legend>{NETWORK_WORDS.own}</legend>
          <p className="fld-hint">{NETWORK_WORDS.ownHint}</p>
          {draft.hosts.length === 0 ? (
            <p className="fld-hint" data-testid="pod-network-own-none">{NETWORK_WORDS.noOwn}</p>
          ) : (
            <ul className="rn-net-own">
              {draft.hosts.map((h) => (
                <li key={h} data-host={h}>
                  <span className="mono">{h}</span>
                  <button type="button" className="btn sm" disabled={busy} aria-label={`Remove ${h}`} onClick={() => setDraft({ ...draft, hosts: withoutHost(draft.hosts, h) })}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <div className="rn-net-add">
            <div className="fld">
              <label htmlFor={addId}>{NETWORK_WORDS.addLabel}</label>
              <input
                id={addId}
                value={typed}
                placeholder="api.example.com"
                autoComplete="off"
                spellCheck={false}
                disabled={busy}
                aria-invalid={problem !== null || undefined}
                onChange={(e) => {
                  setTyped(e.target.value);
                  setProblem(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    add();
                  }
                }}
                data-testid="pod-network-add-input"
              />
            </div>
            <button type="button" className="btn" disabled={busy || typed.trim() === ''} onClick={add} data-testid="pod-network-add">{NETWORK_WORDS.add}</button>
          </div>
          <p className="fld-hint">{draft.hosts.length} of {POD_NETWORK_HOSTS_MAX} used.</p>
          {problem ? <p className="dlg-error" role="alert" data-testid="pod-network-problem">{problem}</p> : null}
        </fieldset>

        <div className="rn-net-bar" role="region" aria-label="Save the pod network" data-testid="pod-network-bar">
          <span className="rn-net-state" aria-live="polite" data-testid="pod-network-state">{busy ? NETWORK_WORDS.saving : dirty ? NETWORK_WORDS.unsaved : NETWORK_WORDS.noChanges}</span>
          <span className="rn-net-act">
            {dirty ? (
              <button type="button" className="btn" disabled={busy} onClick={() => { setDraft(data.setting); setProblem(null); setError(null); }} data-testid="pod-network-discard">{NETWORK_WORDS.discard}</button>
            ) : null}
            <button
              type="button"
              className="btn primary"
              disabled={busy || !dirty}
              onClick={() => (closesNetwork(data.setting, draft) ? setAsking(true) : void save())}
              data-testid="pod-network-save"
            >
              {busy ? NETWORK_WORDS.saving : NETWORK_WORDS.save}
            </button>
          </span>
        </div>

        {asking ? (
          <ConfirmDialog
            title="Close the network for pods?"
            confirmLabel="Close the network"
            danger
            testId="pod-network-confirm"
            onCancel={() => setAsking(false)}
            onConfirm={save}
          >
            <p data-testid="pod-network-confirm-text">{closeWarning(followers(data.runners), count)}</p>
            <p>You can open it again here at any time.</p>
          </ConfirmDialog>
        ) : null}
      </div>
    </section>
  );
}
