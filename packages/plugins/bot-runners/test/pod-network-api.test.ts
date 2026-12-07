/* eslint-disable @typescript-eslint/no-explicit-any -- these tests read JSON documents of many shapes */
import type { PluginContext } from '@manythreads/sdk';
import { startFakeK8s, TEAM_IDS, type FakeK8s } from '@manythreads/test-utils';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { podNetworkAllow } from '../src/pod-network.ts';
import { podRunners } from '../src/resolve.ts';
import { createWorld, personas, type World } from './world.ts';

// P47-10: what an agent pod may reach on the internet, over HTTP on a real server and database: the workspace setting, the per-runner choice, who may change them, what a bad
// list is refused for, and what the pod controller is handed (each runner's effective mode and the allow list).

const { omar, rafi } = personas;
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let w: World;
let k8s: FakeK8s;
let savedUrl: string | undefined;
let ctx: PluginContext;

const make = (name: string, kind: string) => w.call<any>(omar, 'POST', '/api/admin/bot-runners', { name, label: name, kind, teams: { teams: [TEAM_IDS.Engineering] } });
const get = (who = omar) => w.call<any>(who, 'GET', '/api/admin/pod-network');
const put = (body: unknown, who = omar) => w.call<any>(who, 'PUT', '/api/admin/pod-network', body);
const setRunner = (id: string, network: string, who = omar) => w.call<any>(who, 'PUT', `/api/admin/bot-runners/${id}/network`, { network });

beforeAll(async () => {
  savedUrl = process.env['MANYTHREADS_CLAUDE_PODS_TEST_K8S_URL'];
  k8s = await startFakeK8s();
  process.env['MANYTHREADS_CLAUDE_PODS_TEST_K8S_URL'] = k8s.url;
  w = await createWorld();
  ctx = { db: { system: (fn: Parameters<World['system']>[0]) => w.system(fn) } } as unknown as PluginContext;
}, 120_000);
afterAll(async () => {
  await w?.close();
  await k8s?.stop();
  if (savedUrl === undefined) delete process.env['MANYTHREADS_CLAUDE_PODS_TEST_K8S_URL'];
  else process.env['MANYTHREADS_CLAUDE_PODS_TEST_K8S_URL'] = savedUrl;
});

