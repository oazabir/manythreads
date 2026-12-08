import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { ChannelMessage, FileSummary } from '@manythreads/shared';
import { isApiError } from '../api/client';
import { fileContentUrl } from '../api/endpoints';
import { usePanelHost } from '../kernel/panel/host';
import { usePanel } from '../kernel/panel/usePanel';
import { Avatar } from '../components/ui';
import { AuthorLine } from '../components/AuthorLine';
import { MessageVia } from './MessageVia';
import { RunOriginCard } from './RunOriginCard';
import { TaskView } from '../taskview/TaskView';
import { CallCardMessage, VoiceRoomCard } from '../meetings/VoiceRoomCard';
import { callCards } from '../meetings/callCards';
import { callCopyText } from '../meetings/roomCard';
import { TodoMessage } from './todo-card/TodoMessage';
import { PinnedMark } from './PinnedMark';
import { AckBar, PriorityLabel } from './MessageAck';
import { MoreIcon, PinMessageIcon, ReplyIcon, SmileIcon, UnpinMessageIcon } from '../shell/icons';
import { useCoarsePointer } from '../shell/useCoarsePointer';
import { rowBar } from './rowBar';
import { EmojiPicker } from './EmojiPicker';
import { ReactionPill } from './ReactionPill';
import { loadReactions, rememberReaction } from './recentReactions';
import { EmojiGlyph } from './EmojiGlyph';
import { authorMark } from './authorMark';
import { useDismiss } from '../shell/useDismiss';
import { usePopoverAbove } from '../shell/usePopoverSide';
import { AnswerMessage } from './AnswerMessage';
import { SurfaceMessage } from '../surfaces/SurfaceMessage';
import { MeetingNotesMessage } from '../screens/meetings/MeetingNotesMessage';
import { ForwardDialog } from './ForwardDialog';
import { SendToMemoryDialog } from './SendToMemoryDialog';
import { GUEST_SLUG } from '../shell/messageLink';
import { LaterMenuItems, RemindChoices, RemindDialog } from '../later/RemindMenu';
import { BookmarkMenuItems, BookmarkedMark } from '../bookmarks/BookmarkMenu';
import { EditedMark, ForwardCard } from './MessageExtras';
import { NO_THREAD_CLICK, copyText, rowShortcut, isExpanded, messageLinkUrl, rememberExpanded, rowClickOpensThread } from './messageActions';
import type { AnswerTools } from './AnswerShare';
import { clock, fileKind, fileSize, fullStamp, lastReplyText } from './format';
import { splitAttachments } from './images';
import { PendingVoice } from './voice/PendingVoice';
import { VoicePlayer, VoiceTranscript } from './voice/VoicePlayer';
import { voiceClip, withoutClip } from './voice/playerFormat';
import { RowGestureContext, useRowGestures } from './gestures';
import { Markdown } from './MessageMarkdown';
import { PollCard } from './PollCard';
import { MessageImages } from './MessageImages';
import { MessageVideos, isPlayableVideo } from './MessageVideos';
import { LinkPreviewCards } from '../linkpreview/LinkPreviewCards';
import type { LinksAbove } from '../linkpreview/dedupe';
import { TOMBSTONE, type PendingSend } from './timeline';
import { usePeople, type People } from './hooks';
import { withoutOwnName } from './displayText';
import { PersonLink } from '../presence/ProfileCard';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
// the mark lives in its own module so the call card can draw it without importing this row (P31-07)
export { PinnedMark };

export const COPY_LINK_KEYS = isMac ? '⌘⇧C' : 'Ctrl+Shift+C';

export const QUICK_EMOJI = ['👍', '✅', '🎉', '❤️', '👀', '🚀', '😄', '🙏'] as const;

/** A file on a message. A press opens it in the viewer beside the conversation; with Ctrl, Cmd or Shift, or where there is no panel, the link downloads it. */
export function AttachmentCard({ file }: { file: FileSummary }) {
  return usePanelHost() ? <PreviewCard file={file} /> : <FileCard file={file} />;
}

function PreviewCard({ file }: { file: FileSummary }) {
  const panel = usePanel();
  return (
    <FileCard
      file={file}
      onPress={(e) => {
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        panel.push({ type: 'file', id: file.id });
      }}
    />
  );
}

