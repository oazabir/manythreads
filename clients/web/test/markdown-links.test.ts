// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MarkdownViewer from '../src/viewers/markdown/MarkdownViewer';
import { findHeading, headingSlug, linkTarget } from '../src/viewers/markdown/links';
import type { ViewerProps } from '../src/kernel/viewers';

// A link in a page led nowhere (P41-04): in a page that could be edited a press did nothing, and in a read-only one the browser read `notes.md` against the
// app's own address and opened a tab with the wrong page. A picture beside a page asked the app's address too.

describe('where a link in a page leads', () => {
  it('knows web addresses and headings', () => {
    expect(linkTarget('https://example.test/a', 'pages/a.md')).toEqual({ kind: 'web', href: 'https://example.test/a' });
    expect(linkTarget('mailto:someone@example.test', 'pages/a.md')).toEqual({ kind: 'web', href: 'mailto:someone@example.test' });
    expect(linkTarget('/t/dev/chat', 'pages/a.md')).toEqual({ kind: 'web', href: '/t/dev/chat' });
    expect(linkTarget('#The%20Plan', 'pages/a.md')).toEqual({ kind: 'heading', slug: 'the plan' });
    expect(linkTarget('#the-plan', 'pages/a.md')).toEqual({ kind: 'heading', slug: 'the-plan' });
  });

  it('reads a relative address from the page\'s own folder, and a team folder\'s name from the top', () => {
    expect(linkTarget('notes.md', 'pages/week/a.md')).toEqual({ kind: 'file', path: 'pages/week/notes.md' });
    expect(linkTarget('./my%20notes.md#part', 'pages/a.md')).toEqual({ kind: 'file', path: 'pages/my notes.md' });
    expect(linkTarget('../skills/x.md', 'pages/a.md')).toEqual({ kind: 'file', path: 'skills/x.md' });
    expect(linkTarget('pages/changelog.md', 'pages/week/a.md')).toEqual({ kind: 'file', path: 'pages/changelog.md' });
    expect(linkTarget('pages/changelog.md', 'Notes/a.md', false)).toEqual({ kind: 'file', path: 'Notes/pages/changelog.md' });
  });

  it('leads nowhere for a script, another kind of address or a way out of the space', () => {
    for (const href of ['', '#', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '//elsewhere.test/a', 'a\\b', '../../../x.md']) {
      expect(linkTarget(href, 'pages/a.md'), href).toBeNull();
    }
  });

  it('finds a heading by its words, counting repeats', () => {
    const headings = ['Week 37', 'What\'s next?', 'Week 37'].map((textContent) => ({ textContent }));
    expect(headingSlug('What\'s next?')).toBe('whats-next');
    expect(findHeading(headings, 'whats-next')).toBe(headings[1]);
    expect(findHeading(headings, 'week-37-1')).toBe(headings[2]);
    expect(findHeading(headings, 'nothing')).toBeNull();
  });
});

describe('the Markdown viewer\'s links and pictures', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const TEXT = '# Top\n\nSee [the web](https://example.test/a), [the log](changelog.md) and [the end](#the-end).\n\n![chart](img/chart.png)\n\n## The end\n';
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  const show = async (extra: Partial<ViewerProps> = {}): Promise<void> => {
    const props: ViewerProps = { path: 'pages/week.md', mime: 'text/markdown', text: TEXT, readOnly: true, context: { teamSlug: 'engineering', teamName: 'Engineering', authorName: 'Nadia' }, ...extra };
    await act(async () => {
      root.render(createElement(MarkdownViewer, props));
    });
  };
  const press = async (words: string): Promise<MouseEvent> => {
    const link = Array.from(host.querySelectorAll('.md-prose a')).find((a) => a.textContent === words) as HTMLAnchorElement;
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    await act(async () => void link.dispatchEvent(event));
    return event;
  };

  for (const readOnly of [true, false]) {
    it(`follows a press itself, in a page that ${readOnly ? 'cannot' : 'can'} be edited`, async () => {
      const open = vi.spyOn(window, 'open').mockReturnValue(null);
      const onOpenPath = vi.fn();
      const scroll = vi.fn();
      await show({ readOnly, onOpenPath });
      (host.querySelector('.md-prose h2') as HTMLElement).scrollIntoView = scroll;
      expect((await press('the web')).defaultPrevented).toBe(true);
      expect(open).toHaveBeenCalledWith('https://example.test/a', '_blank', 'noopener,noreferrer');
      expect((await press('the log')).defaultPrevented).toBe(true);
      expect(onOpenPath).toHaveBeenCalledWith('pages/changelog.md');
      await press('the end');
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(1);
    });
  }

  it('reads a team page\'s picture from the team\'s files and leaves a Personal one as written', async () => {
    await show();
    const picture = host.querySelector('.md-prose img') as HTMLImageElement;
    expect(picture.getAttribute('src')).toBe('/api/teams/engineering/repo/app/pages/img/chart.png');
    expect(picture.getAttribute('data-md-src')).toBe('img/chart.png');
    await act(async () => root.unmount());
    root = createRoot(host);
    await show({ context: { teamSlug: '~me', teamName: 'Personal', authorName: 'Nadia', store: 'personal' } });
    expect(host.querySelector('.md-prose img')?.getAttribute('src')).toBe('img/chart.png');
  });
});