describe('the workspace setting', () => {
  it('starts open, with the predefined groups and the locked platform group', async () => {
    const r = await get();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.setting).toEqual({ default: 'open', groups: [], hosts: [] });
    expect(r.body.groups.map((g: any) => g.id)).toEqual(['llm-gateway', 'microsoft', 'google', 'npm', 'pypi', 'github']);
    expect(r.body.groups[0].locked).toBe(true);
    expect(r.body.groups.find((g: any) => g.id === 'npm').hosts).toEqual(['registry.npmjs.org']);
  });

  it('is for workspace admins only', async () => {
    expect((await get(rafi)).status).toBe(403);
    expect((await put({ default: 'closed', groups: [], hosts: [] }, rafi)).status).toBe(403);
    expect((await get(rafi)).status).toBe(403);
  });

  it('is saved, cleaned (the groups in the page order, no repeats) and read back', async () => {
    const r = await put({ default: 'closed', groups: ['github', 'npm', 'npm'], hosts: ['api.example.com', 'api.example.com', '*.corp.example.net'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.setting).toEqual({ default: 'closed', groups: ['npm', 'github'], hosts: ['api.example.com', '*.corp.example.net'] });
    expect((await get()).body.setting).toEqual(r.body.setting);
    const row = (await w.system((tx) => tx.query('SELECT default_network, groups, hosts FROM app.pod_network_settings'))).rows;
    expect(row).toEqual([{ default_network: 'closed', groups: ['npm', 'github'], hosts: ['api.example.com', '*.corp.example.net'] }]);
  });

  it('refuses a host that is not a plain name, an unknown or locked group, a bad mode and more than 100 hosts', async () => {
    for (const hosts of [['https://example.com'], ['example.com:8080'], ['example.com/path'], ['Example.com'], ['10.0.0.1'], ['localhost'], ['a.*.example.com']]) {
      const r = await put({ default: 'closed', groups: [], hosts });
      expect(r.status, JSON.stringify(hosts)).toBe(400);
    }
    expect((await put({ default: 'closed', groups: ['nope'], hosts: [] })).status).toBe(400);
    expect((await put({ default: 'closed', groups: ['llm-gateway'], hosts: [] })).status).toBe(400);
    expect((await put({ default: 'sometimes', groups: [], hosts: [] })).status).toBe(400);
    expect((await put({ default: 'closed', groups: [], hosts: Array.from({ length: 101 }, (_, i) => `h${i}.example.com`) })).status).toBe(400);
    // nothing of the refused requests was kept
    expect((await get()).body.setting.hosts).toEqual(['api.example.com', '*.corp.example.net']);
  });

  it('writes one audit row for a change, naming the mode and counts and no host', async () => {
    await put({ default: 'closed', groups: ['pypi'], hosts: ['audit-me.example.com'] });
    await put({ default: 'closed', groups: ['pypi'], hosts: ['audit-me.example.com'] });
    const rows = (await w.system((tx) => tx.query<{ payload: any }>("SELECT payload FROM app.events WHERE type = 'bot_runner.pod_network.changed' ORDER BY id"))).rows;
    const last = rows[rows.length - 1]!.payload;
    expect(last).toMatchObject({ runnerId: null, mode: 'closed', groupCount: 1, hostCount: 1 });
    expect(JSON.stringify(rows)).not.toContain('audit-me.example.com');
    // the same list saved twice is one change
    expect(rows.filter((r) => r.payload.hostCount === 1 && r.payload.groupCount === 1)).toHaveLength(1);
  });
});

describe('a runner\'s own choice', () => {
  it('is inherit at first, can be set on a Claude Code or Codex pod runner and says what it comes to', async () => {
    const claude = (await make('net-claude', 'claude_cli')).body.runner.id as string;
    const codex = (await make('net-codex', 'codex_cli')).body.runner.id as string;
    let r = await get();
    expect(r.body.runners.map((x: any) => [x.name, x.network, x.effective])).toEqual([
      ['net-claude', 'inherit', 'closed'],
      ['net-codex', 'inherit', 'closed'],
    ]);
    r = await setRunner(claude, 'open');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.runners.find((x: any) => x.name === 'net-claude')).toMatchObject({ network: 'open', effective: 'open', note: null });
    r = await setRunner(codex, 'inherit');
    expect(r.body.runners.find((x: any) => x.name === 'net-codex')).toMatchObject({ network: 'inherit', effective: 'closed' });
    expect((await setRunner(claude, 'sometimes')).status).toBe(400);
  });

  it('is refused for a Hermes pod runner and for a person who is not an admin', async () => {
    const hermes = (await make('net-hermes', 'hermes_pod')).body.runner.id as string;
    expect((await setRunner(hermes, 'closed')).status).toBe(400);
    const claude = (await get()).body.runners[0].id as string;
    expect((await setRunner(claude, 'closed', rafi)).status).toBe(403);
    // the database says the same
    await expect(w.system((tx) => tx.query("UPDATE app.bot_runners SET network = 'closed' WHERE id = $1::uuid", [hermes]))).rejects.toMatchObject({ code: '23514' });
  });

  it('says in words that a closed runner with nothing allowed reaches only the platform and its own agent service', async () => {
    await put({ default: 'closed', groups: [], hosts: [] });
    const r = await get();
    const row = r.body.runners.find((x: any) => x.name === 'net-codex');
    expect(row.effective).toBe('closed');
    expect(row.note).toMatch(/no site is allowed yet/);
    const own = r.body.runners.find((x: any) => x.name === 'net-claude');
    expect(own.effective).toBe('open');
    expect(own.note).toBeNull();
  });
});

describe('what the pod controller is given', () => {
  it('podRunners carries each runner\'s effective mode, and podNetworkAllow the list of the closed ones', async () => {
    await put({ default: 'closed', groups: ['npm', 'pypi'], hosts: ['api.example.com'] });
    const claude = await podRunners(ctx, { kind: 'claude_cli' });
    const codex = await podRunners(ctx, { kind: 'codex_cli' });
    expect(Object.fromEntries([...claude, ...codex].map((r) => [r.name, r.network]))).toMatchObject({ 'net-claude': 'open', 'net-codex': 'closed' });
    expect(await podNetworkAllow(ctx)).toEqual(['api.example.com', 'files.pythonhosted.org', 'pypi.org', 'registry.npmjs.org']);
  });

  it('podNetworkAllow is empty when no runner is closed', async () => {
    await put({ default: 'open', groups: ['npm'], hosts: [] });
    const runners = (await get()).body.runners as { id: string }[];
    for (const r of runners) await setRunner(r.id, 'open');
    expect(await podNetworkAllow(ctx)).toEqual([]);
  });

  it('podNetworkAllow ignores a host written into the table by hand that the routes would refuse', async () => {
    await put({ default: 'closed', groups: [], hosts: ['fine.example.com'] });
    const runners = (await get()).body.runners as { id: string }[];
    for (const r of runners) await setRunner(r.id, 'inherit');
    await w.system((tx) => tx.query("UPDATE app.pod_network_settings SET hosts = ARRAY['fine.example.com', 'http://evil.example.com', '10.0.0.1']"));
    expect(await podNetworkAllow(ctx)).toEqual(['fine.example.com']);
  });
});
