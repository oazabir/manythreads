import { useEffect, useState, type FormEvent } from 'react';
import {
  MAINTENANCE_DAYS,
  MAINTENANCE_TASKS,
  RETENTION_MEMORY_LOG_DAYS,
  RETENTION_RUN_LOG_DAYS,
  type MaintenanceDaysTask,
  type MaintenanceSettings,
  type MaintenanceTaskId,
  type RetentionSettings,
} from '@manythreads/shared';
import {
  fetchMaintenanceSettings,
  fetchRetentionSettings,
  previewRetention,
  runMaintenance,
  saveMaintenanceSettings,
  saveRetentionSettings,
} from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { PageHeader } from '../../../components/PageHeader';
import { QueryView } from '../../../components/states';
import '../../../styles/admin-maintenance.css';
import { HOURS, TASKS, WEEKDAYS, daysError, hourText, nextRunText, retentionModeText, sizeText, summaryText, sweepText, windowError } from './words';

/**
 * Settings → Workspace → Maintenance (P43-01): the housekeeping and tuning the platform does once a week: when, which tasks, how many days two of
 * them keep, a preview and "run now", the last result and the table health report. Below it, how long run logs and memory notes are kept. Only an
 * owner or admin opens the page (`AdminOnly`); the server asks again.
 */
export function Maintenance() {
  const weekly = useQuery('maintenance', fetchMaintenanceSettings);
  const logs = useQuery('retention', fetchRetentionSettings);
  return (
    <>
      <PageHeader
        title="Maintenance"
        description="Housekeeping and tuning that runs once a week: it clears out bookkeeping nobody reads again and keeps the database quick. It never touches messages, files, approvals or the audit trail."
      />
      <QueryView q={weekly}>{({ settings }) => <WeeklyMaintenance initial={settings} />}</QueryView>
      <QueryView q={logs}>{({ settings }) => <LogWindows initial={settings} />}</QueryView>
    </>
  );
}

type Form = { enabled: boolean; weekday: number; hour: number; on: Record<MaintenanceTaskId, boolean>; days: Record<MaintenanceDaysTask, string> };

const formOf = (s: MaintenanceSettings): Form => ({
  enabled: s.enabled,
  weekday: s.weekday,
  hour: s.hour,
  on: Object.fromEntries(s.tasks.map((t) => [t.id, t.enabled])) as Record<MaintenanceTaskId, boolean>,
  days: {
    outbox: String(s.tasks.find((t) => t.id === 'outbox')?.days ?? MAINTENANCE_DAYS.outbox.default),
    jobs: String(s.tasks.find((t) => t.id === 'jobs')?.days ?? MAINTENANCE_DAYS.jobs.default),
  },
});

const sameForm = (a: Form, b: Form): boolean =>
  a.enabled === b.enabled && a.weekday === b.weekday && a.hour === b.hour && a.days.outbox === b.days.outbox && a.days.jobs === b.days.jobs && MAINTENANCE_TASKS.every((t) => a.on[t] === b.on[t]);

