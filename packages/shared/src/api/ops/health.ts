import { z } from 'zod';
import { IsoDateTime } from '../../common/time.ts';
import type { ApiRoute } from '../client/route.ts';

// Workspace → System health (PLAN P10-10). The same numbers the server's `/metrics` endpoint hands to a monitoring system, shown to workspace
// admins, plus the verdict of each check against its limit. Read-only; the limits are set by the deployment's environment, not here.

const count = z.number().int().nonnegative();
const seconds = z.number().nonnegative();

/** A volume the server can see (the attachment store, the team repositories) and how full it is. */
export const OpsVolume = z.object({
  name: z.string().min(1).max(40),
  totalBytes: z.number().nonnegative(),
  freeBytes: z.number().nonnegative(),
  usedPercent: z.number().min(0).max(100),
  /** The id of the disk the folder sits on (two folders on one disk share it, so a page can count that disk once). Absent from an older server or a disk that cannot say. */
  device: z.string().min(1).max(40).optional(),
});
export type OpsVolume = z.infer<typeof OpsVolume>;

/**
 * Everything measured in one pass. A section is `null` when it could not be read (the table is missing or the query failed); the health
 * watcher then skips the checks that depend on it rather than reporting a guess.
 */
export const OpsHealthSnapshot = z.object({
  takenAt: IsoDateTime,
  /** The outbox: events written with a change and not yet handed to every subscriber. `oldestAgeSeconds` is the outbox lag. */
  outbox: z.object({ backlog: count, retrying: count, oldestAgeSeconds: seconds }).nullable(),
  /** Background jobs waiting for a worker (`ready`, due now), running, and given up on (`dead`). */
  jobs: z
    .object({
      ready: count,
      running: count,
      dead: count,
      oldestReadyAgeSeconds: seconds,
      queues: z.array(z.object({ queue: z.string(), ready: count, oldestAgeSeconds: seconds })),
    })
    .nullable(),
  /** Bot run slots: runs in progress against the limit of runs at once in one server process, and runs waiting for a slot. */
  runs: z.object({ slotsUsed: count, slotsLimit: count, queued: count, oldestQueuedAgeSeconds: seconds }).nullable(),
  approvals: z.object({ pending: count, oldestPendingAgeSeconds: seconds }).nullable(),
  /** Model budgets: how many have a dollar cap, how many are at 80 % or more, how many are used up, and the fullest one. */
  budgets: z.object({ limits: count, nearLimit: count, exhausted: count, maxBurnPercent: z.number().nonnegative() }).nullable(),
  database: z.object({ connectionsUsed: count, connectionsMax: count }).nullable(),
  /**
   * Copies of the database that follow the main one (standbys). `standbys` is how many are connected; `lagSeconds` is how far behind the slowest is, `null` when there is none (a
   * single database, the usual small install) or when it cannot be read. Absent on a snapshot taken by an older server.
   */
  replication: z.object({ standbys: count, lagSeconds: seconds.nullable() }).nullable().optional(),
  process: z.object({
    residentBytes: count,
    heapUsedBytes: count,
    eventLoopLagP99Seconds: seconds,
    uptimeSeconds: seconds,
  }),
  volumes: z.array(OpsVolume),
});
export type OpsHealthSnapshot = z.infer<typeof OpsHealthSnapshot>;

/** One check against its limit. `value` is `null` when the section it reads could not be measured. */
export const OpsHealthCheck = z.object({
  name: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  unit: z.enum(['percent', 'seconds']),
  value: z.number().nullable(),
  /** 0 means the check is switched off. */
  threshold: z.number().nonnegative(),
  breached: z.boolean(),
  /** When the current episode began; `null` while the check is fine. */
  since: IsoDateTime.nullable(),
});
export type OpsHealthCheck = z.infer<typeof OpsHealthCheck>;

export const OpsHealthResponse = z.object({
  snapshot: OpsHealthSnapshot,
  checks: z.array(OpsHealthCheck),
});
export type OpsHealthResponse = z.infer<typeof OpsHealthResponse>;

/**
 * How the team memory's recalls have gone since the server started (P42-07), for the Health page: how many, how many timed out or failed, and how long the ones that answered took.
 * Numbers only; no query, bank or text. `enabled` is false where no memory engine is configured.
 */
export const MemoryRecallStatsResponse = z.object({
  enabled: z.boolean(),
  since: IsoDateTime,
  total: z.number().int().nonnegative(),
  ok: z.number().int().nonnegative(),
  timedOut: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  p50Ms: z.number().int().nonnegative().nullable(),
  p95Ms: z.number().int().nonnegative().nullable(),
  slowestMs: z.number().int().nonnegative().nullable(),
  lastFailureAt: IsoDateTime.nullable(),
  /** The limit a recall is given before it gives up, in milliseconds. */
  limitMs: z.number().int().positive(),
});
export type MemoryRecallStatsResponse = z.infer<typeof MemoryRecallStatsResponse>;
export const getMemoryRecallStatsRoute = { method: 'GET', path: '/api/admin/memory-recall' } as const satisfies ApiRoute;

/** Workspace owners and admins only. */
export const getOpsHealthRoute = { method: 'GET', path: '/api/admin/health' } as const satisfies ApiRoute;
