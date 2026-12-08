// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement, useCallback, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PageHeader } from '../src/components/PageHeader';
import { THREAD_TOOL_ORDER, ThreadTools, threadTools, type ThreadToolKey } from '../src/channels/ThreadTools';
import { headerBackFor } from '../src/shell/headerBack';
import { HeaderActionsContext, HeaderTitleSlotContext, PageHeaderRegistry } from '../src/shell/topic';

/*
 * One header pattern (P34-06): a page's title is the one h1 of the screen and sits in the shell's band with the tools on the right, like a channel's;
 * a top-level screen has no trail (owner, 2026-11-19, reversing P21-12's breadcrumb; its one-h1 test stays in page-header.test.ts); the thread's
 * controls are one row of icon buttons.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** The shell's band as Shell.tsx draws it: the slot for a page's h1, the fallback title while no page header is mounted, the tools on the right. */
function Band({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const [headers, setHeaders] = useState(0);
  const register = useCallback((d: 1 | -1) => setHeaders((n) => n + d), []);
  return createElement(
    PageHeaderRegistry.Provider,
    { value: register },
    createElement(
      HeaderTitleSlotContext.Provider,
      { value: slot },
      createElement(
        HeaderActionsContext.Provider,
        { value: actions },
        createElement(
          'header',
          { className: 'chead', 'data-testid': 'band' },
          createElement('div', { className: 'chead-place', ref: setSlot }),
          headers > 0 ? null : createElement('h1', { className: 'chead-title' }, 'Fallback'),
          createElement('div', { className: 'chead-tools' }, createElement('div', { className: 'chead-actions', ref: setActions })),
        ),
        createElement('section', { 'data-testid': 'content' }, children),
      ),
    ),
  );
}

const band = (): HTMLElement => document.querySelector('[data-testid="band"]') as HTMLElement;
const content = (): HTMLElement => document.querySelector('[data-testid="content"]') as HTMLElement;

describe('a page header inside the shell', () => {
  it('draws the page title as the one h1, in the band, in the channel header title style', () => {
    act(() => root.render(createElement(Band, null, createElement(PageHeader, { title: 'Search', description: 'Type in the search box.' }))));
    const h1s = document.querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0]?.textContent).toBe('Search');
    expect(band().contains(h1s[0]!)).toBe(true);
    expect(h1s[0]?.className).toContain('chead-title');
    // the description stays on the page, under the band
    expect(content().querySelector('.ph-desc')?.textContent).toBe('Type in the search box.');
    expect(band().querySelector('.ph-desc')).toBeNull();
  });

  it('puts the actions in the band on a wide screen', () => {
    act(() => root.render(createElement(Band, null, createElement(PageHeader, { title: 'Files', actions: createElement('button', { type: 'button' }, 'Upload') }))));
    expect(band().querySelector('.chead-actions button')?.textContent).toBe('Upload');
    // nothing is left on the page: no empty header row
    expect(content().querySelector('header')).toBeNull();
  });

  it('keeps the actions on the page on a phone, so the band stays one row', () => {
    const was = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
    try {
      act(() => root.render(createElement(Band, null, createElement(PageHeader, { title: 'Chat', actions: createElement('button', { type: 'button' }, 'Bot') }))));
      expect(band().querySelector('h1')?.textContent).toBe('Chat');
      expect(band().querySelector('.chead-actions button')).toBeNull();
      expect(content().querySelector('.ph-actions button')?.textContent).toBe('Bot');
    } finally {
      window.matchMedia = was;
    }
  });

  it('an inline header (a bot head with its avatar) stays where the screen draws it, still the one h1', () => {
    act(() => root.render(createElement(Band, null, createElement(PageHeader, { title: 'Brain', inline: true }))));
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(content().querySelector('h1')?.textContent).toBe('Brain');
    expect(band().querySelector('h1')).toBeNull();
  });

  it('outside the shell (settings and account frames) the header is drawn in place', () => {
    act(() => root.render(createElement(PageHeader, { title: 'Profile', description: 'How you appear.' })));
    expect(host.querySelectorAll('h1')).toHaveLength(1);
    expect(host.querySelector('header.ph h1.ph-title')?.textContent).toBe('Profile');
  });

  it('the shell draws its fallback title again once the page header is gone', () => {
    act(() => root.render(createElement(Band, null, createElement(PageHeader, { title: 'Boards' }))));
    expect([...document.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Boards']);
    act(() => root.render(createElement(Band, null, null)));
    expect([...document.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['Fallback']);
  });
});

describe('no trail on top-level screens', () => {
  const TOP = [
    '/t/eng/threads', '/t/eng/dms', '/t/eng/search', '/t/eng/chat', '/t/eng/activity', '/t/eng/files', '/t/eng/boards', '/t/eng/approvals', '/t/eng/bots',
    '/t/eng/projects', '/t/eng/proposals', '/t/eng/memory', '/t/eng/knowledge', '/t/eng/org', '/t/eng/jobs', '/t/eng/recipes', '/t/eng/agents', '/memory', '/files', '/',
  ];
  it('a top-level screen has no link back', () => {
    for (const p of TOP) expect(headerBackFor(p), p).toBeNull();
  });
  it('a screen inside a list keeps one link back to that list', () => {
    expect(headerBackFor('/t/eng/bots/brain')).toEqual({ label: 'Bots', to: '/t/eng/bots' });
    expect(headerBackFor('/t/eng/bots/brain/settings')).toEqual({ label: 'Bots', to: '/t/eng/bots' });
    expect(headerBackFor('/t/eng/bots/brain/chat')).toEqual({ label: 'Bots', to: '/t/eng/bots' });
    expect(headerBackFor('/t/eng/bots/new')).toEqual({ label: 'Bots', to: '/t/eng/bots' });
    expect(headerBackFor('/t/eng/chat/0194f0a0')).toEqual({ label: 'Bots', to: '/t/eng/bots' });
    expect(headerBackFor('/t/eng/proposals/p1')).toEqual({ label: 'Proposals', to: '/t/eng/proposals' });
    expect(headerBackFor('/t/eng/projects/p1')).toEqual({ label: 'Projects', to: '/t/eng/projects' });
  });
  it('the shell band draws no breadcrumb', () => {
    const src = readFileSync(join(__dirname, '../src/shell/Shell.tsx'), 'utf8');
    expect(src).not.toMatch(/Breadcrumb|className="crumbs"|crumbsFor/);
  });
});

describe('the thread pane controls', () => {
  it('the right panel: Follow and Open channel, then the panel\'s Expand and Close', () => {
    expect(threadTools({ variant: 'panel', canFollow: true, channelLink: true, channelInView: false })).toEqual(['follow', 'open-channel', 'overview']);
    // beside its own channel, Open channel would go nowhere
    expect(threadTools({ variant: 'panel', canFollow: true, channelLink: true, channelInView: true })).toEqual(['follow', 'overview']);
    // a thread in a direct message has no channel to open
    expect(threadTools({ variant: 'panel', canFollow: true, channelLink: false, channelInView: false })).toEqual(['follow', 'overview']);
    const panel = readFileSync(join(__dirname, '../src/kernel/panel/RightPanel.tsx'), 'utf8');
    const row = panel.slice(panel.indexOf('className="panel-tools"'));
    const at = (s: string): number => row.indexOf(s);
    expect(at('panel-tools-own')).toBeGreaterThan(0);
    expect(at('panel-tools-own')).toBeLessThan(at('panel-expand'));
    expect(at('panel-expand')).toBeLessThan(at('panel-close'));
  });

  it('the Threads page: Follow, Open channel and Overview', () => {
    expect(threadTools({ variant: 'main', canFollow: true, channelLink: true, channelInView: false })).toEqual(['follow', 'open-channel', 'overview']);
    // the bookmark (P36-08) is last, at the top right, in the panel and on the Threads page, on a server with bookmarks
    expect(threadTools({ variant: 'main', canFollow: true, channelLink: true, channelInView: false, canBookmark: true })).toEqual(['follow', 'open-channel', 'overview', 'bookmark']);
    expect(threadTools({ variant: 'panel', canFollow: true, channelLink: true, channelInView: true, canBookmark: true })).toEqual(['follow', 'overview', 'bookmark']);
    expect(threadTools({ variant: 'main', canFollow: false, channelLink: true, channelInView: true })).toEqual(['open-channel', 'overview']);
    // Summarise (P18-05) sits before the bookmark, which stays last
    expect(threadTools({ variant: 'panel', canFollow: true, channelLink: false, channelInView: false, canBookmark: true, canSummarise: true })).toEqual(['follow', 'overview', 'summarise', 'bookmark']);
  });

  it('every control is an icon button with a label and a tooltip, in one order, never a bordered text button', () => {
    const all: ThreadToolKey[] = [...THREAD_TOOL_ORDER];
    act(() =>
      root.render(
        createElement(
          MemoryRouter,
          null,
          createElement(ThreadTools, { tools: all, followed: true, busy: false, onFollow: () => undefined, channelHref: '/t/eng/c/dev?message=1', channelName: 'dev', railOpen: false, railId: 'r', onRail: () => undefined, bookmarked: true, onBookmark: () => undefined }),
        ),
      ),
    );
    // Follow, Overview and Bookmark stay in the row; Open channel, Summarise and the extra (the autoplay switch) are in the More menu (P42-03)
    const controls = [...host.querySelectorAll<HTMLElement>('button, a')];
    expect(controls.map((c) => c.getAttribute('aria-label'))).toEqual(['Follow thread', 'Show overview', 'Bookmark thread', 'More']);
    for (const c of controls) {
      expect(c.classList.contains('icon-btn'), c.outerHTML).toBe(true);
      expect(c.classList.contains('btn'), c.outerHTML).toBe(false);
      expect(c.getAttribute('title')).toBeTruthy();
      expect(c.querySelector('svg')).not.toBeNull();
      expect(c.textContent).toBe('');
    }
    expect(controls[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(controls[1]?.getAttribute('aria-expanded')).toBe('false');
    expect(controls[1]?.getAttribute('data-testid')).toBe('rail-toggle');
    expect(controls[2]?.getAttribute('aria-pressed')).toBe('true');
    expect(controls[2]?.getAttribute('data-testid')).toBe('thread-bookmark');
    expect(controls[3]?.getAttribute('aria-haspopup')).toBe('menu');
    expect(controls[3]?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[role="menu"]')).toBeNull();
    // the menu holds the rest: a link to the channel, Summarise, and what the caller passed as extra; a choice closes it
    act(() => controls[3]!.click());
    expect(controls[3]?.getAttribute('aria-expanded')).toBe('true');
    const items = [...host.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
    expect(items.map((i) => i.getAttribute('data-testid'))).toEqual(['thread-open-channel', 'thread-summarise']);
    expect(host.querySelector('[role="menu"]')?.textContent).toContain('Open in #dev');
    act(() => items[1]!.click());
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it('with no channel link and nothing extra there is no More button; with extra alone there is one', () => {
    const base = { followed: false, busy: false, onFollow: () => undefined, channelHref: null, channelName: 'dev', railOpen: false, railId: 'r', onRail: () => undefined } as const;
    act(() => root.render(createElement(MemoryRouter, null, createElement(ThreadTools, { ...base, tools: ['follow'] }))));
    expect(host.querySelector('[data-testid="thread-more"]')).toBeNull();
    act(() => root.render(createElement(MemoryRouter, null, createElement(ThreadTools, { ...base, tools: ['follow'], extra: createElement('label', { 'data-testid': 'x' }, 'Autoplay voice') }))));
    expect(host.querySelector('[data-testid="thread-more"]')).not.toBeNull();
  });
});

describe('the sidebar section headings', () => {
  it('a section row is a page row: it takes the size and colour of `.it` and sets none of its own', () => {
    const css = readFileSync(join(__dirname, '../src/styles/shell.css'), 'utf8');
    const rows = /\.sec-row \.sec \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rows).not.toMatch(/font-size|font-weight|\bcolor:|padding/);
    const it = /\n\.it \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(it).toContain('font-size: var(--fs-small)');
    // the rule that sets a section's own look is gone: no `.sec { font-size ... }`
    expect(/\n\.sec \{[^}]*(font-size|font-weight)/.test(css)).toBe(false);
  });
});

describe('what is typed is the size of what is read (owner, 2026-12-06)', () => {
  const rule = (file: string, sel: string): string => {
    const css = readFileSync(join(__dirname, '../src/styles', file), 'utf8');
    const at = css.indexOf(`\n${sel} {`);
    expect(at, `${file} ${sel}`).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf('}', at));
  };
  it('the composer and the edit boxes use the size and line height of a message', () => {
    for (const [file, sel] of [['channels.css', '.cinput textarea'], ['channels.css', '.edit-box textarea']] as const) {
      const r = rule(file, sel);
      expect(r, `${sel} size`).toContain('font-size: var(--fs-prose)');
      expect(r, `${sel} line`).toContain('line-height: var(--lh-prose)');
    }
    expect(rule('chat.css', '.ch-edit-text')).toContain('font-size: var(--fs-prose)');
    // the message text itself
    expect(rule('channels.css', '.txt')).toContain('font-size: var(--fs-prose)');
    expect(rule('chat.css', '.ch-text')).toContain('font-size: var(--fs-prose)');
  });
});

describe('monospace is for code only', () => {
  it('the setup count, a thread row\'s channel and meta, and sizes and times in lists use the body font', () => {
    const rules: Array<[string, string]> = [
      ['onboarding.css', '.ob-card-title .cnt'], ['onboarding.css', '.ob-num'], ['channels.css', '.trow .ch'], ['channels.css', '.trow .meta'], ['files.css', '.frow .sz'],
      ['screens.css', '.bh .cnt'], ['screens.css', '.mono-list span'], ['later.css', '.lt-when'], ['scheduled.css', '.sch-when'], ['shell.css', '.panel-empty-id'],
    ];
    for (const [file, sel] of rules) {
      const css = readFileSync(join(__dirname, '../src/styles', file), 'utf8');
      const body = css.split('\n' + sel + ' {')[1]?.split('}')[0];
      expect(body, `${file} ${sel}`).toBeDefined();
      expect(body, `${file} ${sel}`).not.toContain('var(--mono)');
    }
  });
});
