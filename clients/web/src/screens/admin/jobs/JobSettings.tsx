import { useState, type FormEvent } from 'react';
import { JOB_HISTORY_DAYS, type JobHistorySettings } from '@manythreads/shared';
import { fetchJobHistorySettings, saveJobHistorySettings } from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { PageHeader } from '../../../components/PageHeader';
import { QueryView } from '../../../components/states';
import '../../../styles/admin-jobs.css';
import { daysError, lastCleanupText } from './words';

/**
 * Settings → Workspace → Jobs (P39-03): how many days the platform keeps its finished timer jobs, and what the last cleanup removed. Only an
 * owner or admin opens the page (`AdminOnly`); the server asks again. A team's own scheduled jobs are on that team's Jobs screen.
 */
export function JobSettings() {
  const q = useQuery('job-history', fetchJobHistorySettings);
  return (
    <>
      <PageHeader title="Jobs" description="The background work the platform runs on a timer, and how long its history is kept. A team’s own scheduled jobs are on that team’s Jobs screen." />
      <QueryView q={q}>{({ settings }) => <JobHistoryForm initial={settings} />}</QueryView>
    </>
  );
}

function JobHistoryForm({ initial }: { initial: JobHistorySettings }) {
  const [settings, setSettings] = useState(initial);
  const [days, setDays] = useState(String(initial.keepDays));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const problem = daysError(days);
  const changed = problem === null && Number(days) !== settings.keepDays;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const next = (await saveJobHistorySettings({ keepDays: Number(days) })).settings;
      setSettings(next);
      setDays(String(next.keepDays));
      setSaved(true);
    } catch (err) {
      setFailure(isApiError(err) ? err.message : 'Not saved. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="box" aria-labelledby="jh-title" data-testid="job-history">
      <h2 className="box-h" id="jh-title">Job history</h2>
      <form className="jh-body" onSubmit={save} noValidate>
        {settings.cleanupOn ? null : <p className="notice warn" data-testid="job-history-off">Cleanup is switched off for this installation, so nothing is removed.</p>}
        <div className="fld jh-days">
          <label htmlFor="jh-days">Days to keep finished timer jobs</label>
          <input
            id="jh-days"
            type="number"
            inputMode="numeric"
            min={JOB_HISTORY_DAYS.min}
            max={JOB_HISTORY_DAYS.max}
            value={days}
            aria-invalid={problem !== null}
            aria-describedby="jh-hint"
            onChange={(e) => {
              setDays(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        <p className="jh-note" id="jh-hint">
          A timer job is one run of the platform’s own repeating work, such as a check made every minute. Finished ones older than this are removed
          every hour. Failed jobs and other kinds of jobs, such as a bot’s run, are not removed.
        </p>
        {problem ? <p className="jh-error" role="alert">{problem}</p> : null}
        {failure ? <p className="jh-error" role="alert">{failure}</p> : null}
        <div className="jh-actions">
          <button type="submit" className="btn primary" disabled={!changed || busy}>{busy ? 'Saving…' : 'Save'}</button>
          <span className="jh-note" role="status">{saved ? 'Saved.' : ''}</span>
        </div>
        <p className="jh-note" data-testid="job-history-last" data-vt-mask>{lastCleanupText(settings.lastCleanup)}</p>
      </form>
    </section>
  );
}
