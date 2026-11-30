import { AttentionBar } from './AttentionBar';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AutoplayMini } from '../channels/voice/AutoplayMini';
import { Link, Outlet, useLocation, useMatch } from 'react-router';
import { dmLabel, useDms } from '../dms/store';
import { HeaderIcons } from './HeaderIcons';
import { InboxNotices } from '../screens/memory/InboxNotices';
import { MeetingHost } from '../meetings/MeetingHost';
import { PushBridge } from '../notifications/OpenLink';
import { DndLive } from '../presence/DndIndicators';
import { useHeartbeat, useWatchMyPresence } from '../presence/hooks';
import { SearchBox } from '../search/SearchBox';
import { fetchTeams } from '../api/endpoints';
import { useQuery } from '../app/useQuery';
import { useSession } from '../app/session';
import { PeopleContext, useLoadPeople } from '../channels/hooks';
import { RightPanel, usePanel } from '../kernel/panel';
import { PanelHostContext } from '../kernel/panel/host';
import { useRealtime } from '../realtime';
import { AccountMenu } from './AccountMenu';
import { BottomBar } from './BottomBar';
import { headerBackFor } from './headerBack';
import { ShellContext, type ShellValue } from './context';
import { useNavCounts } from './counts';
import { BackIcon, MenuIcon } from './icons';
import { headerRoom, useElementWidth } from './headerRoom';
import { GUEST_SLUG } from './messageLink';
import { viewTitle } from './nav';
import { SetupCard } from './SetupCard';
import { NewMenu } from './NewMenu';
import { Sidebar } from './Sidebar';
import { CrumbTailContext, HeaderActionsContext, HeaderTitleContext, HeaderTitleSlotContext, HeaderTopicContext, PageHeaderRegistry } from './topic';
import { TeamSwitch } from './TeamSwitch';
import { useDismiss } from './useDismiss';
import { useNarrow } from './useNarrow';
import { useEdgeSwipe } from './useEdgeSwipe';
import { useTabState } from './useTabState';
import { recalledTeam, rememberTeam } from './views';
import { PaneResizer } from '../kernel/panes/PaneResizer';
import { PANES } from '../kernel/panes/paneWidth';

/**
 * The app shell (PLAN P3-12): workspace and team switch, search, the sidebar contract, the account menu; the centre column
 * with its header; and the right panel. On a phone the sidebar is a drawer behind a hamburger and the panel a full-height sheet.
 */
