/*
 * The PDF an Office file is shown as (P41-05): the server makes it with its optional converter. The first ask may answer "preparing" for as long as a minute,
 * so the viewer asks again until it is there.
 */

/** Where the PDF of a stored file's bytes is asked for; null for an address that is not a file of this workspace (an old version, a file in memory). */
export function renditionOf(contentUrl: string | undefined): string | null {
  const found = /^(\/api\/files\/[^/?#]+)\/content(\?[^#]*)?$/.exec(contentUrl ?? '');
  return found ? `${found[1]}/rendition${found[2] ?? ''}` : null;
}

export type RenditionAnswer =
  | { state: 'ready'; pdf: Uint8Array }
  /** There is no preview here: no converter, or not for this type. */
  | { state: 'none' }
  /** There will be none for this file; `why` is a sentence for the person. */
  | { state: 'refused'; why: string };

const POLL_MS = 1_500;
/** Longer than the server lets one conversion take, with room for a file or two before it. */
const GIVE_UP_MS = 5 * 60_000;

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException('stopped', 'AbortError'));
    const done = () => {
      signal.removeEventListener('abort', stop);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new DOMException('stopped', 'AbortError'));
    };
    signal.addEventListener('abort', stop, { once: true });
  });

export async function fetchRendition(url: string, signal: AbortSignal, onPreparing: () => void, wait: (ms: number, signal: AbortSignal) => Promise<void> = pause): Promise<RenditionAnswer> {
  for (let waited = 0; waited <= GIVE_UP_MS; waited += POLL_MS) {
    const res = await fetch(url, { credentials: 'same-origin', signal });
    if (res.status === 200) return { state: 'ready', pdf: new Uint8Array(await res.arrayBuffer()) };
    // only the status matters from here on, but an answer nobody reads stays an open request in the browser
    await res.arrayBuffer().catch(() => undefined);
    if (res.status === 202) {
      onPreparing();
      await wait(POLL_MS, signal);
      continue;
    }
    if (res.status === 404) return { state: 'none' };
    if (res.status === 413) return { state: 'refused', why: 'This file is too large to preview. Download it to open it.' };
    if (res.status === 422) return { state: 'refused', why: 'This file could not be turned into a preview. Download it to open it.' };
    return { state: 'refused', why: res.status === 403 ? 'You do not have access to this file.' : 'The preview could not be loaded. Download the file to open it.' };
  }
  return { state: 'refused', why: 'The preview is taking too long. Open the file again later, or download it.' };
}
