import { PageHeader } from '../../components/PageHeader';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { CONNECTION_ADMIN_ONLY, type Connection } from '@manythreads/shared';
import { isAdmin, useSession } from '../../app/session';
import { useQuery } from '../../app/useQuery';
import { QueryView } from '../../components/states';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Alert } from '../../components/ui';
import { fetchConnectionUse } from '../team/api';
import { TeamTitle } from '../team/TeamTitle';
import { loseToolsSentence } from '../team/teamWords';
import { useTeamPage } from '../team/common';
import { deleteConnection, fetchTeamConnections, updateConnection } from './api';
import { AddConnectionDialog, ChangeConnectionDialog, type AddResult } from './dialogs';
import { ConnectionRow } from './parts';
import { message } from './words';

/*
 * Team settings → Connections (PLAN P8-06, docs/plugins/connections.md). A connection links the team to an outside service; a bot is given tools that work
 * through it by naming it in its definition. Every member of the team can read the list. Only a workspace admin adds, changes, switches or removes a team’s
 * connection, so anyone else sees the list and one plain sentence that says who can. A credential is typed once and never shown again: a row says only
 * that one is stored.
 */

type Dialogs = { kind: 'add' } | { kind: 'change'; connection: Connection } | { kind: 'remove'; connection: Connection } | { kind: 'off'; connection: Connection } | null;

