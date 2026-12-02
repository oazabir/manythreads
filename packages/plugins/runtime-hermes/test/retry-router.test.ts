import type { PluginContext, PluginEvent, PluginTx } from '@manythreads/sdk';
import { describe, expect, it } from 'vitest';
import { registerRetryRouter } from '../src/retry.ts';
import { RUN_QUEUE } from '../src/run-job.ts';

// "Try again" on a failed run, the router's side (PLAN P42-02): the announcement routes the same message once more for that one bot, as its first run was routed, under a job key of
// its own. The database is a canned one: each query answers by the table it reads.

const WS = '00000000-0000-7000-8000-00000000a001';
const BOT = '00000000-0000-7000-8000-000000000001';
const OTHER_BOT = '00000000-0000-7000-8000-0000000000b2';
const TEAM = '00000000-0000-7000-8000-0000000b0001';
const PERSON = '00000000-0000-7000-8000-0000000e0001';
const CHANNEL = '00000000-0000-7000-8000-000000000002';
const ROOT = '00000000-0000-7000-8000-000000000003';
const MESSAGE = '00000000-0000-7000-8000-000000000004';
const RUN = '00000000-0000-7000-8000-000000000005';
const AUTHOR = '00000000-0000-7000-8000-0000000d0001';

const event = (over: Record<string, unknown> = {}): PluginEvent =>
  ({ type: 'bot_runner.run.retried', schemaVersion: 1, workspaceId: WS, botId: BOT, personId: PERSON, channelId: CHANNEL, runId: RUN, messageId: MESSAGE, ...over }) as unknown as PluginEvent;

const message = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: MESSAGE,
  body: '@coder please fix the build',
  channel_id: CHANNEL,
  thread_root_id: ROOT,
  author_id: AUTHOR,
  channel_name: 'dev',
  channel_team: TEAM,
  channel_private: false,
  channel_archived: null,
  channel_bot_id: null,
  channel_kind: 'channel',
  author_kind: 'person',
  author_name: 'Nadia',
  carries_answer: false,
  is_handoff_card: false,
  is_channel_copy: false,
  is_poll: false,
  voice_state: null,
  ...over,
});

function rig(row: Record<string, unknown> | undefined) {
  const jobs: Array<{ queue: string; payload: Record<string, unknown>; opts: Record<string, unknown> }> = [];
  const asked: unknown[][] = [];
  let handler: ((e: PluginEvent, tx: PluginTx) => Promise<void>) | null = null;
  const ctx = {
    events: { subscribe: (type: string, fn: typeof handler) => { expect(type).toBe('bot_runner.run.retried'); handler = fn; } },
    jobs: { enqueue: async (_tx: unknown, queue: string, payload: Record<string, unknown>, opts: Record<string, unknown>): Promise<void> => { jobs.push({ queue, payload, opts }); } },
  } as unknown as PluginContext;
  const tx = {
    query: async (sql: string, args: unknown[] = []): Promise<{ rows: unknown[] }> => {
      if (sql.includes('FROM app.messages m')) return { rows: row ? [row] : [] };
      if (sql.includes('FROM app.bots')) {
        asked.push(args);
        // the bot list the router reads: the retry narrows it to one bot, as the SQL says with its third argument
        const all = [
          { id: BOT, slug: 'coder', runtime: 'hermes', triggers: [{ type: 'mention' }] },
          { id: OTHER_BOT, slug: 'tester', runtime: 'hermes', triggers: [{ type: 'channel_message' }] },
        ];
        return { rows: all.filter((b) => args[2] === null || args[2] === undefined || b.id === args[2]) };
      }
      if (sql.includes('FROM app.projects') || sql.includes('FROM app.standup_asks') || sql.includes('FROM app.rehearsal_questions') || sql.includes('FROM app.message_model_picks')) return { rows: [] };
      throw new Error(`unexpected query: ${sql.slice(0, 70)}`);
    },
  } as unknown as PluginTx;
  registerRetryRouter(ctx);
  return { handler: handler as never as (e: PluginEvent, tx: PluginTx) => Promise<void>, jobs, asked, tx };
}

describe('registerRetryRouter', () => {
  it('wakes only the bot of the failed run, for the same message, thread and asker, under a key of its own', async () => {
    const r = rig(message());
    await r.handler(event(), r.tx);
    expect(r.jobs).toHaveLength(1);
    const job = r.jobs[0]!;
    expect(job.queue).toBe(RUN_QUEUE);
    expect(job.payload).toMatchObject({ botId: BOT, teamId: TEAM, channelId: CHANNEL, trigger: 'mention', askerActorId: AUTHOR, replyRootId: ROOT, runThreadId: ROOT, messageId: MESSAGE, text: '@coder please fix the build' });
    expect(job.opts).toEqual({ dedupeKey: `runtime-hermes:retry:${BOT}:${MESSAGE}:${RUN}` });
  });

  it('does not use the first run\'s key, so the job that already ran does not swallow it', async () => {
    const r = rig(message());
    await r.handler(event(), r.tx);
    expect(r.jobs[0]?.opts['dedupeKey']).not.toBe(`runtime-hermes:${BOT}:${MESSAGE}`);
  });

  it('starts nothing when the message is gone, was moved to another channel, or a bot wrote it', async () => {
    for (const row of [undefined, message({ channel_id: '00000000-0000-7000-8000-0000000000ff' }), message({ author_kind: 'bot' })]) {
      const r = rig(row);
      await r.handler(event(), r.tx);
      expect(r.jobs).toHaveLength(0);
    }
  });

  it('starts nothing when the bot no longer answers that message (its trigger was removed)', async () => {
    const r = rig(message({ body: 'no mention here' }));
    await r.handler(event(), r.tx);
    expect(r.jobs).toHaveLength(0);
  });
});
