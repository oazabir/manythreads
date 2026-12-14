import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { BookmarkToggleIcon, FollowIcon, MoreIcon, OpenChannelIcon, SidePanelIcon, SummariseIcon } from '../shell/icons';
import { useDismiss } from '../shell/useDismiss';
import { copyText, messageLinkUrl } from './messageActions';

/*
 * A thread's own controls (P34-06): one row of icon buttons in the thread's header, in the same style as the channel's header tools (`icon-btn`, a label
 * and a tooltip on each), never a mix of bordered text buttons. In the right panel they sit before the panel's Expand and Close; on the Threads page
 * the Overview toggle joins them.
 *
 * Follow, Overview and Bookmark stay in the row; the less used tools (Open channel, Summarise, and what the caller passes as `extra`, the voice autoplay switch) are in one More
 * menu (P42-03), so the thread's title keeps the room (about twenty characters at a phone's width) and nothing but the panel's own Expand and Close sits beside it.
 */

export type ThreadToolKey = 'follow' | 'open-channel' | 'overview' | 'summarise' | 'bookmark';

/** The order of the row, left to right; the bookmark is last, at the top right (P36-08). The panel's Expand and Close come after it. */
export const THREAD_TOOL_ORDER: readonly ThreadToolKey[] = ['follow', 'open-channel', 'overview', 'summarise', 'bookmark'];

/**
 * Which of the thread's tools are drawn. Follow needs the thread's state; Open channel needs a channel to open (a thread in a direct message has
 * none) and is left out where that channel is already on screen beside the panel; Overview is the thread's side rail (the to-do list, the run, the files), in the panel and on the page; Summarise is for a member
 * in a channel or a direct message (P18-05); Bookmark needs a server with bookmarks (P36-08).
 */
export function threadTools(o: { variant: 'panel' | 'main'; canFollow: boolean; channelLink: boolean; channelInView: boolean; canBookmark?: boolean; canSummarise?: boolean }): ThreadToolKey[] {
  const out: ThreadToolKey[] = [];
  if (o.canFollow) out.push('follow');
  if (o.channelLink && !(o.variant === 'panel' && o.channelInView)) out.push('open-channel');
  out.push('overview');
  if (o.canSummarise) out.push('summarise');
  if (o.canBookmark) out.push('bookmark');
  return out;
}

/** The tools that live in the More menu, in its order. */
export const THREAD_MENU_TOOLS: readonly ThreadToolKey[] = ['open-channel', 'summarise'];

/** One More button and the menu it opens: a header's less used tools, so the title is not cut. The menu closes on a choice, on Escape and on a click outside. */
export function MoreMenu({ children, label = 'More' }: { children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useDismiss(open, () => setOpen(false), box);
  return (
    <div className="thread-more" ref={box}>
      <button type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((o) => !o)} data-testid="thread-more">
        <MoreIcon size={16} />
      </button>
      {open ? (
        // a choice closes the menu; the autoplay box inside it keeps it open (a box is changed, not chosen)
        <div className="menu thread-more-menu" role="menu" aria-label={label} onClick={(e) => { if (e.target instanceof Element && e.target.closest('a, button')) setOpen(false); }}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

/** "Copy thread link" in a thread's More menu: pasted into a message, it says "thread in #dev" and a bot can read it. The menu stays open to say it worked. */
export function CopyThreadLink({ channelId, rootId }: { channelId: string; rootId: string }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="menu-item"
      role="menuitem"
      data-testid="thread-copy-link"
      onClick={(e) => {
        e.stopPropagation();
        void copyText(messageLinkUrl(window.location.origin, { channelId, messageId: rootId, threadRootId: rootId })).then((ok) => setSaid(ok ? 'Link copied' : 'Could not copy the link'));
      }}
    >
      <span role="status">{said ?? 'Copy thread link'}</span>
    </button>
  );
}

export const followTip = (followed: boolean): string =>
  followed ? 'Following: you are notified of replies. Press to stop.' : 'Follow: be notified of replies';

export function ThreadTools({ tools, followed, busy, onFollow, channelHref, channelName, railOpen, railId, onRail, extra, bookmarked = false, bookmarkBusy = false, onBookmark, onSummarise }: {
  tools: readonly ThreadToolKey[];
  followed: boolean;
  busy: boolean;
  onFollow: () => void;
  channelHref: string | null;
  channelName: string;
  railOpen: boolean;
  railId: string;
  onRail: () => void;
  /** Drawn in the More menu, after the tools that live there (the voice autoplay switch). */
  extra?: ReactNode;
  /** The thread is in the person's bookmarks (P36-08): the icon is filled. */
  bookmarked?: boolean;
  /** A write of the bookmark is still on its way: the button waits. */
  bookmarkBusy?: boolean;
  onBookmark?: () => void;
  /** Opens Brain's private summary of the thread (P18-05). */
  onSummarise?: () => void;
}) {
  const inMenu = tools.filter((t) => THREAD_MENU_TOOLS.includes(t));
  const inRow = tools.filter((t) => !THREAD_MENU_TOOLS.includes(t));
  return (
    <>
      {inRow.map((t) => {
        if (t === 'follow') {
          return (
            <button key={t} type="button" className="icon-btn thread-follow" aria-pressed={followed} aria-label="Follow thread" title={followTip(followed)} disabled={busy} onClick={onFollow} data-testid="thread-follow">
              <FollowIcon />
            </button>
          );
        }
        if (t === 'bookmark') {
          return (
            <button key={t} type="button" className="icon-btn thread-bookmark" aria-pressed={bookmarked} aria-label="Bookmark thread" title={bookmarked ? 'Bookmarked: find it under Bookmarks. Press to remove.' : 'Bookmark thread'} disabled={bookmarkBusy} onClick={onBookmark} data-testid="thread-bookmark">
              <BookmarkToggleIcon filled={bookmarked} />
            </button>
          );
        }
        return (
          <button key={t} type="button" className="icon-btn" aria-expanded={railOpen} aria-controls={railId} aria-label={railOpen ? 'Hide overview' : 'Show overview'} title={railOpen ? 'Hide overview' : 'Overview'} data-testid="rail-toggle" onClick={onRail}>
            <SidePanelIcon />
          </button>
        );
      })}
      {inMenu.length > 0 || extra ? (
        <MoreMenu>
          {inMenu.map((t) =>
            t === 'open-channel' ? (
              channelHref ? (
                <Link key={t} className="menu-item" role="menuitem" to={channelHref} data-testid="thread-open-channel">
                  <OpenChannelIcon />
                  <span>Open in #{channelName}</span>
                </Link>
              ) : null
            ) : (
              <button key={t} type="button" className="menu-item" role="menuitem" onClick={onSummarise} data-testid="thread-summarise" title="Only you see the summary">
                <SummariseIcon />
                <span>Summarise this thread</span>
              </button>
            ),
          )}
          {extra}
        </MoreMenu>
      ) : null}
    </>
  );
}
