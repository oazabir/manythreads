import { HttpError, type BookmarksProvider, type PluginContext, type PluginTx } from '@manythreads/sdk';
import {
  FollowThreadResponse,
  GetThreadQuery,
  GetThreadResponse,
  ListThreadsParams,
  ListThreadsQuery,
  ListThreadsResponse,
  THREAD_FILTER_MENTIONS_MAX,
  THREAD_MENTION_DAYS,
  ThreadCountsResponse,
  ThreadPathParams,
  ThreadState,
  followThreadRoute,
  idGroups,
  getThreadRoute,
  listThreadsRoute,
  threadCountsRoute,
  listThreadFilesRoute,
  ListThreadFilesQuery,
  ListThreadFilesResponse,
  unfollowThreadRoute,
  type FileSummary,
  type ChannelMessage,
  type MessageAckSummary,
  type MessageAuthor,
  type MessagePin,
  type ReactionSummary,
} from '@manythreads/shared';
import { listInbox } from './inbox.ts';
import { conflict, forbidden, json, notFound, route } from './http.ts';
import { CHANNEL_REF_COLUMNS, MESSAGE_COLUMNS, toChannelMessage, toChannelRef, type ChannelRefRow, type MessageRow } from './rows.ts';

/** The signed-in person (people.id); follows and read state belong to people, so a bot has none. */
async function callerPerson(tx: PluginTx): Promise<string> {
  const row = (await tx.query<{ id: string | null }>('SELECT app.person_id() AS id')).rows[0];
  if (!row?.id) throw new HttpError(403, 'forbidden', 'Threads belong to people');
  return row.id;
}

type RootRow = MessageRow & ChannelRefRow & { thread_title: string | null };

/**
 * The root message of a thread, with its channel and counters, if the caller may read it. A message that does not exist and one in a
 * channel the caller cannot see look the same (403); a message that is itself a reply is 404 (visible, but not a thread).
 */
async function requireRoot(tx: PluginTx, rootId: string): Promise<RootRow> {
  const res = await tx.query<RootRow>(
    `SELECT ${MESSAGE_COLUMNS}, t.reply_count, t.last_reply_at, t.title AS thread_title, ${CHANNEL_REF_COLUMNS}
       FROM app.messages m JOIN app.channels c ON c.id = m.channel_id LEFT JOIN app.threads t ON t.root_message_id = m.id
      WHERE m.id = $1`,
    [rootId],
  );
  const row = res.rows[0];
  if (!row) throw forbidden('You cannot see this thread');
  if (row.thread_root_id) throw notFound('That message is a reply, not the first message of a thread');
  return row;
}

async function reactionsFor(tx: PluginTx, messageIds: readonly string[]): Promise<Map<string, ReactionSummary[]>> {
  const out = new Map<string, ReactionSummary[]>();
  if (messageIds.length === 0) return out;
  const res = await tx.query<{ message_id: string; emoji: string; count: number; mine: boolean }>(
    `SELECT r.message_id, r.emoji, count(*)::int AS count, bool_or(r.actor_id = app.actor()) AS mine
       FROM app.message_reactions r WHERE r.message_id = ANY ($1::uuid[])
      GROUP BY r.message_id, r.emoji ORDER BY min(r.created_at), r.emoji`,
    [messageIds],
  );
  for (const r of res.rows) {
    const list = out.get(r.message_id) ?? [];
    list.push({ emoji: r.emoji, count: r.count, mine: r.mine } as ReactionSummary);
    out.set(r.message_id, list);
  }
  return out;
}

/** The authors' names of the messages, for what the caller can read (the channels plugin's definer function `app.message_authors`). */
async function authorsFor(tx: PluginTx, messageIds: readonly string[]): Promise<Map<string, MessageAuthor>> {
  const out = new Map<string, MessageAuthor>();
  if (messageIds.length === 0) return out;
  const res = await tx.query<{ actor_id: string; display_name: string; kind: MessageAuthor['kind'] }>(
    'SELECT actor_id, display_name, kind FROM app.message_authors($1::uuid[])',
    [messageIds],
  );
  for (const r of res.rows) out.set(r.actor_id, { actorId: r.actor_id, displayName: r.display_name, kind: r.kind } as MessageAuthor);
  return out;
}

