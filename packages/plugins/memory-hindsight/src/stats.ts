// How long team-memory recalls take and how many give up (P42-07). Kept in this process for the last 24 hours (at most 5,000 recalls): the Health page reads it,
// and what it shows decides what to fix (a smaller second try, a longer limit, reserved capacity for the engine). It resets when the server restarts, and the page says so.

export type RecallOutcome = 'ok' | 'timeout' | 'error';

interface Entry {
  at: number;
  ms: number;
  outcome: RecallOutcome;
}

export interface RecallStatsView {
  /** When counting began (the server's start or the oldest kept recall, whichever is later), ISO. */
  since: string;
  total: number;
  ok: number;
  timedOut: number;
  failed: number;
  /** Milliseconds, over the recalls that answered; null when none did. */
  p50Ms: number | null;
  p95Ms: number | null;
  slowestMs: number | null;
  lastFailureAt: string | null;
}

const WINDOW_MS = 24 * 3600_000;
const MAX_ENTRIES = 5000;

const percentile = (sorted: readonly number[], p: number): number | null => (sorted.length === 0 ? null : (sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? null));

export class RecallStats {
  private entries: Entry[] = [];
  private readonly started: number;
  private lastFailure: number | null = null;

  constructor(private readonly now: () => number = Date.now) {
    this.started = now();
  }

  record(ms: number, outcome: RecallOutcome): void {
    const at = this.now();
    this.entries.push({ at, ms: Math.max(0, Math.round(ms)), outcome });
    if (outcome !== 'ok') this.lastFailure = at;
    if (this.entries.length > MAX_ENTRIES) this.entries.splice(0, this.entries.length - MAX_ENTRIES);
  }

  view(): RecallStatsView {
    const now = this.now();
    this.entries = this.entries.filter((e) => now - e.at <= WINDOW_MS);
    const answered = this.entries.filter((e) => e.outcome === 'ok').map((e) => e.ms).sort((a, b) => a - b);
    const first = this.entries[0]?.at ?? this.started;
    return {
      since: new Date(Math.max(this.started, now - WINDOW_MS, Math.min(first, this.started))).toISOString(),
      total: this.entries.length,
      ok: answered.length,
      timedOut: this.entries.filter((e) => e.outcome === 'timeout').length,
      failed: this.entries.filter((e) => e.outcome === 'error').length,
      p50Ms: percentile(answered, 0.5),
      p95Ms: percentile(answered, 0.95),
      slowestMs: answered.length === 0 ? null : (answered[answered.length - 1] ?? null),
      lastFailureAt: this.lastFailure === null ? null : new Date(this.lastFailure).toISOString(),
    };
  }
}

/** The one counter of this process. */
export const recallStats = new RecallStats();

/** A transport failure that is the engine taking too long (an abort or a timeout), as against it answering with an error. */
export const isTimeout = (message: string): boolean => /abort|timed? ?out|timeout/i.test(message);
