import { useEffect, useMemo, useState } from 'react';
import hljs from 'highlight.js/lib/common';
import clojure from 'highlight.js/lib/languages/clojure';
import cmake from 'highlight.js/lib/languages/cmake';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import elixir from 'highlight.js/lib/languages/elixir';
import gradle from 'highlight.js/lib/languages/gradle';
import groovy from 'highlight.js/lib/languages/groovy';
import haskell from 'highlight.js/lib/languages/haskell';
import latex from 'highlight.js/lib/languages/latex';
import nginx from 'highlight.js/lib/languages/nginx';
import powershell from 'highlight.js/lib/languages/powershell';
import properties from 'highlight.js/lib/languages/properties';
import protobuf from 'highlight.js/lib/languages/protobuf';
import scala from 'highlight.js/lib/languages/scala';
import { fileSize } from '../channels/format';
import type { ViewerProps } from '../kernel/viewers';
import { ViewerBar } from './common';
import { languageFor } from './languages';
import { TEXT_LIMIT } from './textual';

const MORE = { clojure, cmake, dart, dockerfile, elixir, gradle, groovy, haskell, latex, nginx, powershell, properties, protobuf, scala };
for (const [name, def] of Object.entries(MORE)) hljs.registerLanguage(name, def);

/** Above this the text is shown without colour: highlighting is linear but a megabyte of spans is not worth it. */
const HIGHLIGHT_LIMIT = 300_000;
/** The most lines drawn at once. */
export const LINE_LIMIT = 20_000;
const WRAP_KEY = 'manythreads.viewer.wrap';

/** Highlighted HTML (highlight.js escapes the source; the markup it adds is span tags with class names only). */
export function highlight(text: string, path: string): { html: string; language: string | null } {
  const language = languageFor(path, text);
  if (!language || text.length > HIGHLIGHT_LIMIT) return { html: escapeHtml(text), language };
  return { html: hljs.highlight(text, { language, ignoreIllegals: true }).value, language };
}

const escapeHtml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Highlighted HTML cut into lines: a span that crosses a line end (a block comment) is closed there and opened again on the next line. */
export function splitLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let line = '';
  for (const part of html.split(/(<span[^>]*>|<\/span>|\n)/)) {
    if (part === '\n') {
      lines.push(line + '</span>'.repeat(open.length));
      line = open.join('');
      continue;
    }
    if (part.startsWith('<span')) open.push(part);
    else if (part === '</span>') open.pop();
    line += part;
  }
  // the end of the last line is not the start of another
  if (line !== open.join('') || lines.length === 0) lines.push(line + '</span>'.repeat(open.length));
  return lines;
}

/** The start of a text that is drawn, and whether anything was left out. */
export function shownPart(text: string): { text: string; cut: boolean } {
  let end = Math.min(text.length, TEXT_LIMIT);
  for (let at = -1, n = 0; n < LINE_LIMIT; n++) {
    at = text.indexOf('\n', at + 1);
    if (at < 0 || at >= end) break;
    if (n === LINE_LIMIT - 1) end = at + 1;
  }
  return { text: text.slice(0, end), cut: end < text.length };
}

const storedWrap = (): boolean => {
  try {
    return localStorage.getItem(WRAP_KEY) === '1';
  } catch {
    return false;
  }
};

/** Text and source code, read-only: highlighted, numbered lines, wrap and copy. */
export default function CodeViewer({ path, text = '', truncated }: ViewerProps) {
  const shown = useMemo(() => shownPart(text.replace(/\r\n/g, '\n')), [text]);
  const { html, language, count } = useMemo(() => {
    const done = highlight(shown.text, path);
    const lines = splitLines(done.html);
    return { language: done.language, count: lines.length, html: lines.map((l) => `<span class="cl">${l}\n</span>`).join('') };
  }, [shown.text, path]);
  const [wrap, setWrap] = useState(storedWrap);
  const [copied, setCopied] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 2_000);
    return () => window.clearTimeout(t);
  }, [copied]);
  const toggleWrap = (): void => {
    setWrap(!wrap);
    try {
      localStorage.setItem(WRAP_KEY, wrap ? '0' : '1');
    } catch {
      // the choice lasts while the file is open
    }
  };
  const copy = (): void => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(shown.text).then(() => setCopied('copied'), () => setCopied('failed'));
  };
  const partly = shown.cut || Boolean(truncated);
  return (
    <div className="vw code" data-testid="viewer-code" data-language={language ?? 'plain'} {...(wrap ? { 'data-wrap': '' } : {})}>
      <ViewerBar path={path}>
        <span className="vw-tag">{language ?? 'text'} · read-only</span>
        <button type="button" className="btn sm" aria-pressed={wrap} onClick={toggleWrap}>Wrap lines</button>
        <button type="button" className="btn sm" onClick={copy}>{copied === 'copied' ? 'Copied' : copied === 'failed' ? 'Could not copy' : 'Copy'}</button>
      </ViewerBar>
      {partly ? (
        <p className="vw-note" role="note" data-testid="viewer-truncated">
          Only the start of this file is shown{truncated?.size ? ` (it is ${fileSize(truncated.size)})` : ''}. Download it to read all of it.
        </p>
      ) : null}
      <pre className="code-pre" tabIndex={0} aria-label={`Source of ${path}`} data-digits={String(count).length}>
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
}
