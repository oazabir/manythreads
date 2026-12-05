import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';

// The S3-compatible side of backups, used by the server (the "Test the connection" button) and by the backup job's own program (runner/main.ts, which copies a backup to the
// bucket, prunes the oldest and reads one back). A backup is a folder of files; in the bucket it is the objects `<prefix><set>/<file>`, the manifest written last, so a set that
// has a manifest is a whole one.

export interface S3Target {
  /** Empty for Amazon S3. */
  endpoint: string;
  region: string;
  bucket: string;
  /** Empty or ending in `/`. */
  prefix: string;
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
}

export const SET_NAME = /^[0-9]{8}T[0-9]{6}Z$/;
/** The file written last: a folder in the bucket without it is an upload that did not finish. */
export const MANIFEST = 'manifest.txt';

/** `/a//b` → `a/b/`; empty stays empty. */
export function normalizePrefix(prefix: string): string {
  const parts = prefix.split('/').map((p) => p.trim()).filter((p) => p !== '' && p !== '.' && p !== '..');
  return parts.length === 0 ? '' : `${parts.join('/')}/`;
}

/** Addresses a backup must never be sent to: the cloud's instance-metadata service (it hands out the machine's own credentials). */
export function endpointProblem(endpoint: string): string | null {
  if (endpoint === '') return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return 'The address is not a web address. It looks like https://s3.example.com.';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'The address must start with https:// or http://.';
  if (url.username !== '' || url.password !== '') return 'Leave the user name and password out of the address; they go in the two key fields.';
  const host = url.hostname.toLowerCase();
  if (host.startsWith('169.254.') || host === 'metadata.google.internal' || host === '[fd00:ec2::254]') return 'That address is the cloud\'s metadata service, not a bucket. Use the bucket service\'s own address.';
  return null;
}

export function createClient(t: S3Target): S3Client {
  return new S3Client({
    region: t.region || 'us-east-1',
    forcePathStyle: t.pathStyle,
    // Checksums only where S3 requires them: the default (CRC32 trailers on every upload) is refused by older MinIO and some other stores.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 3,
    requestHandler: { connectionTimeout: 10_000, requestTimeout: 120_000 },
    ...(t.endpoint !== '' ? { endpoint: t.endpoint } : {}),
    credentials: { accessKeyId: t.accessKeyId, secretAccessKey: t.secretAccessKey },
  });
}

/** What a failure means, in a sentence a person can act on. Never the credentials, never a stack. */
export function describeError(err: unknown, t: Pick<S3Target, 'endpoint' | 'bucket'>): string {
  const e = err as { name?: string; Code?: string; code?: string; message?: string; $metadata?: { httpStatusCode?: number }; cause?: { code?: string } };
  const name = e.name ?? e.Code ?? '';
  const code = e.code ?? e.cause?.code ?? '';
  const status = e.$metadata?.httpStatusCode;
  if (name === 'NoSuchBucket' || (status === 404 && name === 'NotFound')) return `There is no bucket called "${t.bucket}" at that address, or the key cannot see it.`;
  if (name === 'InvalidAccessKeyId') return 'The store does not know that access key ID.';
  if (name === 'SignatureDoesNotMatch') return 'The secret access key does not match the access key ID.';
  if (name === 'AccessDenied' || name === 'Forbidden' || status === 403) return 'The key is not allowed to write to that bucket. It needs to list, read, write and delete objects.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'That address does not exist or cannot be looked up from here.';
  if (code === 'ECONNREFUSED') return 'Nothing answers at that address and port.';
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || name === 'TimeoutError' || name === 'RequestTimeout') return 'The store did not answer in time.';
  if (code === 'CERT_HAS_EXPIRED' || code === 'DEPTH_ZERO_SELF_SIGNED_CERT' || code === 'SELF_SIGNED_CERT_IN_CHAIN' || code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return 'The store\'s HTTPS certificate is not trusted from here.';
  }
  if (status !== undefined && status >= 500) return `The store answered with an error (${status}). Try again in a moment.`;
  if (name === 'PermanentRedirect' || status === 301) return 'The bucket lives in another region or address. Check the region.';
  const msg = (e.message ?? '').replace(/\s+/g, ' ').trim();
  return msg === '' ? `The store refused the request (${name || 'unknown error'}).` : `The store refused the request: ${msg.slice(0, 160)}`;
}

