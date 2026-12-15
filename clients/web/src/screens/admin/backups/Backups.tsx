import { useEffect, useState, type FormEvent } from 'react';
import { BACKUP_DESTINATIONS, type BackupDestination, type BackupsState, type SetBackupsRequest } from '@manythreads/shared';
import { fetchBackups, runBackup, saveBackups, testBackupS3 } from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { PageHeader } from '../../../components/PageHeader';
import { Callout, StatusBadge } from '../../../components/StatusBadge';
import { QueryView } from '../../../components/states';
import '../../../styles/admin-backups.css';
import { SaveRow, useFlash } from '../SaveRow';
import {
  DESTINATION_TEXT,
  WEEKDAYS,
  bucketError,
  clockText,
  daysText,
  jobText,
  keptRunIds,
  nb,
  kindText,
  nextText,
  resultText,
  resultTone,
  restoreCommands,
  scheduleError,
  sizeText,
  summaryStatus,
  summaryText,
  timeOptions,
  whenAgo,
  whenText,
  whereText,
} from './words';

const PAGE = 10;

/**
 * Settings → Workspace → Backups (P45-01): when the install is backed up, how many backups are kept, and where they go: the cluster's backup volume or an S3-compatible bucket.
 * Only an owner or admin opens the page (`AdminOnly`); the server asks again. The bucket's secret key is written here and never shown again.
 */
export function Backups() {
  const q = useQuery('backups', fetchBackups);
  return (
    <>
      <PageHeader title="Backups" description="Backs up the whole install on a schedule: the database, the files and the team repositories. Choose when, how many to keep, and where they go." />
      <QueryView q={q}>{({ state }) => <BackupForm initial={state} />}</QueryView>
    </>
  );
}

