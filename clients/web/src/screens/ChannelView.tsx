import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router';
import { fetchChannel } from '../api/endpoints';
import { prepareChannelView } from '../api/views';
import { contentDrawn } from '../app/firstContent';
import { useQuery } from '../app/useQuery';
import { ChannelLinksBar } from '../channels/ChannelLinksBar';
import { Composer, type SendOptions } from '../channels/Composer';
import { estimateItem, buildListItems, dayAt, messageKey, messageShown, UNREAD_KEY, type ListItem } from '../channels/listItems';
import { PendingRow, MessageRow, EDIT_EVENT, type RowActions } from '../channels/MessageRow';
import { lastEditableOwn } from '../channels/messageActions';
import { usePeople, useTimeline, useTyping } from '../channels/hooks';
import { useTaskAnnouncement, useTrackChannelTasks } from '../taskview/useTaskView';
import { channelKey, channelStore } from '../channels/store';
import { firstUnreadIndex } from '../channels/timeline';
import { isApiError } from '../api/client';
import { VirtualList, type VirtualListApi } from '../channels/VirtualList';
import { SkeletonMessages } from '../components/Skeleton';
import { usePanel } from '../kernel/panel';
import { useShell } from '../shell/context';
import { DmLead, DmTrail } from '../dms/DmHeadTitle';
import { MoreMenu } from '../channels/ThreadTools';
import { AutoplaySwitch } from '../channels/voice/AutoplaySwitch';
import { AutoplayZone } from '../channels/voice/autoplay';
import { ChannelSearch } from '../search/ChannelSearch';
import { ChannelDetails } from '../shell/ChannelDetails';
import { MembersButton } from '../shell/MembersButton';
import { findChannel, useChannelFeed } from '../shell/channelFeed';
import { ArrowDownIcon, ArrowUpIcon, BoardsIcon, SummariseIcon } from '../shell/icons';
import { SUMMARY_PANEL, rememberReadStart, rememberUnread } from '../channels/summaryModel';
import { isMockMode } from '../api/setup';
import { useHeaderActionsSlot, useHeaderTitle, useHeaderTopic } from '../shell/topic';
import { VoiceButton } from '../meetings/VoiceButton';
import { ScheduledChip } from '../meetings/schedule/ScheduledChip';
import { ScheduleButton } from '../meetings/schedule/ScheduleButton';
import { fetchChannelBoards } from './boards/api';
import { boardPath, botBoardOf } from './boards/board';
import { fetchProjects } from './projects/api';
import { headerTopic, projectOfChannel } from './projects/commands';
import { useRealtimeStatus } from '../realtime';
import { ScheduledStrip } from '../channels/ScheduledStrip';
import { useChannelChanged } from '../channels/useSlash';
import { AnsweredBefore } from '../channels/AnsweredBefore';

export function NoChannelAccess() {
  return (
    <div className="view-empty" role="alert" data-testid="no-access">
      <p className="view-empty-title">You cannot see this channel.</p>
      <p className="view-empty-body">It may be private, or it may not exist. Ask a team lead if you should be in it.</p>
    </div>
  );
}

