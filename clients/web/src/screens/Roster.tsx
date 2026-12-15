import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import type { BotSummary, RosterMember, TeamDetail, TeamRole } from '@manythreads/shared';
import {
  addTeamMember,
  archiveTeam,
  assignTeamTag,
  fetchRoster,
  fetchTeamInvitations,
  fetchTeamTags,
  fetchWorkspaceMembers,
  inviteToTeam,
  removeTeamMember,
  renameTeam,
  setTeamMemberRole,
  unarchiveTeam,
  unassignTeamTag,
} from '../api/endpoints';
import { isAdmin, useSession } from '../app/session';
import { useQuery } from '../app/useQuery';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { QueryView } from '../components/states';
import { Callout, DangerZone, StatusBadge, type StatusTone } from '../components/StatusBadge';
import { Alert, Avatar, Field, Notice, Time } from '../components/ui';
import { PresenceDot } from '../presence/PresenceDot';
import { PersonLink } from '../presence/ProfileCard';
import { useCanShowPresence, usePresenceCard } from '../presence/hooks';
import { dotLabel } from '../presence/profileModel';
import { CloseIcon } from '../shell/icons';
import { PageHeader } from '../components/PageHeader';
import { SkeletonRows } from '../components/Skeleton';
import { fetchBots } from './bots/api';
import { botAvailability } from './bots/availability';
import { botHomePath, botSettingsPath } from './bots/botPaths';
import { MoreMenu } from './bots/MoreMenu';
import { definitionOf, failure, useTeamPage } from './team/common';
import { TeamTitle } from './team/TeamTitle';
import { ROLE_HELP, ROLE_WORDS, TAG_HELP, rosterLede, templateLinkText } from './team/teamWords';

export { TeamTemplate } from './team/TeamTemplate';
export { TeamChannels } from './team/TeamChannels';

/** /teams/:slug is the roster. */
export function TeamRedirect() {
  const { slug = '' } = useParams();
  return <Navigate to={`/settings/team/${slug}/roster`} replace />;
}

type Act = (fn: () => Promise<unknown>) => Promise<boolean>;

/** A word beside the dot that says what the dot says, so the state is not carried by the dot alone. */
function PresenceWord({ personId }: { personId: string }) {
  const show = useCanShowPresence(personId);
  const card = usePresenceCard(personId);
  if (!show) return null;
  return <span className="tm-presence faint" data-vt-mask>{dotLabel(card, new Date()).split(',')[0]}</span>;
}

