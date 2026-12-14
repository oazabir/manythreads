import { memo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { CustomEmoji } from '@manythreads/shared';
import { splitCustomEmoji, useCustomEmoji } from './customEmoji';
import { CustomEmojiImg } from './EmojiGlyph';
import { usePeople } from './hooks';
import { parseInline, parseMarkdown, type Block, type Inline } from './markdown';
import { isLongHash } from './displayText';
import { parseMessageLink } from '@manythreads/shared';
import { MessageRef, splitMessageRefs } from './MessageRef';

/** Parsed messages by their text: scrolling back over a row does not parse it again. Bounded, oldest out first. */
const parsed = new Map<string, Block[]>();
function read(source: string): Block[] {
  const hit = parsed.get(source);
  if (hit) return hit;
  const tree = parseMarkdown(source);
  parsed.set(source, tree);
  if (parsed.size > 3_000) parsed.delete(parsed.keys().next().value as string);
  return tree;
}

/** Draws the number of a citation in place of `[3]` in the text of an answer (`Answer.tsx`); everything else in the message is as written. */
export type CitationMarker = (n: number, key: string) => ReactNode;

const MARKER = /\[(\d{1,3})\]/g;
const NONE: ReadonlySet<number> = new Set();

/** Splits a run of text at `[n]` markers; linear in the text (one pass, no backtracking). */
function withMarkers(text: string, marker: CitationMarker, key: string, cited: ReadonlySet<number>): ReactNode {
  const out: ReactNode[] = [];
  let last = 0;
  let count = 0;
  for (const m of text.matchAll(MARKER)) {
    const n = Number(m[1]);
    // only the answer's own numbers are markers; any other `[n]` stays the text it was written as
    if (!cited.has(n)) continue;
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    out.push(marker(n, `${key}m${count}`));
    count += 1;
    last = at + m[0].length;
  }
  if (count === 0) return text;
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** The host of an http(s) address, lower case, without `www.`; null for anything else. */
const hostOf = (href: string): string | null => {
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase().replace(/^www\./, '') : null;
  } catch {
    return null;
  }
};
/** The text of a label, with the formatting taken off. */
const plain = (nodes: Inline[]): string => nodes.map((n) => (n.t === 'text' || n.t === 'code' ? n.v : n.t === 'br' ? ' ' : 'c' in n ? plain(n.c) : '')).join('');
/** The host a label says it points to ("https://bank.example/login", "bank.example"), or null when the label is not an address. */
const hostClaimedBy = (label: string): string | null => {
  const m = /^\s*(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?\s*$/i.exec(label);
  return m?.[1] ? m[1].toLowerCase().replace(/^www\./, '') : null;
};

/** The workspace's custom emoji while one message is being drawn (set by `Markdown` just before it draws, read by `inline`; drawing does not yield in between). */
let drawing: ReadonlyMap<string, CustomEmoji> = new Map();

/** A run of text with the known `:name:` tokens drawn as their pictures; text with none is the string itself. */
function withEmoji(text: string, key: string): ReactNode {
  const pieces = splitCustomEmoji(text, drawing);
  if (pieces.length === 1 && typeof pieces[0] === 'string') return text;
  return <span key={key}>{pieces.map((p, i) => (typeof p === 'string' ? p : <CustomEmojiImg key={`${key}e${i}`} id={p.id} name={p.name} />))}</span>;
}

/** Draws what `markdown.ts` read. Only React elements: message text never becomes HTML. External links open safely. */
function inline(nodes: Inline[], teamSlug: string | null, key = '', marker?: CitationMarker, cited: ReadonlySet<number> = NONE): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}${i}`;
    switch (n.t) {
      case 'text': {
        if (marker) return <span key={k} className="an-run">{withMarkers(n.v, marker, k, cited)}</span>;
        // a bot that names a message by its id gets a link to it, not the id (P42-05)
        const parts = splitMessageRefs(n.v);
        if (parts.length > 1 || parts[0] !== undefined && 'messageId' in parts[0]) {
          return (
            <span key={k}>
              {parts.map((part, j) => ('messageId' in part ? <MessageRef key={`${k}.${j}`} messageId={part.messageId} /> : <span key={`${k}.${j}`}>{drawing.size === 0 ? part.text : withEmoji(part.text, `${k}.${j}`)}</span>))}
            </span>
          );
        }
        return drawing.size === 0 ? n.v : withEmoji(n.v, k);
      }
      case 'br':
        return <br key={k} />;
      case 'code':
        // a commit hash is drawn short ("8ac36456…") by CSS; the whole value stays in the text, so it is what a selection copies, and in the tooltip
        return isLongHash(n.v) ? <code key={k} className="md-hash" title={n.v}>{n.v}</code> : <code key={k}>{n.v}</code>;
      case 'strong':
        return <strong key={k}>{inline(n.c, teamSlug, `${k}.`, marker, cited)}</strong>;
      case 'em':
        return <em key={k}>{inline(n.c, teamSlug, `${k}.`, marker, cited)}</em>;
      case 'del':
        return <del key={k}>{inline(n.c, teamSlug, `${k}.`, marker, cited)}</del>;
      case 'link': {
        const local = n.href.startsWith('/');
        // a bare link to a message or a thread says where it leads; one with words of its own keeps them
        const ref = local && plain(n.c) === n.href ? parseMessageLink(n.href) : null;
        if (ref) return <MessageRef key={k} messageId={ref.messageId} thread={ref.wholeThread} />;
        if (local) return <Link key={k} to={n.href}>{inline(n.c, teamSlug, `${k}.`, marker, cited)}</Link>;
        // A label that reads like an address of another place ("https://bank.example") over a link to somewhere else shows where the link goes.
        const real = hostOf(n.href);
        const claimed = hostClaimedBy(plain(n.c));
        const spoof = claimed !== null && real !== null && claimed !== real && !claimed.endsWith(`.${real}`) && !real.endsWith(`.${claimed}`);
        return (
          <a key={k} href={n.href} title={n.href} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" data-spoof={spoof ? 'true' : undefined}>
            {inline(n.c, teamSlug, `${k}.`, marker, cited)}
            {spoof ? <span className="md-linkhost"> ({real})</span> : null}
          </a>
        );
      }
      case 'mention':
        return <MentionChip key={k} handle={n.handle} />;
      case 'channel':
        return teamSlug ? (
          <Link key={k} className="chref" to={`/t/${encodeURIComponent(teamSlug)}/c/${encodeURIComponent(n.name.toLowerCase())}`}>{`#${n.name}`}</Link>
        ) : (
          <span key={k} className="chref">{`#${n.name}`}</span>
        );
    }
  });
}

