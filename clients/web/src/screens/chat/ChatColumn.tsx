import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ChannelMessage, ChatThreadState } from '@manythreads/shared';
import { isApiError } from '../../api/client';
import { AnswerMessage } from '../../channels/AnswerMessage';
import type { AnswerTools } from '../../channels/AnswerShare';
import { Markdown } from '../../channels/MessageMarkdown';
import { MessageImages } from '../../channels/MessageImages';
import { AttachmentCard } from '../../channels/MessageRow';
import { usePeople, useTimeline } from '../../channels/hooks';
import { splitAttachments } from '../../channels/images';
import { channelStore, threadKey } from '../../channels/store';
import { placeRuns } from '../../channels/run-card/place';
import { RunCard, RunEnd, WorkingLine } from '../../channels/run-card/RunCard';
import { wantsRunCard } from '../../channels/run-card/words';
import { Avatar } from '../../components/ui';
import { useThreadRuns } from '../../runs/useThreadRuns';
import { sayToast } from '../../kernel/toast';
import { CopyTextIcon, PencilIcon, RegenerateIcon, ShareChatIcon, StopIcon } from '../../shell/icons';
import { messageLinkUrl } from '../../channels/messageActions';
import { chooseVariant, regenerateTurn } from './api';
import { LookedAt } from './LookedAt';
import { answerStatus, awaitingAnswer, buildRows, neighbourVariant, previewLive, retryOf, variantPosition, type ChatRow, type Preview } from './model';
import { ReplyActions } from './ReplyActions';
import { useJumpHighlight } from '../../channels/useJumpHighlight';
import { useStickToBottom } from '../../channels/stickToBottom';
import { BookmarkButton } from '../../bookmarks/BookmarkButton';
import { useBookmarksReady } from '../../bookmarks/store';

/** How long after the person's message the column says the bot is on it: a run that has not answered by then has failed, and says so in the thread. */
const AWAIT_MS = 3 * 60_000;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function PersonMessage({ message, editable, onEdit, highlight }: { message: ChannelMessage; editable: boolean; onEdit: () => void; highlight: boolean }) {
  const attached = splitAttachments(message.attachments);
  // the row of actions is drawn only when it holds one (bookmarks on this server, or the edit of the last message)
  const canBookmark = useBookmarksReady();
  return (
    <div className={`ch-msg person ${highlight ? 'hl' : ''}`} data-testid="chat-message" data-role="person" data-message-id={message.id} data-highlight={highlight ? 'true' : undefined}>
      <div className="ch-bubble">
        <Markdown source={message.body} />
        <MessageImages files={attached.images} />
        {attached.files.length > 0 ? <div className="atts">{attached.files.map((f) => <AttachmentCard key={f.id} file={f} />)}</div> : null}
      </div>
      {/* the person's own message: copy, share (its link) and edit, as icons; they show on hover and focus (always on a phone) */}
      <div className="ch-person-acts" role="group" aria-label="Message actions">
        <button type="button" className="ch-act" aria-label="Copy your message" title="Copy" onClick={() => void copyText(message.body).then((ok) => sayToast(ok ? 'Copied.' : 'Could not copy. Select the text and copy it.'))} data-testid="chat-copy-own"><CopyTextIcon /></button>
        <button
          type="button"
          className="ch-act"
          aria-label="Copy the link to your message"
          title="Share"
          onClick={() => void copyText(messageLinkUrl(window.location.origin, { channelId: message.channelId, messageId: message.id, threadRootId: message.threadRootId ?? null })).then((ok) => sayToast(ok ? 'Link copied.' : 'Could not copy the link.'))}
          data-testid="chat-share-own"
        >
          <ShareChatIcon />
        </button>
        {editable ? <button type="button" className="ch-act ch-edit" aria-label="Edit and ask again" title="Edit and ask again" onClick={onEdit} data-testid="chat-edit"><PencilIcon /></button> : null}
        {canBookmark ? <BookmarkButton messageId={message.id} className="ch-act" label="Bookmark your message" testId="chat-bookmark-own" /> : null}
      </div>
    </div>
  );
}

