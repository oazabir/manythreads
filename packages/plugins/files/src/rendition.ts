/**
 * Office previews (PLAN P41-05, P4-12): a Word, Excel, PowerPoint or OpenDocument file turned into PDF by the optional converter service
 * (deploy/images/office), for the viewer. Off unless `MANYTHREADS_OFFICE_URL` names the service.
 *
 * A conversion can take a minute, so no request waits for it and no database connection is held while it runs: the request that finds no PDF starts the work
 * and answers "preparing"; the viewer asks again. The PDFs live in this process's memory, newest kept, keyed by the content's hash: nothing is written to
 * the blob store (its clean-up deletes every object no table names), and a restart only means converting again. With more than one server each converts for
 * itself. Who may see a file is decided by the route on EVERY request, before this is asked.
 */

/** What the converter takes; the same list as the viewer's. */
export const OFFICE_EXTENSIONS: ReadonlySet<string> = new Set(['doc', 'docx', 'odt', 'rtf', 'xls', 'xlsx', 'ods', 'ppt', 'pptx', 'odp']);

/** A larger source file is not sent to the converter. */
export const SOURCE_LIMIT = 50 * 1024 * 1024;

/** The converter's address, or null when previews are off. */
export const officeUrl = (env: Record<string, string | undefined> = process.env): string | null => (env['MANYTHREADS_OFFICE_URL'] ?? '').trim().replace(/\/+$/, '') || null;

export type RenditionLimits = { entryBytes: number; totalBytes: number; running: number; timeoutMs: number; retryAfterMs: number };
const LIMITS: RenditionLimits = { entryBytes: 40 * 1024 * 1024, totalBytes: 128 * 1024 * 1024, running: 3, timeoutMs: 150_000, retryAfterMs: 60_000 };

export type Rendition =
  | { state: 'ready'; pdf: Buffer }
  /** Being made, or waiting for room while other files are: ask again. */
  | { state: 'preparing' }
  /** This content cannot be turned into a preview (broken file, too large a result, or the service failed). */
  | { state: 'failed' };

export type Renditions = {
  /** The PDF of this content, or the state of its conversion; starts the conversion when there is none. `read` gives the source bytes. */
  get: (key: string, ext: string, read: () => Promise<AsyncIterable<Uint8Array>>) => Rendition;
};

export function createRenditions(url: string, onError: (err: unknown) => void, limits: RenditionLimits = LIMITS): Renditions {
  /** Insertion order is age: a hit is moved to the end. */
  const done = new Map<string, Buffer>();
  const failed = new Map<string, number>();
  const running = new Set<string>();
  let held = 0;

  const keep = (key: string, pdf: Buffer): void => {
    done.set(key, pdf);
    held += pdf.length;
    for (const [old, bytes] of done) {
      if (held <= limits.totalBytes || old === key) break;
      done.delete(old);
      held -= bytes.length;
    }
  };

  const convert = async (key: string, ext: string, read: () => Promise<AsyncIterable<Uint8Array>>): Promise<void> => {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of await read()) {
      size += chunk.length;
      if (size > SOURCE_LIMIT) throw new Error('the file is larger than the preview limit');
      parts.push(chunk);
    }
    const res = await fetch(`${url}/convert?ext=${ext}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: Buffer.concat(parts),
      signal: AbortSignal.timeout(limits.timeoutMs),
      redirect: 'error',
    });
    // busy is no fault of the file: the next request tries again
    if (res.status === 503) return void (await res.body?.cancel());
    if (!res.ok || !res.body) throw new Error(`the converter answered ${String(res.status)}`);
    const out: Uint8Array[] = [];
    let made = 0;
    for await (const chunk of res.body) {
      made += chunk.length;
      if (made > limits.entryBytes) throw new Error('the preview is larger than the limit');
      out.push(chunk);
    }
    const pdf = Buffer.concat(out);
    if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('the converter did not send a PDF');
    keep(key, pdf);
  };

  return {
    get(key, ext, read) {
      const pdf = done.get(key);
      if (pdf) {
        done.delete(key);
        done.set(key, pdf);
        return { state: 'ready', pdf };
      }
      if (running.has(key)) return { state: 'preparing' };
      const at = failed.get(key);
      if (at !== undefined) {
        if (Date.now() - at < limits.retryAfterMs) return { state: 'failed' };
        failed.delete(key);
      }
      if (running.size >= limits.running) return { state: 'preparing' };
      running.add(key);
      void convert(key, ext, read)
        .catch((err: unknown) => {
          failed.set(key, Date.now());
          if (failed.size > 500) failed.delete(failed.keys().next().value as string);
          onError(err);
        })
        .finally(() => running.delete(key));
      return { state: 'preparing' };
    },
  };
}
