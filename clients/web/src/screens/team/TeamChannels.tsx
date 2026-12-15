import { useState } from 'react';
import { Link } from 'react-router';
import type { TeamChannelRow } from '@manythreads/shared';
import { useQuery } from '../../app/useQuery';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Dialog } from '../../components/Dialog';
import { PageHeader } from '../../components/PageHeader';
import { QueryView } from '../../components/states';
import { StatusBadge } from '../../components/StatusBadge';
import { Alert, Field } from '../../components/ui';
import { formatDay } from '../../components/when';
import { NewChannelDialog } from '../../shell/NewChannel';
import { archiveChannel, fetchChannelOverview, renameChannel, unarchiveChannel } from './api';
import { definitionOf, failure, useTeamPage } from './common';
import { TeamTitle } from './TeamTitle';
import { ARCHIVED_PAGE, activityWords, channelKey, matchChannels, memberWords, membersLine, visibilityWord } from './teamWords';

/*
 * Team settings → Channels (P56-01). First the team's real channels (name, who can see it, how many people are in it, when it last had a message) with rename and archive for a
 * team lead or admin; then, apart, what the template names, with a mark where the live team differs. A bot is not a member of a channel (it answers where it is mentioned), so
 * there is no bot count.
 */

function RenameDialog({ channel, onClose, onDone }: { channel: TeamChannelRow; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(channel.name);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unchanged = name.trim() === '' || name.trim().replace(/^#/, '') === channel.name;
  async function save(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await renameChannel(channel.id, name.trim());
      onDone();
    } catch (e) {
      setError(failure(e));
      setBusy(false);
    }
  }
  return (
    <Dialog
      title={`Rename #${channel.name}`}
      onClose={onClose}
      testId="channel-rename-dialog"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || unchanged}>Rename channel</button>
        </>
      }
    >
      <form onSubmit={(e) => { e.preventDefault(); if (!unchanged && !busy) void save(); }}>
        <Field label="Channel name" value={name} onChange={(e) => setName(e.target.value)} data-autofocus />
        <p className="faint">Lowercase letters, digits and dashes. People keep their place in the channel.</p>
      </form>
      {error ? <Alert>{error}</Alert> : null}
    </Dialog>
  );
}