function FileCard({ file, onPress }: { file: FileSummary; onPress?: (e: MouseEvent<HTMLAnchorElement>) => void }) {
  const kind = fileKind(file.name, file.mime);
  return (
    <a className="att" href={fileContentUrl(file.id)} download={file.name} data-testid="attachment" data-landmark="attachment" {...(onPress ? { onClick: onPress, title: `Open ${file.name}` } : {})}>
      <span className={`ic ${kind.tone}`}>{kind.label}</span>
      <span className="att-text">
        {file.name}
        <small>{fileSize(file.size)}</small>
      </span>
    </a>
  );
}

/** How many lines a text may have before it is cut (the cut keeps four: CSS `.txt.clamp`), and the line height to assume when the browser gives none (`--lh-prose`). */
const CLAMP_LINES = 6;
const LINE_PX = 26;

/** Up to three small avatars of the people who replied, the newest first, in front of the reply count. */
function ReplyAvatars({ authors, people }: { authors: readonly NonNullable<ChannelMessage['replyAuthors']>[number][]; people: People }) {
  return (
    <span className="rp-avs" aria-hidden="true">
      {authors.map((a) => {
        const person = a.kind === 'bot' || a.kind === 'system' ? undefined : people.byActor(a.actorId);
        return person ? (
          <Avatar key={a.actorId} name={a.displayName} avatar={person.avatar} personId={person.personId} />
        ) : (
          <Avatar key={a.actorId} name={a.displayName} kind={a.kind === 'bot' || a.kind === 'system' ? 'agent' : 'person'} avatar={a.kind === 'bot' ? people.botAvatar(a.actorId) : null} />
        );
      })}
    </span>
  );
}

