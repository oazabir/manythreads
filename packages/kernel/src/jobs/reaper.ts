import type pg from 'pg';
import { withSystem } from '../db/index.ts';

// The reaper recovers stuck jobs: ones marked running whose worker no longer holds them. A process runs ONE for all its workers, because the query
// looks at every queue: each job is judged by the attempt limit of its own queue, never by the limit of whichever worker happened to look.

/** The attempt limit of a queue this process has no worker for (and of a worker that names none). */
export const DEFAULT_MAX_ATTEMPTS = 5;

export interface ReapOptions {
  /** Attempt limit by queue name; a queue not listed here uses `maxAttempts`. */
  limits?: ReadonlyMap<string, number>;
  maxAttempts?: number;
  pool?: pg.Pool;
}

/** Returns the queue of every job it took back: to ready, or to dead when that queue's attempts are used up. */
async function reap(options: ReapOptions): Promise<string[]> {
  const { limits, maxAttempts = DEFAULT_MAX_ATTEMPTS } = options;
  return withSystem(
    async (tx) => {
      const res = await tx.query<{ queue: string }>(
        `WITH orphan AS (
           SELECT j.id, coalesce(($2::jsonb ->> j.queue)::int, $1::int) AS max_attempts FROM app.jobs j
           WHERE j.state = 'running'
             AND NOT EXISTS (SELECT 1 FROM app.job_leases l WHERE l.job_id = j.id AND l.expires_at > now())
           FOR UPDATE OF j SKIP LOCKED),
         gone AS (DELETE FROM app.job_leases WHERE job_id IN (SELECT id FROM orphan))
         UPDATE app.jobs j SET
           state = CASE WHEN j.attempts >= o.max_attempts THEN 'dead' ELSE 'ready' END,
           run_at = now(), last_error = coalesce(j.last_error, 'lease lost'),
           finished_at = CASE WHEN j.attempts >= o.max_attempts THEN now() END
         FROM orphan o WHERE j.id = o.id
         RETURNING j.queue`,
        [maxAttempts, JSON.stringify(Object.fromEntries(limits ?? []))],
      );
      return res.rows.map((r) => r.queue);
    },
    options.pool ? { pool: options.pool } : {},
  );
}

/**
 * Running jobs whose lease is missing (the UNLOGGED table was emptied by a crash) or expired go back to ready, or to dead when their queue's
 * attempts are used up. Returns how many it took back.
 */
export async function reapJobs(options: ReapOptions = {}): Promise<number> {
  return (await reap(options)).length;
}

export interface ReaperMember {
  queue: string;
  maxAttempts: number;
  /** How often this worker wants stuck jobs looked for; the shared reaper runs at the shortest of these. */
  everyMs: number;
  /** Called when the reaper took back a job of this queue. */
  wake(): void;
}

interface Shared {
  members: Set<ReaperMember>;
  /** Kept when a worker leaves: a job it could not settle while stopping is still judged by its own limit. */
  limits: Map<string, number>;
  timer?: { handle: NodeJS.Timeout; everyMs: number };
}

// One per pool, that is one per database a process works on.
const reapers = new WeakMap<pg.Pool, Shared>();

/** Puts a worker under the pool's shared reaper, starting it for the first one. The returned function takes the worker out again. */
export function joinReaper(pool: pg.Pool, member: ReaperMember): () => void {
  let shared = reapers.get(pool);
  if (!shared) {
    shared = { members: new Set(), limits: new Map() };
    reapers.set(pool, shared);
  }
  const s = shared;
  s.members.add(member);
  // Two workers of one queue that disagree: the smaller limit, so a job is never run more often than a worker of its queue allows.
  s.limits.set(member.queue, Math.min(member.maxAttempts, s.limits.get(member.queue) ?? member.maxAttempts));
  if (!s.timer || member.everyMs < s.timer.everyMs) {
    if (s.timer) clearInterval(s.timer.handle);
    const handle = setInterval(() => {
      reap({ limits: s.limits, pool }).then(
        (queues) => {
          for (const m of s.members) if (queues.includes(m.queue)) m.wake();
        },
        () => undefined,
      );
    }, member.everyMs);
    s.timer = { handle, everyMs: member.everyMs };
  }
  return () => {
    if (!s.members.delete(member) || s.members.size > 0) return;
    if (s.timer) clearInterval(s.timer.handle);
    reapers.delete(pool);
  };
}
