import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { MemorySharingSetting, TeamSummary } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { fetchTeams } from '../../../api/endpoints';
import { useQuery } from '../../../app/useQuery';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { QueryView } from '../../../components/states';
import { StatusBadge } from '../../../components/StatusBadge';
import { Alert, Notice, Toggle } from '../../../components/ui';
import { formatDay, formatStamp } from '../../../components/when';
import { fetchIncomingShares, fetchMemorySharing, setMemorySharing } from '../../memory/shareApi';
import { shareOverview, switchWords, turnOffWords, type ShareOverview, type ShareRow } from './words';
import { PageHeader } from '../../../components/PageHeader';

/*
 * Workspace → Memory sharing (SPEC §12.3, PLAN P8-26): the one switch that lets teams pass memory to each other. It is on until an owner or admin turns it off. Off,
 * no team builds or sends a digest, none is delivered and none is filed; what was already received stays where it is. Everyone in the workspace can read the setting
 * (a team should know why nothing arrives); the page sits in the Workspace settings, which only an owner or admin opens.
 *
 * Under the switch the page lists who shares with whom now and which requests still wait for a team lead (P56-01), read from each team's incoming shares, so an admin who
 * is about to turn sharing off can see what it touches. Turning it off asks first.
 */

/** Each live team's incoming shares, merged. A team whose list cannot be read is left out rather than failing the page. */
async function loadOverview(): Promise<{ setting: MemorySharingSetting; overview: ShareOverview }> {
  const setting = await fetchMemorySharing();
  const teams: TeamSummary[] = (await fetchTeams().catch(() => ({ teams: [] as TeamSummary[] }))).teams.filter((t) => t.archivedAt === null);
  const perTeam = await Promise.all(
    teams.map(async (t) => ({ team: { slug: t.slug, name: t.name }, incoming: (await fetchIncomingShares(t.slug).catch(() => ({ incoming: [] }))).incoming })),
  );
  return { setting, overview: shareOverview(perTeam) };
}

export function MemorySharing() {
  const q = useQuery('memory-sharing-setting', loadOverview);
  return (
    <>
      <PageHeader
        title="Memory sharing"
        description="Whether teams in this workspace may pass what they know to each other. Each team still chooses what leaves it and whether it wants to receive anything."
      />
      <QueryView q={q}>{(data) => <Switch initial={data.setting} overview={data.overview} />}</QueryView>
    </>
  );
}

function Switch({ initial, overview }: { initial: MemorySharingSetting; overview: ShareOverview }) {
  const labelId = useId();
  const descId = useId();
  const [setting, setSetting] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const words = switchWords(setting.enabled);

  const change = async (enabled: boolean): Promise<void> => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const next = await setMemorySharing(enabled);
      setSetting(next);
      setNote(switchWords(next.enabled).done);
    } catch (e) {
      setError(isApiError(e) ? e.message : 'The switch could not be changed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="block" aria-labelledby={labelId} data-testid="memory-sharing">
        <h2 className="bh" id={labelId}>Sharing between teams</h2>
        {error ? <Alert>{error}</Alert> : null}
        {note ? <Notice>{note}</Notice> : null}
        <ul className="rows">
          <li className="srow">
            <div>
              <div>Memory sharing is <strong data-testid="memory-sharing-state">{words.state}</strong></div>
              <div className="d" id={descId} data-testid="memory-sharing-help">{words.help}</div>
              {setting.changedAt ? <div className="d">Last changed {formatStamp(setting.changedAt)}</div> : null}
              {!setting.canChange ? <div className="d" data-testid="memory-sharing-locked">Only a workspace owner or admin can change this.</div> : null}
            </div>
            <Toggle
              label="Let teams share memory"
              checked={setting.enabled}
              busy={busy}
              locked={!setting.canChange}
              describedBy={descId}
              onChange={(v) => (v ? void change(true) : setAsking(true))}
            />
          </li>
        </ul>
      </section>

      <ShareList title="Waiting for a team lead" empty="No request is waiting." rows={overview.pending} kind="pending" />
      <ShareList title="Sharing now" empty="No team shares with another team yet." rows={overview.current} kind="current" />

      {asking ? (
        <ConfirmDialog
          title="Turn memory sharing off?"
          confirmLabel="Turn sharing off"
          danger
          testId="memory-sharing-confirm"
          onCancel={() => setAsking(false)}
          onConfirm={async () => {
            await change(false);
            setAsking(false);
          }}
        >
          <p data-testid="memory-sharing-confirm-text">{turnOffWords(overview.current.length, overview.pending.length)}</p>
          <p>You can turn it on again at any time.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

/** One group of shares: who sends, who receives, since when, and a link to where the receiving team decides or manages it. */
function ShareList({ title, empty, rows, kind }: { title: string; empty: string; rows: ShareRow[]; kind: 'pending' | 'current' }) {
  const id = useId();
  return (
    <section className="block" aria-labelledby={id} data-testid={`memory-sharing-${kind}`}>
      <h2 className="bh" id={id}>{title} <span className="cnt">{rows.length}</span></h2>
      {rows.length === 0 ? (
        <div className="block-body"><p className="d" data-testid={`memory-sharing-${kind}-none`}>{empty}</p></div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">From</th>
                <th scope="col">To</th>
                <th scope="col">Share</th>
                <th scope="col">{kind === 'pending' ? 'Asked' : 'Since'}</th>
                <th scope="col"><span className="faint">Where</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid="memory-sharing-row">
                  <td data-label="From">{r.from}</td>
                  <td data-label="To">{r.to}</td>
                  <td data-label="Share">
                    <span className="ms-share">
                      <span>{r.share}</span>
                      {r.state === 'paused' ? <StatusBadge tone="off">Paused</StatusBadge> : r.state === 'accepted' ? <StatusBadge tone="ok">Receiving</StatusBadge> : <StatusBadge tone="warn">Waiting</StatusBadge>}
                    </span>
                  </td>
                  <td data-label={kind === 'pending' ? 'Asked' : 'Since'} className="d-cell">{formatDay(r.since)}</td>
                  <td data-label="Where" className="d-cell">
                    {kind === 'pending' ? (
                      <Link to={`/t/${r.toSlug}/approvals`}>Approvals of {r.to}</Link>
                    ) : (
                      <Link to={`/t/${r.toSlug}/memory?tab=sharing`}>Sharing page of {r.to}</Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