function PersonRow({ m, slug, canManage, tagNames, act, onRemove }: { m: RosterMember; slug: string; canManage: boolean; tagNames: string[]; act: Act; onRemove: (m: RosterMember) => void }) {
  const [tag, setTag] = useState('');
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const listId = `tags-${m.personId}`;
  const changeRole = async (role: TeamRole): Promise<void> => {
    if (await act(() => setTeamMemberRole(slug, m.personId, role))) {
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setSaved(false), 2000);
    }
  };
  return (
    <div className="tm-row tm-people person-row" data-person={m.email}>
      <Avatar name={m.displayName} avatar={m.avatar} personId={m.personId} />
      <div className="tm-who">
        <div className="tm-name"><PersonLink personId={m.personId} name={m.displayName} email={m.email} /><PresenceDot personId={m.personId} status /><PresenceWord personId={m.personId} /></div>
        <div className="d wrap-any">{m.email}</div>
      </div>
      <div className="tm-role">
        {canManage ? (
          <>
            <select aria-label={`Team role for ${m.displayName}`} value={m.role} onChange={(e) => void changeRole(e.target.value as TeamRole)}>
              <option value="lead">{ROLE_WORDS.lead}</option>
              <option value="member">{ROLE_WORDS.member}</option>
            </select>
            {saved ? <span role="status" className="faint tm-saved">Saved</span> : <span role="status" className="tm-saved" />}
          </>
        ) : (
          <span className="small-note">{ROLE_WORDS[m.role]}</span>
        )}
      </div>
      <div className="tm-tags">
        {m.tags.map((t) => (
          <span key={t} className="tagx" title={t}>
            {t.replace(/^role:/, '')}
            {canManage ? (
              <button type="button" className="tag-x" aria-label={`Remove ${t} from ${m.displayName}`} onClick={() => void act(() => unassignTeamTag(slug, m.personId, t))}><CloseIcon size={10} /></button>
            ) : null}
          </span>
        ))}
        {m.tags.length === 0 && !canManage ? <span className="faint">No tags</span> : null}
        {canManage && !adding ? (
          <button type="button" className="btn sm tm-plus" aria-label={`Add tag to ${m.displayName}`} onClick={() => setAdding(true)}>+ tag</button>
        ) : null}
        {canManage && adding ? (
          <form
            className="tag-add"
            onSubmit={(e) => {
              e.preventDefault();
              const value = tag.trim();
              if (value === '') return;
              void act(() => assignTeamTag(slug, m.personId, value.startsWith('role:') ? value : `role:${value}`)).then((ok) => {
                if (ok) {
                  setTag('');
                  setAdding(false);
                }
              });
            }}
          >
            <input aria-label={`Tag for ${m.displayName}`} list={listId} value={tag} onChange={(e) => setTag(e.target.value)} placeholder="on-call" data-autofocus autoFocus />
            <datalist id={listId}>{tagNames.map((t) => <option key={t} value={t} />)}</datalist>
            <button type="submit" className="btn sm" aria-label={`Save tag for ${m.displayName}`}>Add</button>
            <button type="button" className="btn sm" aria-label={`Cancel the tag for ${m.displayName}`} onClick={() => { setAdding(false); setTag(''); }}>Cancel</button>
          </form>
        ) : null}
      </div>
      <div className="tm-menu">
        {canManage ? (
          <MoreMenu
            label={`Actions for ${m.displayName}`}
            testId={`person-menu-${m.personId}`}
            compact
            items={[{ label: 'Remove from team…', testId: `person-remove-${m.personId}`, onSelect: () => onRemove(m) }]}
          />
        ) : null}
      </div>
    </div>
  );
}

const TONE: Record<string, StatusTone> = { ready: 'ok', bad: 'bad', off: 'off', warn: 'warn', unchecked: 'info' };

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

