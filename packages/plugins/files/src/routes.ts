import { Readable } from 'node:stream';
import {
  BlobNotFoundError,
  BlobTooLargeError,
  HttpError,
  type BlobStorage,
  type HttpResponse,
  type PluginContext,
  type PluginTx,
} from '@manythreads/sdk';
import {
  ChannelFilesPathParams,
  DeleteFileResponse,
  FilePathParams,
  GetFileResponse,
  ListChannelFilesQuery,
  ListChannelFilesResponse,
  UploadFileQuery,
  UploadFileResponse,
  deleteFileRoute,
  downloadFileRoute,
  fileRenditionRoute,
  getFileRoute,
  listChannelFilesRoute,
  uploadFileRoute,
} from '@manythreads/shared';
import { conflict, forbidden, invalid, json, notFound, route, tooLarge } from './http.ts';
import { decideMime, dispositionFor, servedMime } from './mime.ts';
import { asciiFallback, decodeHeaderName, numberedName, sanitizeFileName } from './names.ts';
import { FILE_COLUMNS, toFileMeta, type FileRow } from './rows.ts';
import { createRenditions, OFFICE_EXTENSIONS, officeUrl, SOURCE_LIMIT } from './rendition.ts';

export const DEFAULT_MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** `MANYTHREADS_MAX_UPLOAD_BYTES` (read per request so an operator or a test can change it), else 50 MB. */
export function maxUploadBytes(env: Record<string, string | undefined> = process.env): number {
  const v = Number(env['MANYTHREADS_MAX_UPLOAD_BYTES']);
  return Number.isSafeInteger(v) && v > 0 ? v : DEFAULT_MAX_UPLOAD_BYTES;
}

/**
 * An upload holds a database connection (the request's transaction) for as long as the body takes to arrive, so a client that sends one byte
 * a minute could pin the whole pool. Three bounds keep that small: at most `maxConcurrentUploads` bodies in flight in this process and
 * `MAX_UPLOADS_PER_ACTOR` per person (429 beyond), a stall (no bytes for `uploadIdleMs`) and a total time (`uploadMaxMs`) after which the
 * request is cut and the connection is released. Read per request so an operator or a test can change them.
 */
export const MAX_UPLOADS_PER_ACTOR = 2;
const intEnv = (name: string, fallback: number, env: Record<string, string | undefined> = process.env): number => {
  const v = Number(env[name]);
  return Number.isSafeInteger(v) && v > 0 ? v : fallback;
};
export const maxConcurrentUploads = (): number => intEnv('MANYTHREADS_MAX_CONCURRENT_UPLOADS', 4);
export const uploadIdleMs = (): number => intEnv('MANYTHREADS_UPLOAD_IDLE_MS', 20_000);
export const uploadMaxMs = (): number => intEnv('MANYTHREADS_UPLOAD_MAX_MS', 600_000);

const uploadsByActor = new Map<string, number>();
let uploadsInFlight = 0;
/** Takes an upload slot for `actorId`, or null when this person or this process has too many bodies in flight. Call the result when done. */
export function takeUploadSlot(actorId: string): (() => void) | null {
  const mine = uploadsByActor.get(actorId) ?? 0;
  if (uploadsInFlight >= maxConcurrentUploads() || mine >= MAX_UPLOADS_PER_ACTOR) return null;
  uploadsInFlight += 1;
  uploadsByActor.set(actorId, mine + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    uploadsInFlight -= 1;
    const left = (uploadsByActor.get(actorId) ?? 1) - 1;
    if (left <= 0) uploadsByActor.delete(actorId);
    else uploadsByActor.set(actorId, left);
  };
}

class UploadStalledError extends Error {
  constructor() {
    super('The upload stalled or took too long');
  }
}

type ChannelInfo = { id: string; name: string; kind: string; team_id: string | null; archived_at: Date | null; can_post: boolean };

/** The channel as the caller sees it (row level security), with their post permission; 403 for a missing or hidden one. */
async function requireChannel(tx: PluginTx, channelId: string): Promise<ChannelInfo> {
  const res = await tx.query<ChannelInfo>(
    `SELECT c.id, c.name, c.kind, c.team_id, c.archived_at, app.channel_can(c.id, 'post') AS can_post FROM app.channels c WHERE c.id = $1`,
    [channelId],
  );
  const channel = res.rows[0];
  if (!channel) throw forbidden('You cannot see this channel');
  return channel;
}

/** The file row if the caller may read it; 403 for a missing one and a hidden one alike. */
async function requireFile(tx: PluginTx, fileId: string): Promise<FileRow> {
  const res = await tx.query<FileRow>(`SELECT ${FILE_COLUMNS} FROM app.files f WHERE f.id = $1`, [fileId]);
  const row = res.rows[0];
  if (!row) throw forbidden();
  return row;
}

