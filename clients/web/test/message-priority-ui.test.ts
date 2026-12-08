// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelMessage } from '@manythreads/shared';

// P49-01: the Message priority menu in the composer's formatting bar (a channel and a direct message have it, a thread reply has not), what it hands to Send, and the label and
// the acknowledgement line a marked message shows. The words and rules are tested in message-priority.test.ts; this drives the real components.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../src/channels/files', async (orig) => ({ ...(await orig<typeof import('../src/channels/files')>()), useFilesSupport: () => true }));
vi.mock('../src/channels/serverDraft', () => ({ readDraft: () => '', writeDraft: () => undefined, useServerDraft: () => () => undefined }));
vi.mock('../src/channels/useSlash', () => ({ useSlashWho: () => ({ bots: [] }), useSlashEnv: () => () => ({ channels: [] }) }));
vi.mock('../src/channels/customEmoji', () => ({ useCustomEmoji: () => ({ items: [] }) }));
vi.mock('../src/channels/mentionGroups', async (orig) => ({ ...(await orig<typeof import('../src/channels/mentionGroups')>()), useMentionGroups: () => [] }));
vi.mock('../src/channels/voice/support', async (orig) => ({ ...(await orig<typeof import('../src/channels/voice/support')>()), recorderSupported: () => true }));
vi.mock('../src/channels/draftPlaces', () => ({ placeDraft: () => undefined }));
vi.mock('../src/api/endpoints', async (orig) => ({ ...(await orig<typeof import('../src/api/endpoints')>()), sendTyping: () => Promise.resolve(), fetchBroadcastReach: () => Promise.reject(new Error('no')) }));

