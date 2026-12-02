// When the weekly run is due. Pure: every function takes the time it should judge by.

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** The newest weekly slot (weekday 0 = Sunday, `hour` o'clock, UTC) at or before `now`. */
export function latestSlot(now: Date, weekday: number, hour: number): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour);
  const back = (new Date(today).getUTCDay() - weekday + 7) % 7;
  const slot = today - back * DAY_MS;
  return new Date(slot > now.getTime() ? slot - WEEK_MS : slot);
}

export interface DueInput {
  enabled: boolean;
  weekday: number;
  hour: number;
  /** When the schedule was last changed (or the workspace first seen): a slot at or before it never fires. */
  baselineAt: Date;
  /** When the newest real run started, or null. A run that started at or after a slot is that week's run. */
  lastRunStartedAt: Date | null;
  /** A run started and has not finished. */
  running: boolean;
}

/**
 * The slot that is due now, or null. A server that was down through a slot runs it when it comes back (once: slots do not pile up), and a schedule that
 * was only just switched on or moved waits for its next slot.
 */
export function dueSlot(now: Date, s: DueInput): Date | null {
  if (!s.enabled || s.running) return null;
  const slot = latestSlot(now, s.weekday, s.hour);
  if (slot.getTime() <= s.baselineAt.getTime()) return null;
  if (s.lastRunStartedAt && s.lastRunStartedAt.getTime() >= slot.getTime()) return null;
  return slot;
}

/** The slot the next weekly run belongs to: the due one while it has not started, else a week after the newest slot. */
export function nextSlot(now: Date, s: DueInput): Date {
  return dueSlot(now, { ...s, running: false }) ?? new Date(latestSlot(now, s.weekday, s.hour).getTime() + WEEK_MS);
}
