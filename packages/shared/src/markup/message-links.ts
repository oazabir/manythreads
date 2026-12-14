import { findCodeRanges } from './code.ts';

/*
 * A link to a message or a thread of this site (owner request, 2026-12-14). It is either what "Copy link" gives
 * (`/open?channel=..&message=..[&root=..]`) or the address bar of a conversation (`/t/<team>/c/<name>?message=..`). A posted message keeps it
 * without the site's address, the web client draws it as "message in #dev", and a bot reads what it points at with `messages.read`.
 */

export interface MessageLink {
  messageId: string;
  /** The first message of the thread the link opens, when it opens one. */
  threadRootId: string | null;
  /** The link names the thread itself, not one reply in it. */
  wholeThread: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONVERSATION = /^\/t\/[^/]+\/(?:(?:c|dm)\/[^/]+|chat(?:\/[^/]+)?)\/?$/;
const MAX_LINK = 2_048;

/** The message a relative link of this site points at, or null when it is not a link to a message or a thread. */
export function parseMessageLink(href: string): MessageLink | null {
  if (href.length > MAX_LINK || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/\\')) return null;
  let url: URL;
  try {
    url = new URL(href, 'https://site.invalid');
  } catch {
    return null;
  }
  const p = url.searchParams;
  const id = (v: string | null | undefined): string | null => (v && UUID.test(v) ? v.toLowerCase() : null);
  let message: string | null;
  let root: string | null;
  if (url.pathname === '/open') {
    message = id(p.get('message'));
    root = id(p.get('root'));
  } else if (CONVERSATION.test(url.pathname)) {
    const panel = p.get('panel');
    root = id(panel?.startsWith('thread:') ? panel.slice('thread:'.length) : p.get('thread'));
    message = id(p.get('reply')) ?? id(p.get('message')) ?? root;
  } else return null;
  return message ? { messageId: message, threadRootId: root, wholeThread: root === message } : null;
}

/** A relative link to a message written bare in running text, matched at the start of `text`: how far it goes (a closing `.` or `,` is not part of it). */
const BARE = /^\/(?:open\?|t\/[^\s/?#]+\/(?:c|dm|chat)(?=[/?]))[^\s<>()`"'[\]]*/;
const TRAILING = /[.,;:!?*_~]+$/;
export function bareMessageLinkAt(text: string): { href: string; link: MessageLink } | null {
  const m = BARE.exec(text);
  if (!m) return null;
  const href = m[0].replace(TRAILING, '');
  const link = parseMessageLink(href);
  return link ? { href, link } : null;
}

/**
 * Takes the site's address off every link to a message or a thread of this site, so that a posted message carries a relative link. Code, other
 * sites and other pages of this site are left as written.
 */
export function relativizeMessageLinks(body: string, siteUrl: string): string {
  let site: string;
  try {
    site = new URL(siteUrl).origin;
  } catch {
    return body;
  }
  if (!body.toLowerCase().includes(`${site.toLowerCase()}/`)) return body;
  const code = findCodeRanges(body);
  const escaped = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return body.replace(new RegExp(`${escaped}(/[^\\s<>()\`"'\\[\\]]*)`, 'gi'), (whole: string, rest: string, at: number) => {
    if (code.some((c) => at >= c.start && at < c.end)) return whole;
    const href = rest.replace(TRAILING, '');
    return parseMessageLink(href) ? rest : whole;
  });
}
