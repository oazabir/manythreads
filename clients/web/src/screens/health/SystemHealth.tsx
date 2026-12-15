import { Link } from 'react-router';
import { fetchMemoryRecallStats, fetchOpsHealth } from '../../api/endpoints';
import { useQuery } from '../../app/useQuery';
import { QueryView } from '../../components/states';
import { formatBytes, formatSeconds, diskGroups, healthLines, linesSummary, recallText, replicaText, updatedText, type HealthLine, type LineTone } from './format';
import { PageHeader } from '../../components/PageHeader';
import { DownIcon, PriorityImportantIcon, StepDoneIcon, StepFailedIcon, StepOtherIcon, ToolPriorityIcon } from '../../shell/icons';

/**
 * Settings, System health. Read-only: the numbers the server also hands to a monitoring system at `/metrics`, and the verdict of each check
 * against its limit. The limits come from the server's environment (docs/deploy/monitoring.md); workspace owners and admins get a mail when a
 * check trips and when it clears.
 */
export function SystemHealth() {
  const q = useQuery('ops-health', fetchOpsHealth);
  // team memory's recalls (P42-07): a server that has no memory engine, or an older one, simply leaves the row out
  const recall = useQuery('ops-memory-recall', () => fetchMemoryRecallStats().catch(() => null));
  return (
    <div className="health-page" data-landmark="health">
      <PageHeader title="System health" />
      <p className="lede" data-landmark="lede">
        How the server is doing right now: whether work is piling up, whether the bots have room to run, and whether the disks are filling.
        When a number passes its limit, workspace admins get one mail, and one more when it is back to normal.
      </p>
      <QueryView q={q}>
        {({ snapshot: s, checks }) => {
          const lines = healthLines(checks, s);
          const summary = linesSummary(lines);
          const trouble = lines.filter((l) => l.tone === 'warn' || l.tone === 'down');
          const notes = lines.filter((l) => l.tone === 'note');
          const fine = lines.filter((l) => l.tone === 'ok' || l.tone === 'off');
          const disks = diskGroups(s.volumes);
          const diskCheck = (names: string[]) => checks.find((c) => names.some((n) => c.name === `volume_${n}`));
          return (
            <>
              <section className="box" aria-labelledby="health-checks" data-landmark="health-checks">
                <h2 className="box-h" id="health-checks">
                  Checks
                  <span className={`health-summary ${summary.problems > 0 ? 'bad' : 'good'}`} data-testid="health-summary">{summary.text}</span>
                  <span className="push health-refresh">
                    <span className="faint" data-testid="health-updated">{updatedText(s.takenAt)}</span>
                    <button type="button" className="btn" onClick={q.reload}>Refresh</button>
                  </span>
                </h2>
                {trouble.map((l) => <LineRow key={l.key} line={l} />)}
                {notes.length > 0 ? (
                  <div className="health-notes" data-testid="health-notes">
                    <h3 className="health-notes-h">Good to know (not a problem)</h3>
                    {notes.map((l) => <LineRow key={l.key} line={l} />)}
                  </div>
                ) : null}
                {fine.length > 0 && (trouble.length > 0 || notes.length > 0) ? (
                  <details className="health-fine" data-testid="health-fine">
                    <summary>
                      <DownIcon size={12} />
                      {fine.length === 1 ? '1 check is fine' : `${fine.length} checks are fine`}
                    </summary>
                    {fine.map((l) => <LineRow key={l.key} line={l} />)}
                  </details>
                ) : (
                  fine.map((l) => <LineRow key={l.key} line={l} />)
                )}
              </section>

              <section className="box" aria-labelledby="health-numbers" data-landmark="health-numbers">
                <h2 className="box-h" id="health-numbers">Numbers</h2>
                <div className="health-kvs" data-vt-mask>
                  {s.outbox ? <Row k="Events waiting to be passed on" v={`${s.outbox.backlog} (oldest ${formatSeconds(s.outbox.oldestAgeSeconds)}, ${s.outbox.retrying} retrying)`} /> : null}
                  {s.jobs ? (
                    <Row
                      k="Background jobs waiting"
                      v={`${s.jobs.ready} (oldest ${formatSeconds(s.jobs.oldestReadyAgeSeconds)}), ${s.jobs.running} running, ${s.jobs.dead} given up on`}
                      warn={s.jobs.dead > 0}
                      link={s.jobs.dead > 0 ? { label: 'Job history', to: '/settings/workspace/jobs' } : null}
                    />
                  ) : null}
                  {s.runs ? <Row k="Bot run slots" v={`${s.runs.slotsUsed} of ${s.runs.slotsLimit} in use, ${s.runs.queued} waiting`} /> : null}
                  {s.approvals ? <Row k="Approvals waiting" v={`${s.approvals.pending} (oldest ${formatSeconds(s.approvals.oldestPendingAgeSeconds)})`} /> : null}
                  {s.budgets ? <Row k="Model budgets" v={`${s.budgets.limits} with a dollar cap, ${s.budgets.nearLimit} at 80 % or more, ${s.budgets.exhausted} used up`} /> : null}
                  {s.database ? <Row k="Database connections" v={`${s.database.connectionsUsed} of ${s.database.connectionsMax}`} /> : null}
                  {s.replication ? <Row k="Replica lag" v={replicaText(s.replication)} /> : null}
                  {recall.status === 'ok' && recall.data !== null && recall.data.enabled ? <Row k="Team memory recalls" v={recallText(recall.data)} /> : null}
                  <Row k="Server memory" v={`${formatBytes(s.process.residentBytes)} in use`} />
                  <Row k="Slowest 1 in 100 page waits" v={`${Math.round(s.process.eventLoopLagP99Seconds * 1000)} ms (how long the server was busy before it could answer the next request)`} />
                  <Row k="Server running for" v={formatSeconds(s.process.uptimeSeconds)} />
                </div>
              </section>

              <section className="box" aria-labelledby="health-volumes" data-landmark="health-volumes">
                <h2 className="box-h" id="health-volumes">Storage</h2>
                {disks.length === 0 ? (
                  <p className="fld-hint">No volume is measured on this server.</p>
                ) : (
                  disks.map((d) => {
                    const c = diskCheck(d.names);
                    const pct = Math.round(d.usedPercent);
                    return (
                      <div className="health-disk" key={d.names.join('+')} data-volume={d.names.join(' ')}>
                        <div className="health-disk-head">
                          <span>{d.title}</span>
                          <span className="health-pct" data-vt-mask>{pct} % used</span>
                        </div>
                        <div
                          className={`health-bar${c?.breached ? ' over' : ''}`}
                          role="progressbar"
                          aria-label={`${d.title}: ${pct} % used`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={pct}
                        >
                          <span style={{ width: `${Math.min(100, Math.max(0, d.usedPercent))}%` }} />
                          {c && c.threshold > 0 ? <i className="health-limit" style={{ left: `${c.threshold}%` }} title={`Limit ${c.threshold} %`} /> : null}
                        </div>
                        <div className="d" data-vt-mask>{formatBytes(d.freeBytes)} free of {formatBytes(d.totalBytes)}{c && c.threshold > 0 ? ` · limit ${c.threshold} %` : ''}</div>
                      </div>
                    );
                  })
                )}
              </section>
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

const ICONS: Record<LineTone, typeof StepDoneIcon> = {
  ok: StepDoneIcon,
  warn: StepFailedIcon,
  down: PriorityImportantIcon,
  note: ToolPriorityIcon,
  off: StepOtherIcon,
};

/** One check: an icon and a word (never only a colour), what it is, its reading against its limit, and, when it is not fine, what to do. */
function LineRow({ line: l }: { line: HealthLine }) {
  const Icon = ICONS[l.tone];
  return (
    <div className="health-row" data-check={l.key} data-status={l.tone}>
      <div>
        <span className={`health-st ${l.tone}`}><Icon />{l.word}</span>
      </div>
      <div>
        <div>{l.title}</div>
        <div className="d" data-vt-mask>{l.detail}</div>
        {l.todo ? (
          <p className="health-todo">
            {l.todo.text}
            {l.todo.link ? <> <Link to={l.todo.link.to}>{l.todo.link.label}</Link></> : null}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Row({ k, v, warn = false, link = null }: { k: string; v: string; warn?: boolean; link?: { label: string; to: string } | null }) {
  return (
    <div className={warn ? 'kv health-kv-warn' : 'kv'}>
      <span className="k">{k}</span>
      <span>
        {v}
        {link ? <> · <Link to={link.to}>{link.label}</Link></> : null}
      </span>
    </div>
  );
}
