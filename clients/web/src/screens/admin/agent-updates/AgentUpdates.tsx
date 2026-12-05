import { useEffect, useState, type FormEvent } from 'react';
import { UPDATE_AGENTS, type AgentUpdatesState, type UpdateAgent } from '@manythreads/shared';
import { fetchAgentUpdates, makeAgentUpdaterKey, runAgentUpdates, saveAgentUpdates } from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { PageHeader } from '../../../components/PageHeader';
import { QueryView } from '../../../components/states';
import '../../../styles/admin-agent-updates.css';
import { AGENT_TEXT, WEEKDAYS, daysText, hourText, nextText, resultText, runLine, scheduleError, updaterText, versionsText, whenText } from './words';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Settings → Workspace → Agent updates (P44-01): for Claude Code, Codex and Hermes, the days and the hour the platform looks for a newer release, builds it, tests it and rolls
 * the pods over to it, with what runs now, what is newest and what each overnight run did. Only an owner or admin opens the page (`AdminOnly`); the server asks again.
 */
export function AgentUpdates() {
  const q = useQuery('agent-updates', fetchAgentUpdates);
  return (
    <>
      <PageHeader
        title="Agent updates"
        description="Updates Claude Code, Codex and Hermes overnight. A newer release is built and tested first; the pods switch to it only if it passes, and keep the old one if it does not."
      />
      <QueryView q={q}>{({ state }) => <Updates initial={state} />}</QueryView>
    </>
  );
}

type Form = Record<UpdateAgent, { enabled: boolean; weekdays: number[]; hour: number }>;

const formOf = (s: AgentUpdatesState): Form =>
  Object.fromEntries(s.settings.map((x) => [x.agent, { enabled: x.enabled, weekdays: [...x.weekdays], hour: x.hour }])) as Form;

const sameAgent = (a: Form[UpdateAgent], b: Form[UpdateAgent]): boolean => a.enabled === b.enabled && a.hour === b.hour && daysText(a.weekdays) === daysText(b.weekdays);

