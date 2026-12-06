// @vitest-environment jsdom
import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useStickToBottom } from '../src/channels/stickToBottom';

/*
 * The one rule for staying at the newest message (owner, 2026-12-06): a list the reader has scrolled to the bottom of follows new content, whether the content arrives with
 * a render or only changes a row's size, and lets go when the reader scrolls away. jsdom has no layout, so the geometry is a fake: `height` is the content's height.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let observers: Array<() => void> = [];
class FakeResizeObserver {
  constructor(private readonly cb: () => void) {
    observers.push(cb);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    observers = observers.filter((o) => o !== this.cb);
  }
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;

const VIEW = 400;
const geometry = { height: 1000 };
let host: HTMLDivElement;
let root: Root;
let api: { onScroll: (el: HTMLElement) => void } | null = null;
let stuck: { current: boolean } = { current: true };
let el: HTMLElement | null = null;

function List({ tick }: { tick: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const s = useRef(true);
  stuck = s;
  api = useStickToBottom(scroller, s, { active: true, threshold: 24 });
  return createElement('div', { ref: (n: HTMLDivElement | null) => { el = n; scroller.current = n; if (n) fake(n); }, 'data-tick': tick });
}

function fake(n: HTMLElement): void {
  if ((n as unknown as { _fake?: boolean })._fake) return;
  (n as unknown as { _fake?: boolean })._fake = true;
  let top = 0;
  Object.defineProperty(n, 'scrollHeight', { get: () => geometry.height });
  Object.defineProperty(n, 'clientHeight', { get: () => VIEW });
  Object.defineProperty(n, 'scrollTop', {
    get: () => top,
    set: (v: number) => {
      top = Math.max(0, Math.min(v, geometry.height - VIEW));
    },
  });
}

const draw = (tick: number): void => act(() => root.render(createElement(List, { tick })));
const bottom = (): number => geometry.height - VIEW;

beforeEach(() => {
  observers = [];
  geometry.height = 1000;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  draw(0);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('staying at the newest message', () => {
  it('pins the bottom after a render, and follows content that grows with a render', () => {
    expect(el!.scrollTop).toBe(bottom());
    geometry.height = 1500;
    draw(1);
    expect(el!.scrollTop).toBe(1100);
  });

  it('follows a row that grows with no render at all (an image arrives, an answer streams in)', () => {
    geometry.height = 1800;
    act(() => observers.forEach((o) => o()));
    expect(el!.scrollTop).toBe(1400);
  });

  it('lets go when the reader scrolls up, and then new content does not move the view', () => {
    el!.scrollTop = 300;
    act(() => api!.onScroll(el!));
    expect(stuck.current).toBe(false);
    geometry.height = 1600;
    draw(2);
    act(() => observers.forEach((o) => o()));
    expect(el!.scrollTop).toBe(300);
  });

  it('takes the pin again when the reader scrolls back to the bottom', () => {
    el!.scrollTop = 300;
    act(() => api!.onScroll(el!));
    expect(stuck.current).toBe(false);
    el!.scrollTop = bottom() - 10;
    act(() => api!.onScroll(el!));
    expect(stuck.current).toBe(true);
    geometry.height = 1300;
    act(() => observers.forEach((o) => o()));
    expect(el!.scrollTop).toBe(900);
  });

  it('does not take the scroll event of its own pin for the reader leaving, when the rows grew after the pin', () => {
    // pinned at the bottom of 1000; a row then grows by 120 before the scroll event of that pin is handled
    geometry.height = 1120;
    act(() => api!.onScroll(el!));
    expect(stuck.current).toBe(true);
    expect(el!.scrollTop).toBe(720);
  });
});
