import { Fragment, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import type { NavContribution } from '@manythreads/shared';
import { isAdmin, useSession } from '../app/session';
import { BotsSection } from './BotsSection';
import { ChannelGroups } from './ChannelGroups';
import { ChatLiveBadge } from '../meetings/NavLiveBadge';
import { useShell } from './context';
import { DirectMessages } from './DirectMessages';
import { NAV_ICONS } from './icons';
import { ProjectsSection } from './ProjectsSection';
import { GUEST_SLUG } from './messageLink';
import { CORE_NAV, MORE_NAV, mainNav, moreNav, navCount, navHref, navTone, visibleNav } from './nav';
import { useDraftPlaces } from '../channels/draftPlaces';
import { FoldButton } from './FoldButton';
import { useFold } from './sectionFold';
import { sidebarPrefsStore, useSidebarPrefs } from './sidebarPrefsStore';
import { PinChatIcon, UnpinChatIcon } from './icons';
import { Pill } from './Pill';
import { ThreadsBadges, threadsLabel } from './ThreadsBadges';

/** A row of the contract: opens its page, shows its count, or its empty state while there is nothing to count. */
function NavItem({ item, slug }: { item: NavContribution; slug: string }) {
  const { counts } = useShell();
  const atHome = useLocation().pathname === '/';
  const href = navHref(item, slug);
  const count = navCount(item, counts);
  const tone = navTone(item, counts);
  const Icon = item.icon ? NAV_ICONS[item.icon] : null;
  // the Threads entry has up to three badges: mentions, unread and tasks in progress (P29-19)
  const threads = item.id === 'threads' ? { mentions: counts['threads.mentions'] ?? 0, unread: counts['threads.unread'] ?? 0, running: counts['threads.running'] ?? 0 } : null;
  const label = threads ? threadsLabel(threads) : undefined;
  const body = (
    <>
      <span className="ic">{Icon ? <Icon /> : null}</span>
      <span className="it-label">{item.label}</span>
      {item.id === 'chat' ? <><ChatLiveBadge />{count !== null ? <Pill n={count} tone={tone} /> : null}</> : threads ? <ThreadsBadges {...threads} /> : count !== null ? <Pill n={count} tone={tone} {...(tone === 'attention' ? { note: 'some have waited over a day' } : {})} /> : item.emptyState ? <span className="hint">{item.emptyState}</span> : null}
    </>
  );
  return href ? (
    <NavLink to={href} aria-label={label} title={label} className={({ isActive }) => `it ${isActive || (atHome && item.id === 'threads') ? 'on' : ''} ${threads ? (threads.mentions > 0 || threads.unread > 0 ? 'unread' : '') : count !== null && tone !== 'quiet' && tone !== 'attention' ? 'unread' : ''}`}>
      {body}
    </NavLink>
  ) : (
    <div className="it">{body}</div>
  );
}

/**
 * A "More" entry (Org chart, Jobs, Deliveries) with its pin: pinned, it sits in the main list and the button puts it back; not pinned, it is under "More" and the button pins it (P42-08).
 * The choice is the person's own, kept on the server with the rest of their view, so it follows them to another device.
 */
function PinnableItem({ item, slug, pinned }: { item: NavContribution; slug: string; pinned: boolean }) {
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = (): void => {
    setProblem(null);
    sidebarPrefsStore.update(slug, pinned ? { pinRemove: [item.id] } : { pinAdd: [item.id] }).catch((e: unknown) => setProblem(e instanceof Error ? e.message : 'Could not save your sidebar. Try again.'));
  };
  const Icon = pinned ? UnpinChatIcon : PinChatIcon;
  return (
    <div className="it-pinnable" data-testid="nav-pinnable" data-nav={item.id} data-pinned={pinned ? 'true' : 'false'}>
      <NavItem item={item} slug={slug} />
      <button type="button" className="it-pin" aria-label={pinned ? `Put ${item.label} back under More` : `Pin ${item.label} to the sidebar`} title={pinned ? 'Put back under More' : 'Pin to the sidebar'} aria-pressed={pinned} onClick={toggle} data-testid="nav-pin">
        <Icon />
      </button>
      {problem !== null ? <p className="it-pin-problem" role="alert">{problem}</p> : null}
    </div>
  );
}

/** The "More" row: the entries a person has not pinned, folded away until they open it. The page they are on keeps it open, so where they are is always in sight. */
function MoreRow({ items, slug, pinned }: { items: NavContribution[]; slug: string; pinned: readonly string[] }) {
  const session = useSession();
  const path = useLocation().pathname;
  const [folded, toggle] = useFold(session.person.id, slug, 'more', true);
  const here = items.some((i) => {
    const href = navHref(i, slug);
    return href !== null && (path === href || path.startsWith(`${href}/`));
  });
  const open = !folded || here;
  return (
    <div className="nav-more" data-testid="nav-more" data-open={open ? 'true' : 'false'}>
      <div className="sec-row nav-more-head">
        <button type="button" className="it nav-more-toggle" aria-expanded={open} onClick={() => { if (!here) toggle(); }} data-testid="nav-more-toggle">
          <span className="it-label">More</span>
        </button>
        {here ? null : <FoldButton folded={!open} label="More" onToggle={toggle} />}
      </div>
      {open ? items.map((item) => <PinnableItem key={item.id} item={item} slug={slug} pinned={pinned.includes(item.id)} />) : null}
    </div>
  );
}

/** A section heading (Direct messages, Bots); with a path it opens the section's page. */
function NavHeader({ item, slug }: { item: NavContribution; slug: string }) {
  const href = navHref(item, slug);
  const body = (
    <>
      <span>{item.label}</span>
      {item.emptyState ? <span className="hint">{item.emptyState}</span> : null}
    </>
  );
  return href ? <Link className="sec sec-link" to={href}>{body}</Link> : <div className="sec">{body}</div>;
}

/** The sidebar contract, drawn from the `surface.nav` contributions in order. */
export function Sidebar() {
  const session = useSession();
  const { team, teamSlug, teamsLoading, guest, counts } = useShell();
  const slug = team?.slug ?? (guest ? (teamSlug ?? GUEST_SLUG) : null);
  const items = visibleNav(CORE_NAV, { guest }, counts);
  const path = useLocation().pathname;
  const drafts = useDraftPlaces().length;
  // the person's own pins (on the server, so they follow them to another device); a guest has none
  const prefs = useSidebarPrefs(guest ? null : slug, !guest);
  const pinned = guest ? [] : prefs.prefs.pinnedNav;
  const main = mainNav(items, pinned, { drafts, path });
  const more = moreNav(items, pinned);

  if (!slug) {
    if (teamsLoading) return null;
    return (
      <div className="side-note">
        <p>{guest ? 'Nothing has been shared with you yet.' : 'You are not on a team yet.'}</p>
        {!guest && isAdmin(session) ? <Link to="/teams">Create a team</Link> : null}
      </div>
    );
  }
  return (
    <>
      {main.map((item) =>
        item.id === 'boards' ? (
          <Fragment key={item.id}>
            <NavItem item={item} slug={slug} />
            {more.length > 0 ? <MoreRow items={more} slug={slug} pinned={pinned} /> : null}
          </Fragment>
        ) : MORE_NAV.includes(item.id) ? (
          <PinnableItem key={item.id} item={item} slug={slug} pinned />
        ) : item.kind === 'group-list' ? (
          <ChannelGroups key={item.id} slug={slug} guest={guest} />
        ) : item.id === 'direct-messages' ? (
          <DirectMessages key={item.id} item={item} slug={slug} />
        ) : item.id === 'projects' ? (
          <ProjectsSection key={item.id} item={item} slug={slug} />
        ) : item.id === 'bots' ? (
          <BotsSection key={item.id} item={item} slug={slug} />
        ) : item.kind === 'header' ? (
          <NavHeader key={item.id} item={item} slug={slug} />
        ) : (
          <NavItem key={item.id} item={item} slug={slug} />
        ),
      )}
    </>
  );
}
