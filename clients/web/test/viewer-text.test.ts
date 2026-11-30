// @vitest-environment jsdom
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileViewer } from '../src/viewers/FileViewer';
import { highlight, LINE_LIMIT, shownPart, splitLines } from '../src/viewers/CodeViewer';
import { languageFor } from '../src/viewers/languages';
import { httpSource, memorySource, type ContentSource } from '../src/viewers/source';
import { looksLikeText, mayBeText, readIfText, TEXT_LIMIT } from '../src/viewers/textual';

// P41-02: text and code files. More types and names, a file nothing claims that holds text, numbered lines, and the start of a very large file.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('which files read as text', () => {
  it('knows languages by extension, by name and by the first line', () => {
    expect(languageFor('a/b/Main.java')).toBe('java');
    expect(languageFor('deploy/Dockerfile')).toBe('dockerfile');
    expect(languageFor('deploy/server.Dockerfile')).toBe('dockerfile');
    expect(languageFor('.env.local')).toBe('bash');
    expect(languageFor('bin/run', '#!/usr/bin/env python3\nprint(1)')).toBe('python');
    expect(languageFor('notes.txt')).toBeNull();
  });

  it('tells text from bytes', () => {
    expect(looksLikeText(bytes('héllo\n\tworld\u001b[0m'), false)).toBe(true);
    expect(looksLikeText(Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0), false)).toBe(false);
    expect(looksLikeText(Uint8Array.of(0xff, 0xfe, 0x68, 0, 0x69, 0), false)).toBe(true);
    expect(looksLikeText(Uint8Array.of(0xc3, 0x28), false)).toBe(false);
    // a character cut off by the end of the first bytes is still text
    expect(looksLikeText(bytes('é').subarray(0, 1), true)).toBe(true);
    expect(mayBeText('a.zip', 'application/octet-stream')).toBe(false);
    expect(mayBeText('a', 'video/mp4')).toBe(false);
    expect(mayBeText('LICENSE', 'application/octet-stream')).toBe(true);
  });

  it('takes the start of a very large file', async () => {
    const found = await readIfText(memorySource({ text: 'x'.repeat(TEXT_LIMIT + 10) }));
    expect(found?.text.length).toBe(TEXT_LIMIT);
    expect(found?.truncated?.size).toBe(TEXT_LIMIT + 10);
  });
});

describe('numbered lines', () => {
  it('closes a span at a line end and opens it again', () => {
    expect(splitLines('<span class="a">one\ntwo</span>\nthree\n')).toEqual(['<span class="a">one</span>', '<span class="a">two</span>', 'three']);
    expect(splitLines('')).toEqual(['']);
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });

  it('draws at most a fixed number of lines', () => {
    const { text, cut } = shownPart('line\n'.repeat(LINE_LIMIT + 5));
    expect(cut).toBe(true);
    expect(splitLines(highlight(text, 'a.log').html)).toHaveLength(LINE_LIMIT);
  });
});

describe('reading only the start over HTTP', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for a range and reads the size from the answer', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(bytes('hello'), { status: 206, headers: { 'content-range': 'bytes 0-4/50' } })));
    vi.stubGlobal('fetch', fetch);
    const head = await httpSource('/api/files/1/content').head?.(5);
    expect(fetch).toHaveBeenCalledWith('/api/files/1/content', expect.objectContaining({ headers: { Range: 'bytes=0-4' } }));
    expect(head).toMatchObject({ size: 50, truncated: true });
  });

  it('stops by itself when the server sends the whole file', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(bytes('hello world'), { status: 200 })));
    const head = await httpSource('/x').head?.(5);
    expect(new TextDecoder().decode(head?.bytes)).toBe('hello');
    expect(head?.truncated).toBe(true);
  });

  it('answers an empty file, and refuses an empty address', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: 416 })));
    expect(await httpSource('/x').head?.(5)).toMatchObject({ size: 0, truncated: false });
    await expect(httpSource('').head?.(5)).rejects.toThrow();
  });
});

describe('a file in the viewer', () => {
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
  });

  async function open(path: string, source: ContentSource, mime = 'application/octet-stream'): Promise<string | null> {
    await act(async () => {
      root.render(createElement(FileViewer, { path, mime, source, readOnly: true, context: { teamSlug: 't', teamName: 'T', authorName: 'A' } }));
    });
    await vi.waitFor(() => expect(host.querySelector('.vw')).not.toBeNull(), { timeout: 15_000 });
    return host.querySelector('[data-testid="file-viewer"]')?.getAttribute('data-viewer') ?? null;
  }

  it('shows an unknown file that holds text as numbered text', async () => {
    expect(await open('files/LICENSE', memorySource({ text: 'Copyright\nAll rights\n' }))).toBe('code');
    expect(host.querySelectorAll('.code-pre .cl')).toHaveLength(2);
    expect(host.querySelector('.code-pre')?.textContent).toBe('Copyright\nAll rights\n');
  });

  it('keeps the download card for bytes', async () => {
    expect(await open('files/thing.xyz', memorySource({ bytes: Uint8Array.of(1, 0, 2, 0) }))).toBe('download');
  });

  it('says when only the start of a file is shown', async () => {
    await open('logs/big.log', memorySource({ text: 'x\n'.repeat(TEXT_LIMIT) }));
    expect(host.querySelector('[data-testid="viewer-truncated"]')?.textContent).toContain('Only the start of this file is shown');
  });
});