interface Form {
  enabled: boolean;
  weekdays: number[];
  hour: number;
  minute: number;
  retention: string;
  destination: BackupDestination;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

const formOf = (s: BackupsState): Form => ({
  enabled: s.settings.enabled,
  weekdays: [...s.settings.weekdays],
  hour: s.settings.hour,
  minute: s.settings.minute,
  retention: String(s.settings.retention),
  destination: s.settings.destination,
  endpoint: s.settings.s3.endpoint,
  region: s.settings.s3.region,
  bucket: s.settings.s3.bucket,
  prefix: s.settings.s3.prefix,
  pathStyle: s.settings.s3.pathStyle,
  accessKeyId: s.settings.s3.accessKeyId,
  secretAccessKey: '',
});

const same = (a: Form, b: Form): boolean => JSON.stringify({ ...a, weekdays: daysText(a.weekdays) }) === JSON.stringify({ ...b, weekdays: daysText(b.weekdays) });

const s3Of = (f: Form) => ({
  endpoint: f.endpoint.trim(),
  region: f.region.trim(),
  bucket: f.bucket.trim(),
  prefix: f.prefix.trim(),
  pathStyle: f.pathStyle,
  accessKeyId: f.accessKeyId.trim(),
  ...(f.secretAccessKey !== '' ? { secretAccessKey: f.secretAccessKey } : {}),
});

function BackupForm({ initial }: { initial: BackupsState }) {
  const [state, setState] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useFlash();
  const [failure, setFailure] = useState<string | null>(null);
  const [test, setTest] = useState<{ ok: boolean; message: string } | 'running' | null>(null);

  const dirty = !same(form, formOf(state));
  const scheduleProblem = scheduleError(form.enabled, form.weekdays, form.retention);
  const bucketProblem = bucketError({ ...form, secretSet: state.settings.s3.secretSet });
  const invalid = scheduleProblem !== null || (form.destination === 's3' && bucketProblem !== null);
  const open = state.runs.some((r) => r.state !== 'done');
  const [shown, setShown] = useState(PAGE);
  const kept = keptRunIds(state.runs, state.settings.retention);
  const status = summaryStatus(state.runs);
  const savedWhere = whereText(state.settings.destination);

  // While a backup waits or runs, look again every few seconds.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const timer = setInterval(() => {
      fetchBackups().then(({ state: next }) => alive && setState(next), () => undefined);
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open]);

  const edit = (patch: Partial<Form>) => {
    setForm({ ...form, ...patch });
    setSaved(false);
    if ('endpoint' in patch || 'region' in patch || 'bucket' in patch || 'prefix' in patch || 'pathStyle' in patch || 'accessKeyId' in patch || 'secretAccessKey' in patch) setTest(null);
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || invalid || busy) return;
    setBusy(true);
    setFailure(null);
    const body: SetBackupsRequest = {
      enabled: form.enabled,
      weekdays: [...form.weekdays].sort((a, b) => a - b),
      hour: form.hour,
      minute: form.minute,
      retention: Number(form.retention),
      destination: form.destination,
      s3: s3Of(form),
    };
    try {
      const next = (await saveBackups(body)).state;
      setState(next);
      setForm(formOf(next));
      setSaved(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setTest('running');
    try {
      setTest(await testBackupS3({ s3: s3Of(form) }));
    } catch (err) {
      setTest({ ok: false, message: isApiError(err) ? err.message : 'The test could not be run. Try again.' });
    }
  };

  const backUpNow = async () => {
    setFailure(null);
    try {
      await runBackup();
      setState((await fetchBackups()).state);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Could not start. Try again.');
    }
  };

  return (
    <>
      {state.settings.destination === 'pvc' ? (
        <Callout tone="warn" title="Not off-machine: you lose these backups if this machine is lost." testId="backup-offmachine-warning">
          Backups are going only to a volume of this cluster, on the same machine as your data. They protect you from a mistake, not from losing the machine. Choose S3-compatible storage under “Where backups go” to keep a copy somewhere else.
        </Callout>
      ) : null}

      <section className="box" aria-labelledby="bu-job-title" data-testid="backup-job">
        <h2 className="box-h" id="bu-job-title">Status <StatusBadge tone={status.tone} testId="backup-status">{status.label}</StatusBadge></h2>
        <div className="bu-body">
          <p className="bu-note bu-summary" data-testid="backup-summary" data-vt-mask>{summaryText(state.runs)}</p>
          <p className="bu-note" data-testid="backup-job-status" data-vt-mask>{jobText(state.job)}</p>
          <p className="bu-note">The job runs in the cluster. Every five minutes it asks this page whether a backup is due, takes it, and reports back.</p>
          <div className="bu-actions">
            <button type="button" className="btn" data-testid="backup-now" disabled={open || dirty} onClick={() => void backUpNow()}>{open ? 'Waiting…' : 'Back up now'}</button>
            <span className="bu-note" data-testid="backup-now-note">
              {dirty ? 'You have unsaved changes. Save them first: Back up now uses the saved settings.' : `Uses the saved settings: destination ${savedWhere}.`}
            </span>
          </div>
          {failure ? <p className="bu-error" role="alert">{failure}</p> : null}
        </div>
      </section>

      <form className="box" onSubmit={save} noValidate aria-labelledby="bu-settings-title" data-testid="backup-settings">
        <h2 className="box-h" id="bu-settings-title">Schedule and destination</h2>
        <div className="bu-body">
          <div data-testid="backup-schedule">
            <label className="check" htmlFor="bu-on">
              <input id="bu-on" type="checkbox" data-testid="backup-enabled" checked={form.enabled} onChange={(e) => edit({ enabled: e.target.checked })} /> Back up on a schedule
            </label>
            {form.enabled ? (
              <fieldset className="bu-days">
                <legend>Days</legend>
                {WEEKDAYS.map((name, d) => (
                  <label key={name} className="check bu-day" htmlFor={`bu-d${d}`}>
                    <input
                      id={`bu-d${d}`}
                      type="checkbox"
                      data-testid={`backup-day-${d}`}
                      checked={form.weekdays.includes(d)}
                      onChange={(e) => edit({ weekdays: e.target.checked ? [...form.weekdays, d] : form.weekdays.filter((x) => x !== d) })}
                    />{' '}
                    {name.slice(0, 3)}
                  </label>
                ))}
              </fieldset>
            ) : <p className="bu-note">Scheduled backups are off. Turn them on to choose days and a time.</p>}
            <div className="bu-when">
              {form.enabled ? (
                <div className="fld">
                  <label htmlFor="bu-time">Time (UTC)</label>
                  <select id="bu-time" data-testid="backup-time" value={clockText(form.hour, form.minute)} onChange={(e) => { const [h, m] = e.target.value.split(':'); edit({ hour: Number(h), minute: Number(m) }); }}>
                    {timeOptions(form).map((o) => <option key={o.value} value={o.value}>{o.value}</option>)}
                  </select>
                </div>
              ) : null}
              <div className="fld">
                <label htmlFor="bu-keep">Backups kept</label>
                <div className="fld-row ops-unit">
                  <input id="bu-keep" type="number" inputMode="numeric" min={1} max={60} data-testid="backup-retention" value={form.retention} onChange={(e) => edit({ retention: e.target.value })} />
                  <span className="fld-suffix">backups</span>
                </div>
              </div>
            </div>
            <p className="bu-note">Each backup holds the whole database, so it takes room. When there are more than this, the oldest are removed after a good backup.</p>
            {scheduleProblem ? <p className="bu-error" role="alert">{scheduleProblem}</p> : null}
            <p className="bu-note" data-testid="backup-next" data-vt-mask>
              {dirty ? 'Save to see when the next backup is.' : nextText(state.settings, state.job.connected)}
            </p>
          </div>

          <div data-testid="backup-destination">
            <h3 className="bu-sub" id="bu-where-title">Where backups go</h3>
            <fieldset className="bu-choices">
              <legend className="bu-sr">Destination</legend>
              {BACKUP_DESTINATIONS.map((d) => (
                <label key={d} className="bu-choice" htmlFor={`bu-dest-${d}`}>
                  <input id={`bu-dest-${d}`} type="radio" name="bu-destination" data-testid={`backup-destination-${d}`} checked={form.destination === d} onChange={() => edit({ destination: d })} />
                  <span>
                    <strong>{DESTINATION_TEXT[d].title}</strong>
                    <span className="bu-note">{DESTINATION_TEXT[d].what}</span>
                  </span>
                </label>
              ))}
            </fieldset>

            <div className="bu-s3" hidden={form.destination !== 's3'} data-testid="backup-s3">
              <div className="fld">
                <label htmlFor="bu-endpoint">Address of the service</label>
                <input id="bu-endpoint" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://s3.example.com (leave empty for Amazon S3)" data-testid="backup-s3-endpoint" value={form.endpoint} onChange={(e) => edit({ endpoint: e.target.value })} />
              </div>
              <div className="bu-when">
                <div className="fld">
                  <label htmlFor="bu-bucket">Bucket</label>
                  <input id="bu-bucket" autoComplete="off" spellCheck={false} data-testid="backup-s3-bucket" value={form.bucket} onChange={(e) => edit({ bucket: e.target.value })} />
                </div>
                <div className="fld">
                  <label htmlFor="bu-prefix">Folder in the bucket</label>
                  <input id="bu-prefix" autoComplete="off" spellCheck={false} placeholder="manythreads-backups/" data-testid="backup-s3-prefix" value={form.prefix} onChange={(e) => edit({ prefix: e.target.value })} />
                </div>
                <div className="fld">
                  <label htmlFor="bu-region">Region</label>
                  <input id="bu-region" autoComplete="off" spellCheck={false} placeholder="us-east-1" data-testid="backup-s3-region" value={form.region} onChange={(e) => edit({ region: e.target.value })} />
                </div>
              </div>
              <div className="bu-when">
                <div className="fld">
                  <label htmlFor="bu-access">Access key ID</label>
                  <input id="bu-access" autoComplete="off" spellCheck={false} data-testid="backup-s3-access" value={form.accessKeyId} onChange={(e) => edit({ accessKeyId: e.target.value })} />
                </div>
                <div className="fld">
                  <label htmlFor="bu-secret">Secret access key</label>
                  <input
                    id="bu-secret"
                    type="password"
                    autoComplete="new-password"
                    spellCheck={false}
                    placeholder={state.settings.s3.secretSet ? 'Saved. Type a new one to replace it.' : ''}
                    data-testid="backup-s3-secret"
                    value={form.secretAccessKey}
                    onChange={(e) => edit({ secretAccessKey: e.target.value })}
                  />
                </div>
              </div>
              <label className="check" htmlFor="bu-path">
                <input id="bu-path" type="checkbox" data-testid="backup-s3-pathstyle" checked={form.pathStyle} onChange={(e) => edit({ pathStyle: e.target.checked })} /> Put the bucket name in the path, not in the address (MinIO and most self-hosted services need this)
              </label>
              <p className="bu-note">The key needs to list, read, write and delete files in the bucket. The secret key is kept sealed and is never shown again.</p>
              {bucketProblem ? <p className="bu-error" role="alert">{bucketProblem}</p> : null}
              <div className="bu-actions">
                <button type="button" className="btn" data-testid="backup-s3-test" disabled={test === 'running' || bucketProblem !== null} onClick={() => void runTest()}>{test === 'running' ? 'Testing…' : 'Test the connection'}</button>
              </div>
              {test && test !== 'running' ? (
                <p className={test.ok ? 'bu-ok' : 'bu-error'} role="status" data-testid="backup-s3-result" data-vt-mask>{test.message}</p>
              ) : null}
            </div>
          </div>
          <SaveRow changed={dirty} invalid={invalid} busy={busy} saved={saved} saveTestId="backup-save" className="bu-actions" />
        </div>
      </form>

      <section className="box" aria-labelledby="bu-history-title" data-testid="backup-history">
        <h2 className="box-h" id="bu-history-title">History</h2>
        <div className="bu-body">
          {state.runs.length === 0 ? (
            <p className="bu-note">No backup has run yet.</p>
          ) : (
            <>
              <p className="bu-note">There is no download button: a backup stays on the cluster volume or in your bucket, and the restore tool reads it from there. Open “How to restore” on a row for the commands.</p>
              <table className="ops-table ops-stack bu-table" data-vt-mask>
                <thead>
                  <tr><th scope="col">When</th><th scope="col">Kind</th><th scope="col">Where</th><th scope="col" className="num">Size</th><th scope="col">Result</th><th scope="col">Still kept</th><th scope="col">Restore</th></tr>
                </thead>
                <tbody>
                  {state.runs.slice(0, shown).map((r) => {
                    const good = r.state === 'done' && r.result === 'ok' && r.setName !== null;
                    const exists = kept.has(r.id);
                    return (
                      <tr key={r.id} data-testid="backup-run">
                        <th scope="row" data-label="When"><span className="ops-val">{whenText(r)} <span className="bu-note">({whenAgo(r)})</span></span></th>
                        <td data-label="Kind">{kindText(r)}</td>
                        <td data-label="Where">{whereText(r.destination)}</td>
                        <td className="num" data-label="Size"><span className="ops-val">{nb(sizeText(r.bytes))}</span></td>
                        <td data-label="Result">
                          <span className="ops-val">
                            <StatusBadge tone={resultTone(r)}>{resultText(r)}</StatusBadge>
                            {r.result === 'failed' && r.message ? <span className="bu-why">{r.message}</span> : null}
                          </span>
                        </td>
                        <td data-label="Still kept">{good ? <StatusBadge tone={exists ? 'ok' : 'off'}>{exists ? 'Kept' : 'Removed'}</StatusBadge> : ''}</td>
                        <td data-label="Restore">
                          {good && exists ? (
                            <details className="bu-restore" data-testid="backup-restore">
                              <summary>How to restore</summary>
                              <p className="bu-note">Run these from a machine that can reach the cluster with kubectl. Try a new namespace first. Backup name: <code>{r.setName}</code>.</p>
                              <pre className="bu-cmd"><code>{restoreCommands(r).join('\n')}</code></pre>
                              <p className="bu-note">Every step, and what is not in a backup, is in <code>docs/deploy/backup.md</code> under “Restore, step by step”.</p>
                            </details>
                          ) : good ? <span className="bu-note">Removed to keep only the newest {state.settings.retention}</span> : ''}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {state.runs.length > shown ? (
                <div className="bu-actions">
                  <button type="button" className="btn" data-testid="backup-history-more" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, state.runs.length - shown)} more</button>
                  <span className="bu-note">Showing {shown} of {state.runs.length}.</span>
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </>
  );
}

export { clockText };