/** Writes a small object, reads it back, deletes it. Returns a sentence either way. */
export async function testTarget(t: S3Target, client: S3Client = createClient(t)): Promise<{ ok: boolean; message: string }> {
  const key = `${t.prefix}.manythreads-test-${Date.now().toString(36)}`;
  const body = `manythreads backup test ${new Date().toISOString()}`;
  try {
    // a listing, not HeadBucket: a refused HEAD carries no reason, a refused listing says which key or bucket is wrong
    await client.send(new ListObjectsV2Command({ Bucket: t.bucket, Prefix: t.prefix, MaxKeys: 1 }));
    await client.send(new PutObjectCommand({ Bucket: t.bucket, Key: key, Body: body, ContentType: 'text/plain' }));
    const got = await client.send(new GetObjectCommand({ Bucket: t.bucket, Key: key }));
    const text = (await got.Body?.transformToString()) ?? '';
    await client.send(new DeleteObjectCommand({ Bucket: t.bucket, Key: key }));
    if (text !== body) return { ok: false, message: 'The store accepted the test file but gave back something else.' };
    return { ok: true, message: `Connected. A test file was written to "${t.bucket}", read back and removed.` };
  } catch (err) {
    return { ok: false, message: describeError(err, t) };
  } finally {
    client.destroy();
  }
}

/** The names of the sets in the bucket (folders named like a UTC time that hold a manifest), oldest first. */
export async function listSets(client: S3Client, t: S3Target): Promise<string[]> {
  const names: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: t.bucket, Prefix: t.prefix, Delimiter: '/', ...(token ? { ContinuationToken: token } : {}) }));
    for (const p of page.CommonPrefixes ?? []) {
      const name = (p.Prefix ?? '').slice(t.prefix.length).replace(/\/$/, '');
      if (SET_NAME.test(name)) names.push(name);
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return names.sort();
}

async function keysOf(client: S3Client, t: S3Target, set: string): Promise<string[]> {
  const keys: string[] = [];
  let token: string | undefined;
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: t.bucket, Prefix: `${t.prefix}${set}/`, ...(token ? { ContinuationToken: token } : {}) }));
    for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return keys;
}

/**
 * Copies the files of one set (a local folder) into the bucket and checks each arrived with the size it left with. The manifest goes last. Returns the bytes copied.
 * A set that fails half way is removed again, so the bucket never holds a set that looks whole and is not.
 */
export async function uploadSet(client: S3Client, t: S3Target, set: string, dir: string): Promise<number> {
  const files = (await readdir(dir)).filter((f) => !f.startsWith('.'));
  files.sort((a, b) => (a === MANIFEST ? 1 : b === MANIFEST ? -1 : a.localeCompare(b)));
  let bytes = 0;
  try {
    for (const file of files) {
      const path = join(dir, file);
      const size = (await stat(path)).size;
      const key = `${t.prefix}${set}/${file}`;
      await new Upload({ client, params: { Bucket: t.bucket, Key: key, Body: createReadStream(path) }, partSize: 16 * 1024 * 1024, queueSize: 3 }).done();
      const head = await client.send(new HeadObjectCommand({ Bucket: t.bucket, Key: key }));
      if (head.ContentLength !== size) throw new Error(`${file} arrived as ${head.ContentLength ?? 0} bytes but left as ${size}`);
      bytes += size;
    }
  } catch (err) {
    await removeSet(client, t, set).catch(() => undefined);
    throw err;
  }
  return bytes;
}

/** Deletes every object of one set. */
export async function removeSet(client: S3Client, t: S3Target, set: string): Promise<void> {
  const keys = await keysOf(client, t, set);
  for (let i = 0; i < keys.length; i += 1000) {
    await client.send(new DeleteObjectsCommand({ Bucket: t.bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
  }
}

/** Keeps the newest `keep` sets and removes the rest. Returns the names removed. Folders that are not named like a set are never touched. */
export async function pruneSets(client: S3Client, t: S3Target, keep: number): Promise<string[]> {
  const sets = await listSets(client, t);
  const excess = sets.slice(0, Math.max(0, sets.length - keep));
  for (const set of excess) await removeSet(client, t, set);
  return excess;
}

/** Reads one set from the bucket into a local folder (the restore path). */
export async function downloadSet(client: S3Client, t: S3Target, set: string, dest: string): Promise<string[]> {
  await mkdir(dest, { recursive: true });
  const keys = await keysOf(client, t, set);
  const names: string[] = [];
  for (const key of keys) {
    const name = key.slice(`${t.prefix}${set}/`.length);
    if (name === '' || name.includes('/')) continue;
    const got = await client.send(new GetObjectCommand({ Bucket: t.bucket, Key: key }));
    await pipeline(got.Body as NodeJS.ReadableStream, createWriteStream(join(dest, name)));
    names.push(name);
  }
  return names;
}
