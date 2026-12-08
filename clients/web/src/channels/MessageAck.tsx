import { useRef, useState } from 'react';
import type { ChannelMessage, MessageAuthor } from '@manythreads/shared';
import { isApiError } from '../api/client';
import { listMessageAcks } from '../api/endpoints';
import { useQuery } from '../app/useQuery';
import { Avatar } from '../components/ui';
import { CheckIcon } from '../shell/icons';
import { useDismiss } from '../shell/useDismiss';
import { usePopoverAbove } from '../shell/usePopoverSide';
import { channelStore } from './store';
import type { People } from './hooks';
import { clock } from './format';
import { ackButtonText, ackFailureText, ackLine, ackOf, messageLabel, messageLabelName } from './priority';

/*
 * What a message that carries a Message priority mark shows (P49-01): the IMPORTANT or URGENT label beside the time, and, when the sender asked for an
 * acknowledgement, a line under the text with the Acknowledge button, how many have acknowledged with up to five faces, and a click on the count opens who they
 * are. The author sees "Waiting for acknowledgement" while nobody has. A deleted message shows none of this (the row does not draw it).
 */

/** The small label beside the time of a marked message. */
export function PriorityLabel({ message }: { message: ChannelMessage }) {
  const p = message.meta.priority;
  const text = messageLabel(p);
  if (!p || !text) return null;
  return (
    <span className={`mp-label ${p.level}`} title={messageLabelName(p)} data-testid="priority-label" data-level={p.level}>
      {text}
    </span>
  );
}

const isBotLike = (a: MessageAuthor): boolean => a.kind === 'bot' || a.kind === 'system';

function Faces({ authors, people }: { authors: readonly MessageAuthor[]; people: People }) {
  return (
    <span className="mp-faces" aria-hidden="true">
      {authors.slice(0, 5).map((a) => {
        const person = isBotLike(a) ? undefined : people.byActor(a.actorId);
        return person ? (
          <Avatar key={a.actorId} name={a.displayName} avatar={person.avatar} personId={person.personId} />
        ) : (
          <Avatar key={a.actorId} name={a.displayName} kind={isBotLike(a) ? 'agent' : 'person'} />
        );
      })}
    </span>
  );
}

/** The line under a message that asked for an acknowledgement. */
export function AckBar({ message: m, own, people }: { message: ChannelMessage; own: boolean; people: People }) {
  const ack = ackOf(m);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useDismiss(open, () => setOpen(false), box);
  if (!ack) return null;
  const press = async (on: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await channelStore.setAck(m.channelId, m.threadRootId, m.id, on);
    } catch (e) {
      setError(ackFailureText(isApiError(e) ? e : null));
    } finally {
      setBusy(false);
    }
  };
  const line = ackLine(ack, own);
  return (
    <div className="mp-ack" data-testid="message-ack" data-count={ack.count} data-mine={ack.mine}>
      {ack.mine ? (
        <>
          <span className="mp-acked" data-testid="ack-done"><CheckIcon /> {ackButtonText(true)}</span>
          <button type="button" className="link-btn quiet" disabled={busy} onClick={() => void press(false)} data-testid="ack-undo">Undo</button>
        </>
      ) : (
        <button type="button" className="btn s mp-ack-btn" disabled={busy} onClick={() => void press(true)} data-testid="ack-button">{ackButtonText(false)}</button>
      )}
      {ack.people.length > 0 ? <Faces authors={ack.people} people={people} /> : null}
      {line !== null ? (
        <span className="mp-ack-who" ref={box}>
          {ack.count > 0 ? (
            <button type="button" className="link-btn mp-count" aria-haspopup="dialog" aria-expanded={open} title="Show who acknowledged" onClick={() => setOpen((o) => !o)} data-testid="ack-count">
              {line}
            </button>
          ) : (
            <span className="mp-waiting" data-testid="ack-waiting">{line}</span>
          )}
          {open ? <AckList message={m} count={ack.count} onClose={() => setOpen(false)} /> : null}
        </span>
      ) : null}
      {error ? <span className="mp-ack-error" role="alert">{error}</span> : null}
    </div>
  );
}

/** Everyone who acknowledged, oldest first, with the time each pressed (the same list for the author and for any reader). */
function AckList({ message, count, onClose }: { message: ChannelMessage; count: number; onClose: () => void }) {
  // `count` is part of the key: someone acknowledging while the list is open reads it again
  const list = useQuery(`acks:${message.id}:${count}`, () => listMessageAcks(message.channelId, message.id));
  const ref = useRef<HTMLDivElement>(null);
  const above = usePopoverAbove(ref);
  const items = list.status === 'ok' ? list.data.items : [];
  return (
    <div ref={ref} className={`vpop mp-list ${above ? 'vpop-up' : ''}`} role="dialog" aria-label="Acknowledged by" data-testid="ack-list">
      <div className="vpop-head">
        <b>Acknowledged by</b>
        <button type="button" className="link-btn quiet" onClick={onClose}>Close</button>
      </div>
      {list.status === 'loading' ? <p className="vpop-note">Loading…</p> : null}
      {list.status === 'error' ? <p className="vpop-note" role="alert">Could not load the list. Try again.</p> : null}
      {list.status === 'ok' && items.length === 0 ? <p className="vpop-note">Nobody has acknowledged yet.</p> : null}
      {items.length > 0 ? (
        <ul className="vpop-list">
          {items.map((a) => (
            <li key={a.person.actorId} className="vpop-item mp-list-item" data-testid="ack-entry">
              <Avatar name={a.person.displayName} kind={isBotLike(a.person) ? 'agent' : 'person'} />
              <span className="mp-list-name">{a.person.displayName}</span>
              <time dateTime={a.at} data-vt-mask>{clock(a.at)}</time>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