export function Shell() {
  const session = useSession();
  const guest = session.role === 'guest';
  const loc = useLocation();
  const urlSlug = useMatch('/t/:team/*')?.params.team ?? null;
  // a guest has no team to name: any slug shows the channels they were granted, so the shell uses a fixed one at `/`
  const slug = urlSlug ?? (guest ? GUEST_SLUG : null);
  const dmId = useMatch('/t/:team/dm/:id')?.params.id ?? null;
  const onThreads = useMatch('/t/:team/threads') !== null || loc.pathname === '/';
  const q = useQuery('shell-teams', () => fetchTeams());
  const narrow = useNarrow();
  const [topic, setTopic] = useState<string | null>(null);
  const [titleNode, setTitleNode] = useState<ReactNode>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  // where a page's PageHeader draws its h1: in the band, so the page's header is one row like a channel's (P34-06)
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  // how much room the header has: with a right panel open on a small screen it is tight (styles/channels.css)
  const [headerEl, setHeaderEl] = useState<HTMLElement | null>(null);
  const room = headerRoom(useElementWidth(headerEl), narrow);
  const [crumbTail, setCrumbTail] = useState<string | null>(null);
  // how many PageHeaders are on screen: while one is, its h1 is the band's title and the shell draws none of its own
  const [headers, setHeaders] = useState(0);
  const registerHeader = useCallback((delta: 1 | -1) => setHeaders((n) => Math.max(0, n + delta)), []);

  useRealtime();
  useWatchMyPresence(session.person.id);
  useHeartbeat(session.person.id);
  const teamsData = q.status === 'ok' ? q.data.teams : undefined;
  const teams = useMemo(() => teamsData ?? [], [teamsData]);
  const teamsLoading = q.status === 'loading';
  // `/` has no team in the URL: it shows the team the person was last in, else their first, without changing the URL.
  const team = useMemo(
    () => teams.find((t) => t.slug === (slug ?? recalledTeam())) ?? (slug === null ? (teams[0] ?? null) : null),
    [teams, slug],
  );
  // the pills of the sidebar contract: unread threads, and what waits in the team's Approvals inbox (a guest has neither)
  const counts = useNavCounts(guest ? null : (team?.slug ?? null));
  const value = useMemo<ShellValue>(() => ({ teams, teamsLoading, team, teamSlug: slug, guest, counts }), [teams, teamsLoading, team, slug, guest, counts]);

  useEffect(() => {
    if (team) rememberTeam(team.slug);
  }, [team]);
  const people = useLoadPeople(guest ? null : (team?.slug ?? null));
  const dms = useDms(!guest);
  const dm = dmId ? dms.items.find((d) => d.channel.id === dmId) : undefined;

  // The drawer is open for one location only: moving anywhere closes it, with no effect needed.
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  const drawerOpen = narrow && openedAt === loc.pathname + loc.search;
  const rail = useRef<HTMLElement>(null);
  useDismiss(drawerOpen, () => setOpenedAt(null), rail);
  // a swipe in from the left edge opens the drawer (not while a thread covers the screen, and never on a wide screen)
  const panel = usePanel();
  const edgeSwipe = narrow && !drawerOpen && !panel.open;
  useEdgeSwipe(edgeSwipe, () => setOpenedAt(loc.pathname + loc.search));

  // On a wide screen the Threads inbox draws its own two header bands (list: title and tabs; thread: its name and actions, as in the prototype), so the
  // shell's band is left out there; the bell then sits in the thread's band.
  const inboxOwnsHeader = onThreads && !narrow && !guest && team !== null;
  const title = dmId ? (dm ? dmLabel(dm, session.person.id) : 'Direct message') : slug === null && team ? 'Threads' : viewTitle(loc.pathname);
  const onChat = dmId !== null || /^\/t\/[^/]+\/c\//.test(loc.pathname);
  // a top-level screen has no trail (owner, 2026-11-19); a screen inside a section's list keeps one link back to it
  const back = headerBackFor(loc.pathname);
  // the tab says where the person is and how much waits (a guest has no team); a page title set by a PageHeader h1 wins over the generic one
  const place = dmId ? title : crumbTail ?? title;
  useTabState({ place, team: team?.name ?? null, enabled: !teamsLoading });
  const pageOwnsTitle = !onChat && headers > 0;
  const searchLabel = guest ? 'Search' : team ? `Search ${team.name}` : 'Search';
  const railSearch = useRef<HTMLDivElement>(null);
  const openSearch = (): void => {
    setOpenedAt(loc.pathname + loc.search);
    // the box sits in the drawer: focus it once the drawer has opened
    window.setTimeout(() => railSearch.current?.querySelector('input')?.focus(), 60);
  };
  return (
    <ShellContext.Provider value={value}>
      <PanelHostContext.Provider value={true}>
      <PeopleContext.Provider value={people}>
      <HeaderTopicContext.Provider value={setTopic}>
      <HeaderTitleContext.Provider value={setTitleNode}>
      <HeaderActionsContext.Provider value={actionsSlot}>
      <CrumbTailContext.Provider value={setCrumbTail}>
      <PageHeaderRegistry.Provider value={registerHeader}>
      <HeaderTitleSlotContext.Provider value={inboxOwnsHeader ? null : titleSlot}>
      <div className="frame" data-testid="app-frame" data-drawer={drawerOpen ? 'open' : 'closed'}>
        {/* an incoming voice message that plays by itself: the small player in the top right corner (owner 2026-11-23) */}
        <AutoplayMini />
        <a className="skip-link" href="#content" onClick={(e) => { e.preventDefault(); document.getElementById('content')?.focus(); }}>{onChat ? 'Skip to messages' : 'Skip to content'}</a>
        <aside className="rail" id="shell-rail" ref={rail} aria-label="Workspace" inert={narrow && !drawerOpen}>
          {narrow ? null : <PaneResizer spec={PANES.sidebar} edge="end" />}
          <div className="region team-switch" data-landmark="team-switch">
            <TeamSwitch />
          </div>
          <div className="region search" data-landmark="search" ref={railSearch} title={searchLabel}>
            <SearchBox placeholder={searchLabel} label="Search" />
          </div>
          <NewMenu />
          <nav className="region sidebar" data-landmark="sidebar" aria-label="Sidebar">
            <Sidebar />
          </nav>
          <SetupCard />
          <AccountMenu />
        </aside>
        {edgeSwipe ? <div className="edge-zone" aria-hidden="true" data-testid="edge-zone" /> : null}
        {drawerOpen ? <button type="button" className="scrim" aria-label="Close menu" onClick={() => setOpenedAt(null)} /> : null}
        <DndLive />
        <main className="center">
          <AttentionBar />
          {inboxOwnsHeader ? null : (
          <header className="region header chead" data-landmark="header" data-room={room} ref={setHeaderEl}>
            <button type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-controls="shell-rail" aria-expanded={drawerOpen} onClick={() => setOpenedAt(loc.pathname + loc.search)}>
              <MenuIcon />
            </button>
            {back && !onChat ? (
              <Link className="chead-back" to={back.to} aria-label={`Back to ${back.label}`} title={`Back to ${back.label}`} data-testid="header-back">
                <BackIcon />
                <span className="chead-back-label" aria-hidden="true">{back.label}</span>
              </Link>
            ) : null}
            {/* a PageHeader draws its h1 in here; the shell's own title is drawn only while no page header is mounted */}
            <div className="chead-place" ref={setTitleSlot} />
            {pageOwnsTitle ? null : (
              <>
                <h1 className="chead-title">
                  <span className="sr-only">{`${session.workspace.name}: `}</span>
                  {titleNode ?? title}
                </h1>
                {topic ? <span className="topic" data-testid="channel-topic" title={topic}>{topic}</span> : null}
              </>
            )}
            <div className="right chead-tools">
              <div className="chead-actions" ref={setActionsSlot} />
              <HeaderIcons />
            </div>
          </header>
          )}
          <section className="region content" id="content" tabIndex={-1} data-landmark="content" aria-busy={teamsLoading || undefined}>
            <PushBridge />
            <InboxNotices />
            <Outlet />
          </section>
          <MeetingHost />
        </main>
        <RightPanel />
        {narrow && !guest && team ? <BottomBar slug={team.slug} onSearch={openSearch} /> : null}
      </div>
      </HeaderTitleSlotContext.Provider>
      </PageHeaderRegistry.Provider>
      </CrumbTailContext.Provider>
      </HeaderActionsContext.Provider>
      </HeaderTitleContext.Provider>
      </HeaderTopicContext.Provider>
      </PeopleContext.Provider>
      </PanelHostContext.Provider>
    </ShellContext.Provider>
  );
}