/** The archived channels: closed until asked for, with a search box, shown twenty at a time. Nothing here changes data except Restore. */
function Archived({ channels, canManage, onRestore }: { channels: TeamChannelRow[]; canManage: boolean; onRestore: (c: TeamChannelRow) => void }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState(ARCHIVED_PAGE);
  if (channels.length === 0) return null;
  const found = matchChannels(channels, typed);
  return (
    <section className="block tm-block" aria-labelledby="chan-archived" data-landmark="channels-archived" data-testid="channels-archived">
      <h2 className="bh" id="chan-archived">
        Archived <span className="cnt">{channels.length}</span>
        <span className="bh-act">
          <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>
        </span>
      </h2>
      {open ? (
        <>
          <div className="tm-search">
            <input type="search" aria-label="Search archived channels" placeholder="Search archived channels" value={typed} onChange={(e) => { setTyped(e.target.value); setShown(ARCHIVED_PAGE); }} />
            <span className="faint" role="status">{typed.trim() === '' ? `${String(channels.length)} archived` : `${String(found.length)} found`}</span>
          </div>
          {found.slice(0, shown).map((c) => (
            <div className="tm-row tm-chan" key={c.id} data-channel={c.name}>
              <div className="tm-who">
                <div className="tm-name"><span className="tm-clip" title={`#${c.name}`}>#{c.name}</span></div>
                <div className="d">Archived {c.archivedAt ? formatDay(c.archivedAt) : ''}</div>
              </div>
              <div className="tm-role"><StatusBadge tone="off">Archived</StatusBadge></div>
              <div className="tm-tags"><span>{membersLine(c.memberCount, c.private)}</span></div>
              <div className="tm-menu tm-actions">
                {canManage ? <button type="button" className="btn sm" aria-label={`Restore #${c.name}`} onClick={() => onRestore(c)}>Restore</button> : null}
              </div>
            </div>
          ))}
          {found.length === 0 ? <p className="note-row">No archived channel matches.</p> : null}
          {found.length > shown ? (
            <div className="tm-more"><button type="button" className="btn sm" onClick={() => setShown(shown + ARCHIVED_PAGE)}>Show {Math.min(ARCHIVED_PAGE, found.length - shown)} more ({found.length - shown} left)</button></div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

export function TeamChannels() {
  const { slug, q } = useTeamPage();
  const overview = useQuery(`team-channels:${slug}`, () => fetchChannelOverview(slug));
  const [renaming, setRenaming] = useState<TeamChannelRow | null>(null);
  const [archiving, setArchiving] = useState<TeamChannelRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function restore(c: TeamChannelRow): Promise<void> {
    setError(null);
    try {
      await unarchiveChannel(c.id);
      overview.reload();
    } catch (e) {
      setError(failure(e));
    }
  }

  return (
    <QueryView q={q}>
      {({ team }) => {
        const def = definitionOf(team);
        const live = overview.status === 'ok' ? overview.data.channels : null;
        const canManage = overview.status === 'ok' && overview.data.canManage;
        const active = live?.filter((c) => !c.archivedAt) ?? [];
        const archived = live?.filter((c) => c.archivedAt) ?? [];
        const inTemplate = new Set(def?.channels.map((c) => channelKey(c.name)) ?? []);
        const haveNow = new Set(active.map((c) => channelKey(c.name)));
        return (
          <>
            <PageHeader
              title={<TeamTitle team={team.name} page="Channels" />}
              description={`The channels ${team.name} has now. ${canManage ? '' : 'A team lead or workspace admin can rename or archive them.'}`.trim()}
              actions={canManage ? <button type="button" className="btn" onClick={() => setAdding(true)} data-testid="channel-add">Add channel</button> : undefined}
            />
            {error ? <Alert>{error}</Alert> : null}
            <section className="block tm-block" aria-labelledby="chan-live" data-landmark="channels" data-testid="team-channels">
              <h2 className="bh" id="chan-live">In the team <span className="cnt">{active.length}</span></h2>
              {overview.status === 'loading' ? <p className="note-row">Loading channels…</p> : null}
              {overview.status === 'error' ? <p className="note-row">The channel list could not be loaded just now. Channels are also listed in the sidebar.</p> : null}
              {live && active.length === 0 ? <p className="note-row">No channels yet.</p> : null}
              {active.map((c) => (
                <div className="tm-row tm-chan" key={c.id} data-channel={c.name}>
                  <div className="tm-who">
                    <div className="tm-name"><Link className="tm-clip" to={`/t/${team.slug}/c/${encodeURIComponent(c.name)}`} title={`#${c.name}`}>#{c.name}</Link></div>
                    {c.purpose ? <div className="d tm-clip" title={c.purpose}>{c.purpose}</div> : null}
                    {def && !inTemplate.has(channelKey(c.name)) ? <div className="d">Not in the template: made later.</div> : null}
                  </div>
                  <div className="tm-role">
                    <StatusBadge tone={c.private ? 'warn' : 'info'} title={c.private ? 'Only the people added to it can see it.' : 'Everyone on the team can see it and join.'}>{visibilityWord(c.private)}</StatusBadge>
                  </div>
                  <div className="tm-tags">
                    <span title={c.memberCount === 0 ? (c.private ? 'A private channel with nobody added.' : 'Everyone on the team can see it, but nobody has joined it.') : undefined}>{membersLine(c.memberCount, c.private)}</span>
                    <span className="faint">{activityWords(c.lastActivityAt)}</span>
                  </div>
                  <div className="tm-menu tm-actions">
                    {canManage ? (
                      <>
                        <button type="button" className="btn sm" aria-label={`Rename #${c.name}`} onClick={() => setRenaming(c)}>Rename</button>
                        <button type="button" className="btn sm danger-quiet" aria-label={`Archive #${c.name}`} onClick={() => setArchiving(c)}>Archive</button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </section>

            {def ? (
              <section className="block tm-block" aria-labelledby="chan-tpl" data-landmark="channels-template">
                <h2 className="bh" id="chan-tpl">From the template <span className="cnt">{def.name} · v{def.version}</span></h2>
                <p className="note-row">What the template names. It is a record of how the team started, not a list of the channels it has.</p>
                {def.channels.map((c) => (
                  <div className="tm-row tm-def tm-plain" key={c.name}>
                    <div className="tm-who"><div className="tm-name">{c.name}</div><div className="d">{c.purpose}</div></div>
                    <div className="tm-role">
                      {live === null ? null : haveNow.has(channelKey(c.name)) ? <StatusBadge tone="ok">In the team</StatusBadge> : <StatusBadge tone="warn">Missing in the team</StatusBadge>}
                    </div>
                  </div>
                ))}
              </section>
            ) : null}

            <Archived channels={archived} canManage={canManage} onRestore={(c) => void restore(c)} />

            {adding ? <NewChannelDialog slug={team.slug} onClose={() => setAdding(false)} /> : null}
            {renaming ? <RenameDialog channel={renaming} onClose={() => setRenaming(null)} onDone={() => { setRenaming(null); overview.reload(); }} /> : null}
            {archiving ? (
              <ConfirmDialog
                title={`Archive #${archiving.name}?`}
                confirmLabel="Archive channel"
                testId="channel-archive-dialog"
                onCancel={() => setArchiving(null)}
                onConfirm={async () => {
                  await archiveChannel(archiving.id);
                  setArchiving(null);
                  overview.reload();
                }}
              >
                <p><b>#{archiving.name}</b> leaves the sidebar and nobody can post in it. Its {memberWords(archiving.memberCount)} and messages are kept.</p>
                <p>You can restore it from this page.</p>
              </ConfirmDialog>
            ) : null}
          </>
        );
      }}
    </QueryView>
  );
}
