import type { PluginContext, PluginTx } from '@manythreads/sdk';
import { NotificationLevel, effectiveLevel, levelAllows, type NotificationKind } from '@manythreads/shared';
import { announce } from './announce.ts';
import { quietPeople } from './hold.ts';
import { workspaceDefaultLevel } from './levels.ts';
import { normalizePrefs, wantsInApp } from './prefs.ts';

const PREVIEW_MAX = 140;

/** The message a notification is about, with what the consumer needs to judge and word it. */
export interface MessageFacts {
  id: string;
  workspaceId: string;
  channelId: string;
  channelKind: string;
  /** The key of a direct message (`reminders:<person id>` for a person's Reminders conversation); null for any other channel. */
  dmKey: string | null;
  threadRootId: string | null;
  authorActorId: string;
  /** The author's `people.id`; null for a bot. */
  authorPersonId: string | null;
  authorName: string;
  bodyPlain: string;
  deleted: boolean;
}

/** One line of at most 140 characters from a message's plain text. */
export function previewOf(plain: string): string {
  const line = plain.replace(/\s+/g, ' ').trim();
  if (line === '') return 'New message';
  const chars = [...line];
  return chars.length > PREVIEW_MAX ? `${chars.slice(0, PREVIEW_MAX - 1).join('')}…` : line;
}

/**
 * The name of a system author: an incoming webhook (its author is an actor of its own) or the workspace's "Reminders" sender. Null when the author is
 * neither, or when the plugin that owns the table is absent.
 */
async function systemAuthorName(tx: PluginTx, actorId: string): Promise<string | null> {
  const present = (
    await tx.query<{ hooks: boolean; senders: boolean }>("SELECT to_regclass('app.webhooks') IS NOT NULL AS hooks, to_regclass('app.reminder_senders') IS NOT NULL AS senders")
  ).rows[0];
  if (present?.hooks) {
    const row = (await tx.query<{ name: string }>('SELECT w.name FROM app.webhooks w WHERE w.actor_id = $1::uuid', [actorId])).rows[0];
    if (row) return row.name;
  }
  if (present?.senders) {
    const row = (await tx.query<{ ok: boolean }>('SELECT true AS ok FROM app.reminder_senders s WHERE s.actor_id = $1::uuid', [actorId])).rows[0];
    if (row) return 'Reminders';
  }
  return null;
}

export async function loadMessage(tx: PluginTx, messageId: string): Promise<MessageFacts | null> {
  const res = await tx.query<{
    id: string;
    workspace_id: string;
    channel_id: string;
    channel_kind: string;
    dm_key: string | null;
    thread_root_id: string | null;
    author_id: string;
    author_kind: string | null;
    author_person_id: string | null;
    person_name: string | null;
    bot_name: string | null;
    bot_slug: string | null;
    body_plain: string;
    deleted_at: Date | null;
  }>(
    // The author is a person or a bot, so both are looked up: a person's display name, and a bot's own name from the bots plugin's row
    // (its actor's `ref_id` is the bot row). A bot of no row (deleted, or the bots plugin absent) keeps the old generic label.
    `SELECT m.id, m.workspace_id, m.channel_id, c.kind AS channel_kind, c.dm_key, m.thread_root_id, m.author_id, m.body_plain, m.deleted_at,
            (SELECT aa.kind FROM app.actors aa WHERE aa.id = m.author_id) AS author_kind,
            pa.ref_id AS author_person_id, p.display_name AS person_name, b.name AS bot_name, b.slug AS bot_slug
       FROM app.messages m
       JOIN app.channels c ON c.id = m.channel_id
       LEFT JOIN app.actors pa ON pa.id = m.author_id AND pa.kind = 'person'
       LEFT JOIN app.people p ON p.id = pa.ref_id
       LEFT JOIN app.actors ba ON ba.id = m.author_id AND ba.kind = 'bot'
       LEFT JOIN app.bots b ON b.id = ba.ref_id AND b.workspace_id = m.workspace_id
      WHERE m.id = $1`,
    [messageId],
  );
  const r = res.rows[0];
  if (!r) return null;
  const hookName = r.author_kind === 'system' ? await systemAuthorName(tx, r.author_id) : null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    channelId: r.channel_id,
    channelKind: r.channel_kind,
    dmKey: r.dm_key,
    threadRootId: r.thread_root_id,
    authorActorId: r.author_id,
    authorPersonId: r.author_person_id,
    authorName: r.person_name ?? r.bot_name ?? r.bot_slug ?? hookName ?? 'Bot',
    bodyPlain: r.body_plain,
    deleted: r.deleted_at !== null,
  };
}

// How strong a notification is: its kind, and within a kind being named beats a keyword (so a person named in a message that also holds their
// keyword is told they were named). Equal strength writes nothing, which is what makes a redelivered event a no-op.
const RANK = "((CASE %K WHEN 'mention' THEN 6 WHEN 'reply' THEN 4 WHEN 'dm' THEN 2 ELSE 0 END) + (CASE WHEN %W IS NULL THEN 1 ELSE 0 END))";
const rankOf = (kind: string, keyword: string): string => RANK.replace('%K', kind).replace('%W', keyword);

