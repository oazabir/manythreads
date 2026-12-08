import type { PluginLogger, PluginTx } from '@manythreads/sdk';
import { ChannelMessageNudgedEvent, PERSISTENT_EVERY_MINUTES, PERSISTENT_MAX_NUDGES, PERSISTENT_MAX_PEOPLE } from '@manythreads/shared';
import { priorityOf, type Deps } from './service.ts';

/**
 * Persistent notifications (P49-01): an Urgent message that asked for them is announced again to the people it is for, every `PERSISTENT_EVERY_MINUTES` minutes, up to
 * `PERSISTENT_MAX_NUDGES` times, until each of them acknowledges it (when it asked for that), replies, or can no longer read it. The state is one row per message
 * (`app.message_nudges`: how many rounds were sent and when the next is due), written by the post and read and changed only here. The job runs every minute; each due message is handled in
 * a transaction of its own that holds the row's lock, sends the round's events and moves `next_at` on, so a second run (or a second process) finds nothing due and sends nothing twice.
 * The notifications plugin turns each `channel.message.nudged` event into the person's notification.
 */
export const NUDGE_QUEUE = 'channels.nudge_urgent';
export const NUDGE_CRON = '* * * * *';

/** Due messages are read this many at a time; a run goes on with the next page until nothing is left or its time budget is spent. */
export const NUDGE_BATCH = 100;

/** A run stops starting new messages after this long (the next minute's run takes the rest). */
export const NUDGE_BUDGET_MS = 45_000;

export interface NudgeCounts {
  /** Messages that sent a round of reminders. */
  nudged: number;
  /** Messages whose reminders ended in this run (the tenth round was sent, nobody was left to tell, or the message went away). */
  finished: number;
  /** Messages whose handling threw (the database was unavailable): left as they were, tried again next minute. */
  errors: number;
}

interface DueRow extends Record<string, unknown> {
  message_id: string;
  workspace_id: string;
}

type Outcome = 'nudged' | 'finished' | 'skipped';

/** What the job needs of the message and its channel. */
export interface Target extends Record<string, unknown> {
  id: string;
  author_id: string;
  /** The time to the microsecond, as text (a JavaScript date keeps only milliseconds, and a message sent in the same millisecond would count as "after"). */
  created_at_text: string;
  deleted_at: Date | null;
  thread_root_id: string | null;
  meta: Record<string, unknown>;
  kind: string;
  team_id: string | null;
  archived_at: Date | null;
}

/**
 * The people the message is for now: the other people of a direct message, or the people its mention rows name (what `@channel` and `@here` expanded to when it was
 * posted, and what an edit added or dropped since), the author never, at most `PERSISTENT_MAX_PEOPLE`; then only those who can still read the channel, who did not
 * acknowledge it (when it asked for that) and who have not replied: in its thread, or, in a direct message, with any message after it.
 */
export async function remainingPeople(tx: PluginTx, target: Target, channelId: string): Promise<string[]> {
  const isDm = target.kind === 'dm';
  const candidates = isDm
    ? await tx.query<{ person_id: string }>(
        `SELECT au.person_id FROM app.channel_audience($1) au
          WHERE NOT EXISTS (SELECT 1 FROM app.actors a WHERE a.id = $2 AND a.kind = 'person' AND a.ref_id = au.person_id)
          ORDER BY au.person_id LIMIT $3`,
        [channelId, target.author_id, PERSISTENT_MAX_PEOPLE],
      )
    : await tx.query<{ person_id: string }>(
        `SELECT DISTINCT a.ref_id AS person_id FROM app.message_mentions mm
           JOIN app.actors a ON a.id = mm.mentioned_id AND a.kind = 'person'
          WHERE mm.message_id = $1 AND mm.kind = 'person' AND a.id <> $2
          ORDER BY a.ref_id LIMIT $3`,
        [target.id, target.author_id, PERSISTENT_MAX_PEOPLE],
      );
  if (candidates.rows.length === 0) return [];
  const left = await tx.query<{ person_id: string }>(
    `SELECT w.person_id
       FROM unnest($1::uuid[]) AS w(person_id)
      WHERE w.person_id IN (SELECT au.person_id FROM app.channel_audience($2) au)
        AND NOT ($3::boolean AND EXISTS (SELECT 1 FROM app.message_acks k WHERE k.message_id = $4 AND k.person_id = w.person_id))
        AND NOT EXISTS (
          SELECT 1 FROM app.messages r JOIN app.actors ra ON ra.id = r.author_id AND ra.kind = 'person' AND ra.ref_id = w.person_id
           WHERE r.channel_id = $2 AND r.deleted_at IS NULL AND r.id <> $4
             AND (r.thread_root_id = $4 OR ($5::boolean AND r.created_at > $6::timestamptz)))
      ORDER BY w.person_id`,
    [candidates.rows.map((r) => r.person_id), channelId, priorityOf(target.meta)?.ack === true, target.id, isDm, target.created_at_text],
  );
  return left.rows.map((r) => r.person_id);
}