/** The pins of these messages (P31-07, channels migration 0020), read under the pins table's own read policy. */
async function pinsFor(tx: PluginTx, messageIds: readonly string[]): Promise<Map<string, MessagePin>> {
  const res = await tx.query<{ message_id: string; pinned_by: string | null; pinned_at: Date }>(
    'SELECT message_id, pinned_by, pinned_at FROM app.message_pins WHERE message_id = ANY ($1::uuid[])',
    [messageIds],
  );
  return new Map(res.rows.map((r) => [r.message_id, { by: r.pinned_by, at: r.pinned_at.toISOString() } as MessagePin]));
}
const withPin = (m: ChannelMessage, pin: MessagePin | undefined): ChannelMessage => (pin && m.deletedAt === null ? { ...m, pinned: pin } : m);

/**
 * Who acknowledged the root of the thread, when its message asked for it (P49-01, channels migration 0027): how many, whether the caller did, and the newest five, from
 * the channels plugin's definer function. Only a thread's first message can carry the mark (a reply cannot), so the replies are not asked about.
 */
async function ackOfRoot(tx: PluginTx, root: MessageRow): Promise<MessageAckSummary | undefined> {
  const priority = root.deleted_at === null ? (root.meta['priority'] as { ack?: unknown } | undefined) : undefined;
  if (priority?.ack !== true) return undefined;
  const res = await tx.query<{ actor_id: string; display_name: string; total: number; mine: boolean }>(
    'SELECT actor_id, display_name, total, mine FROM app.message_ack_people($1::uuid[], 5, true)',
    [[root.id]],
  );
  return {
    count: res.rows[0]?.total ?? 0,
    mine: res.rows[0]?.mine ?? false,
    people: res.rows.map((r) => ({ actorId: r.actor_id, displayName: r.display_name, kind: 'person' }) as MessageAckSummary['people'][number]),
  };
}

/**
 * The files attached to messages (`meta.attachments`) as cards, in the order the sender listed them, for what the caller may read (the
 * files table's own policy decides; a file the caller cannot see is left out). Touches `app.files` only when a message has attachments.
 */
async function attachmentsFor(tx: PluginTx, messages: readonly MessageRow[]): Promise<Map<string, FileSummary[]>> {
  const out = new Map<string, FileSummary[]>();
  const wanted = new Map<string, string[]>();
  for (const m of messages) {
    const ids = m.meta['attachments'];
    if (Array.isArray(ids) && ids.length > 0) wanted.set(m.id, ids.filter((x): x is string => typeof x === 'string'));
  }
  if (wanted.size === 0) return out;
  const res = await tx.query<{ id: string; name: string; size: string; mime: string }>(
    'SELECT f.id, f.name, f.size, f.mime FROM app.files f WHERE f.id = ANY ($1::uuid[])',
    [[...new Set([...wanted.values()].flat())]],
  );
  // A bot reads a voice message by its transcript, never the recording: audio files are not listed for a bot (P14-17).
  const visible = tx.actor.kind === 'bot' ? res.rows.filter((r) => !r.mime.startsWith('audio/')) : res.rows;
  const byId = new Map(visible.map((r) => [r.id, { id: r.id, name: r.name, size: Number(r.size), mime: r.mime } as FileSummary]));
  for (const [messageId, ids] of wanted) out.set(messageId, ids.flatMap((id) => byId.get(id) ?? []));
  return out;
}

/**
 * Threads (SPEC 6.1, PLAN P3-06). Replying is the channels plugin's `POST /api/channels/:channelId/messages` with `threadRootId`:
 * one insert path, which also does the event, the live push, the unread counts, the mentions and the automatic follow, so a reply
 * through this plugin would be a copy of it. This plugin reads a thread, follows and unfollows it, and lists the Threads inbox.
 *
 * Following has ONE source of truth, `thread_follows` (it decides who gets a thread's unread counts). `read_state.followed` mirrors it
 * (a trigger of the channels migration 0003, plus `ctx.readState.setFollowed` here so the change is announced and pushed).
 */
