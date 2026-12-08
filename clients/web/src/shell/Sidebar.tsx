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
import { CORE_NAV, mainNav, navCount, navHref, navTone, visibleNav } from './nav';
import { useDraftPlaces } from '../channels/draftPlaces';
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

/** A section heading (Direct messages, Bots); with a path it opens the section's page. */
function NavHeader({ item, slug }: { item: NavContribution; slug: string }) {
  const href = navHref(item, slug);
  const body = (
    <>
      <span>{item.label}</span>
      {item.emptyState ? <span className="hint">{item.emptyState}</span> : null}
    </>
  );
  return href ? <Link className="it sec sec-link" to={href}>{body}</Link> : <div className="it sec">{body}</div>;
}

/** The entries that have a dividing line above them. */
const SEPARATED: ReadonlySet<string> = new Set(['channels', 'direct-messages', 'files']);

/** The sidebar contract, drawn from the `surface.nav` contributions in order. */
export function Sidebar() {
  const session = useSession();
  const { team, teamSlug, teamsLoading, guest, counts } = useShell();
  const slug = team?.slug ?? (guest ? (teamSlug ?? GUEST_SLUG) : null);
  const items = visibleNav(CORE_NAV, { guest }, counts);
  const path = useLocation().pathname;
  const drafts = useDraftPlaces().length;
  const main = mainNav(items, { drafts, path });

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
      {main.map((item, at) => {
        const row =
          item.kind === 'group-list' ? (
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
          );
        // a line above Channels (below Approvals), above Direct messages and above Files (owner, 2026-12-08); never at the very top, as for a guest whose list starts at Channels
        return at > 0 && SEPARATED.has(item.id) ? [<hr key={`${item.id}-sep`} className="sb-sep side-sep" />, row] : row;
      })}
    </>
  );
}
