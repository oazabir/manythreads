/** Where a file's bytes come from: the host asks for the form a viewer wants. */
export type ContentSource = {
  /** A URL a media element, an iframe or pdf.js can load (same origin, the session cookie rides along). */
  url: string;
  text(): Promise<string>;
  bytes(): Promise<Uint8Array>;
  /** The first `maxBytes` bytes, without fetching the rest. Absent where the file can only be read whole. */
  head?(maxBytes: number): Promise<Head>;
};

/** The start of a file: `size` is the whole file's size when it is known, `truncated` says there is more. */
export type Head = { bytes: Uint8Array; size: number | null; truncated: boolean };

export class ContentError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = 'ContentError';
  }
}

const refuse = (status: number): string =>
  status === 403 ? 'You do not have access to this file.' : status === 404 ? 'This file no longer exists.' : 'The file could not be loaded.';

/** Reads at most `max` bytes of a response and lets the rest go. */
async function readUpTo(res: Response, max: number): Promise<{ bytes: Uint8Array; more: boolean }> {
  const reader = res.body?.getReader?.();
  if (!reader) {
    const all = new Uint8Array(await res.arrayBuffer());
    return { bytes: all.subarray(0, max), more: all.length > max };
  }
  const chunks: Uint8Array[] = [];
  let have = 0;
  let done = false;
  // one read past `max` says whether anything follows
  while (!done && have <= max) {
    const next = await reader.read();
    done = next.done;
    if (next.value) {
      chunks.push(next.value);
      have += next.value.length;
    }
  }
  if (!done) void reader.cancel().catch(() => undefined);
  const bytes = new Uint8Array(have);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return { bytes: bytes.subarray(0, max), more: have > max };
}

/** A file behind an HTTP URL on this origin. */
export function httpSource(url: string): ContentSource {
  const get = async (): Promise<Response> => {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new ContentError(res.status, refuse(res.status));
    return res;
  };
  return {
    url,
    text: async () => (await get()).text(),
    bytes: async () => new Uint8Array(await (await get()).arrayBuffer()),
    head: async (max) => {
      // an empty address would answer with the app's own page
      if (!url) throw new ContentError(404, refuse(404));
      const res = await fetch(url, { credentials: 'same-origin', headers: { Range: `bytes=0-${max - 1}` } });
      // an empty file has no first byte to ask for
      if (res.status === 416) return { bytes: new Uint8Array(), size: 0, truncated: false };
      if (!res.ok) throw new ContentError(res.status, refuse(res.status));
      const stated = res.status === 206 ? /\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1] : res.headers.get('content-length');
      const total = stated ? Number(stated) : Number.NaN;
      const { bytes, more } = await readUpTo(res, max);
      const size = Number.isFinite(total) ? total : more ? null : bytes.length;
      return { bytes, size, truncated: more || (res.status === 206 && size !== null && size > bytes.length) };
    },
  };
}

/** A file already in memory (tests, previews); `url` is optional for media. */
export function memorySource(content: { text?: string; bytes?: Uint8Array; url?: string }): ContentSource {
  const bytes = (): Uint8Array => content.bytes ?? new TextEncoder().encode(content.text ?? '');
  return {
    url: content.url ?? '',
    text: () => Promise.resolve(content.text ?? new TextDecoder().decode(content.bytes ?? new Uint8Array())),
    bytes: () => Promise.resolve(bytes()),
    head: (max) => {
      const all = bytes();
      return Promise.resolve({ bytes: all.subarray(0, max), size: all.length, truncated: all.length > max });
    },
  };
}
