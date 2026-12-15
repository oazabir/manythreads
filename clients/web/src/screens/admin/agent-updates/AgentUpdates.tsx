import { useEffect, useState, type FormEvent } from 'react';
import { UPDATE_AGENTS, type AgentUpdatesState, type UpdateAgent } from '@manythreads/shared';
import { fetchAgentUpdates, makeAgentUpdaterKey, runAgentUpdates, saveAgentUpdates } from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { PageHeader } from '../../../components/PageHeader';
import { Callout, StatusBadge } from '../../../components/StatusBadge';
import { QueryView } from '../../../components/states';
import { Toggle } from '../../../components/ui';
import '../../../styles/admin-agent-updates.css';
import { SaveRow, useFlash } from '../SaveRow';
import {
  AGENT_TEXT,
  WEEKDAYS,
  allSchedulesOff,
  checkIsOld,
  daysText,
  hourText,
  keyMadeText,
  nextShort,
  resultText,
  resultTone,
  runMessage,
  runVersions,
  scheduleError,
  updaterStatus,
  updaterText,
  versionStatus,
  versionsText,
  whenAgo,
  whenText,
} from './words';

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Settings → Workspace → Agent updates (P44-01, P56-01): for Claude Code, Codex and Hermes, what the pods run and whether a newer release waits (one badge each), the days and the
 * hour the platform looks for a newer release, builds it, tests it and rolls the pods over to it (one compact table, one Save inside its card), and what each run did.
 * Only an owner or admin opens the page (`AdminOnly`); the server asks again.
 */
