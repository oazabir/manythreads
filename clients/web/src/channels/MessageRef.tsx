import { useQuery } from '../app/useQuery';
import { fetchMessagePlace } from '../api/endpoints';
import { useOpenMessage } from '../shell/messageLink';

/** "message 01a20ea4-c3e5-4d5f-9a64-0f2f5c2a7b11": a bot names a message by its id. (The word before the id is part of what is replaced by the link.) */
export const MESSAGE_REF = /\b(?:message|msg)\s+`?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})`?/gi;

export type RefPart = { text: string } | { messageId: string };

/** A text cut at each "message <id>": the words around it, and the ids. One part (no id) when there is none. */
export function splitMessageRefs(text: string): RefPart[] {
  if (!/\b(?:message|msg)\s/i.test(text)) return [{ text }];
  const parts: RefPart[] = [];
  let at = 0;
  for (const m of text.matchAll(MESSAGE_REF)) {
    const from = m.index ?? 0;
    if (from > at) parts.push({ text: text.slice(at, from) });
    parts.push({ messageId: (m[1] ?? '').toLowerCase() });
    at = from + m[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts.length > 0 ? parts : [{ text }];
}

/**
 * A message a bot named by its id, as a link: "message in #video-check" (a direct message or a chat: "message in a conversation"). A message the reader may not open, or that is gone,
 * is "a message you cannot open", and nothing else about it is said: the server answers both the same way.
 */
export function MessageRef({ messageId, thread = false }: { messageId: string; thread?: boolean }) {
  const place = useQuery(`message-place:${messageId}`, () => fetchMessagePlace(messageId));
  const open = useOpenMessage();
  const what = thread ? 'thread' : 'message';
  if (place.status === 'loading') return <span className="md-msgref" data-state="loading">{what}</span>;
  if (place.status === 'error') return <span className="md-msgref md-msgref-gone" data-testid="message-ref-gone" data-state="gone">{`a ${what} you cannot open`}</span>;
  const p = place.data;
  const where = p.channelKind === 'channel' && p.channelName ? `#${p.channelName}` : p.channelKind === 'meeting' ? 'a meeting' : 'a conversation';
  return (
    <button
      type="button"
      className="md-msgref md-msgref-link"
      data-testid="message-ref"
      data-state="ok"
      onClick={() => void open({ channelId: p.channelId, channelKind: p.channelKind, channelName: p.channelName, teamId: p.teamId, messageId, threadRootId: thread ? messageId : p.threadRootId })}
    >
      {`${what} in ${where}`}
    </button>
  );
}