/**
 * One line of text with its links, code and emphasis drawn (a to-do item, P42-05): no headings, lists or blocks. `links: false` leaves a link as its words, for text that already sits
 * inside a link of its own (a to-do item that opens its card).
 */
export const InlineText = memo(function InlineText({ text, teamSlug = null, links = true }: { text: string; teamSlug?: string | null; links?: boolean }) {
  const nodes = parseInline(text.replace(/\s*\n\s*/g, ' ').trim());
  return <>{inline(links ? nodes : unlink(nodes), teamSlug)}</>;
});

function unlink(nodes: Inline[]): Inline[] {
  return nodes.flatMap((n): Inline[] => {
    if (n.t === 'link') return unlink(n.c);
    if (n.t === 'strong' || n.t === 'em' || n.t === 'del') return [{ ...n, c: unlink(n.c) }];
    return [n];
  });
}

/** An @mention chip: a bot of the team is drawn in the agent colour, a person (and @channel, @here, a group) in the person colour. */
function MentionChip({ handle }: { handle: string }) {
  const bot = usePeople().isBotHandle(handle);
  return <span className={bot ? 'm m-bot' : 'm'} data-mention={handle.toLowerCase()}>{`@${handle}`}</span>;
}

/** A code block: the language label, a Copy button, and the code in monospace that scrolls sideways instead of wrapping. */
function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1_500);
      } catch {
        // the clipboard may be blocked; the text stays selectable in the block
      }
    })();
  };
  return (
    <div className="md-codeblock" data-testid="md-codeblock">
      <div className="md-codebar">
        <span className="md-codelang">{lang || 'text'}</span>
        <button type="button" className="md-copy" onClick={copy} aria-label="Copy code" data-testid="md-copy">{copied ? 'Copied' : 'Copy'}</button>
      </div>
      <pre className="md-code" data-lang={lang || undefined} tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** What a tick does when the text may be edited: the number of the box among all the boxes of the text, and the new state. */
export type TaskToggle = (nth: number, checked: boolean) => void;

/** The words of an item without its marks, for the name a screen reader gives its checkbox. */
function plainText(list: Inline[]): string {
  return list
    .map((n): string => {
      switch (n.t) {
        case 'text':
        case 'code':
          return n.v;
        case 'br':
          return ' ';
        case 'strong':
        case 'em':
        case 'del':
        case 'link':
          return plainText(n.c);
        case 'mention':
          return `@${n.handle}`;
        case 'channel':
          return `#${n.name}`;
      }
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function blocks(list: Block[], teamSlug: string | null, marker?: CitationMarker, cited: ReadonlySet<number> = NONE, toggle?: TaskToggle, counter: { n: number } = { n: 0 }, busy = false): ReactNode[] {
  return list.map((b, i) => {
    switch (b.t) {
      case 'p':
        return <p key={i}>{inline(b.c, teamSlug, '', marker, cited)}</p>;
      case 'heading':
        return <p key={i} className="md-heading" data-level={b.level}>{inline(b.c, teamSlug, '', marker, cited)}</p>;
      case 'code':
        return <CodeBlock key={i} lang={b.lang} code={b.v} />;
      case 'quote':
        return <blockquote key={i}>{blocks(b.c, teamSlug, marker, cited, toggle, counter, busy)}</blockquote>;
      case 'list': {
        if (b.checks) {
          const done = b.checks.filter((c) => c === true).length;
          const total = b.checks.filter((c) => c !== null).length;
          return (
            <div key={i} className="md-tasklist" data-testid="md-tasklist" aria-busy={busy || undefined}>
              <p className="md-taskcount">{done} of {total} done</p>
              <ul className="md-tasks">
                {b.items.map((it, j) => {
                  const box = b.checks?.[j] ?? null;
                  const nth = box === null ? -1 : counter.n++;
                  return (
                    <li key={j} className={box === true ? 'md-task done' : 'md-task'} data-checked={box === null ? undefined : String(box)}>
                      {box === null ? null : (
                        <input
                          type="checkbox"
                          className="md-task-box"
                          checked={box}
                          disabled={!toggle}
                          aria-busy={busy || undefined}
                          onChange={(e) => {
                            // a box stays focusable while a tick is saved (a disabled one would drop the keyboard's place); a second click waits
                            if (!busy) toggle?.(nth, e.target.checked);
                          }}
                          aria-label={`${box ? 'Done' : 'Not done'}: ${plainText(it) || 'item'}`}
                        />
                      )}
                      <span className="md-task-text">{inline(it, teamSlug, '', marker, cited)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        }
        const items = b.items.map((it, j) => <li key={j}>{inline(it, teamSlug, '', marker, cited)}</li>);
        return b.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
      }
    }
  });
}

export const Markdown = memo(function Markdown({ source, teamSlug = null, marker, cited, toggle, busy = false }: { source: string; teamSlug?: string | null; marker?: CitationMarker; /** The citation numbers a `[n]` may become; none when absent. */ cited?: ReadonlySet<number>; /** When given, the boxes of a task list can be ticked; each tick calls it. Absent: the boxes are shown, not changeable. */ toggle?: TaskToggle; /** A tick is being saved: the boxes say so and ignore a second click, but keep the keyboard's place. */ busy?: boolean }) {
  const { byName } = useCustomEmoji();
  drawing = byName;
  return <div className="md">{blocks(read(source), teamSlug, marker, cited, toggle, undefined, busy)}</div>;
});