const { Composer } = await import('../src/channels/Composer');
const { AckBar, PriorityLabel } = await import('../src/channels/MessageAck');
const { channelStore } = await import('../src/channels/store');
const { ApiError } = await import('../src/api/client');
type ComposerProps = import('../src/channels/Composer').ComposerProps;
type SendOptions = import('../src/channels/Composer').SendOptions;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 0)) as unknown as typeof window.requestAnimationFrame;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const q = (id: string): HTMLElement | null => host.querySelector(`[data-testid="${id}"]`);
const must = (id: string): HTMLElement => {
  const el = q(id);
  if (!el) throw new Error(`no ${id}`);
  return el;
};
const click = (el: Element): void => {
  act(() => {
    (el as HTMLElement).click();
  });
};
const keydown = (el: Element, k: string): void => {
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  });
};
const box = (): HTMLTextAreaElement => host.querySelector('textarea') as HTMLTextAreaElement;
const typeIn = (text: string): void =>
  act(() => {
    box().focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
const radio = (name: string): HTMLElement => [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((r) => r.textContent?.includes(name)) as HTMLElement;
const sw = (name: string): HTMLElement => host.querySelector(`[role="switch"][aria-label="${name}"]`) as HTMLElement;

const people = { list: [], bots: [], me: null } as never;
const base: ComposerProps = { draftKey: 'k', placeholder: 'Message', label: 'Message #dev', channelId: 'c1', threadRootId: null, people, channelNames: [], onSend: () => undefined, slash: { teamSlug: 't', origin: '#dev' } };
const draw = (props: ComposerProps): void => {
  act(() => root.render(createElement(MemoryRouter, null, createElement(Composer, props))));
};

describe('the Message priority button and menu', () => {
  it('a channel box has the button in its formatting bar; a thread reply box has none', () => {
    draw({ ...base, priority: { direct: false } });
    act(() => box().focus());
    expect(must('priority-tool').getAttribute('aria-label')).toBe('Message priority');
    expect(must('priority-tool').getAttribute('aria-haspopup')).toBe('dialog');
    draw({ ...base, threadRootId: 'r1' });
    expect(q('priority-tool')).toBeNull();
  });

  it('opens a dialog with the focus on the chosen level; Esc closes it and the focus goes back to the button', () => {
    draw({ ...base, priority: { direct: false } });
    act(() => box().focus());
    click(must('priority-tool'));
    const menu = must('priority-menu');
    expect(menu.getAttribute('role')).toBe('dialog');
    expect(menu.getAttribute('aria-label')).toBe('Message priority');
    expect(must('priority-tool').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(radio('Standard'));
    expect(menu.querySelectorAll('[role="radio"]')).toHaveLength(3);
    keydown(document.activeElement as Element, 'Escape');
    expect(q('priority-menu')).toBeNull();
    expect(document.activeElement).toBe(must('priority-tool'));
  });

  it('the arrow keys move along the levels; the switches say why they are off; persistent notifications turn on only for Urgent', () => {
    draw({ ...base, priority: { direct: false } });
    act(() => box().focus());
    click(must('priority-tool'));
    expect(sw('Request acknowledgement').getAttribute('aria-disabled')).toBe('true');
    expect(must('priority-menu').textContent).toContain('Choose Important or Urgent to ask for an acknowledgement.');
    click(radio('Important'));
    expect(sw('Request acknowledgement').getAttribute('aria-disabled')).toBeNull();
    expect(sw('Send persistent notifications').getAttribute('aria-disabled')).toBe('true');
    expect(must('priority-menu').textContent).toContain('Only an Urgent message can send persistent notifications');
    keydown(radio('Important'), 'ArrowDown');
    expect(radio('Urgent').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(radio('Urgent'));
    expect(sw('Send persistent notifications').getAttribute('aria-disabled')).toBeNull();
  });

  it('in a channel, persistent notifications need a mention: the sentence shows and Apply waits; a direct message always has someone', () => {
    draw({ ...base, priority: { direct: false } });
    act(() => box().focus());
    click(must('priority-tool'));
    click(radio('Urgent'));
    click(sw('Send persistent notifications'));
    expect(must('priority-refusal').textContent).toContain('Mention at least one person');
    expect(must('priority-apply').getAttribute('aria-disabled')).toBe('true');
    click(must('priority-apply'));
    expect(q('priority-menu')).not.toBeNull();

    draw({ ...base, draftKey: 'dm', priority: { direct: true } });
    act(() => box().focus());
    if (!q('priority-menu')) click(must('priority-tool'));
    click(radio('Urgent'));
    click(sw('Send persistent notifications'));
    expect(q('priority-refusal')).toBeNull();
    expect(must('priority-apply').getAttribute('aria-disabled')).toBeNull();
  });

  it('Cancel drops the changes; Apply sets the choice and the button says it; the mark goes with the next message only', () => {
    const sent: { body: string; options: SendOptions }[] = [];
    draw({ ...base, priority: { direct: false }, onSend: (body, options) => sent.push({ body, options }) });
    act(() => box().focus());
    click(must('priority-tool'));
    click(radio('Urgent'));
    click(must('priority-cancel'));
    expect(q('priority-menu')).toBeNull();
    expect(must('priority-tool').getAttribute('aria-label')).toBe('Message priority');

    click(must('priority-tool'));
    click(radio('Urgent'));
    click(sw('Request acknowledgement'));
    click(must('priority-apply'));
    expect(q('priority-menu')).toBeNull();
    expect(must('priority-tool').getAttribute('aria-label')).toBe('Message priority: Urgent, acknowledgement requested');
    expect(must('priority-tool').getAttribute('data-level')).toBe('urgent');

    typeIn('the deploy is blocked');
    click(must('send'));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.options.priority).toEqual({ level: 'urgent', requestAck: true, persistent: false });
    // the mark was for that message: the button is plain again and the next message carries none
    expect(must('priority-tool').getAttribute('aria-label')).toBe('Message priority');
    typeIn('thanks');
    click(must('send'));
    expect(sent[1]?.options.priority).toBeUndefined();
  });

  it('keeps the bar drawn while a mark is chosen, even after the cursor leaves an empty box', () => {
    draw({ ...base, priority: { direct: false } });
    act(() => box().focus());
    click(must('priority-tool'));
    click(radio('Important'));
    click(must('priority-apply'));
    act(() => box().blur());
    expect(q('priority-tool')).not.toBeNull();
  });

  it('a message whose mention was deleted after Apply is not sent with persistent notifications: the box says why and keeps the text', () => {
    const sent: string[] = [];
    draw({ ...base, priority: { direct: false }, onSend: (body) => sent.push(body) });
    typeIn('@ana look');
    click(must('priority-tool'));
    click(radio('Urgent'));
    click(sw('Send persistent notifications'));
    click(must('priority-apply'));
    typeIn('look');
    click(must('send'));
    expect(sent).toEqual([]);
    expect(must('slash-notice').textContent).toContain('Mention at least one person');
    expect(box().value).toBe('look');
  });

  it('a scheduled message carries no mark: Send later says so while one is chosen', () => {
    draw({ ...base, priority: { direct: false }, sendLater: true });
    typeIn('see you tomorrow');
    click(must('priority-tool'));
    click(radio('Important'));
    click(must('priority-apply'));
    click(must('composer-attach'));
    expect(must('send-later').getAttribute('aria-disabled')).toBe('true');
    expect(must('send-later').textContent).toContain('no priority mark');
  });
});

describe('a marked message', () => {
  const msg = (over: Partial<ChannelMessage> = {}): ChannelMessage =>
    ({
      id: '00000000-0000-7000-8000-000000000101',
      workspaceId: '00000000-0000-7000-8000-000000000901',
      channelId: '00000000-0000-7000-8000-000000000900',
      authorId: '00000000-0000-7000-8000-000000000002',
      body: 'x',
      bodyPlain: 'x',
      threadRootId: null,
      editedAt: null,
      deletedAt: null,
      meta: { priority: { level: 'urgent', ack: true, persistent: false } },
      createdAt: '2026-12-08T08:10:00.000Z',
      reactions: [],
      replyCount: 0,
      lastReplyAt: null,
      ...over,
    }) as ChannelMessage;
  const folks = { byActor: () => undefined, list: [], bots: [], me: null, botAvatar: () => null } as never;
  const drawRow = (m: ChannelMessage, own: boolean): void => {
    act(() => root.render(createElement(MemoryRouter, null, createElement('div', { className: 'who' }, createElement(PriorityLabel, { message: m })), createElement(AckBar, { message: m, own, people: folks }))));
  };

  it('shows URGENT or IMPORTANT next to the time', () => {
    drawRow(msg(), false);
    expect(must('priority-label').textContent).toBe('URGENT');
    drawRow(msg({ meta: { priority: { level: 'important', ack: false, persistent: false } } }), false);
    expect(must('priority-label').textContent).toBe('IMPORTANT');
    expect(q('message-ack')).toBeNull();
    drawRow(msg({ meta: {} }), false);
    expect(q('priority-label')).toBeNull();
  });

  it('the author is told it is waiting; a reader sees the Acknowledge button', () => {
    drawRow(msg(), true);
    expect(must('ack-waiting').textContent).toBe('Waiting for acknowledgement');
    drawRow(msg(), false);
    expect(must('ack-button').textContent).toBe('Acknowledge');
    expect(q('ack-waiting')).toBeNull();
  });

  it('after the reader pressed: Acknowledged with Undo, and the count as a button', () => {
    const ack = { count: 3, mine: true, people: [{ actorId: '00000000-0000-7000-8000-000000000002', kind: 'person', displayName: 'Nadia' }] };
    drawRow(msg({ ack } as Partial<ChannelMessage>), false);
    expect(must('ack-done').textContent).toContain('Acknowledged');
    expect(must('ack-undo').textContent).toBe('Undo');
    expect(must('ack-count').textContent).toBe('3 acknowledged');
    expect(host.querySelectorAll('.mp-faces .av')).toHaveLength(1);
  });

  it('pressing Acknowledge asks the store, and a refusal is said in words', async () => {
    const set = vi.spyOn(channelStore, 'setAck').mockRejectedValueOnce(new ApiError({ code: 'conflict', status: 409, message: 'No acknowledgement was asked for.' })).mockResolvedValue(undefined);
    drawRow(msg(), false);
    await act(async () => must('ack-button').click());
    expect(set).toHaveBeenCalledWith('00000000-0000-7000-8000-000000000900', null, '00000000-0000-7000-8000-000000000101', true);
    expect(host.textContent).toContain('does not ask for an acknowledgement any more');
  });
});