/** A menu under the row's toolbar; it opens upward when it would not fit above the end of the list (the newest messages sit at the composer). */
function RowMenu({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const above = usePopoverAbove(ref);
  return (
    <div ref={ref} className={`menu ${className} ${above ? 'menu-up' : ''}`} role="menu" aria-label={label}>
      {children}
    </div>
  );
}

/** The one row that shows "Marked unread from here": a second mark, anywhere in this tab, takes it from the first. */
const MARKED_UNREAD = 'Marked unread from here';
const MARK_EVENT = 'mt:marked-unread';
/** Sent by the composer's Up arrow (PLAN P14-02): the row of that message opens its editor. */
export const EDIT_EVENT = 'mt:edit-message';

export type RowActions = {
  openThread?: (rootId: string) => void;
  react: (messageId: string, emoji: string) => void;
  edit: (messageId: string, body: string, confirmBroadcast?: boolean) => Promise<void>;
  remove: (messageId: string) => Promise<void>;
  /** "Mark unread from here": the reader's position goes back to just before the message. Absent where the view has no read position of its own. */
  markUnread?: (messageId: string) => Promise<void>;
  /** Pin (`on`) or unpin the message in its channel (P31-07). Absent where the view cannot pin (a preview). Offered to whoever can post. */
  pin?: (messageId: string, on: boolean) => Promise<void>;
};

type Props = {
  message: ChannelMessage;
  teamSlug: string | null;
  people: People;
  /** The reader's actor id: the message is theirs when it matches. */
  selfActor: string | null;
  canPost: boolean;
  /** A poll can be voted on: the reader can read the channel and it is not archived. Not the same as `canPost` (a reader without the post right votes). Defaults to `canPost`. */
  canVote?: boolean;
  /** The reader may close any poll of the channel (a team lead or an admin); the poll's author always may. */
  canManage?: boolean;
  /** Inside a thread: no reply count, no "reply" action. */
  inThread?: boolean;
  highlight?: boolean;
  /** The message continues the run above: same author within five minutes, so no avatar and no name (P21-01). */
  continued?: boolean;
  /** Drawn whole, however long (the first unread message); the jump target (`highlight`) is whole too. */
  expand?: boolean;
  /** The links earlier messages of this thread or this run already carry (space-separated): they get no second preview card here (P34-04). */
  linksAbove?: LinksAbove;
  actions: RowActions;
  /** Set in the reader's own conversation with a bot: an Answer in it that was for them can be shared, saved as a page and handed on (P5-17). */
  answerTools?: AnswerTools;
};

/** One message: avatar, name, time, markdown, attachments, reactions, the reply count, and (on hover) the actions. */
export const MessageRow = memo(function MessageRow({ message: m, teamSlug, people, selfActor, canPost, canVote, canManage = false, inThread = false, highlight = false, continued = false, expand = false, linksAbove = '', actions, answerTools }: Props) {
  // the roster knows the team's people; the server names the author of every message the reader can read (a guest has no roster)
  const name = people.byActor(m.authorId)?.name ?? m.author?.displayName ?? 'Someone';
  const own = selfActor !== null && m.authorId === selfActor;
  // a person's name and picture open their profile card; a bot or a webhook has none (the roster lists people only). The list draws no presence dot on a
  // message's picture (owner, P34-01): the sidebar, the conversation header and the member list say who is here
  const authorPerson = m.author?.kind === 'bot' || m.author?.kind === 'system' ? undefined : people.byActor(m.authorId);
  const mark = authorMark(m.author);
  const deleted = m.deletedAt !== null || m.body === TOMBSTONE;
  // a call's start message (P15-26): the call card or its event line in place of the text, without the author's picture and name (the card says who started it)
  const callMeta = deleted ? undefined : m.meta.meeting;
  const [tapped, setTapped] = useState(false);
  // a long text is cut to four lines with "Show more"; the rows opened in this tab stay open (P21-03)
  const [opened, setOpened] = useState(() => isExpanded(m.id));
  const [tall, setTall] = useState(false);
  const txt = useRef<HTMLDivElement>(null);
  // the toolbar exists only while the row is under the pointer or has focus: 5,000 rows do not each carry three buttons
  const [hot, setHot] = useState(false);
  const [menu, setMenu] = useState<null | 'react' | 'more' | 'emoji' | 'remind'>(null);
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the last save was refused because @channel or @here would notify a big room: the text that was refused, which the next save may confirm. Any change of
  // the text takes the confirmation away (the new text may name more people, or none).
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const needsConfirm = confirmFor !== null && confirmFor === (editing ?? '').trim();
  const [forwarding, setForwarding] = useState(false);
  const [sendingToMemory, setSendingToMemory] = useState(false);
  const [reminding, setReminding] = useState(false);
  // a short line in the header of the row after an action that has no other sign ("Link copied")
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    if (done === null) return;
    const t = setTimeout(() => setDone(null), 2_500);
    return () => clearTimeout(t);
  }, [done]);
  // measured once per text, when the row is drawn (never on hover): taller than six lines is cut
  const plainText = !deleted && editing === null && !m.meta.answer && !m.meta.surfaceRef && !m.meta.todoRef && !m.meta.meeting && !m.poll;
  useLayoutEffect(() => {
    const el = txt.current;
    // the line height of the text as drawn: it differs between the densities
    if (el && plainText) setTall(el.scrollHeight > CLAMP_LINES * (parseFloat(getComputedStyle(el).lineHeight) || LINE_PX) + 2);
  }, [m.body, plainText]);
  // the thread pane draws every message whole (P34-01): it is where a long message is read
  const clamped = plainText && tall && !opened && !highlight && !expand && !inThread;
  // a jump target or the first unread message was drawn whole: it stays whole when the highlight or the "New" line goes (no jump in the list)
  useEffect(() => {
    if (highlight || expand) {
      rememberExpanded(m.id);
      setOpened(true);
    }
  }, [highlight, expand, m.id]);
  // another row was marked unread after this one: only the latest mark says so
  useEffect(() => {
    const onMark = (e: Event): void => {
      if ((e as CustomEvent<string>).detail !== m.id) setDone((d) => (d === MARKED_UNREAD ? null : d));
    };
    window.addEventListener(MARK_EVENT, onMark);
    return () => window.removeEventListener(MARK_EVENT, onMark);
  }, [m.id]);
  const box = useRef<HTMLDivElement>(null);
  // every reaction chosen from the bar or a menu goes to the front of the bar's three quick buttons
  const react = (emoji: string): void => {
    rememberReaction(emoji);
    actions.react(m.id, emoji);
  };
  const [quick, setQuick] = useState<string[]>([]);
  useEffect(() => {
    if (hot) setQuick(loadReactions());
  }, [hot, menu]);
  // touch (P21-23): a finger dragged right across the row opens its thread to reply; a finger held on it opens the reaction picker (or the actions, for a reader
  // who cannot react). The click and the mouse press the browser makes out of the same tap are ignored for a moment (`justFired`).
  const { handlers: touch, justFired } = useRowGestures({
    swipe: !inThread && actions.openThread !== undefined && !deleted && (canPost || m.replyCount > 0),
    hold: !deleted && editing === null,
    onSwipeReply: () => actions.openThread?.(m.id),
    onHold: () => setMenu(canPost ? 'react' : 'more'),
  });
  useDismiss(menu !== null, () => {
    if (justFired()) return;
    setMenu(null);
    setConfirm(false);
  }, box);
  // a message that carries an Answer is deleted and shared again, never edited (the server answers 409): its text is the payload's body. A call's start
  // message is the call card: its stored text is never shown, so it is not edited either
  const canEdit = own && !deleted && m.meta.answer === undefined && m.meta.meeting === undefined && m.poll === undefined;
  const canDelete = !deleted && (own || people.canModerate);
  useEffect(() => {
    if (!canEdit) return;
    const onEdit = (e: Event): void => {
      if ((e as CustomEvent<string>).detail === m.id) setEditing(m.body);
    };
    window.addEventListener(EDIT_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_EVENT, onEdit);
  }, [canEdit, m.id, m.body]);
  // an image is drawn as a picture, not as a file card; a message may carry both kinds at once
  // a voice message draws its clip as a player (above its text), not as a file card
  const clip = deleted ? null : voiceClip(m.meta.voice, m.attachments);
  const attached = splitAttachments(withoutClip(m.attachments, clip));
  const markUnread = async (): Promise<void> => {
    try {
      await actions.markUnread?.(m.id);
      window.dispatchEvent(new CustomEvent(MARK_EVENT, { detail: m.id }));
      setDone(MARKED_UNREAD);
    } catch {
      setDone('Could not mark it unread');
    }
  };
  const togglePin = async (): Promise<void> => {
    const on = !m.pinned;
    try {
      await actions.pin?.(m.id, on);
      setDone(on ? 'Pinned to the channel' : 'Unpinned');
    } catch (e) {
      setDone(e instanceof Error && e.message ? e.message : on ? 'Could not pin it' : 'Could not unpin it');
    }
  };
  const copyLink = async (): Promise<void> => {
    const ok = await copyText(messageLinkUrl(window.location.origin, { channelId: m.channelId, messageId: m.id, threadRootId: m.threadRootId }));
    setDone(ok ? 'Link copied' : 'Could not copy the link');
  };

  const save = async (confirmBroadcast = false): Promise<void> => {
    const body = (editing ?? '').trim();
    if (body === '' || body === m.body) return setEditing(null);
    try {
      await actions.edit(m.id, body, confirmBroadcast);
      setEditing(null);
      setError(null);
      setConfirmFor(null);
    } catch (e) {
      // @channel or @here added to a big room: the server says how many people, and the writer may confirm this text
      setConfirmFor(isApiError(e) && e.code === 'broadcast_needs_confirmation' ? body : null);
      setError(e instanceof Error ? e.message : 'Could not save');
    }
  };

  // a message with replies opens its thread when its body is clicked (P21-26); not inside the thread itself
  const hasThread = !inThread && m.replyCount > 0 && actions.openThread !== undefined;
  // a finger has no hover: no bar over the row, only the menu a held finger opened (P34-05)
  const coarse = useCoarsePointer();
  const bar = rowBar({ coarse, hot, tapped, menuOpen: menu !== null, deleted });
  return (
    <div
      className={`msg ${highlight ? 'hl' : ''} ${tapped ? 'tapped' : ''} ${deleted ? 'gone' : ''} ${continued ? 'run' : ''} ${callMeta ? 'msg-call' : ''}`}
      data-testid="message"
      data-message-id={m.id}
      data-has-thread={hasThread ? '' : undefined}
      aria-keyshortcuts={hasThread ? 'Enter' : undefined}
      tabIndex={0}
      {...touch}
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => setHot(false)}
      onFocus={() => setHot(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHot(false);
      }}
      onClick={(e) => {
        if (justFired()) return;
        const target = e.target as HTMLElement;
        const sel = window.getSelection();
        const selectionText = sel && !sel.isCollapsed && sel.anchorNode && e.currentTarget.contains(sel.anchorNode) ? sel.toString() : '';
        if (rowClickOpensThread({ target, selectionText, detail: e.detail, mods: { ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey }, editing: editing !== null, inThread, replyCount: m.replyCount, hasOpen: actions.openThread !== undefined })) {
          actions.openThread?.(m.id);
          return;
        }
        // a row with a thread never toggles the tap bar: a double click, a selection or a modifier click would leave it flipped
        if (hasThread || target.closest(NO_THREAD_CLICK)) return;
        setTapped((t) => !t);
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || editing !== null || deleted) return;
        const short = rowShortcut({ key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, isComposing: e.nativeEvent.isComposing });
        if (short === 'edit' && canEdit) {
          e.preventDefault();
          setEditing(m.body);
        } else if (short === 'reply' && !inThread && canPost && actions.openThread) {
          e.preventDefault();
          actions.openThread(m.id);
        } else if (short === 'copy-link') {
          e.preventDefault();
          void copyLink();
        } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing && hasThread) {
          e.preventDefault();
          actions.openThread?.(m.id);
        }
      }}
    >
      {bar === 'none' ? null : (
        <div className={`acts${bar === 'menu' ? ' acts-touch' : ''}`} ref={box} role={bar === 'bar' ? 'toolbar' : undefined} aria-label={bar === 'bar' ? 'Message actions' : undefined}>
          {canPost && bar === 'bar'
            ? quick.map((e) => (
                <button key={e} type="button" className="act act-quick" aria-label={`React with ${e}`} title={`React with ${e}`} onClick={() => { setMenu(null); react(e); }}><EmojiGlyph value={e} /></button>
              ))
            : null}
          {bar === 'bar' && !inThread && canPost ? (
            <button type="button" className="act" aria-label="Reply in thread" title="Reply in thread" onClick={() => actions.openThread?.(m.id)}><ReplyIcon /></button>
          ) : null}
          {bar === 'bar' && canPost ? (
            <button type="button" className="act" aria-label="Add reaction" aria-expanded={menu === 'react'} aria-haspopup="menu" title="Add reaction" onClick={() => setMenu((x) => (x === 'react' ? null : 'react'))}><SmileIcon /></button>
          ) : null}
          {bar === 'bar' ? (
            <button type="button" className="act" aria-label="More actions" aria-expanded={menu === 'more'} aria-haspopup="menu" title="More" onClick={() => setMenu((x) => (x === 'more' ? null : 'more'))}><MoreIcon /></button>
          ) : null}
          {menu === 'react' ? (
            <RowMenu className="emoji-menu" label="Reactions">
              {QUICK_EMOJI.map((e) => (
                <button key={e} type="button" role="menuitem" className="emoji" aria-label={`React with ${e}`} onClick={() => { setMenu(null); react(e); }}>{e}</button>
              ))}
              <button type="button" role="menuitem" className="emoji emoji-more" aria-label="More emoji" title="More emoji" onClick={() => setMenu('emoji')}>More…</button>
              {/* a finger has no bar: what the bar offers besides reactions is here, under them */}
              {bar === 'menu' && !inThread && canPost && actions.openThread ? (
                <button type="button" role="menuitem" className="menu-item touch-item" data-testid="touch-reply" onClick={() => { setMenu(null); actions.openThread?.(m.id); }}><ReplyIcon /> Reply in thread</button>
              ) : null}
              {bar === 'menu' ? (
                <button type="button" role="menuitem" className="menu-item touch-item" data-testid="touch-more" onClick={() => setMenu('more')}><MoreIcon /> More actions</button>
              ) : null}
            </RowMenu>
          ) : null}
          {menu === 'emoji' ? (
            <RowMenu className="emoji-menu emoji-menu-full" label="All emoji">
              <EmojiPicker label="React with an emoji" onPick={(c) => { setMenu(null); react(c); }} onClose={() => setMenu(null)} />
            </RowMenu>
          ) : null}
          {menu === 'remind' ? (
            <RowMenu className="more-menu remind-menu" label="Remind me">
              <RemindChoices messageId={m.id} say={setDone} close={() => setMenu(null)} onCustom={() => { setMenu(null); setReminding(true); }} />
            </RowMenu>
          ) : null}
          {menu === 'more' ? (
            <RowMenu className="more-menu" label="Message">
              <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(null); void copyLink(); }}>Copy link<kbd>{COPY_LINK_KEYS}</kbd></button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(null); void copyText(callMeta ? callCopyText(callCards().card(callMeta.meetingId), name, m.createdAt) : m.bodyPlain || m.body).then((ok) => setDone(ok ? 'Text copied' : 'Could not copy the text')); }}>Copy text</button>
              <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(null); setForwarding(true); }}>Forward…</button>
              {teamSlug !== null && teamSlug !== GUEST_SLUG ? (
                <button type="button" role="menuitem" className="menu-item" data-testid="send-to-memory" onClick={() => { setMenu(null); setSendingToMemory(true); }}>Send to memory…</button>
              ) : null}
              {actions.markUnread ? (
                <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(null); void markUnread(); }}>Mark unread from here</button>
              ) : null}
              {actions.pin && canPost && !deleted ? (
                <button type="button" role="menuitem" className="menu-item" data-testid="message-pin" onClick={() => { setMenu(null); void togglePin(); }}>
                  {m.pinned ? <><UnpinMessageIcon /> Unpin from channel</> : <><PinMessageIcon /> Pin to channel</>}
                </button>
              ) : null}
              {!deleted ? <BookmarkMenuItems messageId={m.id} thread={m.threadRootId === null && (inThread || m.replyCount > 0)} close={() => setMenu(null)} /> : null}
              <LaterMenuItems messageId={m.id} say={setDone} close={() => setMenu(null)} onRemind={() => setMenu('remind')} />
              {canEdit ? <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(null); setEditing(m.body); }}>Edit<kbd>E</kbd></button> : null}
              {canDelete ? (
                confirm ? (
                  <button type="button" role="menuitem" className="menu-item danger" onClick={() => { setMenu(null); setConfirm(false); void actions.remove(m.id).catch(() => undefined); }}>Delete message</button>
                ) : (
                  <button type="button" role="menuitem" className="menu-item" onClick={() => setConfirm(true)}>Delete…</button>
                )
              ) : null}
            </RowMenu>
          ) : null}
        </div>
      )}
      {callMeta ? (
        // the column of the picture stays empty: the card and the event line start where text starts
        <span className="msg-call-gutter" aria-hidden="true" />
      ) : continued ? (
        <time className="run-time" dateTime={m.createdAt} title={fullStamp(m.createdAt)} data-vt-mask>{clock(m.createdAt)}</time>
      ) : authorPerson ? (
        <PersonLink personId={authorPerson.personId} name={name} email={authorPerson.email} decorative><Avatar name={name} avatar={authorPerson.avatar} personId={authorPerson.personId} /></PersonLink>
      ) : (
        <Avatar name={name} kind={m.author?.kind === 'bot' || m.author?.kind === 'system' ? 'agent' : 'person'} avatar={m.author?.kind === 'bot' ? people.botAvatar(m.authorId) : null} {...(m.author?.kind === 'bot' ? { badge: 'bot' as const } : {})} />
      )}
      <div className="msg-main">
        {callMeta ? (
          done ? <span className="row-done msg-call-done" role="status">{done}</span> : null
        ) : (
          <AuthorLine name={name} person={authorPerson ? { personId: authorPerson.personId, email: authorPerson.email } : undefined} mark={mark} createdAt={m.createdAt} continued={continued}>
            {m.meta.priority && !deleted ? <PriorityLabel message={m} /> : null}
            {m.meta.via ? <MessageVia via={m.meta.via} /> : null}
            {m.editedAt && !deleted ? <EditedMark message={m} own={own} /> : null}
            {m.pinned && !deleted ? <PinnedMark by={m.pinned.by} people={people} /> : null}
            {!deleted ? <BookmarkedMark messageId={m.id} /> : null}
            {done ? <span className="row-done" role="status">{done}</span> : null}
          </AuthorLine>
        )}
        {m.author?.kind === 'bot' && m.meta.runId && !deleted ? <RunOriginCard runId={m.meta.runId} /> : null}
        {clip ? (
          // the player row and, under it, the transcript the server writes as the message's own text (no card, P32-10); the words are drawn here and nowhere else (below, the text branch draws nothing for a voice message)
          <div className="vm" data-testid="voice-message">
            <VoicePlayer voice={clip.voice} who={name} messageId={m.id} createdAt={m.createdAt} own={own} />
            {editing === null && !deleted ? (
              <VoiceTranscript
                voice={clip.voice}
                own={own}
                channelId={m.channelId}
                rootId={m.threadRootId}
                messageId={m.id}
                body={
                  clip.voice.transcript === 'server' ? (
                    <div className="txt vt-plain" data-testid="voice-words">{m.body}</div>
                  ) : (
                    <>
                      <div ref={txt} className={`txt ${clamped ? 'clamp' : ''}`} data-testid="voice-words"><Markdown source={m.body} teamSlug={teamSlug} /></div>
                      {clamped ? <button type="button" className="link-btn show-more" onClick={() => { rememberExpanded(m.id); setOpened(true); }}>Show more</button> : null}
                    </>
                  )
                }
              />
            ) : null}
          </div>
        ) : null}
        {deleted ? (
          <div className="txt tomb">This message was deleted.</div>
        ) : editing !== null ? (
          <div className="edit-box">
            <textarea
              aria-label="Edit message"
              value={editing}
              rows={Math.min(8, editing.split('\n').length + 1)}
              onChange={(e) => {
                setEditing(e.target.value);
                // the refusal was about the text as it was: a changed text is asked again
                if (confirmFor !== null && confirmFor !== e.target.value.trim()) {
                  setConfirmFor(null);
                  setError(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void save();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditing(null);
                }
              }}
              autoFocus
            />
            <div className="edit-actions">
              {needsConfirm ? (
                <button type="button" className="btn primary s" onClick={() => void save(true)}>Save and notify them</button>
              ) : (
                <button type="button" className="btn primary s" onClick={() => void save()}>Save</button>
              )}
              <button type="button" className="btn s" onClick={() => { setEditing(null); setConfirmFor(null); setError(null); }}>Cancel</button>
              {error ? <span className="edit-error" role="alert">{error}</span> : null}
            </div>
          </div>
        ) : m.meta.answer ? (
          // a bot's Answer: the text with its numbered sources, lineage, what was reached and what was out of scope (P5-18)
          <AnswerMessage
            payload={m.meta.answer}
            teamSlug={teamSlug}
            messageId={m.id}
            tools={answerTools !== undefined && m.channelId === answerTools.channelId && m.meta.answer.answeredFor.personId === people.me?.personId ? answerTools : undefined}
          />
        ) : callMeta ? (
          // a call's start message: the card while the call is live, one muted event line once it is over (P15-26, P34-02); in the thread pane too
          <RowGestureContext.Provider value={justFired}>
            <CallCardMessage meetingId={callMeta.meetingId} channelId={m.channelId} starterName={name} startedAt={m.createdAt} pinned={deleted ? undefined : m.pinned} />
          </RowGestureContext.Provider>
        ) : m.meta.meetingNotes ? (
          // the note-taker's message after a meeting: its words with Open the notes, Share and Save to team meeting notes (P15-23)
          <MeetingNotesMessage meetingId={m.meta.meetingNotes.meetingId} body={m.body} teamSlug={teamSlug} />
        ) : m.meta.surfaceRef ? (
          // a screen a bot drew (P9-04): read from the server by its id, answered with data only
          <SurfaceMessage channelId={m.channelId} surfaceId={m.meta.surfaceRef} canPost={canPost} />
        ) : m.meta.todoRef ? (
          // the bot's to-do list for this thread: the card replaces the text (P25-11)
          <TodoMessage rootId={m.meta.todoRef} messageId={m.id} body={m.body} teamSlug={teamSlug} people={people} />
        ) : m.poll ? (
          // a poll: the card replaces the text (the text is still stored, for search and for bots)
          <PollCard message={m} canClose={own || canManage} canVote={canVote ?? canPost} />
        ) : clip ? null : (
          <>
            <div ref={txt} className={`txt ${clamped ? 'clamp' : ''}`}><Markdown source={withoutOwnName(m.body, name)} teamSlug={teamSlug} /></div>
            {clamped ? (
              <button type="button" className="link-btn show-more" onClick={() => { rememberExpanded(m.id); setOpened(true); }}>Show more</button>
            ) : null}
          </>
        )}
        {!deleted && m.forward ? <ForwardCard card={m.forward} /> : null}
        {!deleted && m.alsoSentFromThread ? (
          <button type="button" className="link-btn also-from" data-testid="also-from-thread" onClick={() => actions.openThread?.(m.alsoSentFromThread!)}>
            Also sent from a thread · View thread
          </button>
        ) : null}
        {/* an older start message with no stamp: P33's card from the live list, while that room is live (removed in S7) */}
        {!inThread && !deleted && !m.meta.meeting ? <VoiceRoomCard messageId={m.id} channelId={m.channelId} starterName={name} /> : null}
        {deleted ? null : <MessageImages files={attached.images} />}
        {deleted ? null : <MessageVideos files={attached.files.filter(isPlayableVideo)} />}
        {!deleted && attached.files.some((f) => !isPlayableVideo(f)) ? (
          <div className="atts">{attached.files.filter((f) => !isPlayableVideo(f)).map((f) => <AttachmentCard key={f.id} file={f} />)}</div>
        ) : null}
        <LinkPreviewCards channelId={m.channelId} messageId={m.id} body={m.body} enabled={!deleted} linksAbove={linksAbove} />
        {!deleted && m.meta.priority?.ack ? <AckBar message={m} own={own} people={people} /> : null}
        {!deleted && m.reactions.length > 0 ? (
          <div className="reactions">
            {m.reactions.map((r) => (
              <ReactionPill key={r.emoji} channelId={m.channelId} messageId={m.id} reaction={r} people={people} selfActor={selfActor} canPost={canPost} onToggle={() => react(r.emoji)} />
            ))}
            {canPost ? (
              <button type="button" className="rx rx-add" aria-label="Add another reaction" title="Add reaction" onClick={() => setMenu('react')}><SmileIcon /><span aria-hidden="true">+</span></button>
            ) : null}
          </div>
        ) : null}
        {!inThread && !deleted && actions.openThread !== undefined ? <TaskView rootId={m.id} channelId={m.channelId} teamSlug={teamSlug} people={people} openThread={actions.openThread} /> : null}
        {!inThread && m.replyCount > 0 ? (
          <button type="button" className="replies" onClick={() => actions.openThread?.(m.id)}>
            {m.replyAuthors && m.replyAuthors.length > 0 ? <ReplyAvatars authors={m.replyAuthors} people={people} /> : null}
            {m.replyCount === 1 ? '1 reply' : `${m.replyCount} replies`}
            {m.lastReplyAt ? <span className="last" data-vt-mask>{` · ${lastReplyText(m.lastReplyAt)}`}</span> : null}
            {m.unreadReplies ? <span className="rp-unread"><span className="sr-only">unread</span></span> : null}
          </button>
        ) : null}
      </div>
      {reminding ? <RemindDialog messageId={m.id} say={setDone} onClose={() => setReminding(false)} /> : null}
      {sendingToMemory ? <SendToMemoryDialog message={m} onClose={() => setSendingToMemory(false)} onDone={setDone} /> : null}
      {forwarding ? <ForwardDialog message={m} selfPersonId={people.me?.personId ?? null} onClose={() => setForwarding(false)} onDone={(label) => setDone(`Forwarded to ${label}`)} /> : null}
    </div>
  );
});

