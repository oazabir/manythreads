/*
 * Messages first (P51). When the page opens on a conversation, what is not needed to show its messages waits until they are on the screen: the server is
 * one process, and thirty requests arriving together made the messages many times slower than they are on their own.
 */

/** The longest anything waits: a conversation that cannot be shown must not keep the rest of the page empty. */
const LATEST_MS = 4_000;
const CONVERSATION = /^\/t\/[^/]+\/(c|dm)\//;
/**
 * Reads that only fill badges, counts, side lists and the admin's bars. None of them is needed to draw a message. Not here: what decides whether a header
 * button is drawn at all (the bell, Bookmarks), or the header would move under the pointer when it arrived.
 */
const AFTER_CONTENT = [
  /^\/api\/admin\/attention$/,
  /^\/api\/teams\/[^/?]+\/hermes\/connections$/,
  /^\/api\/teams\/[^/?]+\/threads\/(counts|running)$/,
  /^\/api\/teams\/[^/?]+\/approvals\/summary$/,
  /^\/api\/teams\/[^/?]+\/bots\/brain\/conversations(\?|$)/,
  /^\/api\/notifications(\?|$)/,
  /^\/api\/notifications\/levels$/,
  /^\/api\/read-state\/summary$/,
  /^\/api\/meetings\/(spaces|live)$/,
  /^\/api\/templates$/,
];

let drawn = false;
let gate: Promise<void> | null = null;
let open: (() => void) | null = null;

/** The messages are on the screen: everything that waited goes now. */
export function contentDrawn(): void {
  drawn = true;
  open?.();
}

/** Resolves at once, unless the page is still opening a conversation. */
export function whenContentDrawn(): Promise<void> {
  if (drawn || typeof window === 'undefined' || !CONVERSATION.test(window.location?.pathname ?? '')) return Promise.resolve();
  gate ??= new Promise<void>((resolve) => {
    const late = setTimeout(() => contentDrawn(), LATEST_MS);
    open = () => {
      clearTimeout(late);
      resolve();
    };
  });
  return gate;
}

/** For the read cache: a promise when this read should wait for the messages. */
export function holdUntilDrawn(url: string): Promise<void> | null {
  if (drawn || typeof window === 'undefined' || !CONVERSATION.test(window.location?.pathname ?? '')) return null;
  return AFTER_CONTENT.some((r) => r.test(url)) ? whenContentDrawn() : null;
}
