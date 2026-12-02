import type { PluginContext, PluginEvent, PluginTx } from '@manythreads/sdk';
import { ApprovalsApprovalDecidedEvent, ApprovalsApprovalRequestedEvent, NotificationReadPush, notificationReadPushType } from '@manythreads/shared';
import { announce } from './announce.ts';
import { quietPeople } from './hold.ts';
import { normalizePrefs, wantsInApp } from './prefs.ts';

// P42-01: "Committer wants to run a command" (from the bot, under its name). When a bot files an approval (`approvals.approval.requested`) each person who may decide it and can read where it was asked gets one
// notification of the kind `approval` (the approvals plugin's `approvals_deciders` says who: the same rule as the Decide button, for everyone at once; never the person who
// asked, except for a bot's own question to the person it works for). The row opens the thread the question was asked in; it is the person's own setting that turns it
// off (a muted channel or a channel level does not: the question blocks a bot's work), and Do not disturb holds it. A question asked outside a conversation has no channel to
// open and makes none (the Approvals screen and its sidebar number still show it). When anyone decides (`approvals.approval.decided`) every person's row is marked read, and
// their other tabs and devices are told, so nobody is left with a bell for a question that is answered. One row per person and approval: the event delivered twice writes nothing
// the second time.
const PREVIEW_MAX = 140;

/** The words under the bot's name: what it wants to do, one line, cut at the preview length. */
export function approvalPreview(summary: string): string {
  const text = summary.replace(/\s+/g, ' ').trim() || 'A question is waiting for your answer';
  const chars = [...text];
  return chars.length > PREVIEW_MAX ? `${chars.slice(0, PREVIEW_MAX - 1).join('')}…` : text;
}

export function registerApprovalNotifications(ctx: PluginContext): void {
  ctx.events.subscribe('approvals.approval.requested', async (raw: PluginEvent, tx: PluginTx) => {
    const event = ApprovalsApprovalRequestedEvent.parse(raw);
    const row = (
      await tx.query<{ summary: string; bot_name: string | null; bot_actor: string | null; requester_name: string; thread_root_id: string | null; channel_id: string | null }>(
        `SELECT ap.summary, b.name AS bot_name, (SELECT k.id FROM app.actors k WHERE k.kind = 'bot' AND k.ref_id = ap.bot_id) AS bot_actor, ap.requester_name, ap.thread_root_id, ap.channel_id
           FROM app.approvals ap LEFT JOIN app.bots b ON b.id = ap.bot_id WHERE ap.id = $1::uuid AND ap.status = $2`,
        [event.approvalId, 'pending'],
      )
    ).rows[0];
    // settled before this was read, or asked outside a conversation: nobody to tell, nowhere to open
    if (!row || row.channel_id === null) return;
    const deciders = (await tx.query<{ o_person_id: string }>('SELECT o_person_id FROM app.approvals_deciders($1::uuid)', [event.approvalId])).rows.map((r) => r.o_person_id);
    if (deciders.length === 0) return;

    const settings = await tx.query<{ person_id: string; prefs: unknown }>('SELECT person_id, prefs FROM app.notification_prefs WHERE person_id = ANY ($1::uuid[])', [deciders]);
    const stored = new Map(settings.rows.map((s) => [s.person_id, s.prefs]));
    const prefsOf = new Map<string, ReturnType<typeof normalizePrefs>>();
    const wanted: string[] = [];
    for (const personId of deciders) {
      const prefs = normalizePrefs(stored.get(personId));
      prefsOf.set(personId, prefs);
      if (wantsInApp(prefs, 'approval', row.channel_id)) wanted.push(personId);
    }
    if (wanted.length === 0) return;

    const quiet = await quietPeople(tx, wanted, ctx.runtime.now());
    const preview = approvalPreview(row.summary);
    const written: { id: string; person_id: string; held_at: Date | null }[] = [];
    for (const personId of wanted) {
      const made = await tx.query<{ id: string; person_id: string; held_at: Date | null }>(
        `INSERT INTO app.notifications (workspace_id, person_id, kind, ref_type, ref_id, channel_id, thread_root_id, actor_id, actor_name, preview, held_at)
         VALUES ($1::uuid, $2::uuid, 'approval', 'approval', $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, CASE WHEN $9::boolean THEN now() END)
         ON CONFLICT (person_id, ref_type, ref_id) DO NOTHING
         RETURNING id, person_id, held_at`,
        [event.workspaceId, personId, event.approvalId, row.channel_id, row.thread_root_id, row.bot_actor ?? event.requesterId, ((row.bot_name ?? '').trim() || row.requester_name.trim() || 'A bot').slice(0, 200), preview, quiet.has(personId)],
      );
      if (made.rows[0]) written.push(made.rows[0]);
    }
    await announce(ctx, tx, event.workspaceId, written.filter((r) => r.held_at === null), prefsOf);
  });

  ctx.events.subscribe('approvals.approval.decided', async (raw: PluginEvent, tx: PluginTx) => {
    const event = ApprovalsApprovalDecidedEvent.parse(raw);
    const read = await tx.query<{ id: string; person_id: string }>(
      `UPDATE app.notifications SET read_at = now() WHERE ref_type = 'approval' AND ref_id = $1::uuid AND read_at IS NULL RETURNING id, person_id`,
      [event.approvalId],
    );
    if (read.rows.length === 0) return;
    const people = [...new Set(read.rows.map((r) => r.person_id))];
    const left = await tx.query<{ person_id: string; n: number }>(
      'SELECT person_id, count(*)::int AS n FROM app.notifications WHERE person_id = ANY ($1::uuid[]) AND read_at IS NULL GROUP BY person_id',
      [people],
    );
    const unread = new Map(left.rows.map((r) => [r.person_id, r.n]));
    await ctx.realtime.pushMany(
      tx,
      people.map((personId) => ({
        personId,
        type: notificationReadPushType,
        payload: NotificationReadPush.parse({ ids: read.rows.filter((r) => r.person_id === personId).map((r) => r.id), all: false, unreadCount: unread.get(personId) ?? 0 }),
      })),
    );
  });
}
