import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { NavLink, useMatch, useNavigate } from 'react-router';
import type { NavContribution } from '@manythreads/shared';
import { useSession } from '../app/session';
import { useUnread, usePeople } from '../channels/hooks';
import { Avatar } from '../components/ui';
import { levelsStore } from '../notifications/levelsStore';
import { dmLabel, openConversation, useDms } from '../dms/store';
import { navHref } from './nav';
import { AddIcon, CaretIcon, DirectMessagesNavIcon } from './icons';
import { SectionHead } from './SectionHead';
import { useDismiss } from './useDismiss';
import { unreadLook } from './unreadLook';
import { RowMenu } from './RowMenu';
import { Pill } from './Pill';
import { useFold } from './sectionFold';
import { PresenceDot } from '../presence/PresenceDot';
import { LiveBadge } from '../meetings/LiveBadge';

const dmPath = (slug: string, channelId: string): string => `/t/${slug}/dm/${channelId}`;

/** The "+ New" picker: choose one or more people on the team, and open the conversation with them (one row per set of people). */
export function NewConversation({ slug, onDone }: { slug: string; onDone: () => void }) {
  const session = useSession();
  const people = usePeople();
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const candidates = useMemo(
    () => people.list.filter((p) => p.personId !== session.person.id && p.name.toLowerCase().includes(filter.trim().toLowerCase())),
    [people.list, session.person.id, filter],
  );
  const toggle = (id: string): void =>
    setPicked((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const start = async (): Promise<void> => {
    if (picked.size === 0 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const dm = await openConversation([...picked]);
      onDone();
      navigate(dmPath(slug, dm.channel.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the conversation.');
      setBusy(false);
    }
  };
  return (
    <div className="menu menu-wide dm-picker" role="dialog" aria-label="New message">
      <input className="dm-filter" type="search" placeholder="Find a person" aria-label="Find a person" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
      <ul className="dm-people" aria-label="People">
        {candidates.map((p) => (
          <li key={p.personId}>
            <label className="dm-person">
              <input type="checkbox" checked={picked.has(p.personId)} onChange={() => toggle(p.personId)} />
              <Avatar name={p.name} avatar={p.avatar} personId={p.personId} />
              <span>{p.name}</span>
              <PresenceDot personId={p.personId} />
            </label>
          </li>
        ))}
        {candidates.length === 0 ? <li className="menu-note">{people.loaded ? 'Nobody to message.' : 'Loading…'}</li> : null}
      </ul>
      {error ? <p className="menu-note dm-error" role="alert">{error}</p> : null}
      <div className="dm-actions">
        <button type="button" className="btn primary s" disabled={picked.size === 0 || busy} onClick={() => void start()}>
          {picked.size > 1 ? 'Start conversation' : 'Message'}
        </button>
      </div>
    </div>
  );
}

/**
 * The rows of the person's conversations: one link per direct message with its unread count and presence dot. The sidebar section and the phone's
 * Messages page draw the same rows; `folded` (the sidebar's collapsed state) keeps only the ones with something unread and the open one.
 */
export function DmRows({ slug, folded = false }: { slug: string; folded?: boolean }) {
  const session = useSession();
  const feed = useDms();
  const { unread } = useUnread();
  const levels = useSyncExternalStore(levelsStore.subscribe, levelsStore.snapshot).levels;
  useEffect(() => {
    void levelsStore.load();
  }, []);
  const activeId = useMatch('/t/:team/dm/:id')?.params.id ?? null;
  return (
    <div className="dm-list" data-slot="direct-messages">
      {feed.items.filter((d) => !folded || (unread[d.channel.id] ?? d.unreadCount) > 0 || d.channel.id === activeId).map((d) => {
        const n = unread[d.channel.id] ?? d.unreadCount;
        const label = dmLabel(d, session.person.id);
        const look = unreadLook(n, levels, d.channel.id, 'dm');
        // a one-to-one conversation shows the other person's dot (participants are always people); a group or notes-to-self shows none
        const others = d.participants.filter((p) => p.personId !== session.person.id);
        const peer = others.length === 1 ? others[0] : undefined;
        return (
          <RowMenu key={d.channel.id} conv={{ id: d.channel.id, name: null, kind: 'dm', label }} slug={slug} testId="dm-row-menu">
            <NavLink to={dmPath(slug, d.channel.id)} className={({ isActive }) => `it ${isActive ? 'on' : ''} ${look.bold ? 'unread' : ''} ${look.muted ? 'muted' : ''}`} data-unread={n > 0 ? n : undefined}>
              <span className="h"><span className={`dot ${look.bold ? 'on' : ''}`} aria-hidden="true" /></span>
              <span className="it-label">{label}</span>
              {peer ? <PresenceDot personId={peer.personId} status /> : null}
              <LiveBadge channelId={d.channel.id} dm />
              {look.badge ? <Pill n={n} tone={look.badge} /> : null}
            </NavLink>
          </RowMenu>
        );
      })}
    </div>
  );
}

/**
 * The "+ New message" button with its picker, under the rows (sidebar) or above them (phone page). `asked` opens the picker once (the sidebar's New menu sends
 * `?new=person` to the Messages page); `onAsked` runs when it has, so the page can clear the request.
 */
export function NewMessageButton({ slug, asked = false, onAsked }: { slug: string; asked?: boolean; onAsked?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), box);
  useEffect(() => {
    if (!asked) return;
    setOpen(true);
    onAsked?.();
  }, [asked, onAsked]);
  return (
    <div className="dm-new" ref={box}>
      <button type="button" className="it dm-new-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="h" aria-hidden="true"><AddIcon size={14} /></span>
        <span className="it-label">New message</span>
      </button>
      {open ? <NewConversation slug={slug} onDone={() => setOpen(false)} /> : null}
    </div>
  );
}

/**
 * The rest of the team under the conversations: the people the person has no one-to-one conversation with yet, behind a "More" row. A click opens the conversation
 * with them (made on the spot, as the "New message" picker does), so every colleague is one click away without a long list of rows that are not conversations.
 */
function MoreContacts({ slug }: { slug: string }) {
  const session = useSession();
  const people = usePeople();
  const feed = useDms();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const talking = useMemo(() => {
    const ids = new Set<string>();
    for (const d of feed.items) {
      const others = d.participants.filter((p) => p.personId !== session.person.id);
      if (others.length === 1 && others[0]) ids.add(others[0].personId);
    }
    return ids;
  }, [feed.items, session.person.id]);
  const rest = useMemo(() => people.list.filter((p) => p.personId !== session.person.id && !talking.has(p.personId)), [people.list, session.person.id, talking]);
  if (rest.length === 0) return null;
  const start = (personId: string): void => {
    setError(null);
    openConversation([personId]).then(
      (dm) => navigate(dmPath(slug, dm.channel.id)),
      (e: unknown) => setError(e instanceof Error ? e.message : 'Could not open the conversation.'),
    );
  };
  return (
    <div className="dm-more" data-testid="dm-more">
      <button type="button" className="it sb-hidden-row" aria-expanded={open} data-testid="dm-more-toggle" onClick={() => setOpen((o) => !o)}>
        <span className="h"><CaretIcon open={open} /></span>
        <span className="it-label">More</span>
        <span className="hint">{rest.length}</span>
      </button>
      {open
        ? rest.map((p) => (
            <button key={p.personId} type="button" className="it dm-contact" data-testid="dm-contact" onClick={() => start(p.personId)}>
              <span className="h" aria-hidden="true" />
              <span className="it-label">{p.name}</span>
              <PresenceDot personId={p.personId} status />
            </button>
          ))
        : null}
      {error ? <p className="sb-problem" role="alert">{error}</p> : null}
    </div>
  );
}

/** The "Direct messages" section of the sidebar contract: the heading, one row per conversation (unread count), "More" for the rest of the team, "+ New". */
export function DirectMessages({ item, slug }: { item: NavContribution; slug: string }) {
  const session = useSession();
  const feed = useDms();
  const [folded, toggleFolded] = useFold(session.person.id, slug, 'dm');
  const href = navHref(item, slug);
  return (
    <>
      <SectionHead label={item.label} icon={DirectMessagesNavIcon} href={href} folded={folded} onToggle={toggleFolded} />
      <DmRows slug={slug} folded={folded} />
      {feed.status === 'ok' && feed.items.length === 0 ? <p className="side-note dm-empty">{item.emptyState ?? 'No conversations yet'}</p> : null}
      {folded ? null : <MoreContacts slug={slug} />}
      <NewMessageButton slug={slug} />
    </>
  );
}
