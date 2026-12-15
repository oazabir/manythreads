import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { JOB_HISTORY_DAYS, type JobHistorySettings } from '@manythreads/shared';
import { fetchJobHistorySettings, saveJobHistorySettings } from '../../../api/endpoints';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { PageHeader } from '../../../components/PageHeader';
import { Callout } from '../../../components/StatusBadge';
import { Field } from '../../../components/ui';
import { QueryView } from '../../../components/states';
import '../../../styles/admin-jobs.css';
import { SaveRow, useFlash } from '../SaveRow';
import { daysError, jobsTableText, lastCleanupText, shortKeepWarning } from './words';

/**
 * Settings → Workspace → Job history (P39-03, P56-01): the ONE number of days the platform keeps its finished and failed background jobs. The hourly cleanup applies it to
 * finished timer jobs and the weekly Maintenance task "Finished and failed jobs" applies it to every other finished or failed job, so no other page sets a number for jobs.
 * Only an owner or admin opens the page (`AdminOnly`); the server asks again. A team's own scheduled jobs are on that team's Jobs screen.
 */
export function JobSettings() {
  const q = useQuery('job-history', fetchJobHistorySettings);
  return (
    <>
      <PageHeader
        title="Job history"
        description="How long the platform keeps its finished and failed background jobs. This is the only place that number is set: the weekly Maintenance run uses it too."
      />
      <QueryView q={q}>{({ settings }) => <JobHistoryForm initial={settings} />}</QueryView>
    </>
  );
}

function JobHistoryForm({ initial }: { initial: JobHistorySettings }) {
  const [settings, setSettings] = useState(initial);
  const [days, setDays] = useState(String(initial.keepDays));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useFlash();
  const [failure, setFailure] = useState<string | null>(null);
  const problem = daysError(days);
  const changed = problem === null && Number(days) !== settings.keepDays;
  const sizeText = jobsTableText(settings.jobsTable);
  const short = shortKeepWarning(days);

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
      <h2 className="box-h" id="jh-title">How long to keep jobs</h2>
      <form className="jh-body" onSubmit={save} noValidate>
        {settings.cleanupOn ? null : (
          <Callout tone="warn" testId="job-history-off">Cleanup is switched off for this installation, so nothing is removed.</Callout>
        )}
        <Field
          className="jh-days"
          label="Days to keep finished and failed jobs"
          type="number"
          inputMode="numeric"
          min={JOB_HISTORY_DAYS.min}
          max={JOB_HISTORY_DAYS.max}
          value={days}
          suffix="days"
          error={problem ?? undefined}
          hint="Jobs older than this are removed. A job that is waiting or running is never removed."
          onChange={(e) => {
            setDays(e.target.value);
            setSaved(false);
          }}
        />
        {short ? <p className="jh-note" data-testid="job-history-short">{short}</p> : null}
        <ul className="jh-covers">
          <li><b>Finished timer jobs</b> are removed every hour. A timer job is one run of the platform’s own repeating work, such as a check made every minute.</li>
          <li><b>Every other finished or failed job</b>, such as a bot’s run, is removed by the weekly <Link to="/settings/workspace/maintenance">Maintenance</Link> run (its task “Finished and failed jobs”), using this same number.</li>
        </ul>
        {sizeText ? <p className="jh-note" data-testid="job-history-size" data-vt-mask>{sizeText}</p> : null}
        {failure ? <p className="jh-error" role="alert">{failure}</p> : null}
        <SaveRow changed={changed} invalid={problem !== null} busy={busy} saved={saved} className="jh-actions" />
        <p className="jh-note" data-testid="job-history-last" data-vt-mask>{lastCleanupText(settings.lastCleanup)}</p>
      </form>
      <p className="jh-note jh-where">
        To see what is running, waiting or failed right now, open <Link to="/settings/workspace/health">System health</Link>. A team’s own scheduled jobs are on the Jobs screen in that team’s left menu.
      </p>
    </section>
  );
}
