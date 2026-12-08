import {
  AckMessageParams,
  AckMessageResponse,
  ListMessageAcksResponse,
  type MessageAckChangedPush,
  type MessageAckEntry,
  type MessageAuthor,
  ackMessageRoute,
  listMessageAcksRoute,
  unackMessageRoute,
} from '@manythreads/shared';
import { HttpError, type PluginTx } from '@manythreads/sdk';
import { conflict, forbidden, json, notFound, route } from './http.ts';
import { acksFor, audience, findChannelMessage, noAcks, pushAckChanged, requireChannel, type Deps } from './service.ts';

/**
 * Acknowledging a message that asked for it (P49-01): `POST` presses Acknowledge, `DELETE` takes it back, `GET .../acks` lists who did. People only (a bot is 403), whoever can read
 * the channel may; the message must be live and must have asked (`meta.priority.ack`, else 409 `no_ack_requested`). Pressing twice, or undoing what was never pressed, changes nothing and says so
 * by writing no event and sending no push. Every real change is one `channel.message.acked` audit event (ids only) and one `message.ack_changed` push to the channel's readers. The minute job of
 * persistent notifications (nudges.ts) reads the same table, so an acknowledgement stops that person's reminders.
 */
export function registerAckRoutes(deps: Deps): void {
  const { ctx } = deps;

  /** The live message the caller may read and that asked for an acknowledgement; plain sentences for everything else. */
  async function requireAckable(tx: PluginTx, channelId: string, messageId: string) {
    const channel = await requireChannel(tx, channelId);
    const message = await findChannelMessage(tx, channelId, messageId);
    if (!message) throw notFound('No such message');
    if (message.deletedAt) throw conflict('That message was deleted');
    if (message.meta.priority?.ack !== true) throw new HttpError(409, 'no_ack_requested', 'This message did not ask for an acknowledgement.');
    return { channel, message };
  }

  async function setAck(tx: PluginTx, channelId: string, messageId: string, add: boolean): Promise<AckMessageResponse> {
    if (tx.actor.kind !== 'person') throw forbidden('Only people can acknowledge a message');
    const { channel, message } = await requireAckable(tx, channelId, messageId);
    const res = await tx.query(
      add
        ? 'INSERT INTO app.message_acks (message_id, channel_id, person_id) VALUES ($1, $2, app.person_id()) ON CONFLICT DO NOTHING RETURNING message_id'
        : 'DELETE FROM app.message_acks WHERE message_id = $1 AND channel_id = $2 AND person_id = app.person_id() RETURNING message_id',
      [messageId, channelId],
    );
    if (res.rows.length === 0) return AckMessageResponse.parse(message.ack ?? noAcks());
    const summary = (await acksFor(tx, [{ id: messageId, meta: { priority: message.meta.priority }, deleted_at: null }])).get(messageId) ?? noAcks();
    await ctx.audit.emit(tx, { type: 'channel.message.acked', channelId, teamId: channel.team_id, messageId, actorId: tx.actor.id, acked: add });
    await pushAckChanged(deps, tx, await audience(tx, channelId), { channelId, messageId, actorId: tx.actor.id, acked: add, count: summary.count } as MessageAckChangedPush);
    return AckMessageResponse.parse(summary);
  }

  ctx.http.route({
    ...ackMessageRoute,
    schema: { response: AckMessageResponse },
    rateLimit: { limit: 300, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      const { channelId, messageId } = AckMessageParams.parse(req.params);
      return json(await setAck(tx, channelId, messageId, true));
    }),
  });

  ctx.http.route({
    ...unackMessageRoute,
    schema: { response: AckMessageResponse },
    rateLimit: { limit: 300, windowMs: 60_000 },
    handler: route(async (req, tx) => {
      const { channelId, messageId } = AckMessageParams.parse(req.params);
      return json(await setAck(tx, channelId, messageId, false));
    }),
  });

  // Everyone who acknowledged, oldest first (at most 200). Read under the caller's own row rules: a reader who cannot see the message gets nothing.
  ctx.http.route({
    ...listMessageAcksRoute,
    readOnly: true,
    schema: { response: ListMessageAcksResponse },
    handler: route(async (req, tx) => {
      const { channelId, messageId } = AckMessageParams.parse(req.params);
      await requireAckable(tx, channelId, messageId);
      const res = await tx.query<{ actor_id: string; display_name: string; created_at: Date; total: number }>(
        'SELECT actor_id, display_name, created_at, total FROM app.message_ack_people($1::uuid[], 200, false)',
        [[messageId]],
      );
      const items: MessageAckEntry[] = res.rows.map((r) => ({
        person: { actorId: r.actor_id, displayName: r.display_name, kind: 'person' } as MessageAuthor,
        at: r.created_at.toISOString(),
      }));
      return json(ListMessageAcksResponse.parse({ items, count: res.rows[0]?.total ?? 0 }));
    }),
  });
}