export function registerThreadRoutes(ctx: PluginContext): void {
  ctx.http.route({
    ...getThreadRoute,
    schema: { query: GetThreadQuery, response: GetThreadResponse },
    handler: route(async (req, tx) => {
      const { rootId } = ThreadPathParams.parse(req.params);
      const q = GetThreadQuery.parse(req.query);
      const root = await requireRoot(tx, rootId);
      // Replies: the live ones, newest first, keyset by id (uuid v7 sorts by time) like the channel list.
      const res = await tx.query<MessageRow>(
        `SELECT ${MESSAGE_COLUMNS}, NULL::int AS reply_count, NULL::timestamptz AS last_reply_at
           FROM app.messages m WHERE m.thread_root_id = $1 AND m.deleted_at IS NULL AND ($2::uuid IS NULL OR m.id < $2)
          ORDER BY m.id DESC LIMIT $3`,
        [rootId, q.before ?? null, q.limit + 1],
      );
      const more = res.rows.length > q.limit;
      const page = more ? res.rows.slice(0, q.limit) : res.rows;
      const reactions = await reactionsFor(tx, [rootId, ...page.map((r) => r.id)]);
      const attachments = await attachmentsFor(tx, [root, ...page]);
      const authors = await authorsFor(tx, [rootId, ...page.map((r) => r.id)]);
      const pins = await pinsFor(tx, [rootId, ...page.map((r) => r.id)]);
      const rootAck = await ackOfRoot(tx, root);
      const oldest = page[page.length - 1];

      const person = (await tx.query<{ id: string | null }>('SELECT app.person_id() AS id')).rows[0]?.id ?? null;
      let followed = false;
      let entry = { unreadCount: 0, lastReadId: null as string | null };
      if (person) {
        followed = (await tx.query('SELECT 1 FROM app.thread_follows WHERE person_id = $1 AND thread_root_id = $2', [person, rootId])).rows.length > 0;
        const [state] = await ctx.readState.get(tx, person, [{ targetType: 'thread', targetId: rootId }]);
        if (state) entry = { unreadCount: state.unreadCount, lastReadId: state.lastReadId };
      }
      return json(
        GetThreadResponse.parse({
          channel: toChannelRef(root),
          root: {
            ...withPin(toChannelMessage(root, reactions.get(rootId) ?? [], attachments.get(rootId) ?? [], authors.get(root.author_id)), pins.get(rootId)),
            ...(rootAck ? { ack: rootAck } : {}),
          },
          thread: ThreadState.parse({
            rootMessageId: rootId,
            channelId: root.channel_id,
            title: root.thread_title ?? '',
            replyCount: root.reply_count ?? 0,
            lastReplyAt: root.last_reply_at?.toISOString() ?? null,
            followed,
            ...entry,
          }),
          replies: {
            items: page.map((r) => withPin(toChannelMessage(r, reactions.get(r.id) ?? [], attachments.get(r.id) ?? [], authors.get(r.author_id)), pins.get(r.id))),
            nextCursor: more && oldest ? oldest.id : null,
          },
        }),
      );
    }),
  });

  ctx.http.route({
    ...followThreadRoute,
    schema: { response: FollowThreadResponse },
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      const { rootId } = ThreadPathParams.parse(req.params);
      const person = await callerPerson(tx);
      const root = await requireRoot(tx, rootId);
      if (root.deleted_at) throw conflict('That message was deleted');
      // The mirror first (it announces the change and pushes it to the person's sockets), then the membership.
      await ctx.readState.setFollowed(tx, person, { targetType: 'thread', targetId: rootId }, true);
      const res = await tx.query(
        'INSERT INTO app.thread_follows (person_id, thread_root_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING thread_root_id',
        [person, rootId],
      );
      return json(FollowThreadResponse.parse({ followed: true, changed: res.rows.length > 0 }));
    }),
  });

  ctx.http.route({
    ...unfollowThreadRoute,
    schema: { response: FollowThreadResponse },
    rateLimit: { limit: 120, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      const { rootId } = ThreadPathParams.parse(req.params);
      const person = await callerPerson(tx);
      await requireRoot(tx, rootId);
      const target = { targetType: 'thread', targetId: rootId } as const;
      const entry = await ctx.readState.setFollowed(tx, person, target, false);
      const res = await tx.query('DELETE FROM app.thread_follows WHERE person_id = $1 AND thread_root_id = $2 RETURNING thread_root_id', [
        person,
        rootId,
      ]);
      // Not following means not being told: replies that were counted unread stop counting, so the Unread tab and the badge never
      // list a thread the person has stopped following.
      if (entry.unreadCount > 0) {
        const latest = (
          await tx.query<{ id: string | null }>('SELECT max(id::text)::text AS id FROM app.messages WHERE thread_root_id = $1', [rootId])
        ).rows[0]?.id;
        if (latest) await ctx.readState.markRead(tx, person, target, latest, { remaining: 0 });
      }
      return json(FollowThreadResponse.parse({ followed: false, changed: res.rows.length > 0 }));
    }),
  });

  // the filter (`q`, `mentions`) scans the messages of the caller's threads: a person types, the page waits, so the route keeps a ceiling per minute
  ctx.http.route({
    ...listThreadsRoute,
    rateLimit: { limit: 120, windowMs: 60_000 },
    schema: { query: ListThreadsQuery, response: ListThreadsResponse },
    handler: route(async (req, tx) => {
      const { slug } = ListThreadsParams.parse(req.params);
      const q = ListThreadsQuery.parse(req.query);
      const person = await callerPerson(tx);
      const team = (await tx.query<{ id: string }>('SELECT id FROM app.teams WHERE slug = $1', [slug])).rows[0];
      const teamId: string | null = team?.id ?? null;
      if (!teamId) {
        // An unknown or unreadable team has an empty inbox (200, like the channel directory); a guest sits on no team and gets the
        // threads of the channels they were granted, whatever the slug.
        const role = (await tx.query<{ role: string | null }>('SELECT app.workspace_role() AS role')).rows[0]?.role;
        if (role !== 'guest') return json(ListThreadsResponse.parse({ items: [], nextCursor: null }));
      }
      // Bookmarked (P36-08): the person's bookmarked threads come from the bookmarks plugin's provider; a server without it has none to list
      let bookmarked: string[] | undefined;
      if (q.bookmarked === '1') {
        const provider = ctx.providers.get<BookmarksProvider>('bookmarks');
        bookmarked = provider ? await provider.threadRootIds(tx) : [];
        if (bookmarked.length === 0) return json(ListThreadsResponse.parse({ items: [], nextCursor: null }));
      }
      return json(await listInbox(tx, { personId: person, tab: q.tab, teamId, limit: q.limit, cursor: q.cursor, q: q.q, mentions: idGroups(q.mentions, THREAD_FILTER_MENTIONS_MAX), who: q.who, bookmarked }));
    }),
  });

  // The sidebar's mention count (P29): the threads of the team that wait on the caller, by the rule of the Needs-you rows.
  ctx.http.route({
    ...threadCountsRoute,
    readOnly: true,
    schema: { response: ThreadCountsResponse },
    handler: route(async (req, tx) => {
      const { slug } = ListThreadsParams.parse(req.params);
      await callerPerson(tx);
      const team = (await tx.query<{ id: string }>('SELECT id FROM app.teams WHERE slug = $1', [slug])).rows[0];
      if (!team) return json(ThreadCountsResponse.parse({ mentions: 0 }));
      // Driven by the caller's own mentions (the index `message_mentions_mentioned`), never by every thread of the team: the cost follows what the person was mentioned in, however big the team
      // is. The two CTEs are MATERIALIZED on purpose: left to itself the planner joined the team's threads first and tested each against every mention (1.8 million tests for 6,000 threads and
      // 300 mentions, 102 ms; this form is 1.6 ms, measured with EXPLAIN ANALYZE on that data). The rule is that of `unanswered`: a live message of someone else names the person, within
      // THREAD_MENTION_DAYS, and they have not written in the thread after it.
      const n = (
        await tx.query<{ n: number }>(
          `WITH cand AS MATERIALIZED (
             SELECT um.id AS mid, COALESCE(um.thread_root_id, um.id) AS root
               FROM app.message_mentions umt JOIN app.messages um ON um.id = umt.message_id
              WHERE umt.mentioned_id = $2::uuid AND umt.kind <> 'channel' AND um.deleted_at IS NULL AND um.author_id <> $2::uuid
                AND um.created_at > now() - interval '${String(THREAD_MENTION_DAYS)} days'),
           waiting AS MATERIALIZED (
             SELECT DISTINCT cand.root FROM cand
              WHERE NOT EXISTS (SELECT 1 FROM app.messages me WHERE (me.thread_root_id = cand.root OR me.id = cand.root) AND me.author_id = $2::uuid AND me.deleted_at IS NULL AND me.id > cand.mid))
           SELECT count(*)::int AS n FROM waiting JOIN app.threads t ON t.root_message_id = waiting.root JOIN app.channels c ON c.id = t.channel_id
            WHERE c.team_id = $1::uuid AND t.reply_count > 0`,
          [team.id, tx.actor.id],
        )
      ).rows[0]?.n;
      return json(ThreadCountsResponse.parse({ mentions: n ?? 0 }));
    }),
  });
  // The side rail's Outputs (P29-20): the files attached to the thread's messages, the root included, newest message first, in ONE read. Read as the caller, so the rows' own policies decide: a
  // thread in a channel the caller cannot see, and a file they cannot read, are left out (an unreadable thread answers like one with no files).
  ctx.http.route({
    ...listThreadFilesRoute,
    readOnly: true,
    schema: { query: ListThreadFilesQuery, response: ListThreadFilesResponse },
    handler: route(async (req, tx) => {
      const { rootId } = ThreadPathParams.parse(req.params);
      const { limit } = ListThreadFilesQuery.parse(req.query);
      const rows = (
        await tx.query<{ file_id: string; name: string; size: string; mime: string; message_id: string; at: Date; author_id: string; total: number }>(
          `WITH hits AS (
             SELECT f.id AS file_id, f.name, f.size, f.mime, m.id AS message_id, m.created_at AS at, m.author_id, x.ord
               FROM app.messages m
               CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(m.meta -> 'attachments') = 'array' THEN m.meta -> 'attachments' ELSE '[]'::jsonb END) WITH ORDINALITY AS x(file_id, ord)
               JOIN app.files f ON f.id = x.file_id::uuid
              WHERE (m.id = $1::uuid OR m.thread_root_id = $1::uuid) AND m.deleted_at IS NULL
                AND ($3::text <> 'bot' OR f.mime NOT LIKE 'audio/%'))
           SELECT h.*, count(*) OVER ()::int AS total FROM hits h ORDER BY h.message_id DESC, h.ord LIMIT $2`,
          [rootId, limit, tx.actor.kind],
        )
      ).rows;
      const names = new Map<string, { displayName: string; kind: 'person' | 'bot' | 'system' }>();
      if (rows.length > 0) {
        const a = await tx.query<{ message_id: string; display_name: string; kind: 'person' | 'bot' | 'system' }>(
          `SELECT m.id AS message_id, a.display_name, a.kind
             FROM app.messages m JOIN app.message_authors($1::uuid[]) a ON a.actor_id = m.author_id
            WHERE m.id = ANY ($1::uuid[])`,
          [[...new Set(rows.map((r) => r.message_id))]],
        );
        for (const r of a.rows) names.set(r.message_id, { displayName: r.display_name, kind: r.kind });
      }
      return json(
        ListThreadFilesResponse.parse({
          items: rows.map((r) => ({
            file: { id: r.file_id, name: r.name, size: Number(r.size), mime: r.mime },
            messageId: r.message_id,
            at: r.at.toISOString(),
            authorId: r.author_id,
            authorName: names.get(r.message_id)?.displayName ?? 'Someone',
            authorKind: names.get(r.message_id)?.kind ?? 'person',
          })),
          total: rows[0]?.total ?? 0,
        }),
      );
    }),
  });
}