/** A message this tab is sending, or that failed: shown in its place with "Not sent · Retry". */
export function PendingRow({ pending, name, continued = false, onRetry, onDiscard }: { pending: PendingSend; name: string; /** It continues the run above (same author, within the window): no name or picture, as the delivered message will draw it (P32-11). */ continued?: boolean; onRetry: (confirmBroadcast?: boolean, withoutRepeats?: boolean) => void; onDiscard: () => void }) {
  const failed = pending.status === 'failed';
  const attached = splitAttachments(pending.attachments);
  // the text of an unsent message is lost with it: Discard asks first
  const [sure, setSure] = useState(false);
  const me = usePeople().me;
  return (
    <div className={`msg pending ${failed ? 'failed' : ''} ${continued ? 'run' : ''}`} data-testid="pending-message" data-status={pending.status}>
      {continued ? <time className="run-time" dateTime={pending.createdAt} data-vt-mask>{clock(pending.createdAt)}</time> : <Avatar name={name} avatar={me?.avatar} personId={me?.personId} />}
      <div className="msg-main">
        <AuthorLine name={name} createdAt={pending.createdAt} continued={continued} />
        {pending.clip ? <PendingVoice durationMs={pending.clip.durationMs} peaks={pending.clip.peaks} /> : <div className="txt"><Markdown source={pending.body} /></div>}
        {/* the clip's own file is in the attachments once uploaded: the voice row stands for it, no file card under it */}
        {pending.clip ? null : <MessageImages files={attached.images} />}
        {pending.clip || attached.files.length === 0 ? null : <div className="atts">{attached.files.map((f) => <AttachmentCard key={f.id} file={f} />)}</div>}
        {failed ? (
          <div className="send-state" role="alert">
            {sure ? (
              <>
                <span>{pending.clip ? 'Throw this voice message away? The recording is lost. ' : 'Throw this message away? Its text is lost. '}</span>
                <button type="button" className="link-btn" onClick={onDiscard}>{pending.clip ? 'Yes, delete' : 'Yes, discard'}</button>
                <button type="button" className="link-btn quiet" onClick={() => setSure(false)}>Keep it</button>
              </>
            ) : pending.refused ? (
              <>
                <span data-testid="pending-refused">{`Not sent · ${pending.refused} `}</span>
                <button type="button" className="link-btn" onClick={() => onRetry(false, true)}>Send without the repeats</button>
                <button type="button" className="link-btn quiet" onClick={() => setSure(true)}>Discard</button>
              </>
            ) : pending.askConfirm ? (
              <>
                <span data-testid="pending-ask">{`Not sent · ${pending.askConfirm.replace(/\s*Confirm to send it\.$/, '')} `}</span>
                <button type="button" className="link-btn" onClick={() => onRetry(true)}>Send anyway</button>
                <button type="button" className="link-btn quiet" onClick={() => setSure(true)}>Discard</button>
              </>
            ) : (
              <>
                <span>{'Not sent · '}</span>
                <button type="button" className="link-btn" onClick={() => onRetry()}>{pending.clip ? 'Try again' : 'Retry'}</button>
                <button type="button" className="link-btn quiet" onClick={() => setSure(true)}>{pending.clip ? 'Delete' : 'Discard'}</button>
              </>
            )}
          </div>
        ) : (
          <div className="send-state sending">Sending…</div>
        )}
      </div>
    </div>
  );
}