const folderOf = (c: ChannelInfo): string => (c.kind === 'channel' ? `channels/${c.name}/` : `dms/${c.id}/`);

export type ReadableLike = AsyncIterable<Uint8Array> & {
  iterator?: (options: { destroyOnReturn: boolean }) => AsyncIterator<Uint8Array>;
  resume?: () => unknown;
};

/**
 * The request body for the blob store: remembers the first bytes (for the type sniff) and, unlike iterating a Node stream directly, does
 * not destroy the socket when the reader stops early, so a refusal (413) can still be sent. `drain` then discards what is left.
 */
export function tapped(
  source: AsyncIterable<Uint8Array>,
  limits: { idleMs: number; maxMs: number } = { idleMs: uploadIdleMs(), maxMs: uploadMaxMs() },
): { stream: AsyncIterable<Uint8Array>; head: () => Uint8Array; drain: () => void } {
  const src = source as ReadableLike & { destroy?: () => unknown };
  const deadline = Date.now() + limits.maxMs;
  const it = src.iterator ? src.iterator({ destroyOnReturn: false }) : source[Symbol.asyncIterator]();
  const HEAD = 32;
  let head = new Uint8Array(0);
  const stream: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => ({
      async next() {
        const wait = Math.min(limits.idleMs, deadline - Date.now());
        let timer: NodeJS.Timeout | undefined;
        const stalled = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new UploadStalledError()), Math.max(wait, 0));
        });
        let r: IteratorResult<Uint8Array>;
        try {
          r = await Promise.race([it.next(), stalled]);
        } catch (err) {
          if (err instanceof UploadStalledError) src.destroy?.();   // a peer that stopped sending gets its socket cut, not drained
          throw err;
        } finally {
          clearTimeout(timer);
        }
        if (!r.done && head.length < HEAD) {
          const chunk = r.value;
          const merged = new Uint8Array(Math.min(HEAD, head.length + chunk.length));
          merged.set(head);
          merged.set(chunk.subarray(0, merged.length - head.length), head.length);
          head = merged;
        }
        return r;
      },
      return: () => Promise.resolve({ done: true as const, value: undefined }),
    }),
  };
  return { stream, head: () => head, drain: () => void src.resume?.() };
}

export function storageOf(ctx: PluginContext): BlobStorage {
  const storage = ctx.providers.get<BlobStorage>('storage');
  if (!storage) throw new HttpError(503, 'internal', 'File storage is not available');
  return storage;
}

