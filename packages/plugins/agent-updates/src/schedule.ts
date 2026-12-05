// When an agent's update is due. Pure: every function takes the time it should judge by. Weekdays count from Sunday = 0, in UTC.

const HOUR_MS = 60 * 60_000;

/** How long after a slot a run may still start: a server that was down through the night starts the update when it comes back, but not at noon the next day. */
export const CATCH_UP_MS = 12 * HOUR_MS;

const slotOn = (now: Date, daysBack: number, hour: number): number =>
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysBack, hour);

/** The newest slot at or before `now` among the chosen weekdays, or null for no weekday. */
export function latestSlot(now: Date, weekdays: readonly number[], hour: number): Date | null {
  for (let back = 0; back <= 7; back += 1) {
    const at = slotOn(now, back, hour);
    if (at <= now.getTime() && weekdays.includes(new Date(at).getUTCDay())) return new Date(at);
  }
  return null;
}

/** The first slot after `now`, or null for no weekday. */
export function nextSlot(now: Date, weekdays: readonly number[], hour: number): Date | null {
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const at = slotOn(now, -ahead, hour);
    if (at > now.getTime() && weekdays.includes(new Date(at).getUTCDay())) return new Date(at);
  }
  return null;
}

export interface DueInput {
  enabled: boolean;
  weekdays: readonly number[];
  hour: number;
  /** When the schedule was last changed: a slot at or before it never fires. */
  baselineAt: Date;
}

/** The slot that is due now, or null. The caller makes sure a slot starts one run (the table's unique index does). */
export function dueSlot(now: Date, s: DueInput): Date | null {
  if (!s.enabled) return null;
  const slot = latestSlot(now, s.weekdays, s.hour);
  if (!slot) return null;
  if (slot.getTime() <= s.baselineAt.getTime()) return null;
  if (now.getTime() - slot.getTime() > CATCH_UP_MS) return null;
  return slot;
}