export function TeamConnections() {
  const { slug = '' } = useParams();
  const session = useSession();
  const admin = isAdmin(session);
  const q = useQuery(`team-connections:${slug}`, () => fetchTeamConnections(slug));
  const uses = useQuery(`team-connection-use:${slug}`, () => fetchConnectionUse(slug));
  const team = useTeamPage().q;
  const teamName = team.status === 'ok' ? team.data.team.name : slug;
  const usageOf = (id: string) => (uses.status === 'ok' ? uses.data.uses.find((u) => u.connectionId === id) : undefined);
  const botsOf = (id: string) => usageOf(id)?.bots ?? [];
  const heading = useRef<HTMLHeadingElement>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const working = useRef(new Set<string>());

  const say = (text: string, problem: string | null = null): void => {
    setError(problem);
    setNote(text);
  };
  const close = (): void => setDialog(null);

  async function switchTo(c: Connection, on: boolean): Promise<void> {
    if (working.current.has(c.id)) return;
    working.current.add(c.id);
    setBusy(new Set(working.current));
    setError(null);
    try {
      await updateConnection(c.id, { status: on ? 'enabled' : 'disabled' });
      say(on ? `${c.name} is on. Bots that were given its tools can use it.` : `${c.name} is off. Its tools are not offered to any bot.`);
      q.reload();
      uses.reload();
    } catch (e) {
      setNote(null);
      setError(message(e));
    } finally {
      working.current.delete(c.id);
      setBusy(new Set(working.current));
    }
  }

  function added(r: AddResult): void {
    close();
    q.reload();
    uses.reload();
    if (r.problem) say(`${r.connection.name} was added, but it is not finished.`, r.problem);
    else say(r.on ? `${r.connection.name} was added and is on.` : `${r.connection.name} was added. It is off until a credential is stored and it is switched on.`);
  }

  return (
    <>
      <PageHeader
        title={<TeamTitle team={teamName} page="Connections" />}
        headingRef={heading}
        description={`A connection links ${teamName} to an outside service, such as a mailbox. These connections belong to this team only: other teams do not see them.`}
        actions={admin ? <button type="button" className="btn" onClick={() => setDialog({ kind: 'add' })} data-testid="connection-add">Add connection</button> : null}
      />

      <p className="lede cn-lede">A bot gets tools through a connection when its definition names it, on the <Link to={`/t/${slug}/bots`}>Capabilities tab of the bot</Link>. The password or key is stored sealed and cannot be shown again.</p>
      <details className="cn-what">
        <summary>What are these?</summary>
        <p>“On” is the switch beside a connection: it is on when someone switched it on and a credential is stored. The server does not test the connection itself yet.</p>
        <p>Connections here belong to {teamName} only. Connected apps for the whole workspace are under Connected apps in the workspace settings; your own accounts are under My connections.</p>
      </details>

      {!admin ? <p className="notice" data-testid="connection-admin-only">{CONNECTION_ADMIN_ONLY}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      {/* one polite status line for every change, so a screen reader hears what happened */}
      <div className="cn-status" role="status" aria-live="polite" data-testid="connection-status">{note ? <p className="notice ok">{note}</p> : null}</div>

      <QueryView q={q}>
        {({ connections }) => {
          const list = connections.filter((c) => c.scope === 'team');
          return (
            <>
              {list.length === 0 ? (
                <section className="block" aria-labelledby="connections-empty" data-testid="connection-empty">
                  <h2 className="bh" id="connections-empty">No connection yet</h2>
                  <div className="block-body">
                    <p className="lede">This team has not connected anything yet. Bots of the team have no tools that reach outside until it does.</p>
                    {admin ? <button type="button" className="btn primary" onClick={() => setDialog({ kind: 'add' })}>Add connection</button> : null}
                  </div>
                </section>
              ) : (
                <section className="block" aria-labelledby="connections-list">
                  <h2 className="bh" id="connections-list">Connected <span className="cnt">{list.length}</span></h2>
                  <ul className="cn-list" data-testid="connection-list">
                    {list.map((c) => (
                      <ConnectionRow
                        key={c.id}
                        connection={c}
                        busy={busy.has(c.id)}
                        canSwitch={admin}
                        use={usageOf(c.id)}
                        teamSlug={slug}
                        onSwitch={(on) => (on || (uses.status === 'ok' && botsOf(c.id).length === 0) ? void switchTo(c, on) : setDialog({ kind: 'off', connection: c }))}
                      >
                        {admin ? (
                          <>
                            <button type="button" className="btn sm" onClick={() => setDialog({ kind: 'change', connection: c })} disabled={busy.has(c.id)} aria-label={`${c.hasCredentials ? 'Replace credential of' : 'Add credential to'} ${c.name}`} data-testid="connection-change">{c.hasCredentials ? 'Replace credential' : 'Add credential'}</button>
                            <button type="button" className="btn sm danger-quiet" onClick={() => setDialog({ kind: 'remove', connection: c })} disabled={busy.has(c.id)} aria-label={`Remove ${c.name}`} data-testid="connection-remove">Remove…</button>
                          </>
                        ) : null}
                      </ConnectionRow>
                    ))}
                  </ul>
                </section>
              )}

              {dialog?.kind === 'add' ? <AddConnectionDialog teamSlug={slug} onClose={close} onDone={added} /> : null}
              {dialog?.kind === 'change' ? (
                <ChangeConnectionDialog
                  connection={dialog.connection}
                  onClose={close}
                  onDone={(_c, text) => {
                    close();
                    say(text);
                    q.reload();
                    uses.reload();
                  }}
                />
              ) : null}
              {dialog?.kind === 'remove' ? (
                <ConfirmDialog
                  title={`Remove ${dialog.connection.name}?`}
                  confirmLabel="Remove connection"
                  testId="connection-remove-dialog"
                  onCancel={close}
                  onConfirm={async () => {
                    const c = dialog.connection;
                    await deleteConnection(c.id);
                    close();
                    say(`${c.name} was removed.`);
                    q.reload();
                    uses.reload();
                    // the row is gone: keep keyboard focus on the page rather than let it fall to the start
                    setTimeout(() => heading.current?.focus(), 0);
                  }}
                >
                  <p>{uses.status === 'ok' ? loseToolsSentence(botsOf(dialog.connection.id)) : 'Which bots use it could not be read just now. Bots that use it will lose its tools.'}</p>
                  <p>This removes the connection and the credential stored with it. It cannot be undone.</p>
                </ConfirmDialog>
              ) : null}
              {dialog?.kind === 'off' ? (
                <ConfirmDialog
                  title={`Switch off ${dialog.connection.name}?`}
                  confirmLabel="Switch off"
                  testId="connection-off-dialog"
                  onCancel={close}
                  onConfirm={async () => {
                    const c = dialog.connection;
                    close();
                    await switchTo(c, false);
                  }}
                >
                  <p>{uses.status === 'ok' ? loseToolsSentence(botsOf(dialog.connection.id)) : 'Which bots use it could not be read just now. Bots that use it will lose its tools.'}</p>
                  <p>You can switch it on again. The credential stays stored.</p>
                </ConfirmDialog>
              ) : null}
            </>
          );
        }}
      </QueryView>
    </>
  );
}
