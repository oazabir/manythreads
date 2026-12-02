import { conflict, json, notFound, route, type PluginContext, type PluginEvent, type PluginTx } from '@manythreads/sdk';
import { BotRunnerRunRetriedEvent, RunRetryPathParams, RunRetryRequest, RunRetryResponse, retryRunRoute } from '@manythreads/shared';
import { loadMessage, routeMessage } from './router-subscribe.ts';

// "Try again" on a run that failed (PLAN P42-02, migration 0010). The route checks, in one definer function (`app.run_retry_request`), that the caller is the person who asked, that the run
// failed, started from a message that still exists, was not tried before and has no sibling still working in that thread, and marks it. A run that did steps first asks for a
// confirmation (it may have changed something). The route then announces `bot_runner.run.retried`; the consumer below, in the outbox's system transaction, routes the same message
// again for that one bot, exactly as its first run was routed (same prompt, trigger and thread), under a job key of its own so the first run's key does not swallow it.

interface Answer {
  result: 'ok' | 'confirm' | 'busy' | 'denied';
  steps?: number;
  botId?: string;
  channelId?: string;
  messageId?: string;
}

export function registerRetryRoute(ctx: PluginContext): void {
  ctx.http.route({
    method: retryRunRoute.method,
    path: retryRunRoute.path,
    rateLimit: { limit: 30, windowMs: 60_000 },
    schema: { body: RunRetryRequest, response: RunRetryResponse },
    handler: route(async (req, tx: PluginTx) => {
      const { runId } = RunRetryPathParams.parse(req.params);
      const { confirm } = RunRetryRequest.parse(req.body ?? {});
      const answer = (await tx.query<{ a: Answer }>('SELECT app.run_retry_request($1::uuid, $2::boolean) AS a', [runId, confirm])).rows[0]?.a;
      // a run that is not the caller's, did not fail, was tried already or has nothing to answer is all one 404
      if (answer === undefined || answer.result === 'denied') throw notFound('This run cannot be tried again');
      if (answer.result === 'busy') throw conflict('The bot is still working on this thread. Wait for it to finish, or stop it first.');
      if (answer.result === 'confirm') return json(RunRetryResponse.parse({ started: false, needsConfirm: true, steps: answer.steps ?? 0 }));
      const person = (await tx.query<{ ref_id: string }>("SELECT ref_id FROM app.actors WHERE id = app.actor() AND kind = 'person'")).rows[0];
      if (person === undefined || answer.botId === undefined || answer.channelId === undefined || answer.messageId === undefined) throw notFound('This run cannot be tried again');
      await ctx.audit.emit(tx, { type: 'bot_runner.run.retried', botId: answer.botId, personId: person.ref_id, channelId: answer.channelId, runId, messageId: answer.messageId });
      return json(RunRetryResponse.parse({ started: true, needsConfirm: false, steps: answer.steps ?? 0 }), 202);
    }),
  });
}

/** The announcement starts the run: the message is routed again for the one bot, under the retried run's own job key. */
export function registerRetryRouter(ctx: PluginContext): void {
  ctx.events.subscribe('bot_runner.run.retried', async (raw: PluginEvent, tx: PluginTx) => {
    const event = BotRunnerRunRetriedEvent.parse(raw);
    const message = await loadMessage(tx, event.messageId);
    if (!message || message.channel_id !== event.channelId || message.author_kind !== 'person') return;
    await routeMessage(ctx, tx, { workspaceId: event.workspaceId, messageId: message.id }, 'posted', undefined, { botId: event.botId, key: event.runId });
  });
}
