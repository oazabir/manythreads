import { useState } from 'react';
import { Link } from 'react-router';
import { connectorEntry, type ConnectorHealthRow } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { useQuery } from '../../../app/useQuery';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Callout } from '../../../components/StatusBadge';
import { sayToast } from '../../../kernel/toast';
import { EmptyState, QueryView } from '../../../components/states';
import { adminDisconnectConnection, fetchBridgesHealth, fetchConnectionPeople, fetchConnectionsHealth, fetchConnectorSourcesHealth, fetchProviderEndpointsHealth } from '../../connections/api';
import { disconnectAll } from './disconnectAll';
import { AREAS, connectorName, healthTotals, lastDayLine, notConnectedYet, peopleHref, refusedLine, type Area } from './words';

/*
 * The "By app" tab (id `connectors`) of `/settings/workspace/connections` (PLAN Bundle D, P16-11, decision D31): per service, how many people are connected, who has to sign in again, and how
 * many calls worked this week. Each plugin answers its own route with rows of one shape; this page puts them together. A plugin that is not installed answers 404 and is left
 * out. Counts and states only: never an account address, a token or what a call read.
 */

type Loaded = { rows: ConnectorHealthRow[]; unavailable: Area[] };

const LOADERS: ReadonlyArray<readonly [Area, () => Promise<{ rows: ConnectorHealthRow[] }>]> = [
  ['connections', fetchConnectionsHealth],
  ['webhooks', fetchProviderEndpointsHealth],
  ['knowledge', fetchConnectorSourcesHealth],
  ['bridges', fetchBridgesHealth],
];

async function loadAll(): Promise<Loaded> {
  const settled = await Promise.allSettled(LOADERS.map(([, load]) => load()));
  const rows: ConnectorHealthRow[] = [];
  const unavailable: Area[] = [];
  let firstError: unknown;
  settled.forEach((s, i) => {
    const area = LOADERS[i]![0];
    if (s.status === 'fulfilled') {
      rows.push(...s.value.rows);
      return;
    }
    // not allowed is the same answer for every area: show it once for the whole page
    if (isApiError(s.reason) && s.reason.status === 403) firstError ??= s.reason;
    // an area whose plugin is not installed answers 404 and is simply not shown
    else if (!(isApiError(s.reason) && s.reason.status === 404)) unavailable.push(area);
  });
  if (firstError) throw firstError;
  return { rows, unavailable };
}

export function ConnectorsAdmin() {
  const q = useQuery('connectors-health', loadAll);
  return (
    <QueryView q={q}>
      {({ rows, unavailable }) => {
        const totals = healthTotals(rows);
        const missing = notConnectedYet(rows);
        return (
          <div className="ac-connectors" data-testid="connectors-admin">
            <p className="ac-lede">What is connected, how often bots used it in the last 7 days, and where people have to sign in again. Only counts are shown, never an account or what a bot read.</p>
            {totals.reconnect > 0 || totals.failed > 0 ? (
              <Callout tone="bad" title="Needs a look" testId="connectors-attention">
                {totals.reconnect > 0 ? (
                  <p className="ac-alert-line">
                    <b className="ac-bad-n">{totals.reconnect}</b> {totals.reconnect === 1 ? 'sign-in has' : 'sign-ins have'} to be redone before bots can use {totals.reconnect === 1 ? 'it' : 'them'} again.{' '}
                    <Link to={peopleHref(undefined, 'needs_reconnect')} data-testid="connectors-see-reconnect">See who</Link>
                  </p>
                ) : null}
                {totals.failed > 0 ? (
                  <p className="ac-alert-line"><b className="ac-bad-n">{totals.failed}</b> {totals.failed === 1 ? 'call' : 'calls'} failed this week. The rows below say where.</p>
                ) : null}
              </Callout>
            ) : null}
            {rows.length === 0 && unavailable.length > 0 ? null : rows.length === 0 ? (
              <EmptyState title="Nothing is connected yet">
                Once people connect their accounts, or a team adds a connection, each app shows up here. 
                {missing.length > 0 ? <ul className="ac-chips" aria-label="Apps people can connect">{missing.map((m) => <li key={m} className="ac-chip">{m}</li>)}</ul> : null}
              </EmptyState>
            ) : (
              AREAS.map((a) => {
                const mine = rows.filter((r) => r.area === a.area);
                return mine.length === 0 ? null : <AreaTable key={a.area} spec={a} rows={mine} onChanged={q.reload} />;
              })
            )}
            {rows.length > 0 && missing.length > 0 ? (
              <div className="ac-notyet" data-testid="connectors-not-yet">
                <span className="ac-note">Not connected yet</span>
                <ul className="ac-chips">{missing.map((m) => <li key={m} className="ac-chip">{m}</li>)}</ul>
              </div>
            ) : null}
            {unavailable.length > 0 ? (
              <p className="ac-note" role="status" data-testid="connectors-partial">
                Some figures could not be loaded ({unavailable.map((u) => AREAS.find((a) => a.area === u)?.title.toLowerCase() ?? u).join(', ')}).{' '}
                <button type="button" className="ac-link" onClick={q.reload}>Try again</button>
              </p>
            ) : null}
          </div>
        );
      }}
    </QueryView>
  );
}

