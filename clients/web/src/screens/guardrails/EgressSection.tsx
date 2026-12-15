import { useState } from 'react';
import { Link } from 'react-router';
import { TEAM_EGRESS_HOSTS_MAX, type ListTeamEgressResponse, type TeamEgress } from '@manythreads/shared';
import { isApiError } from '../../api/client';
import { saveTeamEgress } from '../../api/endpoints';
import { Callout, StatusBadge } from '../../components/StatusBadge';
import { Alert, Toggle } from '../../components/ui';
import { EGRESS_SCOPE, egressChanged, hostsFromText, hostsToText, proxyFromText } from './format';
import { SavedNote, useFlash } from './saved';

/** The last card of the page: for each team, the web hosts it may reach and an optional proxy. It says plainly where the limit is held and where it is not. */
export function EgressSection({ data, reload }: { data: ListTeamEgressResponse; reload: () => void }) {
  const { current, flash } = useFlash();
  return (
    <section className="block" aria-labelledby="gr-egress" data-testid="gr-egress">
      <h2 className="bh" id="gr-egress">Allowed hosts</h2>
      <div className="block-body">
        <Callout tone="info" title="What a team&rsquo;s limit holds today" testId="gr-egress-scope">
          <p className="gr-callout-p">
            With a team&rsquo;s limit on, these may reach only the hosts on its list and the workspace list
            {data.workspaceHosts.length > 0 ? ` (${data.workspaceHosts.join(', ')})` : ' (empty)'}: {EGRESS_SCOPE.held.join('; ')}. The workspace list is set on the{' '}
            <Link to="/settings/workspace/llm">LLM page, under Guard</Link>.
          </p>
          <p className="gr-callout-p">
            It does not limit {EGRESS_SCOPE.notHeld} Model providers such as OpenAI and Anthropic cannot be listed here: calls to a model follow the workspace&rsquo;s model settings.
          </p>
        </Callout>
        <p className="fld-hint gr-save-model">Each team has its own Save button. Nothing changes for a team until you press it.</p>
        {data.teams.length === 0 ? <p className="fld-hint">There are no teams yet.</p> : null}
        <ul className="rows">
          {data.teams.map((t) => (
            <TeamRow key={t.teamId} team={t} reload={reload} saved={current === t.teamId} onSaved={() => flash(t.teamId)} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function TeamRow({ team, reload, saved, onSaved }: { team: TeamEgress; reload: () => void; saved: boolean; onSaved: () => void }) {
  const [enforce, setEnforce] = useState(team.enforce);
  const [hosts, setHosts] = useState(hostsToText(team.hosts));
  const [proxy, setProxy] = useState(team.proxyUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = hostsFromText(hosts);
  const changed = egressChanged(team, { enforce, hosts: list, proxyUrl: proxyFromText(proxy) });

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await saveTeamEgress(team.teamId, { enforce, hosts: list, proxyUrl: proxyFromText(proxy) });
      setHosts(hostsToText(result.team.hosts));
      setEnforce(result.team.enforce);
      setProxy(result.team.proxyUrl ?? '');
      onSaved();
      reload();
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="gr-team" data-team={team.teamName}>
      <div className="gr-team-head">
        <div className="gr-team-name">
          <b data-vt-mask>{team.teamName}</b>
          {team.enforce ? (
            <StatusBadge tone="ok">{team.hosts.length === 0 ? 'Limited to the workspace list' : `Limited to ${team.hosts.length} ${team.hosts.length === 1 ? 'host' : 'hosts'} and the workspace list`}</StatusBadge>
          ) : (
            <StatusBadge tone="off">{team.hosts.length === 0 ? 'No limit' : `Not limiting (${team.hosts.length} saved)`}</StatusBadge>
          )}
        </div>
        <Toggle label={`Limit ${team.teamName} to the listed hosts`} checked={enforce} disabled={busy} onChange={setEnforce} />
      </div>
      {error ? <Alert>{error}</Alert> : null}
      <details className="gr-team-more" open={enforce}>
        <summary>Hosts and proxy{team.hosts.length > 0 ? ` (${team.hosts.length} saved)` : ''}</summary>
        <div className="fld">
          <label htmlFor={`gr-hosts-${team.teamId}`}>Hosts this team may reach</label>
          <textarea id={`gr-hosts-${team.teamId}`} rows={3} value={hosts} placeholder={'e.g. api.github.com\nregistry.npmjs.org'} onChange={(e) => setHosts(e.target.value)} />
          <div className="fld-hint">One per line. Write a name like api.example.com; a web address is shortened to its host. At most {TEAM_EGRESS_HOSTS_MAX}.</div>
        </div>
        <div className="fld">
          <label htmlFor={`gr-proxy-${team.teamId}`}>Proxy (optional)</label>
          <input id={`gr-proxy-${team.teamId}`} value={proxy} placeholder="e.g. http://proxy.example:3128" onChange={(e) => setProxy(e.target.value)} />
          <div className="fld-hint">When the limit is on, the team&rsquo;s Hermes agents are given this proxy; it does not stop an agent that has other network access. Leave out any user name or password.</div>
        </div>
      </details>
      <div className="gr-actions">
        <button type="button" className="btn primary" disabled={busy || !changed} onClick={() => void save()}>Save for {team.teamName}</button>
        {changed ? null : <span className="faint gr-why">No changes</span>}
        <SavedNote show={saved} />
      </div>
    </li>
  );
}