export function AgentUpdates() {
  const q = useQuery('agent-updates', fetchAgentUpdates);
  return (
    <>
      <PageHeader
        title="Agent updates"
        description="Keeps Claude Code, Codex and Hermes up to date. A newer release is built and tested first; the pods switch to it only if it passes, and keep the old one if it does not. Below you choose which agents update by themselves overnight."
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
  const [saved, setSaved] = useFlash();
  const [failure, setFailure] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [confirmKey, setConfirmKey] = useState(false);

  const saved_ = formOf(state);
  const changedAgents = UPDATE_AGENTS.filter((a) => !sameAgent(form[a], saved_[a]));
  const problems = Object.fromEntries(UPDATE_AGENTS.map((a) => [a, scheduleError(form[a].enabled, form[a].weekdays)])) as Record<UpdateAgent, string | null>;
  const invalid = UPDATE_AGENTS.some((a) => problems[a] !== null);
  const open = new Set(state.runs.filter((r) => r.state !== 'done').map((r) => r.agent));
  const updater = updaterStatus(state.updater);
  const autoOff = allSchedulesOff(state.settings);
  const showSaid = state.runs.some((r) => runMessage(r) !== '');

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

  /** Makes the key; throws when the server refuses, so the confirmation can show why. */
  const newKey = async (): Promise<void> => {
    setFailure(null);
    setKey((await makeAgentUpdaterKey()).key);
    setState((await fetchAgentUpdates()).state);
  };

  return (
    <>
      {autoOff ? (
        <Callout tone="warn" title="Automatic updates are off" testId="agent-updates-off">
          No agent is set to update overnight, so nothing updates by itself. A release is only looked for or applied when you press Check now or Update now. Turn an agent on in “Overnight schedule” below.
        </Callout>
      ) : null}

      <section className="box" aria-labelledby="au-updater-title" data-testid="agent-updater">
        <h2 className="box-h" id="au-updater-title">Updater <StatusBadge tone={updater.tone} testId="agent-updater-badge">{updater.label}</StatusBadge></h2>
        <div className="au-body">
          <p className="au-note" data-testid="agent-updater-status" data-vt-mask>{updaterText(state.updater)}</p>
          {keyMadeText(state.updater) ? <p className="au-note" data-testid="agent-updater-key-made" data-vt-mask>{keyMadeText(state.updater)}</p> : null}
          <p className="au-note">The updater is a small program (<code>tools/agent-updater</code>) on the machine that builds the images. It asks this page for work every ten minutes, builds and tests the new release there, and reports back.</p>
          <div className="au-actions">
            <button
              type="button"
              className={state.updater.keySet ? 'btn danger-quiet' : 'btn'}
              data-testid="agent-updater-key"
              onClick={() => (state.updater.keySet ? setConfirmKey(true) : void newKey().catch((err) => setFailure(isApiError(err) ? err.message : 'Could not make a key. Try again.')))}
            >
              {state.updater.keySet ? 'Make a new key' : 'Make a key'}
            </button>
          </div>
          {key ? (
            <div className="notice warn" data-testid="agent-updater-key-shown">
              <p>Copy this key now; it is not shown again. Put it in <code>/etc/manythreads/agent-updater.key</code> on the machine and keep it private. The old key no longer works.</p>
              <code className="au-key" data-vt-mask>{key}</code>
            </div>
          ) : null}
        </div>
      </section>

      <section className="box" aria-labelledby="au-agents-title" data-testid="agent-versions">
        <h2 className="box-h" id="au-agents-title">What runs now</h2>
        <div className="au-body">
          <p className="au-note">
            <b>Pods</b> are the team pods that run the bots. <b>Newest</b> is the newest release the updater found for them at its last check. The <b>build machine</b> is the one the updater runs on; its own copy updates separately and can be ahead of the pods.
          </p>
          <p className="au-note"><b>Check now</b> only looks for a newer release and changes nothing. <b>Update now</b> builds and tests it first, then switches the pods only if it passes; a bot that is running while the pods restart is cut off. Both act at once; they do not need Save.</p>
          <ul className="au-agents">
            {UPDATE_AGENTS.map((agent) => {
              const versions = state.versions.find((v) => v.agent === agent)!;
              const status = versionStatus(versions);
              const waiting = open.has(agent);
              const dirty = !sameAgent(form[agent], saved_[agent]);
              return (
                <li key={agent} className="au-agent" data-testid={`agent-update-${agent}`}>
                  <div className="au-agent-head">
                    <strong>{AGENT_TEXT[agent].title}</strong>
                    <StatusBadge tone={status.tone} testId={`agent-update-${agent}-status`}>{status.label}</StatusBadge>
                    {checkIsOld(versions) ? <StatusBadge tone="warn" testId={`agent-update-${agent}-old`} title="The updater only looks for the newest release when a check or an update runs. Press Check now for a fresh answer.">Release check is old</StatusBadge> : null}
                  </div>
                  <p className="au-note">{AGENT_TEXT[agent].what}</p>
                  <p className="au-note" data-testid={`agent-update-${agent}-versions`} data-vt-mask>{versionsText(versions)}</p>
                  <div className="au-actions">
                    <button type="button" className="btn" data-testid={`agent-update-${agent}-check`} disabled={waiting || dirty} title="Looks for a newer release. Changes nothing." onClick={() => void start(agent, true)}>Check now</button>
                    <button type="button" className="btn" data-testid={`agent-update-${agent}-update`} disabled={waiting || dirty} title="Builds and tests the newest release, then switches the pods if it passes." onClick={() => void start(agent, false)}>{waiting ? 'Waiting…' : 'Update now'}</button>
                    {dirty ? <span className="au-note">Save the schedule below first.</span> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <form className="box" onSubmit={save} noValidate aria-labelledby="au-schedule-title" data-testid="agent-schedule">
        <h2 className="box-h" id="au-schedule-title">Overnight schedule</h2>
        <div className="au-body">
          <p className="au-note">When each agent is looked after on its own. Times are UTC. Turn an agent off and its days are cleared from view.</p>
          <table className="ops-table ops-stack au-schedule" data-testid="agent-schedule-table">
            <thead>
              <tr><th scope="col">Agent</th><th scope="col">Update overnight</th><th scope="col">Days</th><th scope="col">Time (UTC)</th><th scope="col">Next</th></tr>
            </thead>
            <tbody>
              {UPDATE_AGENTS.map((agent) => {
                const setting = state.settings.find((s) => s.agent === agent)!;
                const f = form[agent];
                const dirty = !sameAgent(f, saved_[agent]);
                return (
                  <tr key={agent} data-testid={`agent-update-${agent}-schedule`}>
                    <th scope="row" data-label="Agent">{AGENT_TEXT[agent].title}</th>
                    <td data-label="Update overnight">
                      <span className="ops-val au-switch">
                        <Toggle checked={f.enabled} onChange={(v) => edit(agent, { enabled: v })} label={`Update ${AGENT_TEXT[agent].title} overnight`} testId={`agent-update-${agent}-enabled`} />
                        <span className="au-note">{f.enabled ? 'On' : 'Off'}</span>
                      </span>
                    </td>
                    <td data-label="Days">
                      {f.enabled ? (
                        <fieldset className="au-days">
                          <legend className="au-sr">Days for {AGENT_TEXT[agent].title}</legend>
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
                      ) : <span className="au-note">Off</span>}
                    </td>
                    <td data-label="Time (UTC)">
                      {f.enabled ? (
                        <>
                          <label className="au-sr" htmlFor={`au-${agent}-hour`}>Time (UTC) for {AGENT_TEXT[agent].title}</label>
                          <select id={`au-${agent}-hour`} data-testid={`agent-update-${agent}-hour`} value={f.hour} onChange={(e) => edit(agent, { hour: Number(e.target.value) })}>
                            {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
                          </select>
                        </>
                      ) : <span className="au-note">Off</span>}
                    </td>
                    <td data-label="Next">
                      <span className="ops-val">
                        <span className="au-note" data-testid={`agent-update-${agent}-next`} data-vt-mask>{dirty ? 'Save to see when.' : nextShort(setting)}</span>
                        {problems[agent] ? <span className="au-error" role="alert"> {problems[agent]}</span> : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!state.updater.connected ? <p className="au-note">Nothing will happen until an updater is connected (see the Updater box above).</p> : null}
          {failure ? <p className="au-error" role="alert">{failure}</p> : null}
          <SaveRow changed={changedAgents.length > 0} invalid={invalid} busy={busy} saved={saved} saveTestId="agent-updates-save" className="au-actions" />
        </div>
      </form>

      <section className="box" aria-labelledby="au-history-title" data-testid="agent-updates-history">
        <h2 className="box-h" id="au-history-title">History</h2>
        <div className="au-body">
          {state.runs.length === 0 ? (
            <p className="au-note">Nothing has run yet.</p>
          ) : (
            <table className="ops-table ops-stack" data-vt-mask>
              <thead><tr><th scope="col">When</th><th scope="col">Agent</th><th scope="col">Action</th><th scope="col">Result</th><th scope="col">Versions</th>{showSaid ? <th scope="col">What the updater said</th> : null}</tr></thead>
              <tbody>
                {state.runs.map((r) => (
                  <tr key={r.id} data-testid="agent-update-run">
                    <td data-label="When"><span className="ops-val">{whenText(r)} <span className="au-note">({whenAgo(r)})</span></span></td>
                    <td data-label="Agent">{AGENT_TEXT[r.agent].title}</td>
                    <td data-label="Action">{r.checkOnly ? 'Check' : 'Update'}</td>
                    <td data-label="Result"><StatusBadge tone={resultTone(r)}>{resultText(r)}</StatusBadge></td>
                    <td data-label="Versions">{runVersions(r)}</td>
                    {showSaid ? <td data-label="What the updater said">{runMessage(r)}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {confirmKey ? (
        <ConfirmDialog
          title="Make a new updater key?"
          confirmLabel="Make a new key"
          testId="agent-updater-key-confirm"
          onCancel={() => setConfirmKey(false)}
          onConfirm={async () => {
            await newKey();
            setConfirmKey(false);
          }}
        >
          <p>The current key stops working at once. The updater gets no work until you put the new key in <code>/etc/manythreads/agent-updater.key</code> on its machine.</p>
          {keyMadeText(state.updater) ? <p data-testid="agent-updater-key-confirm-made">{keyMadeText(state.updater)}</p> : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