/** A count: dimmed when it is zero, red when it is a problem and above zero, and a link when there is somewhere to look. */
function Count({ n, bad, to, label }: { n: number; bad?: boolean; to?: string; label?: string }) {
  if (n === 0) return <span className="ac-zero">0</span>;
  if (!bad) return <>{n}</>;
  return to ? <Link className="ac-bad-n" to={to} aria-label={label}>{n}</Link> : <b className="ac-bad-n">{n}</b>;
}

function AreaTable({ spec, rows, onChanged }: { spec: (typeof AREAS)[number]; rows: ConnectorHealthRow[]; onChanged: () => void }) {
  const [everyone, setEveryone] = useState<ConnectorHealthRow | null>(null);
  const hasActions = spec.area === 'connections' || spec.area === 'bridges';
  return (
    <section className="ac-area" aria-labelledby={`ac-area-${spec.area}`} data-testid={`connectors-${spec.area}`}>
      <h2 className="ac-h" id={`ac-area-${spec.area}`}>{spec.title}</h2>
      <div className="block ac-wrap">
        <table className="table ac-table">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col" className="num">{spec.people}</th>
              {spec.shared ? <th scope="col" className="num">{spec.shared}</th> : null}
              {spec.area === 'connections' ? <th scope="col" className="num">Need to sign in again</th> : null}
              <th scope="col" className="num">{spec.calls}</th>
              <th scope="col" className="num">{spec.failures}</th>
              <th scope="col">Last used</th>
              {hasActions ? <th scope="col">What you can do</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const refused = refusedLine(r.refused7d);
              return (
                <tr key={`${r.area}:${r.connector}`} data-testid="connector-row" data-connector={r.connector}>
                  <td data-label="Service" className="ac-c">
                    <strong>{connectorName(r.connector)}</strong>
                    {r.problem ? <div className="ac-problem" data-testid="connector-problem"><span aria-hidden="true">! </span>{r.problem}</div> : null}
                    {refused ? <div className="ac-sub">Refused: {refused}</div> : null}
                  </td>
                  <td data-label={spec.people} className="ac-c ac-n num"><Count n={r.people} /></td>
                  {spec.shared ? <td data-label={spec.shared} className="ac-c ac-n num"><Count n={r.shared} /></td> : null}
                  {spec.area === 'connections' ? <td data-label="Need to sign in again" className="ac-c ac-n num"><Count n={r.needsReconnect} bad to={peopleHref(r.connector, 'needs_reconnect')} label={`${String(r.needsReconnect)} to sign in again for ${connectorName(r.connector)}: see who`} /></td> : null}
                  <td data-label={spec.calls} className="ac-c ac-n num"><Count n={r.calls7d} /></td>
                  <td data-label={spec.failures} className="ac-c ac-n num"><Count n={r.failures7d} bad /></td>
                  <td data-label="Last used" className="ac-c ac-d">{lastDayLine(r.lastUsedAt)}</td>
                  {hasActions ? (
                    <td data-label="What you can do" className="ac-c ac-links">
                      {spec.area === 'connections' ? (
                        <>
                          <Link to={peopleHref(r.connector)} data-testid="connector-see-people">See people</Link>
                          {r.people > 0 ? <button type="button" className="ac-link ac-danger" data-testid="connector-disconnect-all" onClick={() => setEveryone(r)}>Disconnect everyone</button> : null}
                          {connectorEntry(r.connector)?.auth === 'oauth' ? <Link to="/settings/connections/apps" data-testid="connector-sign-in-app">Turn off or change the sign-in app</Link> : null}
                        </>
                      ) : (
                        <Link to="/settings/workspace/chat-apps">Open chat apps</Link>
                      )}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {everyone ? (
        <ConfirmDialog
          title={`Disconnect everyone from ${connectorName(everyone.connector)}?`}
          confirmLabel={`Disconnect ${String(everyone.people)} ${everyone.people === 1 ? 'person' : 'people'}`}
          testId="disconnect-all-dialog"
          onCancel={() => setEveryone(null)}
          onConfirm={async () => {
            const name = connectorName(everyone.connector);
            const { done, failed } = await disconnectAll(everyone.connector, fetchConnectionPeople, adminDisconnectConnection);
            onChanged();
            if (failed > 0) throw new Error(`${String(done)} disconnected, ${String(failed)} could not be. Try again.`);
            setEveryone(null);
            sayToast(`${String(done)} ${done === 1 ? 'sign-in' : 'sign-ins'} to ${name} disconnected.`, { testId: 'connection-note' });
          }}
        >
          <p>This removes the {connectorName(everyone.connector)} sign-in of all {everyone.people} {everyone.people === 1 ? 'person' : 'people'} who connected it. Bots can no longer use it for them, {connectorName(everyone.connector)} is asked to forget each sign-in, and the stored sign-ins are deleted.</p>
          <p>It cannot be undone, but each person can connect again from My connections. Connections a team set up are not touched.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
