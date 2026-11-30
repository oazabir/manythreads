import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { FileMeta } from '@manythreads/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRenditions, type Rendition, type Renditions } from '../src/rendition.ts';
import { createWorld, ensureChannels, personas, type FilesWorld, type Persona } from './world.ts';

// Office previews (P41-05): an Office file comes back as the PDF the converter made, only to someone who may read the file (asked on every request, cached
// or not), made once per content; other types, a broken file and a workspace without a converter answer plainly. The converter here is a stand-in.

const { nadia, omar, lena } = personas;
let w: FilesWorld;
let converter: Server;
let dev = '';
const calls: Array<{ ext: string; body: string }> = [];

beforeAll(async () => {
  converter = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      const body = Buffer.concat(parts).toString();
      calls.push({ ext: new URL(req.url ?? '/', 'http://x').searchParams.get('ext') ?? '', body });
      if (body.startsWith('broken')) return void res.writeHead(422).end('no');
      res.writeHead(200, { 'content-type': 'application/pdf' }).end(`%PDF-1.4 made from ${body}`);
    });
  });
  await new Promise<void>((r) => converter.listen(0, '127.0.0.1', r));
  process.env['MANYTHREADS_OFFICE_URL'] = `http://127.0.0.1:${String((converter.address() as AddressInfo).port)}/`;
  w = await createWorld();
  await ensureChannels(w);
  dev = await w.channelId('engineering', 'dev');
}, 180_000);
afterAll(async () => {
  delete process.env['MANYTHREADS_OFFICE_URL'];
  await w?.close();
  converter?.close();
});

const ask = (who: Persona, fileId: string, headers: Record<string, string> = {}) =>
  fetch(`${w.server.url}/api/files/${fileId}/rendition`, { headers: { 'x-manythreads-dev-actor': JSON.stringify({ kind: 'person', id: who.actorId, workspaceId: who.workspaceId }), ...headers } });

/** Asks until the answer is no longer "preparing". */
async function settled(who: Persona, fileId: string): Promise<Response> {
  for (let i = 0; i < 100; i++) {
    const res = await ask(who, fileId);
    if (res.status !== 202) return res;
    expect(await res.json()).toEqual({ state: 'preparing' });
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('still preparing');
}

const upload = async (name: string, body: string) => FileMeta.parse((await w.upload(nadia, dev, body, { name, type: 'application/octet-stream' })).body);

describe('GET /api/files/:fileId/rendition', () => {
  it('answers "preparing", then the PDF made from exactly the stored bytes, and converts a content once', async () => {
    const file = await upload('plan.docx', 'the plan');
    calls.length = 0;
    const first = await ask(nadia, file.id);
    expect(first.status).toBe(202);
    const res = await settled(nadia, file.id);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(res.headers.get('cache-control')).toBe('private, no-cache');
    expect(res.headers.get('content-disposition')).toContain('plan.pdf');
    expect(await res.text()).toBe('%PDF-1.4 made from the plan');
    expect((await ask(nadia, file.id)).status).toBe(200);
    const held = await ask(nadia, file.id, { 'if-none-match': res.headers.get('etag') ?? '' });
    expect(held.status).toBe(304);
    expect(calls).toEqual([{ ext: 'docx', body: 'the plan' }]);
  });

  it('asks who may read the file on every request, before anything is looked up or started', async () => {
    const file = await upload('numbers.xlsx', 'the numbers');
    calls.length = 0;
    expect((await ask(lena, file.id)).status).toBe(403);
    expect(calls).toEqual([]);
    await w.grant(dev, lena, 'read');
    expect((await settled(lena, file.id)).status).toBe(200);
    await w.revoke(dev, lena);
    const after = await ask(lena, file.id);
    expect(after.status).toBe(403);
    // not even "you already have it"
    expect((await ask(lena, file.id, { 'if-none-match': '"anything"' })).status).toBe(403);
  });

  it('keeps a Personal file to its owner', async () => {
    const made = await w.uploadPersonal(nadia, 'Notes', 'private words', { name: 'mine.odt' });
    const id = (made.body as { id: string }).id;
    expect((await settled(nadia, id)).status).toBe(200);
    expect((await ask(omar, id)).status).toBe(403);
  });

  it('has no preview of other types, and says plainly when a file cannot be converted (once, not on every ask)', async () => {
    const text = await upload('notes.txt', 'plain');
    expect((await ask(nadia, text.id)).status).toBe(404);
    const bad = await upload('bad.pptx', 'broken slides');
    calls.length = 0;
    const res = await settled(nadia, bad.id);
    expect(res.status).toBe(422);
    expect(await res.text()).toContain('could not be turned into a preview');
    expect((await ask(nadia, bad.id)).status).toBe(422);
    expect(calls).toHaveLength(1);
  });
});

describe('the memory of made previews', () => {
  const bytes = async function* (text: string) {
    yield Buffer.from(text);
  };
  const until = async (renditions: Renditions, key: string, text: string): Promise<Rendition> => {
    for (let i = 0; i < 100; i++) {
      const got = renditions.get(key, 'docx', async () => bytes(text));
      if (got.state !== 'preparing') return got;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error('still preparing');
  };
  const url = () => (process.env['MANYTHREADS_OFFICE_URL'] ?? '').replace(/\/$/, '');
  const limits = { entryBytes: 100, totalBytes: 100, running: 1, timeoutMs: 5_000, retryAfterMs: 60_000 };

  it('drops the least recently asked when full, refuses a result over the limit, and runs only so many at once', async () => {
    const errors: unknown[] = [];
    const renditions = createRenditions(url(), (e) => errors.push(e), limits);
    // each result is 19 + 30 bytes: two fit, a third pushes the oldest out
    const one = 'a'.repeat(30);
    expect((await until(renditions, 'one', one)).state).toBe('ready');
    expect((await until(renditions, 'two', 'b'.repeat(30))).state).toBe('ready');
    expect((await until(renditions, 'one', one)).state).toBe('ready');
    expect((await until(renditions, 'three', 'c'.repeat(30))).state).toBe('ready');
    calls.length = 0;
    expect(renditions.get('one', 'docx', async () => bytes(one)).state).toBe('ready');
    expect(renditions.get('two', 'docx', async () => bytes('b')).state).toBe('preparing');
    // one is being made: another waits its turn and is not started
    let read = 0;
    expect(renditions.get('four', 'docx', async () => (read++, bytes('d'))).state).toBe('preparing');
    expect(read).toBe(0);
    await until(renditions, 'two', 'b');
    expect((await until(renditions, 'big', 'e'.repeat(200))).state).toBe('failed');
    expect(errors).toHaveLength(1);
  });
});
