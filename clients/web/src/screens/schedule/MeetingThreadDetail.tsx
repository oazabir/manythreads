import { useEffect, useState } from 'react';
import type { ChannelMessage, MeetingNoteItem, MeetingOverview } from '@manythreads/shared';
import { isApiError } from '../../api/client';
import { fetchThread } from '../../api/endpoints';
import { useQuery } from '../../app/useQuery';
import { Markdown } from '../../channels/MessageMarkdown';
import { EmptyState } from '../../components/EmptyState';
import { PageHeader } from '../../components/PageHeader';
import { SkeletonRows } from '../../components/Skeleton';
import { fetchMeetingNotes, fetchMeetingOverview } from '../../meetings/api';
import { PhoneIcon } from '../../meetings/icons';
import { searchStamp } from '../../search/stamp';
import { useOpenMessage } from '../../shell/messageLink';
import { useNarrow } from '../../shell/useNarrow';
import { ReviewPanel } from '../meetings/ReviewPanel';
import { TranscriptView } from '../meetings/TranscriptView';
import { clockWords, isMissing, lengthWords, peopleWords, readFailure, readsOrganizerCopy } from '../meetings/words';

/*
 * One meeting thread's details, in the place of the calendar: the chat of the call, what was said (the transcript) and, once the call has been transcribed, its summary and
 * action items (with the review the people of the call confirm). Each part is read from the same routes as the meeting page, so who may read what is the server's answer.
 */

type Tab = 'chat' | 'transcript' | 'actions';
const PENDING_POLL_MS = 10_000;
const PENDING_POLL_MAX = 30;

function Chat({ overview }: { overview: MeetingOverview }) {
  const thread = overview.thread;
  const open = useOpenMessage();
  const q = useQuery(`schedule-meeting-chat:${thread?.rootId ?? 'none'}`, () => (thread ? fetchThread(thread.rootId, { limit: 100 }) : Promise.resolve(null)));
  const [older, setOlder] = useState<{ items: ChannelMessage[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!thread) {
    return (
      <div data-testid="meeting-chat-none">
        <EmptyState icon={PhoneIcon} title="No chat for this call">This call has no chat thread.</EmptyState>
      </div>
    );
  }
  if (q.status === 'loading') return <SkeletonRows rows={4} label="Loading the chat" />;
  if (q.status === 'error') {
    return (
      <div className="inline-state" role="alert" data-testid="meeting-chat-error">
        <p>{readFailure(q.error)}</p>
        <button type="button" className="btn" onClick={q.reload}>Try again</button>
      </div>
    );
  }
  const data = q.data;
  if (!data) return null;
  // replies come newest first; the chat reads oldest first, from the message that started the call
  const next = older ? older.next : data.replies.nextCursor;
  const replies = [...(older?.items ?? []), ...data.replies.items].reverse();
  const all = [data.root, ...replies].filter((m, i, a) => a.findIndex((x) => x.id === m.id) === i);
  const loadOlder = async (): Promise<void> => {
    if (!next || busy) return;
    setBusy(true);
    try {
      const r = await fetchThread(thread.rootId, { limit: 100, before: next });
      setOlder({ items: [...(older?.items ?? []), ...r.replies.items], next: r.replies.nextCursor });
    } finally {
      setBusy(false);
    }
  };
  const end = overview.meeting.endedAt ? Date.parse(overview.meeting.endedAt) : null;
  return (
    <div data-testid="meeting-chat">
      <p className="sc-note">
        The chat of the call.{' '}
        <button type="button" className="btn s" data-testid="meeting-chat-open" onClick={() => void open({ channelId: thread.channelId, channelKind: overview.teamSlug ? 'channel' : 'dm', channelName: overview.channelName, messageId: thread.rootId, threadRootId: thread.rootId })}>
          Open the thread
        </button>
      </p>
      {next ? <button type="button" className="btn s" disabled={busy} onClick={() => void loadOlder()}>Show earlier messages</button> : null}
      <ol className="sc-chat" aria-label="Chat during the meeting">
        {all.map((m) => (
          <li key={m.id} className={`sc-chat-msg ${end !== null && Date.parse(m.createdAt) > end + 120_000 ? 'after' : ''}`} data-testid="meeting-chat-message">
            <div className="sc-chat-head">
              <b>{m.author?.displayName ?? 'Someone'}</b>
              <time dateTime={m.createdAt} className="sc-chat-time">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}</time>
            </div>
            {m.deletedAt ? <p className="sc-note">This message was deleted.</p> : <Markdown source={m.body} teamSlug={overview.teamSlug} />}
          </li>
        ))}
      </ol>
      {all.length <= 1 && data.replies.items.length === 0 ? <p className="sc-note" data-testid="meeting-chat-quiet">Nobody wrote in the chat.</p> : null}
    </div>
  );
}

