import { channelViewPaths } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { createApiClient, setTransport, type Transport, type TransportResponse } from '../src/api/client';
import { createReadCache } from '../src/api/readCache';
import { fetchChannel, fetchChannelLinks, fetchChannelMembers, fetchDrafts, fetchScheduled, probeFiles } from '../src/api/endpoints';
import { eachLine } from '../src/api/views';
import { fetchScheduledMeetings } from '../src/meetings/api';
import { fetchActiveRuns } from '../src/runs/api';
import { fetchChannelBoards } from '../src/screens/boards/api';
import { fetchChannelApprovals, fetchChannelTodos } from '../src/taskview/api';

// The page's cache of reads and the views that fill it (PLAN P51-03).

const ok = (body: unknown): TransportResponse => ({ status: 200, body });

/** A server that answers when told to, and counts what it was asked. */
function server() {
  const asked: string[] = [];
  const held: Array<() => void> = [];
  let n = 0;
  const transport: Transport = (req) => {
    asked.push(`${req.method} ${req.url}`);
    n += 1;
    const answer = ok({ n });
    return new Promise((resolve) => held.push(() => resolve(answer)));
  };
  const answerAll = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 0));
    held.splice(0).forEach((f) => f());
  };
  return { asked, transport, answerAll };
}

const send = (t: Transport, url: string) => () => t({ method: 'GET', url, headers: {}, credentials: 'include' });

describe('the cache of reads', () => {
  it('sends one request for two parts asking at the same moment, and asks again later', async () => {
    const s = server();
    const cache = createReadCache(s.transport);
    const both = [cache.read('/api/x', send(s.transport, '/api/x')), cache.read('/api/x', send(s.transport, '/api/x'))];
    await s.answerAll();
    expect(await Promise.all(both)).toEqual([ok({ n: 1 }), ok({ n: 1 })]);
    const later = cache.read('/api/x', send(s.transport, '/api/x'));
    await s.answerAll();
    expect(await later).toEqual(ok({ n: 2 }));
  });

  it('uses a list the whole page asks for again for a few seconds, until something is written', async () => {
    const s = server();
    const cache = createReadCache(s.transport);
    const first = cache.read('/api/teams', send(s.transport, '/api/teams'));
    await s.answerAll();
    await first;
    expect(await cache.read('/api/teams', send(s.transport, '/api/teams'))).toEqual(ok({ n: 1 }));
    cache.wrote('/api/channels/c/watch/lease'); // changes nothing a read shows
    expect(await cache.read('/api/teams', send(s.transport, '/api/teams'))).toEqual(ok({ n: 1 }));
    cache.wrote('/api/teams');
    const after = cache.read('/api/teams', send(s.transport, '/api/teams'));
    await s.answerAll();
    expect(await after).toEqual(ok({ n: 2 }));
  });

  it('never joins a request that left before a change', async () => {
    const s = server();
    const cache = createReadCache(s.transport);
    const before = cache.read('/api/x', send(s.transport, '/api/x'));
    await new Promise((r) => setTimeout(r, 0));
    cache.changed();
    const after = cache.read('/api/x', send(s.transport, '/api/x'));
    await s.answerAll();
    expect(await before).toEqual(ok({ n: 1 }));
    expect(await after).toEqual(ok({ n: 2 }));
  });

  it('hands a refusal to whoever asked and does not keep it', async () => {
    let n = 0;
    const transport: Transport = () => Promise.resolve({ status: n++ === 0 ? 403 : 200, body: {} });
    const cache = createReadCache(transport);
    expect((await cache.read('/api/teams', send(transport, '/api/teams'))).status).toBe(403);
    expect((await cache.read('/api/teams', send(transport, '/api/teams'))).status).toBe(200);
  });

  it('keeps whoever asks waiting for the view, gives each its line as it comes, and reads alone what the view did not bring', async () => {
    const s = server();
    const cache = createReadCache(s.transport);
    const expected = cache.expect(['/api/a', '/api/b']);
    const a = cache.read('/api/a', send(s.transport, '/api/a'));
    const b = cache.read('/api/b', send(s.transport, '/api/b'));
    expected.answer('/api/a', ok('from the view'));
    expect(await a).toEqual(ok('from the view'));
    expect(s.asked).toEqual([]);
    // a part that asks just after the line arrived finds it
    expect(await cache.read('/api/a', send(s.transport, '/api/a'))).toEqual(ok('from the view'));
    expected.done();
    await s.answerAll();
    await s.answerAll();
    expect(await b).toEqual(ok({ n: 1 }));
    expect(s.asked).toEqual(['GET /api/b']);
  });

  it('is cleared by a write made through the API client', async () => {
    const s = server();
    const cache = createReadCache(s.transport);
    const client = createApiClient({ transport: s.transport, reads: cache, cookies: () => '' });
    const any = { response: { safeParse: (v: unknown) => ({ success: true as const, data: v }) } };
    const read = () => client.call({ method: 'GET', path: '/api/teams' }, any as never);
    const one = read();
    await s.answerAll();
    await one;
    await read();
    expect(s.asked).toEqual(['GET /api/teams']);
    const write = client.call({ method: 'POST', path: '/api/teams' }, any as never);
    await s.answerAll();
    await write;
    const two = read();
    await s.answerAll();
    await two;
    expect(s.asked).toEqual(['GET /api/teams', 'POST /api/teams', 'GET /api/teams']);
  });
});

describe('the channel view', () => {
  it('names exactly the addresses the channel’s parts ask for', async () => {
    const asked: string[] = [];
    setTransport((req) => {
      asked.push(req.url);
      return Promise.resolve({ status: 404, body: undefined });
    });
    const id = '0190cccc-cccc-7ccc-8ccc-cccccccccccc';
    await Promise.allSettled([
      fetchChannel(id),
      fetchChannelMembers(id),
      fetchChannelTodos(id),
      fetchActiveRuns(id),
      fetchChannelApprovals(id),
      fetchChannelLinks(id),
      probeFiles(id),
      fetchChannelBoards(id),
      fetchScheduledMeetings(id, { upcoming: '1', limit: 10 }),
      fetchScheduled(id),
      fetchDrafts(id),
    ]);
    expect(asked.sort()).toEqual(channelViewPaths(id).sort());
  });

  it('takes lines as they arrive, however the bytes are cut', async () => {
    const bytes = new TextEncoder().encode('{"a":"é"}\n{"b":2}\n');
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3));
        c.close();
      },
    });
    const lines: string[] = [];
    await eachLine(body, (l) => lines.push(l));
    expect(lines).toEqual(['{"a":"é"}', '{"b":2}']);
  });
});
