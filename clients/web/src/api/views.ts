import { ChannelViewLine, SetupViewQuery, SetupViewResponse, channelViewPaths, channelViewRoute, setupViewRoute } from '@manythreads/shared';
import { activeReads, buildPath, call } from './client';
import { trackRequest } from './ready';

/** If nobody says the messages are here, the channel view is asked for anyway after this long. */
const START_BY_MS = 1_500;

/** Reads an answer of one JSON object per line, handing each over as it arrives. */
export async function eachLine(body: ReadableStream<Uint8Array>, take: (line: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let held = '';
  for (;;) {
    const { done, value } = await reader.read();
    held += decoder.decode(value, { stream: !done });
    const lines = held.split('\n');
    held = lines.pop() ?? '';
    for (const line of lines) if (line !== '') take(line);
    if (done) return;
  }
}

const waiting = new Map<string, () => void>();

/**
 * Call before the channel's parts are drawn: their reads then wait for the view instead of each going to the server. Returns `start`, which sends the one
 * request; call it when the messages have arrived. Without the real transport (mock mode, tests) it does nothing and every part reads for itself.
 */
export function prepareChannelView(channelId: string): () => void {
  const held = waiting.get(channelId);
  if (held) return held;
  const reads = activeReads();
  if (!reads) return () => undefined;
  const expected = reads.expect(channelViewPaths(channelId));
  let started = false;
  const start = (): void => {
    if (started) return;
    started = true;
    clearTimeout(late);
    waiting.delete(channelId);
    void trackRequest(async () => {
      const res = await fetch(buildPath(channelViewRoute.path, { channelId }), { headers: { accept: 'application/x-ndjson' }, credentials: 'include' });
      if (!res.ok || !res.body) return;
      await eachLine(res.body, (text) => {
        const line = ChannelViewLine.safeParse(JSON.parse(text));
        if (line.success) expected.answer(line.data.path, { status: line.data.status, body: line.data.body ?? undefined });
      });
    })
      .catch(() => undefined) // what the view did not bring is read on its own
      .finally(() => expected.done());
  };
  const late = setTimeout(start, START_BY_MS);
  waiting.set(channelId, start);
  return start;
}

export const fetchSetupView = (mode: SetupViewQuery['mode']) => call(setupViewRoute, { request: SetupViewQuery, response: SetupViewResponse }, { mode });
