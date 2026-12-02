// The deployment's say over weekly maintenance. Read per use from the environment (an operator, or a test, can move it without a build).

/**
 * `MANYTHREADS_MAINTENANCE` = `on` (the default) | `off`. Anything but the word `off` is on: what maintenance removes is queue bookkeeping and used
 * links, no record of who did what, so it needs no opt-in (unlike the retention sweep, which deletes run logs and is `dry-run` until told `on`).
 * An operator who wants nothing to run, not even a preview, says `off`.
 */
export function maintenanceOn(env: Record<string, string | undefined> = process.env): boolean {
  return (env['MANYTHREADS_MAINTENANCE'] ?? '').trim().toLowerCase() !== 'off';
}

/**
 * `MANYTHREADS_MAINTENANCE_BATCH` (rows per job step, default 5,000, 100 to 20,000): one step is one transaction, so this bounds how long any lock is
 * held. A backlog of a million rows is hundreds of short jobs, each its own transaction.
 */
export function maintenanceBatch(env: Record<string, string | undefined> = process.env): number {
  const v = Number(env['MANYTHREADS_MAINTENANCE_BATCH']);
  return Number.isSafeInteger(v) && v >= 100 && v <= 20_000 ? v : 5_000;
}
