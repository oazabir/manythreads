import type pg from 'pg';
import { withSystem } from '../db/index.ts';
import { listen } from '../outbox/listen.ts';

// How idle workers learn there is work. A process keeps ONE listener and ONE poll for all its workers: the notification a new job sends wakes its
// queue's worker at once, and the poll (a single query for the queues that have a due job) covers what sends none: a retry or a delayed job coming
// due, a notification lost with its connection. A worker with nothing to do asks the database nothing.

export interface PollMember {
  queue: string;
  /** How soon after becoming due a job must be noticed; the shared poll runs at the shortest of these. */
  everyMs: number;
  /** False while the worker already runs as many jobs as it may. */
  hasRoom(): boolean;
  wake(): void;
}

interface Shared {
  members: Set<PollMember>;
  timer?: { handle: NodeJS.Timeout; everyMs: number };
  /** Resolves to the function that ends the listener, or to undefined if it could not be set up (the next poll tries again). */
  listener?: Promise<(() => Promise<void>) | undefined>;
  polling: boolean;
}

// One per pool, that is one per database a process works on.
const pollers = new WeakMap<pg.Pool, Shared>();

function ensureListener(pool: pg.Pool, s: Shared): Promise<unknown> {
  s.listener ??= listen(pool, 'manythreads_jobs', (queue) => {
    for (const m of s.members) if (m.queue === queue) m.wake();
  }).catch(() => {
    delete s.listener;
    return undefined;
  });
  return s.listener;
}

async function poll(pool: pg.Pool, s: Shared): Promise<void> {
  if (s.polling || ![...s.members].some((m) => m.hasRoom())) return;
  s.polling = true;
  try {
    const due = await withSystem(
      async (tx) => (await tx.query<{ queue: string }>(`SELECT DISTINCT queue FROM app.jobs WHERE state = 'ready' AND run_at <= now()`)).rows,
      { pool },
    );
    const queues = new Set(due.map((r) => r.queue));
    for (const m of s.members) if (queues.has(m.queue) && m.hasRoom()) m.wake();
  } finally {
    s.polling = false;
  }
}

/**
 * Puts a worker under the pool's shared poll and listener, starting them for the first one. `ready` resolves once the listener is in place, so a
 * worker that looks for jobs after it misses none; `leave` takes the worker out and, for the last one, hands the listener's connection back.
 */
export function joinPoller(pool: pg.Pool, member: PollMember): { ready: Promise<unknown>; leave(): Promise<void> } {
  let shared = pollers.get(pool);
  if (!shared) {
    shared = { members: new Set(), polling: false };
    pollers.set(pool, shared);
  }
  const s = shared;
  s.members.add(member);
  if (!s.timer || member.everyMs < s.timer.everyMs) {
    if (s.timer) clearInterval(s.timer.handle);
    const handle = setInterval(() => {
      void ensureListener(pool, s);
      poll(pool, s).catch(() => undefined);
    }, member.everyMs);
    s.timer = { handle, everyMs: member.everyMs };
  }
  return {
    ready: ensureListener(pool, s),
    async leave() {
      if (!s.members.delete(member) || s.members.size > 0) return;
      if (s.timer) clearInterval(s.timer.handle);
      pollers.delete(pool);
      await (await s.listener)?.();
    },
  };
}
