import { QueryClient } from '@tanstack/query-core';
import type { Transport, TransportResponse } from './client';

/*
 * The page's cache of reads (P51), held by TanStack Query and keyed by the address asked for. Every GET of the API client goes through it:
 *  - parts of a screen that ask for the same thing at the same moment share one request;
 *  - a few lists that a screen asks for several times while it opens are used again for some seconds;
 *  - the answers of a view (one request that brings back many reads) are put here, where the parts that need them look.
 * Anything this tab writes, and every live push from the server, makes all of it old: the next read goes to the server.
 */

/** Lists asked for by several parts of a screen one after the other: an answer this young is used again. */
const SHARED = [/^\/api\/teams$/, /^\/api\/teams\/[^/?]+\/(bots|bot-runners|projects|runners|roster)$/, /^\/api\/templates$/, /^\/api\/custom-emoji$/];
const SHARED_FRESH_MS = 3_000;
/** How long an answer that came in a view waits for the part that wants it. */
const VIEW_FRESH_MS = 5_000;
/** Writes that change nothing a read shows ("I am watching this", "I am here"). */
const QUIET_WRITES = [/\/watch\//, /^\/api\/presence(?:[/?]|$)/, /\/typing$/];

const answered = (res: TransportResponse): boolean => res.status >= 200 && res.status < 300;

/** A refusal is handed to whoever asked, and never kept. */
class Refused extends Error {
  constructor(readonly answer: TransportResponse) {
    super(`HTTP ${answer.status}`);
  }
}

/** Reads that are on their way inside one view. */
export interface ExpectedReads {
  answer(path: string, res: TransportResponse): void;
  /** The view ended (or failed): what it did not bring is asked for on its own. */
  done(): void;
}

export interface ReadCache {
  read(url: string, send: () => Promise<TransportResponse>): Promise<TransportResponse>;
  /** Says that these addresses will be answered by a view: whoever asks for one now waits for it. */
  expect(paths: readonly string[]): ExpectedReads;
  /** This tab is writing, or has written, to `url`. */
  wrote(url: string): void;
  /** Something may have changed on the server (a live push, a reconnect, another person signed in): everything held is old. */
  changed(): void;
}

export interface ReadCacheOptions {
  /** Asked before a read is sent: a promise means "not yet". */
  hold?: (url: string) => Promise<void> | null;
  now?: () => number;
}

export function createReadCache(transport: Transport, options: ReadCacheOptions = {}): ReadCache {
  const now = options.now ?? Date.now;
  const queries = new QueryClient({ defaultOptions: { queries: { gcTime: 30_000, networkMode: 'always', retry: false, structuralSharing: false } } });
  // part of every key: after a change, a read never joins a request that left before it
  let generation = 0;
  /** Addresses a view is bringing (until: for ever) or has just brought (until: a few seconds from then). */
  const fromView = new Map<string, number>();

  const kept = async (send: () => Promise<TransportResponse>): Promise<TransportResponse> => {
    const res = await send();
    if (!answered(res)) throw new Refused(res);
    return res;
  };
  const freshFor = (url: string): number => {
    const until = fromView.get(url);
    if (until !== undefined) {
      if (until > now()) return VIEW_FRESH_MS;
      fromView.delete(url);
    }
    return SHARED.some((r) => r.test(url)) ? SHARED_FRESH_MS : 0;
  };
  const once = (url: string, send: () => Promise<TransportResponse>): Promise<TransportResponse> =>
    queries.fetchQuery({ queryKey: [generation, url], queryFn: () => kept(send), staleTime: freshFor(url) }).catch((e: unknown) => {
      if (e instanceof Refused) return e.answer;
      throw e;
    });
  const changed = (): void => {
    generation += 1;
    fromView.clear();
    queries.removeQueries({ predicate: (q) => q.state.fetchStatus === 'idle' });
  };

  return {
    read(url, send) {
      const wait = options.hold?.(url);
      return wait ? wait.then(() => once(url, send)) : once(url, send);
    },
    expect(paths) {
      const asked = generation;
      const waiting = new Map<string, (res: TransportResponse | null) => void>();
      for (const path of paths) {
        if (queries.getQueryState([asked, path])?.fetchStatus === 'fetching') continue;
        const told = new Promise<TransportResponse | null>((resolve) => waiting.set(path, resolve));
        const alone = (): Promise<TransportResponse> => transport({ method: 'GET', url: path, headers: { accept: 'application/json' }, credentials: 'include' });
        fromView.set(path, Number.POSITIVE_INFINITY);
        void queries.prefetchQuery({ queryKey: [asked, path], queryFn: () => kept(async () => (await told) ?? alone()), staleTime: 0 });
      }
      const settle = (path: string, res: TransportResponse | null): void => {
        const resolve = waiting.get(path);
        if (!resolve) return;
        waiting.delete(path);
        if (asked === generation) fromView.set(path, now() + VIEW_FRESH_MS);
        resolve(res);
      };
      return {
        answer: settle,
        done: () => [...waiting.keys()].forEach((path) => settle(path, null)),
      };
    },
    wrote(url) {
      if (!QUIET_WRITES.some((r) => r.test(url))) changed();
    },
    changed,
  };
}