function BotRow({ bot, slug, admin }: { bot: BotSummary; slug: string; admin: boolean }) {
  const a = botAvailability(bot, null, null);
  const navigate = useNavigate();
  const [removing, setRemoving] = useState(false);
  return (
    <div className="tm-row tm-people bot-row" data-bot={bot.slug}>
      <Avatar name={bot.name} kind={bot.kind === 'automation' ? 'automation' : 'agent'} avatar={bot.avatar} />
      <div className="tm-who">
        <div className="tm-name"><Link to={botHomePath(slug, bot.slug)}>{bot.name}</Link></div>
        <div className="d">{bot.role || 'No role written yet.'}</div>
      </div>
      <div className="tm-role">
        <StatusBadge tone={TONE[a.tone] ?? 'info'} title={a.hint}>{capital(a.label)}</StatusBadge>
      </div>
      <div className="tm-tags">
        <span className={`kind ${bot.kind === 'automation' ? 'ru' : 'ag'}`}>{bot.kind === 'automation' ? 'Automation' : 'Agent'}</span>
        {bot.visibility === 'workspace' ? <span className="faint">Shared with the workspace</span> : null}
      </div>
      <div className="tm-menu">
        <MoreMenu
          label={`Actions for ${bot.name}`}
          testId={`bot-menu-${bot.slug}`}
          compact
          items={[
            { label: 'Configure', testId: `bot-configure-${bot.slug}`, to: botSettingsPath(slug, bot.slug, 'identity') },
            ...(admin ? [{ label: 'Remove this bot…', testId: `bot-remove-${bot.slug}`, onSelect: () => setRemoving(true) }] : []),
          ]}
        />
      </div>
      {removing ? (
        <ConfirmDialog
          title={`Remove ${bot.name}?`}
          confirmLabel="Open its folder in Files"
          danger={false}
          testId="bot-remove-dialog"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            navigate(`/t/${slug}/files?path=${encodeURIComponent(`bots/${bot.slug}`)}`);
          }}
        >
          <p>A bot is removed by deleting its folder in the team’s files. This opens this bot’s folder in Files; delete the folder there.</p>
          <p>Once the folder is gone the bot stops running and leaves this list.</p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

type Show = 'all' | 'people' | 'bots';

/** Team roster: the team's people and its real bots in one list, with the template as a one-line link. */
export function Roster() {
  const session = useSession();
  const { slug, q } = useTeamPage();
  const roster = useQuery(`roster:${slug}`, () => fetchRoster(slug));
  const tags = useQuery(`tags:${slug}`, () => fetchTeamTags(slug));
  const bots = useQuery(`roster-bots:${slug}`, () => fetchBots(slug));
  const team = q.status === 'ok' ? q.data.team : undefined;
  const canManage = Boolean(team && (team.myRole === 'lead' || isAdmin(session)) && !team.archivedAt);
  const admin = isAdmin(session);
  const invitations = useQuery(`invitations:${slug}:${canManage}`, () => (canManage ? fetchTeamInvitations(slug) : Promise.resolve({ invitations: [] })));
  const workspace = useQuery(`ws-members:${admin}`, () => (admin ? fetchWorkspaceMembers() : Promise.resolve({ members: [] })));

  const [panel, setPanel] = useState(false);
  const [mode, setMode] = useState<'existing' | 'email'>('email');
  const [show, setShow] = useState<Show>('all');
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('member');
  const [addId, setAddId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [removing, setRemoving] = useState<RosterMember | null>(null);

  function refresh() {
    q.reload();
    roster.reload();
    tags.reload();
    invitations.reload();
  }

  /** Runs one change; true when it worked. A refusal is shown above the list. */
  const act: Act = async (fn) => {
    setError(null);
    try {
      await fn();
      refresh();
      return true;
    } catch (e) {
      setError(failure(e));
      return false;
    }
  };

  async function invite(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLink(null);
    try {
      const res = await inviteToTeam(slug, email, inviteRole);
      setLink({ email: res.invitation.email, url: `${window.location.origin}/invite/${res.token}` });
      setEmail('');
      invitations.reload();
    } catch (err) {
      setError(failure(err));
    }
  }

  return (
    <QueryView q={q}>
      {({ team: t }) => {
        const def = definitionOf(t);
        const members = roster.status === 'ok' ? roster.data.members : [];
        const realBots = bots.status === 'ok' ? bots.data.bots : null;
        const onTeam = new Set(members.map((m) => m.personId));
        const candidates = workspace.status === 'ok' ? workspace.data.members.filter((m) => m.role !== 'guest' && !onTeam.has(m.personId)) : [];
        const tagNames = tags.status === 'ok' ? tags.data.tags.map((x) => x.name) : [];
        const canAddExisting = admin && candidates.length > 0;
        const openPanel = (): void => {
          if (!panel) setMode(canAddExisting ? 'existing' : 'email');
          setPanel(!panel);
        };
        const total = members.length + (realBots?.length ?? 0);
        return (
          <div className="roster" data-landmark="roster">
            <PageHeader title={<TeamTitle team={t.name + (t.archivedAt ? ' (archived)' : '')} page="Roster" />} />
            <p className="lede" data-landmark="lede">{rosterLede(members.length, realBots === null ? null : realBots.length)}</p>
            {def ? (
              <p className="tm-origin" data-testid="roster-template-link">
                {templateLinkText(def.name, def.version)} <Link to={`/settings/team/${t.slug}/template`}>View template</Link>
              </p>
            ) : null}
            {t.archivedAt ? <Callout tone="warn" title="This team is archived">People, tags and channels cannot be changed until a team lead or workspace admin restores it (Danger zone, below).</Callout> : null}
            {error ? <Alert>{error}</Alert> : null}

            <section className="block tm-block" aria-labelledby="people" data-landmark="people">
              <h2 className="bh" id="people">People and bots <span className="cnt">{total}</span>
                <span className="bh-act">
                  {canManage ? <button type="button" className="btn" aria-expanded={panel} onClick={openPanel}>Add people</button> : null}
                  {admin && !t.archivedAt ? <Link className="btn" to={`/t/${t.slug}/bots/new`}>Add a bot</Link> : null}
                </span>
              </h2>
              <div className="tm-filter" role="group" aria-label="Show">
                {([['all', 'Everyone'], ['people', 'People'], ['bots', 'Bots']] as const).map(([id, label]) => (
                  <button key={id} type="button" className="btn sm" aria-pressed={show === id} onClick={() => setShow(id)}>
                    {label} <span className="faint">{id === 'all' ? total : id === 'people' ? members.length : (realBots?.length ?? 0)}</span>
                  </button>
                ))}
              </div>
              {show !== 'bots' ? <p className="note-row tm-help" data-testid="roster-help">{ROLE_HELP} {TAG_HELP}</p> : null}
              {canManage && panel ? (
                <div className="tm-add">
                  {canAddExisting ? (
                    <div className="tm-filter" role="group" aria-label="How to add">
                      <button type="button" className="btn sm" aria-pressed={mode === 'existing'} onClick={() => setMode('existing')}>Someone in this workspace</button>
                      <button type="button" className="btn sm" aria-pressed={mode === 'email'} onClick={() => setMode('email')}>Invite by email</button>
                    </div>
                  ) : null}
                  {mode === 'email' ? (
                    <form className="invite-form" onSubmit={invite} noValidate>
                      <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
                      <div className="fld">
                        <label htmlFor="invite-role">Team role</label>
                        <select id="invite-role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as TeamRole)}>
                          <option value="member">{ROLE_WORDS.member}</option>
                          <option value="lead">{ROLE_WORDS.lead}</option>
                        </select>
                      </div>
                      <button type="submit" className="btn primary">Send invitation</button>
                      {link ? <Notice>Invitation for {link.email}: <a href={link.url} className="mono">{link.url}</a> (works once)</Notice> : null}
                    </form>
                  ) : (
                    <form className="invite-form" onSubmit={(e) => { e.preventDefault(); if (addId) void act(() => addTeamMember(slug, { personId: addId as never, role: 'member' })).then(() => setAddId('')); }}>
                      <div className="fld">
                        <label htmlFor="add-person">Person</label>
                        <select id="add-person" value={addId} onChange={(e) => setAddId(e.target.value)}>
                          <option value="">Choose someone…</option>
                          {candidates.map((m) => <option key={m.personId} value={m.personId}>{m.displayName} · {m.email}</option>)}
                        </select>
                      </div>
                      <button type="submit" className="btn primary" disabled={!addId}>Add to team</button>
                      {!addId ? <span className="faint">Choose someone first</span> : null}
                    </form>
                  )}
                </div>
              ) : null}
              {roster.status === 'loading' ? <SkeletonRows rows={4} avatar label="Loading people" /> : null}
              {show !== 'bots' ? members.map((m) => (
                <PersonRow key={m.personId} m={m} slug={slug} canManage={canManage} tagNames={tagNames} act={act} onRemove={setRemoving} />
              )) : null}
              {show !== 'people' && realBots ? realBots.map((b) => <BotRow key={b.slug} bot={b} slug={t.slug} admin={admin} />) : null}
              {show !== 'people' && bots.status === 'error' ? <p className="note-row">The team’s bots could not be loaded. Open Bots in the team’s menu to see them.</p> : null}
              {show === 'bots' && realBots?.length === 0 ? <p className="note-row">This team has no bots yet.</p> : null}
            </section>

            {canManage && invitations.status === 'ok' && invitations.data.invitations.some((i) => !i.acceptedAt) ? (
              <section className="block" aria-labelledby="pending" data-landmark="invitations">
                <h2 className="bh" id="pending">Pending invitations</h2>
                {invitations.data.invitations.filter((i) => !i.acceptedAt).map((i) => (
                  <div className="tm-row tm-invite" key={i.id}>
                    <div className="tm-who">{i.email}<div className="d">expires <Time iso={i.expiresAt} /></div></div>
                    <div className="tm-role"><span className="kind h">invited</span></div>
                  </div>
                ))}
              </section>
            ) : null}

            {canManage || (t.archivedAt && (t.myRole === 'lead' || isAdmin(session))) ? <TeamActions team={t} act={act} /> : null}

            {removing ? (
              <ConfirmDialog
                title={`Remove ${removing.displayName} from ${t.name}?`}
                confirmLabel="Remove from team"
                testId="roster-remove-dialog"
                onCancel={() => setRemoving(null)}
                onConfirm={async () => {
                  const who = removing;
                  await removeTeamMember(slug, who.personId);
                  setRemoving(null);
                  refresh();
                }}
              >
                <p><b>{removing.displayName}</b> ({removing.email}) will lose access to this team’s channels, boards and files, and any tags they hold here are taken away.</p>
                <p>Their account stays in the workspace. A team lead can add them again.</p>
              </ConfirmDialog>
            ) : null}
          </div>
        );
      }}
    </QueryView>
  );
}

function TeamActions({ team, act }: { team: TeamDetail; act: Act }) {
  const [name, setName] = useState(team.name);
  const [confirm, setConfirm] = useState(false);
  const canEdit = !team.archivedAt;
  const unchanged = name.trim() === '' || name === team.name;
  return (
    <>
      {canEdit ? (
        <section className="block" aria-labelledby="team-actions" data-landmark="team-actions">
          <h2 className="bh" id="team-actions">Team name</h2>
          <div className="block-body">
            <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void act(() => renameTeam(team.slug, name)); }}>
              <Field label="Team name" value={name} onChange={(e) => setName(e.target.value)} />
              <span className="tm-rename-act">
                <button type="submit" className="btn" disabled={unchanged}>Rename team</button>
                {unchanged ? <span className="tm-reason">No changes</span> : null}
              </span>
            </form>
          </div>
        </section>
      ) : null}
      <DangerZone testId="team-danger-zone">
        {canEdit ? (
          <div className="dz-row">
            <div className="dz-text"><b>Archive this team</b>It is hidden from the team list and can no longer be changed. A team lead or workspace admin can restore it.</div>
            <button type="button" className="btn danger" onClick={() => setConfirm(true)} data-testid="team-archive">Archive team…</button>
          </div>
        ) : (
          <div className="dz-row">
            <div className="dz-text"><b>This team is archived</b>Restoring it makes people, tags and channels editable again.</div>
            <RestoreButton slug={team.slug} />
          </div>
        )}
      </DangerZone>
      {confirm ? (
        <ConfirmDialog
          title={`Archive ${team.name}?`}
          confirmLabel="Archive team"
          typeToConfirm={team.name}
          testId="team-archive-dialog"
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            await archiveTeam(team.slug);
            window.location.reload();
          }}
        >
          <p>People, tags and channels of <b>{team.name}</b> can no longer be changed while it is archived. Nothing is deleted.</p>
          <p>A team lead or workspace admin can restore it.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

function RestoreButton({ slug }: { slug: string }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      {error ? <Alert>{error}</Alert> : null}
      <button
        type="button"
        className="btn"
        onClick={() => unarchiveTeam(slug).then(() => window.location.reload(), (e: unknown) => setError(failure(e)))}
      >
        Restore team
      </button>
    </>
  );
}