/** One byte range of `size` asked for by a `Range` header (`bytes=a-b`, `bytes=a-`, `bytes=-n`); null for no header or one this does not serve (several ranges). */
export function parseRange(header: string | string[] | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  if (size === 0) return 'unsatisfiable';
  let start: number;
  let end: number;
  if (m[1] === '') {
    // the last n bytes
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return 'unsatisfiable';
  return { start, end };
}

/** The part of a stream from `start` to `end` (both included), reading and dropping what comes before it. */
async function* slice(stream: AsyncIterable<Uint8Array>, start: number, end: number): AsyncIterable<Uint8Array> {
  let at = 0;
  for await (const chunk of stream) {
    const from = Math.max(0, start - at);
    const to = Math.min(chunk.length, end + 1 - at);
    if (to > from) yield chunk.subarray(from, to);
    at += chunk.length;
    if (at > end) return;
  }
}

/**
 * The bytes of a stored file with the headers every download carries (type, disposition, nosniff, a sandbox CSP, no shared cache). One byte range is served
 * when asked for (`range`): a video plays and seeks in every browser, Safari's included, which asks only for ranges (owner, 2026-11-23: screen recordings).
 */
export function fileContentResponse(file: { mime: string; name: string; size: string | number }, stream: AsyncIterable<Uint8Array>, forceDownload: boolean, rangeHeader?: string | string[]): HttpResponse {
  const disposition = forceDownload ? 'attachment' : dispositionFor(file.mime);
  const size = Number(file.size);
  const common = {
    'content-type': servedMime(file.mime),
    'content-disposition': `${disposition}; filename="${asciiFallback(file.name)}"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cross-origin-resource-policy': 'same-origin',
    // Access is re-decided on every read, so nothing may serve the bytes from a cache without asking.
    'cache-control': 'private, no-cache',
    'accept-ranges': 'bytes',
  };
  const range = parseRange(rangeHeader, size);
  if (range === 'unsatisfiable') {
    // the bytes are not sent: the storage stream is closed
    void stream[Symbol.asyncIterator]().return?.()?.catch(() => undefined);
    return { status: 416, body: '', headers: { ...common, 'content-range': `bytes */${String(size)}` } };
  }
  if (range) {
    return {
      status: 206,
      // the server pipes a Node Readable as bytes (a plain async iterable would be serialised)
      body: Readable.from(slice(stream, range.start, range.end), { objectMode: false }),
      headers: { ...common, 'content-length': String(range.end - range.start + 1), 'content-range': `bytes ${String(range.start)}-${String(range.end)}/${String(size)}` },
    };
  }
  return { status: 200, body: stream, headers: { ...common, 'content-length': String(size) } };
}

export function registerFileRoutes(ctx: PluginContext): void {
  const emit = ctx.audit.emit;

  ctx.http.route({
    ...uploadFileRoute,
    rawBody: true,
    schema: { query: UploadFileQuery, response: UploadFileResponse },
    rateLimit: { limit: 60, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      const { channelId } = ChannelFilesPathParams.parse(req.params);
      const query = UploadFileQuery.parse(req.query);
      const channel = await requireChannel(tx, channelId);
      if (channel.archived_at) throw conflict('This channel is archived');
      if (!channel.can_post) throw forbidden('You can read this channel but not post in it');
      const source = req.stream;
      if (!source) throw invalid('The body must be the file');
      const limit = maxUploadBytes();
      const declaredLength = Number(req.headers['content-length']);
      if (Number.isFinite(declaredLength) && declaredLength > limit) {
        (source as ReadableLike).resume?.();
        throw tooLarge(`That file is larger than the ${limit} byte limit`);
      }
      const storage = storageOf(ctx);
      const name = sanitizeFileName(decodeHeaderName(req.headers['x-file-name']) ?? query.name);
      const release = takeUploadSlot(tx.actor.id);
      if (!release) {
        (source as ReadableLike).resume?.();
        throw new HttpError(429, 'rate_limited', 'Too many uploads at once: wait for one to finish');
      }
      const body = tapped(source);
      let stored;
      try {
        stored = await storage.put(body.stream, { maxBytes: limit });
      } catch (err) {
        body.drain();
        if (err instanceof BlobTooLargeError) throw tooLarge(`That file is larger than the ${limit} byte limit`);
        throw invalid('The upload was interrupted');
      } finally {
        release();
      }
      const mime = decideMime(req.headers['content-type'], body.head());
      try {
        let row: FileRow | undefined;
        for (let n = 1; n <= 100 && !row; n++) {
          const res = await tx.query<FileRow>(
            `INSERT INTO app.files AS f (workspace_id, channel_id, folder_path, name, blob_key, size, mime, sha256, uploader_id)
             VALUES (app.workspace_id(), $1, $2, $3, $4, $5, $6, $7, app.actor())
             ON CONFLICT (channel_id, folder_path, name) WHERE channel_id IS NOT NULL DO NOTHING
             RETURNING ${FILE_COLUMNS}`,
            [channelId, folderOf(channel), numberedName(name, n), stored.blobKey, stored.size, mime, stored.sha256],
          );
          row = res.rows[0];
        }
        if (!row) throw conflict('Too many files with that name in this channel');
        await emit(tx, {
          type: 'files.file.uploaded',
          channelId,
          teamId: channel.team_id,
          fileId: row.id,
          uploaderId: row.uploader_id,
          name: row.name,
          size: Number(row.size),
          mime: row.mime,
        });
        return json(UploadFileResponse.parse(toFileMeta(row)), 201);
      } catch (err) {
        // The row never committed (the transaction rolls back): do not leave bytes nobody can reach.
        await storage.delete(stored.blobKey).catch(() => false);
        throw err;
      }
    }),
  });

  ctx.http.route({
    ...listChannelFilesRoute,
    schema: { query: ListChannelFilesQuery, response: ListChannelFilesResponse },
    handler: route(async (req, tx) => {
      const { channelId } = ChannelFilesPathParams.parse(req.params);
      const q = ListChannelFilesQuery.parse(req.query);
      await requireChannel(tx, channelId);
      const res = await tx.query<FileRow>(
        `SELECT ${FILE_COLUMNS} FROM app.files f WHERE f.channel_id = $1 AND ($2::uuid IS NULL OR f.id < $2) ORDER BY f.id DESC LIMIT $3`,
        [channelId, q.before ?? null, q.limit + 1],
      );
      const more = res.rows.length > q.limit;
      const page = more ? res.rows.slice(0, q.limit) : res.rows;
      const oldest = page[page.length - 1];
      return json(ListChannelFilesResponse.parse({ items: page.map(toFileMeta), nextCursor: more && oldest ? oldest.id : null }));
    }),
  });

  ctx.http.route({
    ...getFileRoute,
    schema: { response: GetFileResponse },
    handler: route(async (req, tx) => {
      const { fileId } = FilePathParams.parse(req.params);
      return json(GetFileResponse.parse(toFileMeta(await requireFile(tx, fileId))));
    }),
  });

  // The bytes. The row is read through row level security on EVERY request: take the channel's access away and the next read is 403,
  // whatever link or token the person holds (there is none: the URL carries only the file id).
  ctx.http.route({
    ...downloadFileRoute,
    handler: route(async (req, tx) => {
      const { fileId } = FilePathParams.parse(req.params);
      const file = await requireFile(tx, fileId);
      // A bot reads a voice message by its transcript (the message text), never the recording (P14-17).
      if (tx.actor.kind === 'bot' && file.mime.startsWith('audio/')) throw forbidden('Bots read the transcript, not the audio.');
      const storage = storageOf(ctx);
      let stream;
      try {
        stream = await storage.get(file.blob_key);
      } catch (err) {
        if (err instanceof BlobNotFoundError) throw notFound('The file is no longer in storage');
        throw err;
      }
      return fileContentResponse(file, stream, req.query['download'] === '1', req.headers['range']);
    }),
  });

  const converter = officeUrl();
  const renditions = converter ? createRenditions(converter, (err) => console.warn(`files: a preview could not be made: ${err instanceof Error ? err.message : 'error'}`)) : null;

  // An Office file as a PDF (P41-05). Who may see it is decided exactly as for its bytes, on every request, BEFORE anything is looked up or started. The
  // conversion itself runs outside this request (rendition.ts), so no database connection waits for it.
  ctx.http.route({
    ...fileRenditionRoute,
    handler: route(async (req, tx) => {
      const { fileId } = FilePathParams.parse(req.params);
      const file = await requireFile(tx, fileId);
      const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
      if (!renditions || !OFFICE_EXTENSIONS.has(ext)) throw notFound('There is no preview for this file');
      const etag = `"${file.sha256}-pdf"`;
      const headers = { 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff', etag };
      // the browser already holds the PDF of exactly this content
      if (req.headers['if-none-match'] === etag) return { status: 304, body: '', headers };
      if (Number(file.size) > SOURCE_LIMIT) throw tooLarge('This file is too large to preview');
      const storage = storageOf(ctx);
      const rendition = renditions.get(`${file.sha256}.${ext}`, ext, () => storage.get(file.blob_key));
      if (rendition.state === 'failed') throw new HttpError(422, 'validation_failed', 'This file could not be turned into a preview');
      if (rendition.state === 'preparing') return { status: 202, body: { state: 'preparing' }, headers: { 'cache-control': 'no-store' } };
      const name = file.name.replace(/\.[a-z0-9]+$/i, '.pdf');
      return {
        status: 200,
        body: Readable.from([rendition.pdf], { objectMode: false }),
        headers: {
          ...headers,
          'content-type': 'application/pdf',
          'content-length': String(rendition.pdf.length),
          'content-disposition': `inline; filename="${asciiFallback(name)}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`,
          'content-security-policy': "default-src 'none'; sandbox",
          'cross-origin-resource-policy': 'same-origin',
        },
      };
    }),
  });

  ctx.http.route({
    ...deleteFileRoute,
    schema: { response: DeleteFileResponse },
    handler: route(async (req, tx) => {
      const { fileId } = FilePathParams.parse(req.params);
      const file = await requireFile(tx, fileId);
      // A Personal file goes with its versions' bytes and without a team-style audit line: that is `DELETE /api/me/files/:fileId` (personal-routes.ts).
      if (file.owner_person_id) throw conflict('Delete a Personal file from your Personal files');
      const manage =
        file.channel_id !== null &&
        (await tx.query<{ ok: boolean }>('SELECT app.channel_can($1, $2) AS ok', [file.channel_id, 'manage'])).rows[0]?.ok === true;
      if (file.uploader_id !== tx.actor.id && !manage) throw forbidden('Only the uploader or a team lead can delete a file');
      const res = await tx.query<{ blob_key: string }>('DELETE FROM app.files WHERE id = $1 RETURNING blob_key', [fileId]);
      if (res.rows.length === 0) throw forbidden('You cannot delete this file');
      await emit(tx, {
        type: 'files.file.deleted',
        channelId: file.channel_id,
        teamId: file.team_id,
        fileId,
        deletedBy: tx.actor.id,
      });
      // Keys are random per upload, so no other row shares these bytes. If this throws the row comes back (the transaction rolls back).
      await storageOf(ctx).delete(file.blob_key);
      return json(DeleteFileResponse.parse({ deleted: true }));
    }),
  });
}