function EditBox({ initial, onSave, onCancel }: { initial: string; onSave: (body: string) => Promise<void>; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (): Promise<void> => {
    const body = text.trim();
    if (body === '' || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(body);
    } catch (e) {
      setBusy(false);
      setError(isApiError(e) ? e.message : 'Could not save the change. Try again.');
    }
  };
  return (
    <div className="ch-edit-box" data-testid="chat-edit-box">
      <textarea
        className="ch-edit-text"
        value={text}
        aria-label="Edit your message"
        rows={3}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void save();
          }
        }}
      />
      <div className="ch-edit-actions">
        <button type="button" className="btn primary s" disabled={busy || text.trim() === ''} onClick={() => void save()} data-testid="chat-edit-save">{busy ? 'Saving…' : 'Save and ask again'}</button>
        <button type="button" className="btn s" onClick={onCancel}>Cancel</button>
        {error ? <span className="ch-edit-error" role="alert">{error}</span> : null}
      </div>
    </div>
  );
}

/**
 * One conversation: the person's messages as bubbles on the right, the bot's answers as plain text with the actions under them, the answer being written
 * (from the live frames) at the end, and the message box. The column is at most 760 px wide. Only the chosen answer of a turn is drawn.
 */
export function ChatColumn({ team, bot, botName, botAvatar, root, channelId, state, reloadState, preview, stopping, onStop, composer, selfActor, pendingText, onChanged, editSignal, jumpTo = null }: {
  team: string;
  bot: string;
  botName: string;
  botAvatar: string | null | undefined;
  root: string;
  channelId: string;
  state: ChatThreadState | null;
  reloadState: () => void;
  preview: Preview;
  stopping: boolean;
  onStop: () => void;
  composer: ReactNode;
  selfActor: string | null;
  /** The message just sent, drawn at once until the thread has it. */
  pendingText: string | null;
  /** The title, pin or the answers changed: the history reads again. */
  onChanged: () => void;
  /** Counts up each time the person presses Up in an empty message box: the last message of theirs opens for editing. */
  editSignal: number;
  /** A message of the chat to scroll to and highlight once it is drawn (`?message=`, a bookmark). */
  jumpTo?: string | null;
}) {
  const people = usePeople();
  const tl = useTimeline(threadKey(root));
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [editing, setEditing] = useState<string | null>(null);
  const [busyTurn, setBusyTurn] = useState<string | null>(null);
  // Another answer was asked for and has not started yet (the run begins a moment after the request): Ask again stays off, so a second click does not start a second run.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!asked) return;
    const t = setTimeout(() => setAsked(false), AWAIT_MS);
    return () => clearTimeout(t);
  }, [asked]);

  useEffect(() => {
    void channelStore.loadThread(root, channelId);
  }, [root, channelId]);

  // the run card (P25-11): what the bot is doing while it works, and the folded line under its answer after; the person's own Stop button stays the one by the box
  const runState = useThreadRuns(root);
  const placed = useMemo(() => placeRuns(tl.items, runState.runs), [tl.items, runState.runs]);
  const liveRun = placed.live.at(-1);
  const rows = useMemo(() => buildRows(tl.root, tl.items, state, selfActor), [tl.root, tl.items, state, selfActor]);
  const newest = tl.items.at(-1)?.id ?? tl.root?.id ?? null;
  const live = previewLive(preview) || (state?.liveRunId ?? null) !== null;
  const busy = live || asked;
  const lastMine = rows.at(-1);
  const retry = retryOf(rows);
  // (what is left of an answer that has ended — a stopped one, say — is not the next answer being written: only a preview that is still open is drawn as streaming)
  const waitingOnBot =
    busy || (awaitingAnswer(rows) && lastMine !== undefined && Date.now() - Date.parse(lastMine.message.createdAt) < AWAIT_MS) || pendingText !== null;
  const showPending = pendingText !== null && lastMine?.kind !== 'person';

  // a new message in the thread (the answer, a reply to another turn): the state is read again to know which answers it holds
  const seen = useRef(newest);
  useEffect(() => {
    if (seen.current === newest) return;
    seen.current = newest;
    setAsked(false);
    reloadState();
  }, [newest, reloadState]);

  // read what is on screen
  const threadState = tl.thread;
  useEffect(() => {
    if (!threadState || !newest || document.visibilityState !== 'visible') return;
    if (threadState.lastReadId !== null && threadState.lastReadId >= newest) return;
    const t = setTimeout(() => void channelStore.markRead('thread', root, newest), 400);
    return () => clearTimeout(t);
  }, [threadState, newest, root]);
  useEffect(() => () => channelStore.releaseUnreadHold('thread', root), [root]);

  // opened at one message (a bookmark): scrolled to it and highlighted for a moment once it is drawn (older pages loaded until it is); the column lets go of
  // the newest words, and its scroll handler takes them back when the reader returns to the end
  const highlighted = useJumpHighlight(
    scroller,
    jumpTo,
    rows.length > 0,
    () => {
      stuck.current = false;
    },
    { more: tl.cursor !== null, loading: tl.loadingOlder === true, load: () => void channelStore.loadOlder(threadKey(root), channelId, root) },
  );

  // stay at the newest words while the reader is at the end: after every render and whenever the answer streaming in, an image or a run card changes the size of a row
  // (channels/stickToBottom.ts, the same rule as a thread)
  const { onScroll: stickOnScroll } = useStickToBottom(scroller, stuck, { active: true, threshold: 60 });

  const address = { team, bot, root };
  const answerTools: AnswerTools = useMemo(() => ({ channelId, threadRootId: root, team }), [channelId, root, team]);

  const fail = (e: unknown, fallback: string): void => {
    sayToast(isApiError(e) ? e.message : fallback);
  };

  const regenerate = async (turn: string): Promise<void> => {
    if (busyTurn !== null) return;
    setBusyTurn(turn);
    stuck.current = true;
    try {
      await regenerateTurn(address, turn, state?.modelAlias ? { modelAlias: state.modelAlias } : {});
      setAsked(true);
      reloadState();
    } catch (e) {
      fail(e, 'Could not ask again. Try again.');
    } finally {
      setBusyTurn(null);
    }
  };
  const pick = async (turn: string, messageId: string | null): Promise<void> => {
    if (messageId === null) return;
    try {
      await chooseVariant(address, turn, messageId);
      reloadState();
    } catch (e) {
      fail(e, 'Could not switch the answer. Try again.');
    }
  };
  const saveEdit = async (m: ChannelMessage, body: string): Promise<void> => {
    await channelStore.edit(channelId, m.id === root ? null : root, m.id, body);
    await regenerateTurn(address, m.id, state?.modelAlias ? { modelAlias: state.modelAlias } : {});
    setAsked(true);
    setEditing(null);
    reloadState();
    onChanged();
  };

  const lastPerson = [...rows].reverse().find((r) => r.kind === 'person');
  const editableNow = lastPerson !== undefined && !busy && lastPerson.message.authorId === selfActor ? lastPerson.message.id : null;
  const lastSignal = useRef(editSignal);
  useEffect(() => {
    if (editSignal === lastSignal.current) return;
    lastSignal.current = editSignal;
    if (editableNow !== null) setEditing(editableNow);
  }, [editSignal, editableNow]);

  // The actions belong to a finished answer. While an answer is on its way (the person's message went, a run is writing, or the answer is posted and its run has not closed) no answer
  // has them - not the one being replaced, not an older one - and each keeps an empty slot of their height, so nothing jumps when they all come back in the render that drops the live block.
  const lastRow = rows.at(-1);

  const renderBot = (row: Extract<ChatRow, { kind: 'bot' }>): ReactNode => {
    const m = row.message;
    // the index of variants trails a new message by a moment: until it has the answer, the turn is the person's message just before it, so the actions do not wait for that read
    const justPosted = row.turn === null && row === lastRow && m.meta.runFailure === undefined;
    const turnId = row.turn?.turnMessageId ?? (justPosted ? (lastPerson?.message.id ?? null) : null);
    const settled = !waitingOnBot;
    const position = variantPosition(row);
    const own = m.meta.answer?.answeredFor.personId === people.me?.personId;
    return (
      <div className={`ch-msg bot ${highlighted === m.id ? 'hl' : ''}`} key={m.id} data-testid="chat-message" data-role="bot" data-message-id={m.id} data-highlight={highlighted === m.id ? 'true' : undefined} data-stopped={row.variant?.stopped ? 'true' : undefined}>
        <span className="ch-avatar"><Avatar name={botName} kind="agent" avatar={botAvatar ?? null} /></span>
        <div className="ch-body">
          {m.meta.answer ? (
            <AnswerMessage payload={m.meta.answer} teamSlug={team} messageId={m.id} tools={own ? answerTools : undefined} />
          ) : (
            <div className="ch-text"><Markdown source={m.body} teamSlug={team} /></div>
          )}
          {row.variant?.stopped ? <p className="ch-stopped" data-testid="chat-stopped">You stopped this answer.</p> : null}
          {retry?.messageId === m.id ? (
            <button type="button" className="btn s ch-retry" disabled={busy || busyTurn !== null} onClick={() => void regenerate(retry.turnId)} data-testid="chat-retry">
              <RegenerateIcon /> <span>Try again</span>
            </button>
          ) : null}
          {turnId !== null && !settled ? <div className="ch-actions hold" aria-hidden="true" data-testid="chat-actions-hold" /> : null}
          {turnId !== null && settled ? (
            <ReplyActions
              position={position}
              canRegenerate={!waitingOnBot && busyTurn === null}
              onCopy={() => {
                void copyText(m.body).then((ok) => void sayToast(ok ? 'Copied.' : 'Could not copy. Select the text and copy it.'));
              }}
              onRegenerate={() => void regenerate(turnId)}
              onPrevious={!waitingOnBot && neighbourVariant(row, -1) ? () => void pick(turnId, neighbourVariant(row, -1)) : null}
              onNext={!waitingOnBot && neighbourVariant(row, 1) ? () => void pick(turnId, neighbourVariant(row, 1)) : null}
              bookmark={<BookmarkButton messageId={m.id} className="ch-act" label="Bookmark the answer" testId="chat-bookmark" />}
            />
          ) : null}
          {(placed.after.get(m.id) ?? []).map((r) => <RunEnd key={r.runId} head={r} noticeShown={placed.noticed.has(r.runId)} />)}
        </div>
      </div>
    );
  };

  return (
    <div className="ch-column" data-testid="chat-column" data-root-id={root} data-live={live ? 'true' : 'false'}>
      {/* One short line for a screen reader, said when the answer starts and when it is in; the words themselves are not read out as they arrive. */}
      <p className="sr-only" role="status" data-testid="chat-status">
        {answerStatus(waitingOnBot, preview.ended, botName)}
      </p>
      <div
        className="ch-scroll"
        ref={scroller}
        data-testid="chat-scroll"
        onScroll={(e) => {
          stickOnScroll(e.currentTarget);
        }}
      >
        <div className="ch-thread">
          {tl.status === 'error' && !tl.root ? (
            <p className="ch-note" role="alert" data-testid="chat-unavailable">This chat is not available. It may have been deleted.</p>
          ) : null}
          {tl.status === 'loading' && !tl.root ? <p className="ch-note" aria-busy="true">Loading…</p> : null}
          {rows.map((row) =>
            row.kind === 'person' ? (
              editing === row.message.id ? (
                <EditBox key={row.message.id} initial={row.message.body} onSave={(body) => saveEdit(row.message, body)} onCancel={() => setEditing(null)} />
              ) : (
                <PersonMessage key={row.message.id} message={row.message} highlight={highlighted === row.message.id} editable={!busy && lastPerson === row && row.message.authorId === selfActor} onEdit={() => setEditing(row.message.id)} />
              )
            ) : (
              renderBot(row)
            ),
          )}
          {showPending ? (
            <div className="ch-msg person pending" data-testid="chat-pending"><div className="ch-bubble"><Markdown source={pendingText} /></div></div>
          ) : null}
          {waitingOnBot ? (
            <div className="ch-msg bot live" data-testid="chat-live">
              <span className="ch-avatar"><Avatar name={botName} kind="agent" avatar={botAvatar ?? null} /></span>
              <div className="ch-body">
                {liveRun !== undefined ? (
                  wantsRunCard(liveRun) ? <RunCard head={liveRun} rootId={root} slug={team} people={people} hideStop hidePreview continued /> : <WorkingLine head={liveRun} />
                ) : (
                  <LookedAt labels={preview.ended === null ? preview.looking : []} />
                )}
                {preview.text !== '' && preview.ended === null ? (
                  <div className="ch-text streaming" data-testid="chat-streaming"><Markdown source={preview.text} teamSlug={team} /></div>
                ) : liveRun !== undefined ? null : (
                  <p className="ch-thinking" data-testid="chat-thinking"><span className="ch-dots" aria-hidden="true" />{botName} is working on it…</p>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      <div className="ch-foot">
        {waitingOnBot ? (
          <button type="button" className="btn ch-stop" disabled={stopping} onClick={onStop} data-testid="chat-stop" title="Stop (Esc)">
            <StopIcon /> <span>{stopping ? 'Stopping…' : 'Stop'}</span>
          </button>
        ) : null}
        {composer}
      </div>
    </div>
  );
}
