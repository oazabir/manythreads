/*
 * Where a link in a Markdown page leads (P41-04). The editor does not follow links by itself, and the browser would read an address like `notes.md` against the
 * app's own address, so the viewer works the target out here: a web page, a heading of this page, or another file beside this one.
 */

export type LinkTarget = { kind: 'web'; href: string } | { kind: 'heading'; slug: string } | { kind: 'file'; path: string };

/** Folders of a team's files that a page names from the top (`pages/changelog.md`), whatever folder the page itself is in. */
const TOP = new Set(['pages', 'memory', 'bots', 'skills', 'routines', 'knowledge', 'channels', 'apps']);

const decoded = (part: string): string => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/** What a heading is called in a link: its words in lower case, joined by hyphens, as GitHub does it. */
export const headingSlug = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');

/** The heading a `#slug` link means: a second heading with the same words is `slug-1`, a third `slug-2`. */
export function findHeading<T extends { textContent: string | null }>(headings: Iterable<T>, slug: string): T | null {
  const seen = new Map<string, number>();
  for (const heading of headings) {
    const base = headingSlug(heading.textContent ?? '');
    const before = seen.get(base) ?? 0;
    seen.set(base, before + 1);
    if ((before === 0 ? base : `${base}-${before}`) === slug) return heading;
  }
  return null;
}

/** `team` is false for Personal files, which have no folders that are named from the top. */
export function linkTarget(href: string, fromPath: string, team = true): LinkTarget | null {
  const value = href.trim();
  if (value === '') return null;
  if (value.startsWith('#')) return value.length > 1 ? { kind: 'heading', slug: decoded(value.slice(1)).toLowerCase() } : null;
  if (/^(https?|mailto):/i.test(value)) return { kind: 'web', href: value };
  // any other kind of address (`javascript:`, `data:`, `file:`) and one that names a host without saying how
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//') || value.includes('\\')) return null;
  // a path of this site: an address of the app
  if (value.startsWith('/')) return { kind: 'web', href: value };
  const parts = (value.split(/[?#]/)[0] ?? '').split('/').map(decoded);
  const out = team && TOP.has(parts[0] ?? '') ? [] : fromPath.split('/').slice(0, -1);
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (out.pop() === undefined) return null;
    } else out.push(part);
  }
  return out.length > 0 ? { kind: 'file', path: out.join('/') } : null;
}