function Actions({ overview, onJump }: { overview: MeetingOverview; onJump: (ms: number) => void }) {
  const meetingId = overview.meeting.id;
  const live = overview.meeting.state === 'live';
  const notes = useQuery(`schedule-meeting-notes:${meetingId}`, () => fetchMeetingNotes(meetingId));
  const reload = notes.reload;
  const pending = notes.status === 'ok' && notes.data.status === 'pending';
  useEffect(() => {
    if (!pending) return undefined;
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (n > PENDING_POLL_MAX) clearInterval(timer);
      else reload();
    }, PENDING_POLL_MS);
    return () => clearInterval(timer);
  }, [pending, reload]);
  if (live) return <p className="sc-note" data-testid="meeting-actions-live">The call is still going. The summary and action items appear a couple of minutes after it ends, once it is transcribed.</p>;
  return (
    <div data-testid="meeting-actions">
      <ReviewPanel meetingId={meetingId} ended />
      {notes.status === 'loading' ? <SkeletonRows rows={3} label="Loading the action items" /> : null}
      {notes.status === 'error' && isMissing(notes.error) ? (
        <div data-testid="meeting-actions-none">
          <EmptyState icon={PhoneIcon} title="No action items yet">They are written after a call that was transcribed. Check the transcript for what was said.</EmptyState>
        </div>
      ) : null}
      {notes.status === 'error' && !isMissing(notes.error) ? (
        <div className="inline-state" role="alert">
          <p>{readFailure(notes.error)}</p>
          <button type="button" className="btn" onClick={notes.reload}>Try again</button>
        </div>
      ) : null}
      {notes.status === 'ok' && notes.data.status === 'pending' ? <p className="sc-note" role="status" data-testid="meeting-actions-pending">The notes are being written. This page updates by itself.</p> : null}
      {notes.status === 'ok' && notes.data.status === 'failed' ? <p className="dlg-error" role="alert">{notes.data.failure ?? 'The notes could not be written.'}</p> : null}
      {notes.status === 'ok' && notes.data.status === 'written' ? (
        <>
          {notes.data.summary ? (
            <section className="sc-sum">
              <h3 className="sc-sub">Summary</h3>
              <p>{notes.data.summary}</p>
            </section>
          ) : null}
          <ActionList items={notes.data.items} onJump={onJump} />
        </>
      ) : null}
    </div>
  );
}

function ActionList({ items, onJump }: { items: MeetingNoteItem[]; onJump: (ms: number) => void }) {
  const actions = items.filter((i) => i.kind === 'action');
  const decisions = items.filter((i) => i.kind === 'decision');
  const item = (i: (typeof items)[number], n: number) => (
    <li key={`${i.kind}-${n}`} className="sc-act" data-testid={i.kind === 'action' ? 'meeting-action-item' : 'meeting-decision'}>
      <span className="sc-act-text">{i.text}</span>
      <span className="sc-act-meta">
        {i.ownerName ? <span>{i.ownerName}</span> : null}
        {i.due ? <span>due {i.due}</span> : null}
        <button type="button" className="btn s" onClick={() => onJump(i.atMs)} title="Go to this moment in the transcript">{clockWords(i.atMs)}</button>
      </span>
    </li>
  );
  return (
    <>
      <section>
        <h3 className="sc-sub">Action items {actions.length}</h3>
        {actions.length === 0 ? <p className="sc-note" data-testid="meeting-actions-empty">No action items were found in this meeting.</p> : <ul className="sc-acts">{actions.map(item)}</ul>}
      </section>
      {decisions.length > 0 ? (
        <section>
          <h3 className="sc-sub">Decisions {decisions.length}</h3>
          <ul className="sc-acts">{decisions.map(item)}</ul>
        </section>
      ) : null}
    </>
  );
}

