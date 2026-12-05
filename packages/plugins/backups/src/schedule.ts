// When a backup is due. Pure: every function takes the time it should judge by. Weekdays count from Sunday = 0, in UTC.

const HOUR_MS = 60 * 60_000;

/**
 * How long after a slot a run may still start: a server that was down through the night takes the backup when it comes back, but not at noon the next day. The backup job asks
 * every five minutes, so a quarter of an hour of that is the normal wait.
 */
export const CATCH_UP_MS = 6 * HOUR_MS;

const slotOn = (now: Date, daysBack: number, hour: number, minute: number): number =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysBack, hour, minute);

/** The newest slot at or before `now` among the chosen weekdays, or null for no weekday. */
export function latestSlot(now: Date, weekdays: readonly number[], hour: number, minute: number): Date | null {
  for (let back = 0; back <= 7; back += 1) {
    const at = slotOn(now, back, hour, minute);
    if (at <= now.getTime() && weekdays.includes(new Date(at).getUTCDay())) return new Date(at);
  }
  return null;
}

/** The first slot after `now`, or null for no weekday. */
export function nextSlot(now: Date, weekdays: readonly number[], hour: number, minute: number): Date | null {
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const at = slotOn(now, -ahead, hour, minute);
    if (at > now.getTime() && weekdays.includes(new Date(at).getUTCDay())) return new Date(at);
  }
  return null;
}

export interface DueInput {
  enabled: boolean;
  weekdays: readonly number[];
  hour: number;
  minute: number;
  /** When the schedule was last changed: a slot at or before it never fires. */
  baselineAt: Date;
}

/** The slot that is due now, or null. The caller makes sure a slot starts one run (the table's unique index does). */
export function dueSlot(now: Date, s: DueInput): Date | null {
  if (!s.enabled) return null;
  const slot = latestSlot(now, s.weekdays, s.hour, s.minute);
  if (!slot) return null;
  if (slot.getTime() <= s.baselineAt.getTime()) return null;
  if (now.getTime() - slot.getTime() > CATCH_UP_MS) return null;
  return slot;
}