function WeeklyMaintenance({ initial }: { initial: MaintenanceSettings }) {
  const [settings, setSettings] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // What a started run or preview is waiting for: the id the newest result has now, which a new one replaces.
  const [waiting, setWaiting] = useState<{ kind: 'run' | 'preview'; was: string | null; since: number } | null>(null);

  const problems = {
    outbox: form.on.outbox ? daysError('outbox', form.days.outbox) : null,
    jobs: form.on.jobs ? daysError('jobs', form.days.jobs) : null,
  };
  const invalid = problems.outbox !== null || problems.jobs !== null;
  const changed = !sameForm(form, formOf(settings));
  const polling = waiting !== null || settings.running;

  useEffect(() => {
    if (!polling) return;
    let alive = true;
    const timer = setInterval(() => {
      fetchMaintenanceSettings().then(
        ({ settings: next }) => {
          if (!alive) return;
          setSettings(next);
          if (!waiting) return;
          const now = waiting.kind === 'run' ? next.lastRun?.runId : next.lastPreview?.runId;
          if ((now ?? null) !== waiting.was && !next.running) setWaiting(null);
          else if (Date.now() - waiting.since > 180_000) {
            setWaiting(null);
            setFailure('It is taking longer than expected. Check again in a few minutes.');
          }
        },
        () => undefined,
      );
    }, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [polling, waiting]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed || invalid || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const next = (
        await saveMaintenanceSettings({
          enabled: form.enabled,
          weekday: form.weekday,
          hour: form.hour,
          tasks: MAINTENANCE_TASKS.map((id) => ({
            id,
            enabled: form.on[id],
            ...(id === 'outbox' || id === 'jobs' ? { days: Number(form.days[id]) } : {}),
          })),
        })
      ).settings;
      setSettings(next);
      setForm(formOf(next));
      setSaved(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const start = async (dryRun: boolean) => {
    setFailure(null);
    const was = (dryRun ? settings.lastPreview : settings.lastRun)?.runId ?? null;
    try {
      await runMaintenance({ dryRun });
      setWaiting({ kind: dryRun ? 'preview' : 'run', was, since: Date.now() });
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not start. Try again.');
    }
  };

  const latest = [settings.lastRun, settings.lastPreview].filter((s) => s?.report).sort((a, b) => (b!.finishedAt > a!.finishedAt ? 1 : -1))[0] ?? null;
  const report = latest?.report ?? null;
  const canRun = settings.deploymentOn && !polling && !changed;

  return (
    <>
      <section className="box" aria-labelledby="mt-title" data-testid="maintenance">
        <h2 className="box-h" id="mt-title">Weekly run</h2>
        <form className="mt-body" onSubmit={save} noValidate>
          {settings.deploymentOn ? null : <p className="notice warn" data-testid="maintenance-off">Maintenance is switched off for this installation, so nothing runs.</p>}
          <label className="check" htmlFor="mt-enabled">
            <input id="mt-enabled" type="checkbox" data-testid="maintenance-enabled" checked={form.enabled} onChange={(e) => { setForm({ ...form, enabled: e.target.checked }); setSaved(false); }} /> Run maintenance every week
          </label>
          <div className="mt-when">
            <div className="fld">
              <label htmlFor="mt-weekday">Day</label>
              <select id="mt-weekday" data-testid="maintenance-weekday" value={form.weekday} disabled={!form.enabled} onChange={(e) => { setForm({ ...form, weekday: Number(e.target.value) }); setSaved(false); }}>
                {WEEKDAYS.map((name, i) => <option key={name} value={i}>{name}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="mt-hour">Time (UTC)</label>
              <select id="mt-hour" data-testid="maintenance-hour" value={form.hour} disabled={!form.enabled} onChange={(e) => { setForm({ ...form, hour: Number(e.target.value) }); setSaved(false); }}>
                {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </select>
            </div>
          </div>
          <p className="mt-note" data-testid="maintenance-next" data-vt-mask>{changed ? 'Save to see when the next run is.' : nextRunText(settings)}</p>

          <h3 className="mt-sub">What it does</h3>
          <ul className="mt-tasks">
            {MAINTENANCE_TASKS.map((id) => {
              const words = TASKS[id];
              const daysTask = id === 'outbox' || id === 'jobs' ? id : null;
              return (
                <li key={id} className="mt-task" data-testid={`maintenance-task-${id}`}>
                  <label className="check" htmlFor={`mt-task-${id}`}>
                    <input id={`mt-task-${id}`} type="checkbox" checked={form.on[id]} onChange={(e) => { setForm({ ...form, on: { ...form.on, [id]: e.target.checked } }); setSaved(false); }} /> <strong>{words.title}</strong>
                  </label>
                  <p className="mt-note" id={`mt-task-${id}-text`}>{words.text}</p>
                  {daysTask ? (
                    <div className="fld mt-days">
                      <label htmlFor={`mt-days-${id}`}>{words.daysLabel}</label>
                      <input
                        id={`mt-days-${id}`}
                        type="number"
                        inputMode="numeric"
                        data-testid={`maintenance-days-${id}`}
                        min={MAINTENANCE_DAYS[daysTask].min}
                        max={MAINTENANCE_DAYS[daysTask].max}
                        value={form.days[daysTask]}
                        disabled={!form.on[id]}
                        aria-invalid={problems[daysTask] !== null}
                        aria-describedby={`mt-task-${id}-text`}
                        onChange={(e) => { setForm({ ...form, days: { ...form.days, [daysTask]: e.target.value } }); setSaved(false); }}
                      />
                      {problems[daysTask] ? <p className="mt-error" role="alert">{problems[daysTask]}</p> : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {failure ? <p className="mt-error" role="alert">{failure}</p> : null}
          <div className="mt-actions">
            <button type="submit" className="btn primary" data-testid="maintenance-save" disabled={!changed || invalid || busy}>{busy ? 'Saving…' : 'Save'}</button>
            <span className="mt-note" role="status">{saved && !changed ? 'Saved.' : ''}</span>
          </div>
        </form>
      </section>

      <section className="box" aria-labelledby="mt-run-title" data-testid="maintenance-run-box">
        <h2 className="box-h" id="mt-run-title">Run it now</h2>
        <div className="mt-body">
          <p className="mt-note">A preview counts what a run would remove and changes nothing. Running now counts as this week’s run.</p>
          <div className="mt-actions">
            <button type="button" className="btn" data-testid="maintenance-preview" disabled={!canRun} onClick={() => void start(true)}>{waiting?.kind === 'preview' ? 'Counting…' : 'Preview'}</button>
            <button type="button" className="btn" data-testid="maintenance-run" disabled={!canRun} onClick={() => void start(false)}>{waiting?.kind === 'run' || settings.running ? 'Running…' : 'Run now'}</button>
          </div>
          {changed ? <p className="mt-note">Save your changes first, so the run uses them.</p> : null}
          <p className="mt-note" data-testid="maintenance-last-run" data-vt-mask>{summaryText(settings.lastRun, 'run')}</p>
          <p className="mt-note" data-testid="maintenance-last-preview" data-vt-mask>{summaryText(settings.lastPreview, 'preview')}</p>
        </div>
      </section>

      <section className="box" aria-labelledby="mt-report-title" data-testid="maintenance-report">
        <h2 className="box-h" id="mt-report-title">Table health</h2>
        <div className="mt-body">
          {report ? (
            <>
              <p className="mt-note" data-vt-mask>The database is {sizeText(report.databaseBytes)} across {report.tablesChecked} tables. These are the biggest:</p>
              <table className="mt-table" data-vt-mask>
                <thead><tr><th scope="col">Table</th><th scope="col">Size</th><th scope="col">Rows</th></tr></thead>
                <tbody>
                  {report.largest.map((t) => <tr key={t.name}><th scope="row">{t.name}</th><td>{sizeText(t.bytes)}</td><td>{t.liveRows.toLocaleString('en-US')}</td></tr>)}
                </tbody>
              </table>
              {report.behind.length > 0 ? (
                <p className="notice warn" data-testid="maintenance-behind" data-vt-mask>
                  The database’s own tidying is behind on {report.behind.map((t) => `${t.name} (${t.deadRows.toLocaleString('en-US')} dead rows)`).join(', ')}. It usually catches up on its own; if the same tables show up next week, ask your operator to run a vacuum.
                </p>
              ) : <p className="mt-note">No table is waiting to be tidied.</p>}
            </>
          ) : <p className="mt-note">The report appears after the first run or preview.</p>}
        </div>
      </section>
    </>
  );
}

function LogWindows({ initial }: { initial: RetentionSettings }) {
  const [settings, setSettings] = useState(initial);
  const [run, setRun] = useState(String(initial.runLogDays));
  const [memory, setMemory] = useState(String(initial.memoryLogDays));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<{ was: string | null; since: number } | null>(null);
  const runProblem = windowError('run', run);
  const memoryProblem = windowError('memory', memory);
  const changed = runProblem === null && memoryProblem === null && (Number(run) !== settings.runLogDays || Number(memory) !== settings.memoryLogDays);
  const modeText = retentionModeText(settings.mode);

  useEffect(() => {
    if (!waitingFor) return;
    let alive = true;
    const timer = setInterval(() => {
      fetchRetentionSettings().then(
        ({ settings: next }) => {
          if (!alive) return;
          if ((next.lastDryRun?.sweepId ?? null) !== waitingFor.was) {
            setSettings(next);
            setWaitingFor(null);
          } else if (Date.now() - waitingFor.since > 180_000) setWaitingFor(null);
        },
        () => undefined,
      );
    }, 2000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [waitingFor]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const next = (await saveRetentionSettings({ runLogDays: Number(run), memoryLogDays: Number(memory) })).settings;
      setSettings(next);
      setRun(String(next.runLogDays));
      setMemory(String(next.memoryLogDays));
      setSaved(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const preview = async () => {
    setFailure(null);
    try {
      await previewRetention();
      setWaitingFor({ was: settings.lastDryRun?.sweepId ?? null, since: Date.now() });
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not start. Try again.');
    }
  };

  return (
    <section className="box" aria-labelledby="mt-logs-title" data-testid="retention">
      <h2 className="box-h" id="mt-logs-title">Logs and memory notes</h2>
      <form className="mt-body" onSubmit={save} noValidate>
        {modeText ? <p className="notice warn" data-testid="retention-mode">{modeText}</p> : null}
        <p className="mt-note">A clean-up runs every night and removes what is older than these windows. Messages, files, approvals and the audit trail are never removed.</p>
        <div className="mt-when">
          <div className="fld mt-days">
            <label htmlFor="mt-run-days">Days to keep bot run logs</label>
            <input id="mt-run-days" type="number" inputMode="numeric" data-testid="retention-run-days" min={RETENTION_RUN_LOG_DAYS.min} max={RETENTION_RUN_LOG_DAYS.max} value={run} aria-invalid={runProblem !== null} onChange={(e) => { setRun(e.target.value); setSaved(false); }} />
            {runProblem ? <p className="mt-error" role="alert">{runProblem}</p> : null}
          </div>
          <div className="fld mt-days">
            <label htmlFor="mt-memory-days">Days to keep memory notes</label>
            <input id="mt-memory-days" type="number" inputMode="numeric" data-testid="retention-memory-days" min={RETENTION_MEMORY_LOG_DAYS.min} max={RETENTION_MEMORY_LOG_DAYS.max} value={memory} aria-invalid={memoryProblem !== null} onChange={(e) => { setMemory(e.target.value); setSaved(false); }} />
            {memoryProblem ? <p className="mt-error" role="alert">{memoryProblem}</p> : null}
          </div>
        </div>
        {failure ? <p className="mt-error" role="alert">{failure}</p> : null}
        <div className="mt-actions">
          <button type="submit" className="btn primary" data-testid="retention-save" disabled={!changed || busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn" data-testid="retention-preview" disabled={settings.mode === 'off' || changed || waitingFor !== null} onClick={() => void preview()}>{waitingFor ? 'Counting…' : 'Preview'}</button>
          <span className="mt-note" role="status">{saved && !changed ? 'Saved.' : ''}</span>
        </div>
        <p className="mt-note" data-testid="retention-last-sweep" data-vt-mask>{sweepText(settings.lastSweep, 'sweep')}</p>
        <p className="mt-note" data-testid="retention-last-preview" data-vt-mask>{sweepText(settings.lastDryRun, 'preview')}</p>
      </form>
    </section>
  );
}