export function MeetingThreadDetail({ meetingId, onBack }: { meetingId: string; onBack: () => void }) {
  const overview = useQuery(`schedule-meeting-overview:${meetingId}`, () => fetchMeetingOverview(meetingId));
  const narrow = useNarrow();
  const [tab, setTab] = useState<Tab>('chat');
  const [mark, setMark] = useState<number | null>(null);
  useEffect(() => {
    setTab('chat');
    setMark(null);
  }, [meetingId]);
  const back = <button type="button" className="btn s" onClick={onBack} data-testid="meeting-detail-back">‹ Calendar</button>;
  if (overview.status === 'loading') {
    return (
      <div className="sc-detail" data-testid="meeting-detail">
        <PageHeader title="Meeting" actions={back} inline />
        <SkeletonRows rows={5} label="Loading the meeting" />
      </div>
    );
  }
  if (overview.status === 'error') {
    return (
      <div className="sc-detail" data-testid="meeting-detail" role="alert">
        <PageHeader title="Meeting" actions={back} inline />
        <EmptyState icon={PhoneIcon} title={isMissing(overview.error) ? 'This meeting is not available' : 'This meeting could not be loaded'} {...(isMissing(overview.error) || (isApiError(overview.error) && overview.error.status === 403) ? {} : { action: { label: 'Try again', onClick: overview.reload } })}>
          {readFailure(overview.error)}
        </EmptyState>
      </div>
    );
  }
  const o = overview.data;
  const live = o.meeting.state === 'live';
  const jump = (ms: number): void => {
    setMark(ms);
    if (narrow) setTab('transcript');
  };
  const chat = <Chat overview={o} />;
  const transcript = <TranscriptView meetingId={o.meeting.id} organizerCopy={readsOrganizerCopy(o)} mark={mark} onMark={setMark} live={live} />;
  const actions = <Actions overview={o} onJump={jump} />;
  const actionCount = o.actionItemCount;
  return (
    <div className="sc-detail" data-testid="meeting-detail" data-meeting-id={o.meeting.id}>
      <PageHeader
        title={o.meeting.title}
        description={
          <span data-testid="meeting-detail-facts">
            <time dateTime={o.meeting.startedAt} data-vt-mask>{searchStamp(o.meeting.startedAt)}</time>
            {` · ${lengthWords(o.durationSeconds)} · ${peopleWords(o.people.length)}`}
            {o.channelName ? ` · # ${o.channelName}` : ''}
          </span>
        }
        actions={back}
        inline
      />
      {narrow ? (
        <>
          {/* on a phone the three parts are tabs: a full-width segmented bar, each part named, the action count beside its name */}
          <div className="sc-seg" role="tablist" aria-label="Meeting thread" data-testid="meeting-detail-tabs">
            {([
              { id: 'chat', label: 'Chat' },
              { id: 'transcript', label: 'Transcript' },
              { id: 'actions', label: 'Action items' },
            ] as Array<{ id: Tab; label: string }>).map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={`sc-seg-tab ${tab === t.id ? 'on' : ''}`} onClick={() => setTab(t.id)} data-testid={`meeting-detail-tab-${t.id}`}>
                {t.label}
                {t.id === 'actions' && actionCount > 0 ? <span className="sc-seg-count">{actionCount}</span> : null}
              </button>
            ))}
          </div>
          <div className="sc-detail-body" role="tabpanel">
            {tab === 'chat' ? chat : null}
            {tab === 'transcript' ? transcript : null}
            {tab === 'actions' ? actions : null}
          </div>
        </>
      ) : (
        // on a computer all three are in view at once: the action items above the chat on the left, the transcript on the right (three columns on a wide screen)
        <div className="sc-panes" data-testid="meeting-detail-panes">
          <section className="sc-pane sc-pane-actions" aria-labelledby="sc-pane-actions-h" data-testid="meeting-pane-actions">
            <h3 className="sc-pane-h" id="sc-pane-actions-h">Action items{actionCount > 0 ? <span className="sc-seg-count">{actionCount}</span> : null}</h3>
            <div className="sc-pane-body">{actions}</div>
          </section>
          <section className="sc-pane sc-pane-chat" aria-labelledby="sc-pane-chat-h" data-testid="meeting-pane-chat">
            <h3 className="sc-pane-h" id="sc-pane-chat-h">Chat during the meeting</h3>
            <div className="sc-pane-body">{chat}</div>
          </section>
          <section className="sc-pane sc-pane-transcript" aria-labelledby="sc-pane-transcript-h" data-testid="meeting-pane-transcript">
            <h3 className="sc-pane-h" id="sc-pane-transcript-h">Transcript</h3>
            <div className="sc-pane-body">{transcript}</div>
          </section>
        </div>
      )}
    </div>
  );
}
