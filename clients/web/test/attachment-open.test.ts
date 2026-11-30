// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileSummary } from '@manythreads/shared';
import { AttachmentCard } from '../src/channels/MessageRow';
import { PanelHostContext } from '../src/kernel/panel/host';

// P41-01: a file on a message opens in the viewer beside the conversation. With a modifier key, or where no panel is drawn, the link downloads it.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const file = { id: '00000000-0000-7000-8000-000000000042', name: 'notes.md', size: 120, mime: 'text/markdown' } as unknown as FileSummary;

let host: HTMLDivElement;
let root: Root;
let search = '';
function Where() {
  search = useLocation().search;
  return null;
}
beforeEach(() => {
  search = '';
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function draw(panelDrawn: boolean): Promise<HTMLAnchorElement> {
  await act(async () => {
    root.render(createElement(MemoryRouter, null, createElement(PanelHostContext.Provider, { value: panelDrawn }, createElement(AttachmentCard, { file }), createElement(Where))));
  });
  return host.querySelector('a.att') as HTMLAnchorElement;
}

/** Presses the card and says whether the browser's own action (the download) was stopped. */
async function press(a: HTMLAnchorElement, init: MouseEventInit = {}): Promise<boolean> {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  // jsdom would try to follow the link; what matters is what the card did with the event first
  let stopped = false;
  const watch = (e: Event): void => {
    stopped = e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener('click', watch);
  await act(async () => {
    a.dispatchEvent(event);
  });
  window.removeEventListener('click', watch);
  return stopped;
}

describe('a file on a message (P41-01)', () => {
  it('opens in the viewer on a plain press, and stays a download link for the browser', async () => {
    const a = await draw(true);
    expect(a.getAttribute('href')).toContain(file.id);
    expect(a.getAttribute('download')).toBe('notes.md');
    expect(await press(a)).toBe(true);
    expect(decodeURIComponent(search)).toContain(`file:${file.id}`);
  });

  it('downloads with Ctrl, Cmd or Shift held', async () => {
    const a = await draw(true);
    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
      expect(await press(a, init)).toBe(false);
    }
    expect(search).toBe('');
  });

  it('is a plain download link where no panel is drawn', async () => {
    const a = await draw(false);
    expect(await press(a)).toBe(false);
    expect(search).toBe('');
  });
});