export interface DeliverOptions {
  /** For a `mention` made by a keyword: the keyword that matched, by person. A person not in the map was named. */
  keywords?: ReadonlyMap<string, string>;
}

/**
 * Makes the notifications of one message for `personIds`, as the system actor (the consumer's transaction). Who is left out: the author,
 * anyone who cannot read the channel, anyone who turned that kind off in the app, anyone who muted the channel (a muted membership or
 * a muted channel in their settings), and anyone whose level for this channel does not allow the kind (`levelAllows`: "nothing" allows none, "mentions" allows
 * mentions, keywords and followed threads, "all" allows everything; a channel with no choice of theirs follows the workspace default, a direct message "all"). Everyone else gets one row per message: the insert is an upsert on (person, message) that only
 * writes when the row is new or the new kind is stronger than the stored one (mention > reply > dm), so a redelivered event or the
 * second event of the same message writes nothing, and writes nothing is announced nowhere. Each row written is pushed to the person's
 * sockets (`notification.created`) and announced as `notifications.notification.created` (`announce`) -- except for a person who has Do not
 * disturb on: their row is written held and announced when it ends.
 */
export async function deliver(
  ctx: PluginContext,
  tx: PluginTx,
  message: MessageFacts,
  kind: NotificationKind,
  personIds: readonly string[],
  options: DeliverOptions = {},
): Promise<void> {
  const candidates = [...new Set(personIds)].filter((id) => id !== message.authorPersonId);
  if (candidates.length === 0) return;

  const audience = await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_audience($1::uuid)', [message.channelId]);
  const canRead = new Set(audience.rows.map((r) => r.person_id));
  const readers = candidates.filter((id) => canRead.has(id));
  if (readers.length === 0) return;

  const settings = await tx.query<{ person_id: string; prefs: unknown; muted: boolean; level: string | null }>(
    `SELECT w.person_id, np.prefs, coalesce(cm.muted, false) AS muted, nl.level
       FROM unnest($1::uuid[]) AS w(person_id)
       LEFT JOIN app.notification_prefs np ON np.person_id = w.person_id
       LEFT JOIN app.channel_members cm ON cm.channel_id = $2::uuid AND cm.person_id = w.person_id
       LEFT JOIN app.notification_levels nl ON nl.channel_id = $2::uuid AND nl.person_id = w.person_id`,
    [readers, message.channelId],
  );
  const workspaceDefault = await workspaceDefaultLevel(tx, message.workspaceId);
  const prefsOf = new Map<string, ReturnType<typeof normalizePrefs>>();
  const wanted: string[] = [];
  for (const s of settings.rows) {
    const prefs = normalizePrefs(s.prefs);
    prefsOf.set(s.person_id, prefs);
    const own = NotificationLevel.safeParse(s.level);
    const level = effectiveLevel(own.success ? own.data : null, message.channelKind, workspaceDefault);
    if (!s.muted && levelAllows(level, kind) && wantsInApp(prefs, kind, message.channelId)) wanted.push(s.person_id);
  }
  if (wanted.length === 0) return;

  // Who is on Do not disturb right now: their rows are written all the same, held, and announced when it ends (hold.ts).
  const quiet = await quietPeople(tx, wanted, ctx.runtime.now());

  const written = await tx.query<{ id: string; person_id: string; held_at: Date | null }>(
    `INSERT INTO app.notifications AS n (workspace_id, person_id, kind, ref_type, ref_id, channel_id, thread_root_id, actor_id, actor_name, preview, keyword, held_at)
     SELECT $1::uuid, w.person_id, $2, 'message', $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, w.keyword, CASE WHEN w.person_id = ANY ($10::uuid[]) THEN now() END
       FROM unnest($9::uuid[], $11::text[]) AS w(person_id, keyword)
     ON CONFLICT (person_id, ref_type, ref_id) DO UPDATE SET kind = EXCLUDED.kind, keyword = EXCLUDED.keyword
       WHERE ${rankOf('EXCLUDED.kind', 'EXCLUDED.keyword')} > ${rankOf('n.kind', 'n.keyword')}
     RETURNING n.id, n.person_id, n.held_at`,
    [
      message.workspaceId,
      kind,
      message.id,
      message.channelId,
      message.threadRootId,
      message.authorActorId,
      message.authorName,
      previewOf(message.bodyPlain),
      wanted,
      [...quiet],
      wanted.map((id) => options.keywords?.get(id) ?? null),
    ],
  );
  // A row that is held (new, or a stronger kind raising a row that was already held) is announced when it is released, not now.
  await announce(ctx, tx, message.workspaceId, written.rows.filter((r) => r.held_at === null), prefsOf);
}

/**
 * Makes the notification of one fired reminder for the person who set it, as the system actor. Unlike `deliver` it does not leave out the author
 * of the message (people remind themselves of their own messages) and it ignores the channel's level, a muted channel and the per-kind switches,
 * because the person asked for this one; it still needs the person to be able to read the channel, and Do not disturb still holds it. The row has
 * its own reference type (`reminder`), so a mention the same message made earlier stays as it is. A second row for the same person and message
 * (the reminder was set again later) is raised only when the first was already read, so an event delivered twice announces nothing the second time.
 */
