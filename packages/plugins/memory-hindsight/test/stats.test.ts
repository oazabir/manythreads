import type { PluginTx } from '@manythreads/sdk';
import { describe, expect, it } from 'vitest';
import { createHindsightClient, type HindsightTransport } from '../src/hindsight.ts';
import { MEMORY_DOWN, createMemoryProvider } from '../src/provider.ts';
import { RecallStats, isTimeout, recallStats } from '../src/stats.ts';

// P42-07: every recall is counted (how long, and whether it timed out), and a failed recall tells the bot what to do instead.

describe('the recall counter', () => {
  it('counts answers, timeouts and failures, and the time the answers took', () => {
    let t = 1_000_000;
    const stats = new RecallStats(() => t);
    for (const ms of [100, 200, 300, 400, 500, 600, 700, 800, 900, 5000]) stats.record(ms, 'ok');
    t += 1000;
    stats.record(15_000, 'timeout');
    stats.record(30, 'error');
    const v = stats.view();
    expect(v).toMatchObject({ total: 12, ok: 10, timedOut: 1, failed: 1, p50Ms: 500, p95Ms: 5000, slowestMs: 5000 });
    expect(v.lastFailureAt).toBe(new Date(t).toISOString());
  });

  it('forgets what is older than a day, and has no times before the first answer', () => {
    let t = 0;
    const stats = new RecallStats(() => t);
    expect(stats.view()).toMatchObject({ total: 0, p50Ms: null, p95Ms: null, slowestMs: null, lastFailureAt: null });
    stats.record(10, 'ok');
    t += 25 * 3600_000;
    expect(stats.view().total).toBe(0);
  });

  it('tells a timeout from an error answer by the words of the failure', () => {
    expect(isTimeout('This operation was aborted')).toBe(true);
    expect(isTimeout('request timed out')).toBe(true);
    expect(isTimeout('connect ECONNREFUSED')).toBe(false);
  });
});

describe('a recall through the provider is counted, and a failure says what to do instead', () => {
  const tx = {
    actor: { kind: 'bot', id: 'actor-1', workspaceId: 'ws' },
    async query(text: string) {
      if (text.includes('memory_run_person')) return { rows: [] } as never;
      return { rows: [{ run_id: 'run-1', team_id: 't', team_slug: 'alpha', workspace_slug: 'acme', bot_id: 'b', retain_refusal: null }] } as never;
    },
  } as unknown as PluginTx;
  const providerWith = (transport: HindsightTransport) => createMemoryProvider({ client: () => createHindsightClient({ baseUrl: null, apiKey: null, transport }) });

  it('counts an answer', async () => {
    const before = recallStats.view().ok;
    const bank = await providerWith({ request: async () => ({ status: 200, body: { results: [{ id: 'f', text: 'x' }] } }) }).forRun(tx);
    await bank.recall({ query: 'what?' });
    expect(recallStats.view().ok).toBe(before + 1);
  });

  it('counts a timeout, and the error tells the bot to search messages and files and to say memory was unavailable', async () => {
    const before = recallStats.view().timedOut;
    const bank = await providerWith({
      request: async (_m, path) => {
        if (path.endsWith('/recall')) throw new Error('This operation was aborted');
        return { status: 200, body: {} };
      },
    }).forRun(tx);
    const err = await bank.recall({ query: 'what?' }).catch((e: unknown) => e as Error);
    expect(recallStats.view().timedOut).toBe(before + 1);
    expect((err as Error).message).toContain(MEMORY_DOWN);
    expect((err as Error).message).toMatch(/messages\.search/);
    expect((err as Error).message).toMatch(/files\.search/);
  });
});