/**
 * One due message, in one transaction of the system role with the workspace set. The row is locked and checked again (`SKIP LOCKED`: a second run waits for nothing and
 * leaves it to the first); a message that is gone, no longer asks for reminders or has nobody left to tell ends here, the row deleted.
 */
async function nudgeOne(deps: Deps, tx: PluginTx, due: DueRow, now: Date): Promise<Outcome> {
  const row = (
    await tx.query<{ channel_id: string; round: number }>(
      'SELECT channel_id, round FROM app.message_nudges WHERE message_id = $1 AND next_at <= $2::timestamptz FOR UPDATE SKIP LOCKED',
      [due.message_id, now],
    )
  ).rows[0];
  if (!row) return 'skipped';
  const finish = async (): Promise<Outcome> => {
    await tx.query('DELETE FROM app.message_nudges WHERE message_id = $1', [due.message_id]);
    return 'finished';
  };
  const target = (
    await tx.query<Target>(
      `SELECT m.id, m.author_id, m.created_at::text AS created_at_text, m.deleted_at, m.thread_root_id, m.meta, c.kind, c.team_id, c.archived_at
         FROM app.messages m JOIN app.channels c ON c.id = m.channel_id WHERE m.id = $1 AND m.channel_id = $2`,
      [due.message_id, row.channel_id],
    )
  ).rows[0];
  if (!target || target.deleted_at || target.archived_at || target.thread_root_id || priorityOf(target.meta)?.persistent !== true) return finish();
  const people = await remainingPeople(tx, target, row.channel_id);
  if (people.length === 0) return finish();
  const round = row.round + 1;
  for (const personId of people) {
    await deps.ctx.events.emit(
      tx,
      ChannelMessageNudgedEvent.parse({
        type: 'channel.message.nudged',
        schemaVersion: 1,
        workspaceId: due.workspace_id,
        channelId: row.channel_id,
        teamId: target.team_id,
        messageId: due.message_id,
        personId,
        round,
      }),
    );
  }
  if (round >= PERSISTENT_MAX_NUDGES) {
    await finish();
    return 'nudged';
  }
  await tx.query('UPDATE app.message_nudges SET round = $2, next_at = $3::timestamptz WHERE message_id = $1', [
    due.message_id,
    round,
    new Date(now.getTime() + PERSISTENT_EVERY_MINUTES * 60_000),
  ]);
  return 'nudged';
}

/**
 * Sends the reminders that are due. `readTx` runs a short system transaction that lists the due messages (no lock held); each one is then handled in a system transaction of its
 * own for its workspace. `now` is the server clock (`ctx.runtime.now()`), which tests move.
 */
export async function nudgeDue(
  deps: Deps,
  readTx: <T>(fn: (tx: PluginTx) => Promise<T>) => Promise<T>,
  now: Date,
  log?: PluginLogger,
  budgetMs: number = NUDGE_BUDGET_MS,
): Promise<NudgeCounts> {
  const counts: NudgeCounts = { nudged: 0, finished: 0, errors: 0 };
  const started = performance.now();
  for (;;) {
    const page = await readTx((tx) =>
      tx.query<DueRow>('SELECT message_id, workspace_id FROM app.message_nudges WHERE next_at <= $1::timestamptz ORDER BY next_at, message_id LIMIT $2', [now, NUDGE_BATCH]),
    );
    let progressed = 0;
    for (const due of page.rows) {
      if (performance.now() - started >= budgetMs) return counts;
      try {
        const outcome = await deps.ctx.db.system((tx) => nudgeOne(deps, tx, due, now), { workspaceId: due.workspace_id });
        if (outcome === 'nudged') counts.nudged += 1;
        else if (outcome === 'finished') counts.finished += 1;
        if (outcome !== 'skipped') progressed += 1;
      } catch (err) {
        counts.errors += 1;
        log?.warn(`channels: reminders of message ${due.message_id} could not be sent: ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    }
    // a page in which nothing moved (every row failed or was locked by another run) would be read again for ever: stop, the next minute tries again
    if (page.rows.length < NUDGE_BATCH || progressed === 0) return counts;
  }
}