function Updates({ initial }: { initial: AgentUpdatesState }) {
  const [state, setState] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);

  const saved_ = formOf(state);
  const changedAgents = UPDATE_AGENTS.filter((a) => !sameAgent(form[a], saved_[a]));
  const problems = Object.fromEntries(UPDATE_AGENTS.map((a) => [a, scheduleError(form[a].enabled, form[a].weekdays)])) as Record<UpdateAgent, string | null>;
  const invalid = UPDATE_AGENTS.some((a) => problems[a] !== null);
  const open = new Set(state.runs.filter((r) => r.state !== 'done').map((r) => r.agent));

  // While a run waits or runs, look again every few seconds.
  useEffect(() => {
    if (open.size === 0) return;
    let alive = true;
    const timer = setInterval(() => {
      fetchAgentUpdates().then(({ state: next }) => alive && setState(next), () => undefined);
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open.size]);

  const edit = (agent: UpdateAgent, patch: Partial<Form[UpdateAgent]>) => {
    setForm({ ...form, [agent]: { ...form[agent], ...patch } });
    setSaved(false);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (changedAgents.length === 0 || invalid || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const next = (await saveAgentUpdates({ agents: changedAgents.map((agent) => ({ agent, enabled: form[agent].enabled, weekdays: [...form[agent].weekdays].sort((a, b) => a - b), hour: form[agent].hour })) })).state;
      setState(next);
      setForm(formOf(next));
      setSaved(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const start = async (agent: UpdateAgent, checkOnly: boolean) => {
    setFailure(null);
    try {
      await runAgentUpdates({ agents: [agent], checkOnly });
      setState((await fetchAgentUpdates()).state);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not start. Try again.');
    }
  };

  const newKey = async () => {
    setFailure(null);
    try {
      setKey((await makeAgentUpdaterKey()).key);
      setState((await fetchAgentUpdates()).state);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not make a key. Try again.');
    }
  };

  return (
    <>
      <section className="box" aria-labelledby="au-updater-title" data-testid="agent-updater">
        <h2 className="box-h" id="au-updater-title">Updater</h2>
        <div className="au-body">
          <p className="au-note" data-testid="agent-updater-status" data-vt-mask>{updaterText(state.updater)}</p>
          <p className="au-note">The updater is a small program (<code>tools/agent-updater</code>) on the machine that builds the images. It asks this page for work every ten minutes, builds and tests the new release there, and reports back.</p>
          <div className="au-actions">
            <button type="button" className="btn" data-testid="agent-updater-key" onClick={() => void newKey()}>{state.updater.keySet ? 'Make a new key' : 'Make a key'}</button>
          </div>
          {key ? (
            <div className="notice warn" data-testid="agent-updater-key-shown">
              <p>Copy this key now; it is not shown again. Put it in <code>/etc/manythreads/agent-updater.key</code> on the machine and keep it private. A new key stops the old one.</p>
              <code className="au-key" data-vt-mask>{key}</code>
            </div>
          ) : null}
        </div>
      </section>

      <form onSubmit={save} noValidate>
        {UPDATE_AGENTS.map((agent) => {
          const setting = state.settings.find((s) => s.agent === agent)!;
          const versions = state.versions.find((v) => v.agent === agent)!;
          const f = form[agent];
          const waiting = open.has(agent);
          const dirty = !sameAgent(f, saved_[agent]);
          return (
            <section key={agent} className="box" aria-labelledby={`au-${agent}-title`} data-testid={`agent-update-${agent}`}>
              <h2 className="box-h" id={`au-${agent}-title`}>{AGENT_TEXT[agent].title}</h2>
              <div className="au-body">
                <p className="au-note">{AGENT_TEXT[agent].what}</p>
                <label className="check" htmlFor={`au-${agent}-on`}>
                  <input id={`au-${agent}-on`} type="checkbox" data-testid={`agent-update-${agent}-enabled`} checked={f.enabled} onChange={(e) => edit(agent, { enabled: e.target.checked })} /> Update overnight
                </label>
                <fieldset className="au-days" disabled={!f.enabled}>
                  <legend>Days</legend>
                  {WEEKDAYS.map((name, d) => (
                    <label key={name} className="check au-day" htmlFor={`au-${agent}-d${d}`}>
                      <input
                        id={`au-${agent}-d${d}`}
                        type="checkbox"
                        data-testid={`agent-update-${agent}-day-${d}`}
                        checked={f.weekdays.includes(d)}
                        onChange={(e) => edit(agent, { weekdays: e.target.checked ? [...f.weekdays, d] : f.weekdays.filter((x) => x !== d) })}
                      />{' '}
                      {name.slice(0, 3)}
                    </label>
                  ))}
                </fieldset>
                <div className="fld au-hour">
                  <label htmlFor={`au-${agent}-hour`}>Time (UTC)</label>
                  <select id={`au-${agent}-hour`} data-testid={`agent-update-${agent}-hour`} value={f.hour} disabled={!f.enabled} onChange={(e) => edit(agent, { hour: Number(e.target.value) })}>
                    {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
                  </select>
                </div>
                {problems[agent] ? <p className="au-error" role="alert">{problems[agent]}</p> : null}
                <p className="au-note" data-testid={`agent-update-${agent}-next`} data-vt-mask>{dirty ? 'Save to see when the next update is.' : nextText(setting, state.updater.connected)}</p>
                <p className="au-note" data-testid={`agent-update-${agent}-versions`} data-vt-mask>{versionsText(versions)}</p>
                <div className="au-actions">
                  <button type="button" className="btn" data-testid={`agent-update-${agent}-check`} disabled={waiting || dirty} onClick={() => void start(agent, true)}>Check now</button>
                  <button type="button" className="btn" data-testid={`agent-update-${agent}-update`} disabled={waiting || dirty} onClick={() => void start(agent, false)}>{waiting ? 'Waiting…' : 'Update now'}</button>
                </div>
              </div>
            </section>
          );
        })}
        {failure ? <p className="au-error" role="alert">{failure}</p> : null}
        <div className="au-actions">
          <button type="submit" className="btn primary" data-testid="agent-updates-save" disabled={changedAgents.length === 0 || invalid || busy}>{busy ? 'Saving…' : 'Save'}</button>
          <span className="au-note" role="status">{saved && changedAgents.length === 0 ? 'Saved.' : ''}</span>
        </div>
      </form>

      <section className="box" aria-labelledby="au-history-title" data-testid="agent-updates-history">
        <h2 className="box-h" id="au-history-title">History</h2>
        <div className="au-body">
          {state.runs.length === 0 ? (
            <p className="au-note">Nothing has run yet.</p>
          ) : (
            <table className="au-table" data-vt-mask>
              <thead><tr><th scope="col">When</th><th scope="col">Agent</th><th scope="col">Result</th><th scope="col">Details</th></tr></thead>
              <tbody>
                {state.runs.map((r) => (
                  <tr key={r.id} data-testid="agent-update-run">
                    <td>{whenText(r)}</td>
                    <td>{AGENT_TEXT[r.agent].title}{r.checkOnly ? ' (check)' : ''}</td>
                    <td>{resultText(r)}</td>
                    <td>{runLine(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  );
}