/** `/t/:team/c/:channel`: the channel by the name in the URL, if the directory lists it for this person. */
export function ChannelView() {
  const { channel = '' } = useParams();
  const { team, teamSlug } = useShell();
  const slug = team?.slug ?? teamSlug;
  const feed = useChannelFeed(slug);
  const entry = findChannel(feed.groups, channel);
  if (feed.status === 'loading') return <div className="view-empty" aria-busy="true" />;
  if (!entry || !slug) return <NoChannelAccess />;
  return <ChannelBody key={entry.id} channelId={entry.id} name={entry.name.replace(/^#/, '')} teamSlug={slug} />;
}

const NO_NAMES: string[] = [];
/** How long a channel's rows wait for the roster and the read position before they are drawn without the "New" line decision. */
const OPENING_DECISION_WAIT_MS = 2_500;
function useNames(slug: string): string[] {
  const feed = useChannelFeed(slug);
  return useMemo(() => (feed.groups.length === 0 ? NO_NAMES : feed.groups.flatMap((g) => g.channels.map((c) => c.name.replace(/^#/, '')))), [feed.groups]);
}

/** A conversation shown as a channel does: `dm` replaces the `#name` copy with who is in it. */
export type DmCopy = { label: string; /** The other person of a one-to-one, whose face, status and time the header shows. */ personId?: string | undefined };

export function ChannelBody({ channelId, name, teamSlug, dm }: { channelId: string; name: string; teamSlug: string; dm?: DmCopy }) {
  const { guest } = useShell();
  const people = usePeople();
  const panel = usePanel();
  const [params] = useSearchParams();
  // Before any part below asks for its own data: the channel's side reads come in one request, sent once the messages are here (P51)
  const startView = useMemo(() => prepareChannelView(channelId), [channelId]);
  const info = useQuery(`channel:${channelId}`, () => fetchChannel(channelId));
  useChannelChanged(channelId, info.reload); // a /topic typed in the composer
  // A channel tied to a project says so beside its title. A person who cannot read the team's projects (a guest) simply sees no chip.
  const projects = useQuery(`projects:${teamSlug}`, () => fetchProjects(teamSlug));
  const project = !dm && projects.status === 'ok' ? projectOfChannel(projects.data.items, channelId) : undefined;
  // The channel's Bot Board (the board its bots keep their cards on), when it has one: a link in the header's icon row (and in the details menu on a phone). A person without access to
  // the channel's boards, or a conversation that is not a channel, simply gets none.
  const boards = useQuery(`channel-boards:${channelId}`, () => (dm ? Promise.resolve({ items: [] }) : fetchChannelBoards(channelId)));
  const botBoard = boards.status === 'ok' ? botBoardOf(boards.data.items) : undefined;
  const botBoardTo = botBoard ? boardPath(teamSlug, botBoard.id) : null;
  const botBoardName = botBoard?.name ?? '';
  const botBoardLink = useMemo(() => (botBoardTo ? { to: botBoardTo, name: botBoardName } : undefined), [botBoardTo, botBoardName]);
  const detailsManage = info.status === 'ok' && info.data.canManage;
  const detailsHelp = info.status === 'ok' && info.data.channel.help;
  const detailsLabel = dm ? dm.label : `#${name}`;
  const detailsNode = useMemo(
    () => <ChannelDetails key={channelId} channelId={channelId} name={name} teamSlug={teamSlug} dm={dm !== undefined} canManage={detailsManage} label={detailsLabel} lead={dm?.personId ? <DmLead personId={dm.personId} name={dm.label} /> : undefined} trail={dm?.personId ? <DmTrail personId={dm.personId} /> : undefined} botBoard={botBoardLink} help={detailsHelp} />,
    [channelId, name, teamSlug, dm, detailsManage, detailsLabel, botBoardLink, detailsHelp],
  );
  useHeaderTitle(detailsNode);
  useHeaderTopic(!dm && info.status === 'ok' ? headerTopic(project, info.data.channel.purpose) : null);
  const headerSlot = useHeaderActionsSlot();
  const tl = useTimeline(channelKey(channelId));
  // the to-do cards, the run cards and the questions under thread roots (P29): one lease and three reads for the whole channel, kept live by the pushes
  useTrackChannelTasks(channelId);
  const topEntry = panel.top();
  const taskSaid = useTaskAnnouncement(channelId, topEntry?.type === 'thread' ? topEntry.id : null);
  // The orchestrator makes the board while the channel may already be open: until there is one, look again whenever the channel moves.
  const reloadBoards = boards.reload;
  const waitingForBoard = boards.status === 'ok' && botBoard === undefined && !dm;
  useEffect(() => {
    if (waitingForBoard) reloadBoards();
  }, [tl.items, waitingForBoard, reloadBoards]);
  const channelNames = useNames(teamSlug);
  const status = useRealtimeStatus();
  const typing = useTyping(channelKey(channelId));
  const api = useRef<VirtualListApi>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  const [readAtOpen, setReadAtOpen] = useState<{ known: boolean; lastReadId: string | null }>({ known: false, lastReadId: null });
  const [highlight, setHighlight] = useState<string | null>(null);
  const [hadUnread, setHadUnread] = useState<boolean | null>(null);
  const [seenUpTo, setSeenUpTo] = useState<string | null>(null);
  // the day pill that floats at the top of the list while its day is in view (the rows above the window are not drawn, so a divider cannot stick by itself)
  const [floatDay, setFloatDay] = useState<string | null>(null);
  // whether the rows are more than the view holds: a short conversation (three messages in a DM) has nothing to scroll, so no day floats over it (P21-23)
  const [scrolls, setScrolls] = useState(false);
  const itemsRef = useRef<ListItem[]>([]);
  const scrolledToUnread = useRef(false);
  // "Jump to first unread" was used (or the reader came to the line on their own): the button goes until another channel opens.
  const [unreadSeen, setUnreadSeen] = useState(false);
  const targetMessage = params.get('message');

  useEffect(() => {
    let live = true;
    // the messages and the reader's place come first, on their own; everything else follows
    const messages = channelStore.loadChannel(channelId);
    const place = channelStore.loadReadState('channel', channelId).then((r) => live && setReadAtOpen({ known: true, lastReadId: r?.lastReadId ?? null }));
    void Promise.allSettled([messages, place]).then(() => {
      startView();
      setTimeout(contentDrawn, 0);
    });
    return () => {
      live = false;
      // leaving the channel: a "Mark unread from here" stops holding the channel unread
      channelStore.releaseUnreadHold('channel', channelId);
    };
  }, [channelId, startView]);
  useEffect(() => {
    const on = (): void => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  const self = people.me?.actorId ?? null;
  const peopleSettled = people.settled || guest;
  const newest = tl.items.at(-1)?.id ?? null;
  // The "New" line sits after what was read when the channel opened. Opened with nothing unread, it only marks what arrived while
  // the reader was away from the bottom: watching the bottom, nothing is new.
  const readyToDivide = readAtOpen.known && tl.status === 'ready' && hadUnread !== null;
  const lastRead = hadUnread ? readAtOpen.lastReadId : atBottom ? newest : seenUpTo;
  const items = useMemo(
    () => buildListItems(tl.items, tl.pending, { lastReadId: lastRead, selfActor: self, allLoaded: tl.cursor === null, readKnown: readyToDivide, pageStarts: tl.pageStarts ?? [] }),
    [tl.items, tl.pending, tl.cursor, lastRead, self, readyToDivide, tl.pageStarts],
  );
  // what came in below the place the reader left the bottom at, not their own (P21-05)
  const newCount = useMemo(() => (seenUpTo === null ? 0 : tl.items.reduce((n, m) => (m.id > seenUpTo && m.deletedAt === null && m.authorId !== self ? n + 1 : n), 0)), [tl.items, seenUpTo, self]);
  itemsRef.current = items;
  const onTopRow = useCallback((index: number, untilNext: number) => {
    const list = itemsRef.current;
    // a real divider at the top, or arriving within 36 px, is the pill the reader sees: the floating one steps aside
    const real = list[index]?.kind === 'day' || (list[index + 1]?.kind === 'day' && untilNext < 36);
    setFloatDay(real ? null : dayAt(list, index));
  }, []);
  const unreadShown = items.some((i) => i.kind === 'unread');
  // the first unread message is always drawn whole, however long (P21-03)
  const afterUnreadKey = useMemo(() => {
    const at = items.findIndex((i) => i.kind === 'unread');
    return at >= 0 ? (items[at + 1]?.key ?? null) : null;
  }, [items]);
  // The rows are not drawn until the opening decision is made (the roster has answered and the read position is known): the "New" line goes in front of the
  // first unread message, so drawing the rows first and the line a moment later pushed them down under the reader's pointer or finger (a message's action
  // bar vanished while it was being pressed). Not for ever: a roster that never answers must not keep the channel blank, so after a moment the rows show
  // without the decision, as before.
  const [decisionLate, setDecisionLate] = useState(false);
  useEffect(() => {
    if (hadUnread !== null) return;
    const t = setTimeout(() => setDecisionLate(true), OPENING_DECISION_WAIT_MS);
    return () => clearTimeout(t);
  }, [hadUnread]);
  const deciding = tl.status === 'ready' && hadUnread === null && !decisionLate;
  useEffect(() => {
    // not before the roster has answered: with `self` still unknown, every message of the reader's own counts as unread, and the list opens at the top
    if (hadUnread === null && tl.status === 'ready' && readAtOpen.known && peopleSettled) {
      const unread = firstUnreadIndex(tl.items, readAtOpen.lastReadId, self, tl.cursor === null) >= 0;
      setHadUnread(unread);
      // nothing unread on open: what is loaded now is already seen, so only later arrivals count toward "Jump to latest"
      setSeenUpTo(unread ? readAtOpen.lastReadId : (tl.items.at(-1)?.id ?? readAtOpen.lastReadId));
    }
  }, [hadUnread, tl.status, tl.items, tl.cursor, readAtOpen, self, peopleSettled]);
  useEffect(() => {
    if (atBottom && newest) setSeenUpTo(newest);
  }, [atBottom, newest]);
  // "What did I miss" (P18-05): the Summary panel starts where the reader was when the channel opened, not where the screen has since marked it read
  useEffect(() => {
    if (hadUnread === null || !readAtOpen.known) return;
    rememberReadStart({ channelId, threadRootId: null }, readAtOpen.lastReadId);
    rememberUnread({ channelId, threadRootId: null }, hadUnread);
  }, [channelId, hadUnread, readAtOpen]);
  const [caughtUp, setCaughtUp] = useState(false);
  useEffect(() => setCaughtUp(false), [channelId]);

  // Open on the first unread message when there are more of them than a screen holds; otherwise on the newest.
  useEffect(() => {
    if (scrolledToUnread.current || !unreadShown || targetMessage) return;
    const idx = items.findIndex((i) => i.kind === 'unread');
    if (items.length - idx > 14) {
      scrolledToUnread.current = true;
      api.current?.scrollToKey(UNREAD_KEY);
    } else {
      scrolledToUnread.current = true;
    }
  }, [items, unreadShown, targetMessage]);

  // Mark read when the bottom is in view (and the tab is): one request per new newest message.
  useEffect(() => {
    if (!newest || !atBottom || !visible || tl.status !== 'ready') return;
    const t = setTimeout(() => void channelStore.markRead('channel', channelId, newest), 250);
    return () => clearTimeout(t);
  }, [newest, atBottom, visible, tl.status, channelId]);

  // `?message=<id>` (a link to one message): bring it into view, loading older pages until it is held.
  useEffect(() => {
    if (!targetMessage || tl.status !== 'ready') return;
    const key = messageKey(targetMessage);
    if (items.some((i) => i.key === key)) {
      const frame = requestAnimationFrame(() => api.current?.scrollToKey(key));
      setHighlight(targetMessage);
      const t = setTimeout(() => setHighlight(null), 2_500);
      return () => {
        cancelAnimationFrame(frame);
        clearTimeout(t);
      };
    }
    if (tl.cursor) void channelStore.loadOlder(channelKey(channelId), channelId, null);
  }, [targetMessage, tl.status, tl.items, tl.cursor, items, channelId]);

  const actions = useMemo<RowActions>(
    () => ({
      openThread: (id) => panel.push({ type: 'thread', id }),
      react: (id, emoji) => void channelStore.toggleReaction(channelId, null, id, emoji),
      edit: (id, body, confirm) => channelStore.edit(channelId, null, id, body, confirm),
      remove: (id) => channelStore.remove(channelId, null, id),
      pin: (id, on) => channelStore.setPin(channelId, id, on),
      markUnread: async (id) => {
        const entry = await channelStore.markUnread(channelId, id, null);
        // the "New" line moves to where the reader asked, and the view does not jump to it
        scrolledToUnread.current = true;
        setReadAtOpen({ known: true, lastReadId: entry.lastReadId });
        setHadUnread(true);
      },
    }),
    [channelId, panel],
  );
  const onNearTop = useCallback(() => void channelStore.loadOlder(channelKey(channelId), channelId, null), [channelId]);
  const getKey = useCallback((i: ListItem) => i.key, []);
  const isMessage = useCallback((i: ListItem) => i.kind === 'message', []);
  const canPost = info.status === 'ok' && info.data.canPost && info.data.channel.archivedAt === null;
  // a poll is voted on by anyone who can read the channel (a guest with a read grant included), unless it is archived
  const canVote = info.status === 'ok' && info.data.channel.archivedAt === null;
  const canManage = info.status === 'ok' && info.data.canManage;
  const pendingName = people.me?.name ?? 'You';

  const render = useCallback(
    (item: ListItem) => {
      switch (item.kind) {
        case 'day':
          return <div className="daysep" data-vt-mask><span>{item.label}</span></div>;
        case 'unread':
          return <div className="daysep unread-sep" data-testid="unread-divider" role="separator" aria-label="New messages"><span>New messages</span></div>;
        case 'message':
          return (
            <MessageRow
              message={item.message}
              teamSlug={teamSlug}
              people={people}
              selfActor={self}
              canPost={canPost}
              canVote={canVote}
              canManage={canManage}
              highlight={highlight === item.message.id}
              continued={item.continued}
              linksAbove={item.linksAbove ?? ''}
              expand={item.key === afterUnreadKey}
              actions={actions}
            />
          );
        case 'pending':
          return (
            <PendingRow
              pending={item.pending}
              name={pendingName}
              continued={item.continued}
              onRetry={(confirm, withoutRepeats) => void channelStore.retry(channelId, null, item.pending.localId, confirm === true, withoutRepeats === true)}
              onDiscard={() => channelStore.discard(channelId, null, item.pending.localId)}
            />
          );
      }
    },
    [teamSlug, people, self, canPost, canVote, canManage, highlight, actions, channelId, pendingName, afterUnreadKey],
  );

  const send = useCallback(
    (body: string, { attachments, confirmBroadcast, priority }: SendOptions) => {
      void channelStore.send(channelId, null, body, attachments, false, confirmBroadcast === true, priority);
      api.current?.scrollToBottom();
    },
    [channelId],
  );

  // the voice icon takes the reader to the message that started the room (its card has Join): into view, and marked for a moment
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (flashTimer.current && clearTimeout(flashTimer.current)), []);
  // a message that was deleted has no card to join from: the icon then joins the room itself
  const messageLoaded = useCallback((id: string) => messageShown(items, id), [items]);
  const showMessage = useCallback((id: string) => {
    api.current?.scrollToKey(messageKey(id));
    setHighlight(id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setHighlight(null), 2_500);
  }, []);

  if (info.status === 'error' && isApiError(info.error) && (info.error.status === 403 || info.error.status === 404)) return <NoChannelAccess />;
  if (tl.status === 'error' && tl.error && (tl.error.status === 403 || tl.error.status === 404)) return <NoChannelAccess />;

  const channel = info.status === 'ok' ? info.data.channel : null;
  // the header keeps one height while older pages load (the reader's place must not move), and grows only for the start of the channel
  const header = (
    <div className={`start ${tl.cursor === null ? 'top' : ''}`} data-testid="channel-start">
      {tl.cursor === null && tl.status === 'ready' ? (
        <>
          <p className="start-title">{dm ? `This is the start of your conversation with ${dm.label}.` : `This is the very beginning of #${name}.`}</p>
          {channel?.purpose ? <p className="start-body">{channel.purpose}</p> : null}
          {channel && !dm ? <p className="start-body start-created" data-testid="channel-created" data-vt-mask>{`Created on ${new Date(channel.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`}</p> : null}
        </>
      ) : (
        <p className="start-body" aria-live="polite">{tl.loadingOlder ? 'Loading earlier messages…' : ' '}</p>
      )}
    </div>
  );

  return (
    // a direct-message conversation is where incoming voice messages may play by themselves (when the reader turned autoplay on); a channel is not
    <AutoplayZone.Provider value={dm !== undefined}>
    <div className="chview" data-testid="channel-view" data-channel-id={channelId} aria-busy={tl.status === 'loading' || deciding || undefined}>
      {headerSlot && dm ? createPortal(<MoreMenu><AutoplaySwitch /></MoreMenu>, headerSlot) : null}
      {/* the header's tools, in the order the stylesheet gives them: search, planned-room chip, Bot Board, Schedule a room, voice, members, links (P33-01) */}
      {headerSlot ? createPortal(<ChannelSearch channelId={channelId} placeholder={dm ? 'Search this conversation' : `Search #${name}`} />, headerSlot) : null}
      {headerSlot && !dm ? createPortal(<ScheduledChip channelId={channelId} />, headerSlot) : null}
      {botBoard && headerSlot
        ? createPortal(
            <Link className="icon-btn chv-tool chv-botboard" to={boardPath(teamSlug, botBoard.id)} aria-label={botBoard.name} title={botBoard.name} data-testid="bot-board-link">
              <BoardsIcon />
            </Link>,
            headerSlot,
          )
        : null}
      {headerSlot && !dm ? createPortal(<ScheduleButton channelId={channelId} channelLabel={`#${name}`} />, headerSlot) : null}
      {headerSlot ? createPortal(<VoiceButton channelId={channelId} dm={dm !== undefined} messageLoaded={messageLoaded} showMessage={showMessage} />, headerSlot) : null}
      {headerSlot && !dm && !guest ? createPortal(<MembersButton key={channelId} channelId={channelId} />, headerSlot) : null}
      {/* the channel's one live region for the cards under its roots: only "N questions are waiting", never the steps */}
      <p className="sr-only" role="status" data-testid="task-view-said">{taskSaid}</p>
      {status === 'waiting' ? <div className="net-banner" role="status">Reconnecting… new messages will appear when you are back online.</div> : null}
      <ChannelLinksBar channelId={channelId} teamSlug={teamSlug} dm={dm !== undefined} canEdit={canPost} slot={headerSlot} />
      <div className="chview-list">
        {tl.status === 'loading' || deciding ? (
          <SkeletonMessages count={5} label={dm ? `Loading messages with ${dm.label}` : `Loading messages in #${name}`} />
        ) : tl.status === 'error' ? (
          <div className="view-empty" role="alert">
            <p className="view-empty-title">Could not load this channel.</p>
            <p className="view-empty-body">{tl.error?.message}</p>
            <button type="button" className="btn" onClick={() => void channelStore.loadChannel(channelId)}>Try again</button>
          </div>
        ) : (
          <VirtualList
            label={dm ? `Messages with ${dm.label}` : `Messages in #${name}`}
            items={items}
            getKey={getKey}
            estimate={estimateItem}
            render={render}
            anchorable={isMessage}
            onNearTop={onNearTop}
            onBottomChange={setAtBottom}
            onTopRow={onTopRow}
            onOverflow={setScrolls}
            header={header}
            footer={typing ? <p className="typing" aria-live="polite">{typing}</p> : null}
            apiRef={api}
          />
        )}
        {floatDay && scrolls ? <div className="day-float daysep" aria-hidden="true"><span data-vt-mask>{floatDay}</span></div> : null}
        {unreadShown && hadUnread && !unreadSeen && tl.status === 'ready' ? (
          <button
            type="button"
            className={`jump jump-top ${scrolls ? '' : 'still'}`}
            data-testid="jump-first-unread"
            onClick={() => {
              api.current?.scrollToKey(UNREAD_KEY);
              setUnreadSeen(true);
            }}
          >
            <ArrowUpIcon />
            <span>Jump to first unread</span>
          </button>
        ) : null}
        {hadUnread && !caughtUp && !guest && !isMockMode() && tl.status === 'ready' ? (
          // Brain's summary of what came in since the reader last read the channel, in the right panel; under "Jump to first unread" while that one shows
          <button
            type="button"
            className={`jump csm-catchup${unreadShown && !unreadSeen && scrolls ? ' csm-catchup-low' : ''}`}
            data-testid="catch-me-up"
            onClick={() => {
              setCaughtUp(true);
              panel.push({ type: SUMMARY_PANEL, id: channelId });
            }}
          >
            <SummariseIcon />
            <span>Catch me up</span>
          </button>
        ) : null}
        {!atBottom && tl.status === 'ready' && tl.items.length > 0 ? (
          // at the bottom right, off the middle where the day pills are (P34-05, finding 30); on a phone or in a tight column it is a round arrow with the count
          <button type="button" className="jump jump-latest" aria-label={newCount > 0 ? `Jump to latest, ${newCount} new ${newCount === 1 ? 'message' : 'messages'}` : 'Jump to latest'} title="Jump to latest" onClick={() => api.current?.scrollToBottom()}>
            <ArrowDownIcon />
            <span className="jump-words">{newCount > 0 ? `${newCount} new ${newCount === 1 ? 'message' : 'messages'}` : 'Jump to latest'}</span>
            {newCount > 0 ? <span className="jump-count" aria-hidden="true">{newCount > 99 ? '99+' : newCount}</span> : null}
          </button>
        ) : null}
      </div>
      {info.status === 'ok' ? <ScheduledStrip channelId={channelId} /> : null}
      {info.status === 'ok' && canPost ? (
        <Composer
          draftKey={`channel:${channelId}`}
          placeholder={dm ? `Message ${dm.label}` : `Message #${name}`}
          label={dm ? `Message ${dm.label}` : `Message #${name}`}
          channelId={channelId}
          threadRootId={null}
          people={people}
          channelNames={channelNames}
          onSend={send}
          onVoiceSent={() => api.current?.scrollToBottom()}
          slash={{ teamSlug, origin: dm ? 'a direct message' : `#${name}` }}
          sendLater
          priority={{ direct: dm !== undefined }}
          {...(!dm && info.status === 'ok' && info.data.channel.help ? { assist: (text: string) => <AnsweredBefore channelId={channelId} teamSlug={teamSlug} text={text} /> } : {})}
          onEditLast={() => {
            const id = lastEditableOwn(tl.items, self);
            if (!id) return;
            // the list draws only the rows near the window: a message far above is brought into view first, so its row exists to answer
            const farAway = document.querySelector(`[data-key="${messageKey(id)}"]`) === null;
            if (farAway) api.current?.scrollToKey(messageKey(id));
            const send = (): void => void window.dispatchEvent(new CustomEvent(EDIT_EVENT, { detail: id }));
            if (farAway) requestAnimationFrame(() => requestAnimationFrame(send));
            else send();
          }}
        />
      ) : info.status === 'ok' ? (
        <p className="read-only" data-testid="read-only">
          {info.data.channel.archivedAt ? 'This channel is archived. You can read it but not post.' : guest ? 'You can read this channel.' : 'You can read this channel but not post in it.'}
        </p>
      ) : null}
    </div>
    </AutoplayZone.Provider>
  );
}