export async function deliverReminder(ctx: PluginContext, tx: PluginTx, message: MessageFacts, personId: string): Promise<void> {
  const audience = await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_audience($1::uuid) WHERE person_id = $2::uuid', [message.channelId, personId]);
  if (audience.rows.length === 0) return;
  const quiet = await quietPeople(tx, [personId], ctx.runtime.now());
  const held = quiet.has(personId);
  const written = await tx.query<{ id: string; person_id: string; held_at: Date | null }>(
    `INSERT INTO app.notifications AS n (workspace_id, person_id, kind, ref_type, ref_id, channel_id, thread_root_id, actor_id, actor_name, preview, held_at)
     VALUES ($1::uuid, $2::uuid, 'reminder', 'reminder', $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, CASE WHEN $9::boolean THEN now() END)
     ON CONFLICT (person_id, ref_type, ref_id) DO UPDATE
       SET read_at = NULL, created_at = now(), preview = EXCLUDED.preview, actor_id = EXCLUDED.actor_id, actor_name = EXCLUDED.actor_name,
           thread_root_id = EXCLUDED.thread_root_id, held_at = EXCLUDED.held_at
       WHERE n.read_at IS NOT NULL
     RETURNING n.id, n.person_id, n.held_at`,
    [message.workspaceId, personId, message.id, message.channelId, message.threadRootId, message.authorActorId, message.authorName, previewOf(message.bodyPlain), held],
  );
  const prefs = await tx.query<{ person_id: string; prefs: unknown }>('SELECT person_id, prefs FROM app.notification_prefs WHERE person_id = $1::uuid', [personId]);
  const prefsOf = new Map(prefs.rows.map((r) => [r.person_id, normalizePrefs(r.prefs)]));
  await announce(ctx, tx, message.workspaceId, written.rows.filter((r) => r.held_at === null), prefsOf);
}

/** The line a repeated urgent message shows in the bell: what it is and which reminder this is, then the text a mention would show (at most 280 characters in all). */
export function nudgePreview(bodyPlain: string, round: number): string {
  return `Urgent message (reminder ${round}): ${previewOf(bodyPlain)}`;
}

/**
 * Makes the notification of one reminder of an urgent message with persistent notifications (P49-01), as the system actor. It is a `mention` of the message: when the person
 * already has one for it (the mention made when the message was posted, or the direct-message notice), that row is raised again with the reminder's line (unread, new time,
 * announced once more); when they have none (the first one is held back, or was deleted) it is made. Unlike `deliver` it does not look at the channel's level, a muted channel or
 * the in-app switch for mentions: the sender chose to repeat this message, and the person must say they have seen it by acknowledging or replying. It still needs the person to be
 * able to read the channel, never tells the author, and Do not disturb holds it as it holds a mention. A reminder delivered twice (the same round) writes nothing the second time.
 */
export async function deliverNudge(ctx: PluginContext, tx: PluginTx, message: MessageFacts, personId: string, round: number): Promise<void> {
  if (personId === message.authorPersonId) return;
  const audience = await tx.query<{ person_id: string }>('SELECT person_id FROM app.channel_audience($1::uuid) WHERE person_id = $2::uuid', [message.channelId, personId]);
  if (audience.rows.length === 0) return;
  const quiet = await quietPeople(tx, [personId], ctx.runtime.now());
  const held = quiet.has(personId);
  const written = await tx.query<{ id: string; person_id: string; held_at: Date | null }>(
    `INSERT INTO app.notifications AS n (workspace_id, person_id, kind, ref_type, ref_id, channel_id, thread_root_id, actor_id, actor_name, preview, held_at)
     VALUES ($1::uuid, $2::uuid, 'mention', 'message', $3::uuid, $4::uuid, $5::uuid, $6::uuid, $7, $8, CASE WHEN $9::boolean THEN now() END)
     ON CONFLICT (person_id, ref_type, ref_id) DO UPDATE
       SET kind = 'mention', keyword = NULL, read_at = NULL, created_at = now(), preview = EXCLUDED.preview, actor_id = EXCLUDED.actor_id,
           actor_name = EXCLUDED.actor_name, thread_root_id = EXCLUDED.thread_root_id, held_at = EXCLUDED.held_at
       WHERE n.preview IS DISTINCT FROM EXCLUDED.preview
     RETURNING n.id, n.person_id, n.held_at`,
    [message.workspaceId, personId, message.id, message.channelId, message.threadRootId, message.authorActorId, message.authorName, nudgePreview(message.bodyPlain, round), held],
  );
  const prefs = await tx.query<{ person_id: string; prefs: unknown }>('SELECT person_id, prefs FROM app.notification_prefs WHERE person_id = $1::uuid', [personId]);
  const prefsOf = new Map(prefs.rows.map((r) => [r.person_id, normalizePrefs(r.prefs)]));
  await announce(ctx, tx, message.workspaceId, written.rows.filter((r) => r.held_at === null), prefsOf);
}
