import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import {
  MAINTENANCE_DAYS,
  MAINTENANCE_TASKS,
  RETENTION_MEMORY_LOG_DAYS,
  RETENTION_RUN_LOG_DAYS,
  type MaintenanceRunSummary,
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
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { PageHeader } from '../../../components/PageHeader';
import { Callout } from '../../../components/StatusBadge';
import { QueryView } from '../../../components/states';
import { ago } from '../../../components/when';
import '../../../styles/admin-maintenance.css';
import { SaveRow, useFlash } from '../SaveRow';
import { HOURS, TASKS, WEEKDAYS, codeParts, daysError, hourText, nextRunText, previewIsStale, retentionModeText, sizeText, summaryHead, sweepCounts, sweepHead, taskResultText, windowError } from './words';

/**
 * Settings → Workspace → Maintenance (P43-01, P56-01): the housekeeping and tuning the platform does once a week: when, which tasks, how many days the delivery receipts keep,
 * a preview and "run now" (which asks first and shows the preview's counts), the last results and the table health report. Below it, how long run logs and memory notes are kept.
 * The days for jobs are NOT set here: they are the one number of the Job history page. Only an owner or admin opens the page (`AdminOnly`); the server asks again.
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

type Form = { enabled: boolean; weekday: number; hour: number; on: Record<MaintenanceTaskId, boolean>; outboxDays: string };

const formOf = (s: MaintenanceSettings): Form => ({
  enabled: s.enabled,
  weekday: s.weekday,
  hour: s.hour,
  on: Object.fromEntries(s.tasks.map((t) => [t.id, t.enabled])) as Record<MaintenanceTaskId, boolean>,
  outboxDays: String(s.tasks.find((t) => t.id === 'outbox')?.days ?? MAINTENANCE_DAYS.outbox.default),
});

const sameForm = (a: Form, b: Form): boolean =>
  a.enabled === b.enabled && a.weekday === b.weekday && a.hour === b.hour && a.outboxDays === b.outboxDays && MAINTENANCE_TASKS.every((t) => a.on[t] === b.on[t]);

/** The results of the last real run and the last preview, task by task. */
function ResultTable({ run, preview }: { run: MaintenanceRunSummary | null; preview: MaintenanceRunSummary | null }) {
  const stale = previewIsStale(preview, run);
  return (
    <table className="ops-table ops-stack" data-vt-mask data-testid="maintenance-results">
      <thead>
        <tr>
          <th scope="col">Task</th>
          <th scope="col" data-testid="maintenance-last-run">{summaryHead(run, 'run')}</th>
          <th scope="col" data-testid="maintenance-last-preview">
            {summaryHead(preview, 'preview')}
            {stale ? <span className="ops-stale"> (out of date: a run came after it)</span> : null}
          </th>
        </tr>
      </thead>
      <tbody>
        {MAINTENANCE_TASKS.map((id) => (
          <tr key={id}>
            <th scope="row" className="ops-task">{TASKS[id].title}</th>
            <td data-label="Last run">
              <span className="ops-val">{taskResultText(run, id) ?? (run ? 'was off' : '')}</span>
              {run ? <span className="ops-sub">{summaryHead(run, 'run')}</span> : null}
            </td>
            <td data-label="Last preview">
              <span className="ops-val">{taskResultText(preview, id) ?? (preview ? 'was off' : '')}</span>
              {preview ? <span className="ops-sub">{summaryHead(preview, 'preview')}{stale ? ' (out of date)' : ''}</span> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WeeklyMaintenance({ initial }: { initial: MaintenanceSettings }) {
  const [settings, setSettings] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useFlash();
  const [failure, setFailure] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  // What a started run or preview is waiting for: the id the newest result has now, which a new one replaces.
  const [waiting, setWaiting] = useState<{ kind: 'run' | 'preview'; was: string | null; since: number } | null>(null);

  const problems = { outbox: form.on.outbox ? daysError('outbox', form.outboxDays) : null };
  const invalid = problems.outbox !== null;
  const changed = !sameForm(form, formOf(settings));
  const polling = waiting !== null || settings.running;
  const jobsDays = settings.tasks.find((t) => t.id === 'jobs')?.days ?? null;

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

  const edit = (patch: Partial<Form>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
  };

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
          tasks: MAINTENANCE_TASKS.map((id) => ({ id, enabled: form.on[id], ...(id === 'outbox' ? { days: Number(form.outboxDays) } : {}) })),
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

  /** Starts a run or a preview; throws when the server refuses, so the confirmation can show why. */
  const start = async (dryRun: boolean): Promise<void> => {
    const was = (dryRun ? settings.lastPreview : settings.lastRun)?.runId ?? null;
    await runMaintenance({ dryRun });
    setWaiting({ kind: dryRun ? 'preview' : 'run', was, since: Date.now() });
  };

  const preview = async () => {
    setFailure(null);
    try {
      await start(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not start. Try again.');
    }
  };

  const report = [settings.lastRun, settings.lastPreview].filter((s) => s?.report).sort((a, b) => (b!.finishedAt > a!.finishedAt ? 1 : -1))[0] ?? null;
  const canRun = settings.deploymentOn && !polling && !changed;
  const previewAge = settings.lastPreview ? ago(settings.lastPreview.finishedAt) : '';

  return (
    <>
      <section className="box" aria-labelledby="mt-title" data-testid="maintenance">
        <h2 className="box-h" id="mt-title">Weekly run</h2>
        <form className="mt-body" onSubmit={save} noValidate>
          {settings.deploymentOn ? null : <Callout tone="warn" testId="maintenance-off">Maintenance is switched off for this installation, so nothing runs.</Callout>}
          <label className="check" htmlFor="mt-enabled">
            <input id="mt-enabled" type="checkbox" data-testid="maintenance-enabled" checked={form.enabled} onChange={(e) => edit({ enabled: e.target.checked })} /> Run maintenance every week
          </label>
          <div className="mt-when">
            <div className="fld">
              <label htmlFor="mt-weekday">Day</label>
              <select id="mt-weekday" data-testid="maintenance-weekday" value={form.weekday} disabled={!form.enabled} onChange={(e) => edit({ weekday: Number(e.target.value) })}>
                {WEEKDAYS.map((name, i) => <option key={name} value={i}>{name}</option>)}
              </select>
            </div>
            <div className="fld">
              <label htmlFor="mt-hour">Time (UTC)</label>
              <select id="mt-hour" data-testid="maintenance-hour" value={form.hour} disabled={!form.enabled} onChange={(e) => edit({ hour: Number(e.target.value) })}>
                {HOURS.map((h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </select>
            </div>
          </div>
          <p className="mt-note" data-testid="maintenance-next" data-vt-mask>{changed ? 'Save to see when the next run is.' : nextRunText(settings)}</p>

          <h3 className="mt-sub">What it does</h3>
          <ul className="mt-tasks">
            {MAINTENANCE_TASKS.map((id) => {
              const words = TASKS[id];
              return (
                <li key={id} className="mt-task" data-testid={`maintenance-task-${id}`}>
                  <label className="check" htmlFor={`mt-task-${id}`}>
                    <input id={`mt-task-${id}`} type="checkbox" checked={form.on[id]} onChange={(e) => edit({ on: { ...form.on, [id]: e.target.checked } })} /> <strong>{words.title}</strong>
                  </label>
                  <p className="mt-note" id={`mt-task-${id}-text`}>{words.text}</p>
                  {id === 'outbox' ? (
                    <div className="fld mt-days">
                      <label htmlFor="mt-days-outbox">{words.daysLabel}</label>
                      <div className="fld-row ops-unit">
                        <input
                          id="mt-days-outbox"
                          type="number"
                          inputMode="numeric"
                          data-testid="maintenance-days-outbox"
                          min={MAINTENANCE_DAYS.outbox.min}
                          max={MAINTENANCE_DAYS.outbox.max}
                          value={form.outboxDays}
                          disabled={!form.on.outbox}
                          aria-invalid={problems.outbox !== null}
                          aria-describedby="mt-task-outbox-text"
                          onChange={(e) => edit({ outboxDays: e.target.value })}
                        />
                        <span className="fld-suffix">days</span>
                      </div>
                      {problems.outbox ? <p className="mt-error" role="alert">{problems.outbox}</p> : null}
                    </div>
                  ) : null}
                  {id === 'jobs' ? (
                    <p className="mt-note mt-fixed" data-testid="maintenance-days-jobs">
                      Keeps jobs for <b>{jobsDays ?? '?'} days</b>. This is the one number for jobs; change it on <Link to="/settings/workspace/jobs">Job history</Link>.
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {failure ? <p className="mt-error" role="alert">{failure}</p> : null}
          <SaveRow changed={changed} invalid={invalid} busy={busy} saved={saved} saveTestId="maintenance-save" className="mt-actions" />
        </form>
      </section>

      <section className="box" aria-labelledby="mt-run-title" data-testid="maintenance-run-box">
        <h2 className="box-h" id="mt-run-title">Run it now</h2>
        <div className="mt-body">
          <p className="mt-note"><b>Preview</b> counts what a run would remove and changes nothing. <b>Run now</b> removes it for real, and counts as this week’s run.</p>
          <div className="mt-actions">
            <button type="button" className="btn" data-testid="maintenance-preview" disabled={!canRun} onClick={() => void preview()}>{waiting?.kind === 'preview' ? 'Counting…' : 'Preview'}</button>
            <button type="button" className="btn danger-quiet" data-testid="maintenance-run" disabled={!canRun} onClick={() => setConfirming(true)}>{waiting?.kind === 'run' || settings.running ? 'Running…' : 'Run now'}</button>
          </div>
          {changed ? <p className="mt-note">Save your changes first, so the run uses them.</p> : null}
          <h3 className="mt-sub">Results</h3>
          <ResultTable run={settings.lastRun} preview={settings.lastPreview} />
        </div>
      </section>

      <section className="box" aria-labelledby="mt-report-title" data-testid="maintenance-report">
        <h2 className="box-h" id="mt-report-title">Table health</h2>
        <div className="mt-body">
          {report?.report ? (
            <>
              <p className="mt-note" data-vt-mask>
                The database is {sizeText(report.report.databaseBytes)} across {report.report.tablesChecked} tables (report made {ago(report.finishedAt)}). These are the biggest:
              </p>
              <table className="ops-table" data-vt-mask>
                <thead><tr><th scope="col">Table</th><th scope="col" className="num">Size</th><th scope="col" className="num">Rows (about)</th></tr></thead>
                <tbody>
                  {report.report.largest.map((t) => <tr key={t.name}><th scope="row"><code>{t.name}</code></th><td className="num">{sizeText(t.bytes)}</td><td className="num">{t.liveRows.toLocaleString('en-US')}</td></tr>)}
                </tbody>
              </table>
              {report.report.behind.length > 0 ? (
                <Callout tone="warn" testId="maintenance-behind">
                  The database frees the space of deleted rows on its own (a job called vacuum), and it is behind on {report.report.behind.map((t) => `${t.name} (${t.deadRows.toLocaleString('en-US')} dead rows)`).join(', ')}. It usually catches up; if the same tables show up next week, ask your operator to run a vacuum.
                </Callout>
              ) : <p className="mt-note">The database is keeping up: no table has a pile of deleted rows waiting to be cleared.</p>}
            </>
          ) : <p className="mt-note">The report appears after the first run or preview.</p>}
        </div>
      </section>

      {confirming ? (
        <ConfirmDialog
          title="Run maintenance now?"
          confirmLabel="Run now and remove"
          testId="maintenance-run-confirm"
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            await start(false);
            setConfirming(false);
          }}
        >
          <p>This removes old bookkeeping now instead of waiting for the weekly run, and it cannot be undone. Messages, files, approvals and the audit trail are not touched.</p>
          {settings.lastPreview ? (
            <>
              <p data-testid="maintenance-confirm-counts">
                Your last preview ({previewAge}) counted:
              </p>
              <ul className="mt-confirm-list">
                {MAINTENANCE_TASKS.map((id) => {
                  const text = taskResultText(settings.lastPreview, id);
                  return text ? <li key={id}>{TASKS[id].title}: {text}</li> : null;
                })}
              </ul>
              {previewIsStale(settings.lastPreview, settings.lastRun) ? <p>A run came after that preview, so these counts are out of date. Press Preview first for fresh numbers.</p> : <p>The numbers can have changed since.</p>}
            </>
          ) : <p data-testid="maintenance-confirm-counts">No preview has been made yet, so it is not known what this will remove. Cancel and press Preview first to see the counts.</p>}
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function LogWindows({ initial }: { initial: RetentionSettings }) {
  const [settings, setSettings] = useState(initial);
  const [run, setRun] = useState(String(initial.runLogDays));
  const [memory, setMemory] = useState(String(initial.memoryLogDays));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useFlash();
  const [failure, setFailure] = useState<string | null>(null);
  const [waitingFor, setWaitingFor] = useState<{ was: string | null; since: number } | null>(null);
  const runProblem = windowError('run', run);
  const memoryProblem = windowError('memory', memory);
  const changed = runProblem === null && memoryProblem === null && (Number(run) !== settings.runLogDays || Number(memory) !== settings.memoryLogDays);
  const modeText = retentionModeText(settings.mode);
  // Until an operator turns removing on, these days would change only a count: the boxes are locked and the page says why.
  const locked = settings.mode !== 'on';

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
    if (!changed || busy || locked) return;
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

  const rows: Array<{ key: 'sweep' | 'preview'; testId: string; summary: typeof settings.lastSweep }> = [
    { key: 'sweep', testId: 'retention-last-sweep', summary: settings.lastSweep },
    { key: 'preview', testId: 'retention-last-preview', summary: settings.lastDryRun },
  ];

  return (
    <section className="box" aria-labelledby="mt-logs-title" data-testid="retention">
      <h2 className="box-h" id="mt-logs-title">Logs and memory notes</h2>
      <form className="mt-body" onSubmit={save} noValidate>
        {modeText ? (
          <Callout tone="warn" testId="retention-mode">
            {codeParts(modeText).map((p, i) => (p.code ? <code key={i}>{p.text}</code> : <span key={i}>{p.text}</span>))}
          </Callout>
        ) : null}
        <p className="mt-note">A clean-up runs every night and removes bot run logs and memory notes older than these days. Messages, files, approvals and the audit trail are never removed. (Jobs are not here: their days are on <Link to="/settings/workspace/jobs">Job history</Link>.)</p>
        <div className="mt-when">
          <div className="fld mt-days">
            <label htmlFor="mt-run-days">Days to keep bot run logs</label>
            <div className="fld-row ops-unit">
              <input id="mt-run-days" type="number" inputMode="numeric" data-testid="retention-run-days" min={RETENTION_RUN_LOG_DAYS.min} max={RETENTION_RUN_LOG_DAYS.max} value={run} disabled={locked} aria-invalid={runProblem !== null} onChange={(e) => { setRun(e.target.value); setSaved(false); }} />
              <span className="fld-suffix">days</span>
            </div>
            {runProblem && !locked ? <p className="mt-error" role="alert">{runProblem}</p> : null}
          </div>
          <div className="fld mt-days">
            <label htmlFor="mt-memory-days">Days to keep memory notes</label>
            <div className="fld-row ops-unit">
              <input id="mt-memory-days" type="number" inputMode="numeric" data-testid="retention-memory-days" min={RETENTION_MEMORY_LOG_DAYS.min} max={RETENTION_MEMORY_LOG_DAYS.max} value={memory} disabled={locked} aria-invalid={memoryProblem !== null} onChange={(e) => { setMemory(e.target.value); setSaved(false); }} />
              <span className="fld-suffix">days</span>
            </div>
            {memoryProblem && !locked ? <p className="mt-error" role="alert">{memoryProblem}</p> : null}
          </div>
        </div>
        {failure ? <p className="mt-error" role="alert">{failure}</p> : null}
        <SaveRow changed={changed} blockedReason={locked ? 'Locked until removing is turned on (see above).' : undefined} busy={busy} saved={saved} saveTestId="retention-save" className="mt-actions">
          <button type="button" className="btn" data-testid="retention-preview" disabled={settings.mode === 'off' || changed || waitingFor !== null} onClick={() => void preview()}>{waitingFor ? 'Counting…' : 'Preview'}</button>
        </SaveRow>
        <table className="ops-table" data-vt-mask>
          <thead><tr><th scope="col">Last</th><th scope="col">Bot run logs</th><th scope="col">Memory notes</th></tr></thead>
          <tbody>
            {rows.map(({ key, testId, summary }) => (
              <tr key={key} data-testid={testId}>
                <th scope="row">{sweepHead(summary, key)}</th>
                <td>{summary ? sweepCounts(summary).runs : ''}</td>
                <td>{summary ? sweepCounts(summary).memory : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </form>
    </section>
  );
}
