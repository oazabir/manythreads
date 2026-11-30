import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchRendition, renditionOf } from '../src/viewers/office/rendition';

describe('where an Office file is previewed from', () => {
  it('is asked for beside the bytes of a stored file, with the same version mark', () => {
    expect(renditionOf('/api/files/abc/content')).toBe('/api/files/abc/rendition');
    expect(renditionOf('/api/files/abc/content?v=2026-11-30%7C12')).toBe('/api/files/abc/rendition?v=2026-11-30%7C12');
  });

  it('is nowhere for an old version, a file in memory or another address', () => {
    for (const url of [undefined, '', '/api/me/files/a/versions/b/content', '/api/teams/x/repo/raw?path=a.docx', 'https://elsewhere.test/api/files/a/content', '/__viewer-fixtures__/report.docx']) {
      expect(renditionOf(url), String(url)).toBeNull();
    }
  });
});

describe('asking for the preview', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (...statuses: Array<[number, string?]>) => {
    const fetched = vi.fn(async () => {
      const [status, body] = statuses.shift() ?? [500];
      return new Response(body ?? null, { status });
    });
    vi.stubGlobal('fetch', fetched);
    return fetched;
  };
  const ask = (onPreparing = () => undefined as void) => fetchRendition('/api/files/a/rendition', new AbortController().signal, onPreparing, async () => undefined);

  it('asks again while it is being made, and hands over the bytes', async () => {
    const fetched = answers([202], [202], [200, '%PDF-1.4']);
    const preparing = vi.fn();
    const got = await ask(preparing);
    expect(got.state === 'ready' && new TextDecoder().decode(got.pdf)).toBe('%PDF-1.4');
    expect(preparing).toHaveBeenCalledTimes(2);
    expect(fetched).toHaveBeenCalledTimes(3);
  });

  it('reads every answer to its end, so no request is left open in the browser', async () => {
    const sent = [new Response('{"state":"preparing"}', { status: 202 }), new Response('{"title":"gone"}', { status: 404 })];
    const queue = [...sent];
    vi.stubGlobal('fetch', vi.fn(async () => queue.shift()));
    await ask();
    expect(sent.map((r) => r.bodyUsed)).toEqual([true, true]);
  });

  it('says there is none, or why there will be none', async () => {
    answers([404]);
    expect(await ask()).toEqual({ state: 'none' });
    for (const [status, words] of [[413, 'too large'], [422, 'could not be turned into a preview'], [403, 'do not have access'], [500, 'could not be loaded']] as const) {
      answers([status]);
      const got = await ask();
      expect(got.state === 'refused' && got.why, String(status)).toContain(words);
    }
  });

  it('gives up in the end, and stops at once when the viewer closes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 202 })));
    const got = await ask();
    expect(got.state === 'refused' && got.why).toContain('taking too long');
    const stop = new AbortController();
    const waiting = fetchRendition('/api/files/a/rendition', stop.signal, () => stop.abort());
    await expect(waiting).rejects.toThrow();
  });
});
