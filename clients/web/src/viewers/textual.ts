import { extensionOf } from '@manythreads/shared';
import type { ContentSource, Head } from './source';

// Reading a file as text (P41-02): how much of it a read-only text viewer takes, and whether a file no viewer claims holds text.

/** The most of a file a read-only text viewer loads and draws. */
export const TEXT_LIMIT = 1_000_000;
/** How much of an unknown file is looked at before deciding it is text. */
const SNIFF_BYTES = 8_192;

const BINARY_EXT = new Set(('zip gz tgz tar 7z rar bz2 xz zst exe dll so dylib bin dat dmg iso img apk ipa jar war class o a lib pyc wasm sqlite db parquet ' +
  'heic heif tif tiff bmp ico psd ai eps woff woff2 ttf otf eot flac aac mkv avi wmv flv pages numbers key').split(' '));

/** Whether a file that no viewer claims is worth a look: not a type that is binary by its name or its mime. */
export function mayBeText(path: string, mime: string): boolean {
  return !BINARY_EXT.has(extensionOf(path)) && !/^(image|video|audio|font)\//.test(mime);
}

const utf16 = (bytes: Uint8Array): 'utf-16le' | 'utf-16be' | null =>
  bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null;

/** The text of a file's first bytes (a UTF-16 mark is honoured; a bad byte shows as a replacement character). */
export const decode = (bytes: Uint8Array): string => new TextDecoder(utf16(bytes) ?? 'utf-8').decode(bytes);

/** Whether bytes read as text: valid UTF-8 (a character cut off by the end is allowed) or marked UTF-16, no NUL, hardly any control characters. */
export function looksLikeText(bytes: Uint8Array, truncated: boolean): boolean {
  let text: string;
  try {
    text = new TextDecoder(utf16(bytes) ?? 'utf-8', { fatal: true }).decode(bytes, { stream: truncated });
  } catch {
    return false;
  }
  if (text.includes('\u0000')) return false;
  // tab, line feed, form feed, return and escape (coloured logs) are ordinary in text
  // eslint-disable-next-line no-control-regex
  const odd = text.match(/[\u0001-\u0008\u000b\u000e-\u001a\u001c-\u001f]/g)?.length ?? 0;
  return odd <= text.length / 100;
}

export type TextContent = { text: string; truncated?: { size: number | null } };

const content = (head: Head): TextContent => ({ text: decode(head.bytes), ...(head.truncated ? { truncated: { size: head.size } } : {}) });

/** The start of a file for a read-only text viewer. */
export async function readStart(source: ContentSource): Promise<TextContent> {
  return source.head ? content(await source.head(TEXT_LIMIT)) : { text: await source.text() };
}

/** The text of a file nothing else opens, or null when it is not text. */
export async function readIfText(source: ContentSource): Promise<TextContent | null> {
  if (source.head) {
    const first = await source.head(SNIFF_BYTES);
    if (!looksLikeText(first.bytes, first.truncated)) return null;
    return first.truncated ? readStart(source) : content(first);
  }
  const all = await source.bytes();
  const truncated = all.length > TEXT_LIMIT;
  if (!looksLikeText(all.subarray(0, SNIFF_BYTES), all.length > SNIFF_BYTES)) return null;
  return content({ bytes: all.subarray(0, TEXT_LIMIT), size: all.length, truncated });
}
