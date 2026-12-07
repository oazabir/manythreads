/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read parsed JSON documents whose shape the assertions then pin */
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import type { PluginLogger, PodRunnerInfo } from '@manythreads/sdk';
import type { K8s, K8sObject } from '@manythreads/sdk/pods';
import { POD_NETWORK_CLOSED_EMPTY } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { configFrom, type ClaudePodConfig } from '../src/config.ts';
import { Reconciler, type RunnerSource } from '../src/reconcile.ts';
import { allowListFor, buildBridgeConfig, buildDeployment, instructionsFor, namesFor, noProxyFor, proxyEnvFor, type PodRunner } from '../src/render.ts';

// P47-10: a closed pod. The pod's objects (label, proxy environment, bridge profile), the allow-list proxy the controller runs (Deployment, Service, list), what the list holds, and what is said
// when nothing is allowed. An open runner's objects are unchanged: test/golden/codex-runner.json (codex.test.ts) is the proof, and is not rewritten for this task.

class FakeK8s implements K8s {
  readonly store = new Map<string, K8sObject>();
  private key = (kind: string, ns: string, name: string): string => `${kind}/${ns}/${name}`;
  async apply(obj: K8sObject): Promise<void> {
    this.store.set(this.key(obj.kind, obj.metadata.namespace!, obj.metadata.name), structuredClone(obj));
  }
  async get(kind: string, ns: string, name: string): Promise<K8sObject | null> {
    const o = this.store.get(this.key(kind, ns, name));
    if (!o) return null;
    if (kind === 'Secret' && o['stringData']) return { ...o, data: Object.fromEntries(Object.entries(o['stringData'] as Record<string, string>).map(([k, v]) => [k, Buffer.from(v).toString('base64')])) };
    return structuredClone(o);
  }
  async delete(kind: string, ns: string, name: string): Promise<void> {
    this.store.delete(this.key(kind, ns, name));
  }
  async list(kind: string, ns: string, selector: string): Promise<K8sObject[]> {
    const wanted = selector.split(',').map((s) => s.split('='));
    return [...this.store.values()].filter((o) => o.kind === kind && o.metadata.namespace === ns && wanted.every(([k, v]) => o.metadata.labels?.[k!] === v));
  }
}

const CFG: ClaudePodConfig = { ...configFrom({}), namespace: 'bots', image: 'manythreads/claude-pod:1', serverUrl: 'http://manythreads-server.manythreads.svc:3000', repoOriginAllow: ['https://github.com/acme/'] };
const LOG: PluginLogger = { info: () => undefined, warn: () => undefined };
const BOT = { teamId: 't-eng', teamSlug: 'engineering', botSlug: 'engineer' };

const runner = (name: string, agent: 'claude' | 'codex', over: Partial<PodRunnerInfo> = {}): PodRunner => ({
  id: `00000000-0000-4000-8000-${name.replace(/[^a-z0-9]/g, '').padEnd(12, '0').slice(0, 12)}`,
  workspaceId: 'w1',
  name,
  enabled: true,
  node: null,
  maxConcurrent: null,
  teams: [{ id: 't-eng', slug: 'engineering' }],
  allTeams: false,
  bots: [BOT],
  agent,
  ...over,
});

function setup(runners: PodRunner[], allow: string[] | null = [], reports: any[] = []) {
  const k8s = new FakeK8s();
  const source: RunnerSource = {
    runners: async () => runners,
    reposForTeams: async () => [{ teamSlug: 'engineering', name: 'app', origin: 'https://github.com/acme/app.git', branch: 'main' }],
    publishersForTeams: async () => [{ teamSlug: 'engineering', botSlug: 'engineer' }],
    ...(allow !== null ? { networkAllow: async () => allow } : {}),
    report: async (s) => void reports.push(s),
  };
  const ok = (async () => new Response(JSON.stringify({ signedIn: true }), { status: 200 })) as typeof fetch;
  return { k8s, r: new Reconciler(k8s, CFG, source, LOG, () => 'k'.repeat(48), () => 1_000_000, ok) };
}
const signIn = (k8s: FakeK8s, name: string, agent: 'claude' | 'codex'): void => {
  const n = namesFor(name, agent);
  k8s.store.set(`Secret/bots/${n.credentials}`, {
    apiVersion: 'v1',
    kind: 'Secret',
    metadata: { name: n.credentials, namespace: 'bots' },
    data: { [n.file]: Buffer.from('{"made":"up"}').toString('base64'), 'upload-id': Buffer.from('up-1').toString('base64') },
  });
};
const depOf = (k8s: FakeK8s, name: string, agent: 'claude' | 'codex'): any => k8s.store.get(`Deployment/bots/${namesFor(name, agent, 'engineering').base}`)!;
const proxyDep = (k8s: FakeK8s): any => k8s.store.get('Deployment/bots/claude-egress-proxy');
const envOf = (container: any): Record<string, string> => Object.fromEntries((container.env ?? []).map((e: any) => [e.name, e.value]));

describe('the proxy address and what a closed pod reaches directly', () => {
  it('is the Service of the proxy in the pods namespace; the cluster, the platform and the pod itself stay direct', () => {
    const env = Object.fromEntries(proxyEnvFor(CFG).map((e) => [e.name, e.value]));
    expect(env['HTTPS_PROXY']).toBe('http://claude-egress-proxy.bots.svc:3128');
    expect(env['http_proxy']).toBe(env['HTTPS_PROXY']);
    expect(env['NO_PROXY']).toBe('localhost,127.0.0.1,::1,.svc,.cluster.local,manythreads-server.manythreads.svc');
    expect(env['no_proxy']).toBe(env['NO_PROXY']);
    expect(noProxyFor({ serverUrl: '' })).toBe('localhost,127.0.0.1,::1,.svc,.cluster.local');
    expect(noProxyFor({ serverUrl: 'not a url' })).toBe('localhost,127.0.0.1,::1,.svc,.cluster.local');
  });
});

describe('the list of the proxy', () => {
  it('holds what the admins allowed and the service of each agent that has a closed runner, sorted, without repeats and without a name that is not a host name', () => {
    expect(allowListFor(['pypi.org', 'registry.npmjs.org', 'pypi.org', 'http://evil', '10.0.0.1', '*.office.com'], new Set(['claude']))).toEqual([
      '*.office.com',
      'api.anthropic.com',
      'claude.ai',
      'console.anthropic.com',
      'pypi.org',
      'registry.npmjs.org',
      'statsig.anthropic.com',
    ]);
    expect(allowListFor([], new Set(['codex']))).toEqual(['api.openai.com', 'auth.openai.com', 'chatgpt.com']);
    expect(allowListFor([], new Set())).toEqual([]);
  });
});

describe('the pod of a closed runner', () => {
  it('has the closed label and the proxy environment in the containers that reach the web, and not in the keeper; an open runner has neither', () => {
    const closed = buildDeployment(CFG, runner('c1', 'claude', { network: 'closed' }), namesFor('c1', 'claude', 'engineering'), { replicas: 1, keeper: true }) as any;
    const open = buildDeployment(CFG, runner('c1', 'claude', { network: 'open' }), namesFor('c1', 'claude', 'engineering'), { replicas: 1, keeper: true }) as any;
    const plain = buildDeployment(CFG, runner('c1', 'claude'), namesFor('c1', 'claude', 'engineering'), { replicas: 1, keeper: true }) as any;
    expect(closed.spec.template.metadata.labels['manythreads.io/egress']).toBe('closed');
    expect(open.spec.template.metadata.labels['manythreads.io/egress']).toBeUndefined();
    expect(JSON.stringify(plain)).toBe(JSON.stringify(open));
    const by = (d: any, n: string): any => d.spec.template.spec.containers.find((c: any) => c.name === n);
    for (const name of ['bridge', 'repo-sync', 'publisher']) {
      expect(envOf(by(closed, name))['HTTPS_PROXY'], name).toBe('http://claude-egress-proxy.bots.svc:3128');
      expect(envOf(by(open, name))['HTTPS_PROXY'], name).toBeUndefined();
    }
    // the keeper talks to the cluster's API with its own token, never through the proxy
    expect(envOf(by(closed, 'keeper'))['HTTPS_PROXY']).toBeUndefined();
    // the chart's closed policy selects this label; the pod's component label stays the pods' (the controller lists by it)
    expect(closed.spec.template.metadata.labels['app.kubernetes.io/component']).toBe('claude-pod');
  });

  it('gives the bridge profile of every bot the proxy in its environment (the bridge hands a child only what its profile names), for Claude and for Codex', () => {
    for (const agent of ['claude', 'codex'] as const) {
      const closed = JSON.parse(buildBridgeConfig(CFG, runner('c1', agent, { network: 'closed' }), new Set(), undefined, { team: 'engineering' }));
      const env = closed.profiles['engineering--engineer'].env;
      expect(env['HTTPS_PROXY'], agent).toBe('http://claude-egress-proxy.bots.svc:3128');
      expect(env['NO_PROXY'], agent).toContain('.svc');
      expect(closed.profiles['engineering--engineer'].instructions, agent).toContain('Your network is closed');
      const open = JSON.parse(buildBridgeConfig(CFG, runner('c1', agent), new Set(), undefined, { team: 'engineering' }));
      expect(open.profiles['engineering--engineer'].env['HTTPS_PROXY'], agent).toBeUndefined();
      expect(open.profiles['engineering--engineer'].instructions, agent).not.toContain('Your network is closed');
    }
  });

  it('says the right thing about the network in the instructions of a full-access bot', () => {
    expect(instructionsFor('engineering', 'engineer', false, 'claude', { acp: true, fullAccess: true, closedNetwork: true })).toContain('the sites an admin allowed, and no other address');
    expect(instructionsFor('engineering', 'engineer', false, 'claude', { acp: true, fullAccess: true })).toContain('the internet on port 443 and no other address in the cluster');
  });
});

describe('the controller and the proxy', () => {
  it('makes the proxy, its Service and its list when a runner is closed; the list holds the admins\' sites and the agent\'s own service', async () => {
    const { k8s, r } = setup([runner('c1', 'claude', { network: 'closed' })], ['registry.npmjs.org', 'pypi.org']);
    signIn(k8s, 'c1', 'claude');
    await r.reconcileAll();
    const map: any = k8s.store.get('ConfigMap/bots/claude-egress-allow');
    expect(map.data['allow.txt'].split('\n').filter((l: string) => l !== '' && !l.startsWith('#'))).toEqual(['api.anthropic.com', 'claude.ai', 'console.anthropic.com', 'pypi.org', 'registry.npmjs.org', 'statsig.anthropic.com']);
    const svc: any = k8s.store.get('Service/bots/claude-egress-proxy');
    expect(svc.spec.ports[0].port).toBe(3128);
    expect(svc.spec.selector['app.kubernetes.io/component']).toBe('claude-egress-proxy');
    const dep = proxyDep(k8s);
    expect(dep.spec.replicas).toBe(1);
    const c = dep.spec.template.spec.containers[0];
    expect(c.command).toEqual(['/usr/bin/tini', '--', 'node', '/opt/claude-pod/egress-proxy.mjs']);
    expect(c.securityContext).toMatchObject({ readOnlyRootFilesystem: true, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] } });
    expect(dep.spec.template.spec).toMatchObject({ automountServiceAccountToken: false, securityContext: { runAsNonRoot: true } });
    // the proxy is not a claude-pod: the chart's pod policies and the "runner is gone" sweep never select it
    expect(dep.metadata.labels['app.kubernetes.io/component']).toBe('claude-egress-proxy');
    // and the pod of the runner is closed
    expect(depOf(k8s, 'c1', 'claude').spec.template.metadata.labels['manythreads.io/egress']).toBe('closed');
  });

  it('changes only the ConfigMap when the list changes: the proxy\'s Deployment is the same object, so nothing restarts', async () => {
    let allow = ['pypi.org'];
    const k8s = new FakeK8s();
    const runners = [runner('c1', 'claude', { network: 'closed' })];
    const source: RunnerSource = { runners: async () => runners, networkAllow: async () => allow };
    const r = new Reconciler(k8s, CFG, source, LOG, () => 'k'.repeat(48), () => 1_000_000, (async () => new Response('', { status: 503 })) as typeof fetch);
    signIn(k8s, 'c1', 'claude');
    await r.reconcileAll();
    const before = JSON.stringify(proxyDep(k8s));
    const listBefore = (k8s.store.get('ConfigMap/bots/claude-egress-allow') as any).data['allow.txt'];
    allow = ['pypi.org', 'github.com'];
    await r.reconcileAll();
    expect(JSON.stringify(proxyDep(k8s))).toBe(before);
    const listAfter = (k8s.store.get('ConfigMap/bots/claude-egress-allow') as any).data['allow.txt'];
    expect(listAfter).not.toBe(listBefore);
    expect(listAfter).toContain('github.com');
  });

  it('adds the service of Codex for a closed Codex runner, and the union of agents for both', async () => {
    const { k8s, r } = setup([runner('c1', 'claude', { network: 'closed' }), runner('x1', 'codex', { network: 'closed' })], []);
    signIn(k8s, 'c1', 'claude');
    signIn(k8s, 'x1', 'codex');
    await r.reconcileAll();
    const hosts = ((k8s.store.get('ConfigMap/bots/claude-egress-allow') as any).data['allow.txt'] as string).split('\n').filter((l) => l !== '' && !l.startsWith('#'));
    expect(hosts).toEqual(expect.arrayContaining(['api.anthropic.com', 'api.openai.com', 'chatgpt.com']));
  });

  it('makes nothing for the proxy while every runner is open, and stops it (replicas 0, nothing deleted) when the last closed runner opens', async () => {
    const closed = runner('c1', 'claude', { network: 'closed' });
    const runners = [closed];
    const k8s = new FakeK8s();
    const source: RunnerSource = { runners: async () => runners, networkAllow: async () => ['pypi.org'] };
    const r = new Reconciler(k8s, CFG, source, LOG, () => 'k'.repeat(48), () => 1_000_000, (async () => new Response('', { status: 503 })) as typeof fetch);
    signIn(k8s, 'c1', 'claude');
    runners[0] = runner('c1', 'claude', { network: 'open' });
    await r.reconcileAll();
    expect(proxyDep(k8s)).toBeUndefined();
    expect(k8s.store.get('ConfigMap/bots/claude-egress-allow')).toBeUndefined();
    runners[0] = closed;
    await r.reconcileAll();
    expect(proxyDep(k8s).spec.replicas).toBe(1);
    runners[0] = runner('c1', 'claude', { network: 'open' });
    await r.reconcileAll();
    expect(proxyDep(k8s).spec.replicas).toBe(0);
    expect(k8s.store.get('Service/bots/claude-egress-proxy')).toBeDefined();
    expect(depOf(k8s, 'c1', 'claude').spec.template.metadata.labels['manythreads.io/egress']).toBeUndefined();
  });

  it('a runner that is switched off does not keep the proxy running', async () => {
    const { k8s, r } = setup([runner('c1', 'claude', { network: 'closed', enabled: false })], ['pypi.org']);
    signIn(k8s, 'c1', 'claude');
    await r.reconcileAll();
    expect(proxyDep(k8s)).toBeUndefined();
  });

  it('a failure to make the proxy is logged and the runners are still brought up (a closed pod without a proxy reaches nothing, which is the safe failure)', async () => {
    const warned: string[] = [];
    const k8s = new FakeK8s();
    const realApply = k8s.apply.bind(k8s);
    k8s.apply = async (o) => {
      if (o.metadata.name === 'claude-egress-allow') throw new Error('forbidden');
      return realApply(o);
    };
    const source: RunnerSource = { runners: async () => [runner('c1', 'claude', { network: 'closed' })], networkAllow: async () => [] };
    const r = new Reconciler(k8s, CFG, source, { info: () => undefined, warn: (m) => void warned.push(m) }, () => 'k'.repeat(48), () => 1_000_000, (async () => new Response('', { status: 503 })) as typeof fetch);
    signIn(k8s, 'c1', 'claude');
    await r.reconcileAll();
    expect(warned.some((w) => w.includes('the allow-list proxy: forbidden'))).toBe(true);
    expect(depOf(k8s, 'c1', 'claude').spec.replicas).toBe(1);
  });
});

describe('a closed runner with nothing allowed says so on the runner', () => {
  const ready = async (net: 'open' | 'closed', allow: string[] | null) => {
    const reports: any[] = [];
    const { k8s, r } = setup([runner('c1', 'claude', { network: net })], allow, reports);
    signIn(k8s, 'c1', 'claude');
    // the pod runs and its bridge says it holds a sign-in: a ready runner
    await r.reconcileAll();
    const name = namesFor('c1', 'claude', 'engineering').base;
    k8s.store.set(`Pod/bots/${name}-x`, { apiVersion: 'v1', kind: 'Pod', metadata: { name: `${name}-x`, namespace: 'bots', labels: { 'manythreads.io/pod': name } }, status: { phase: 'Running' } });
    reports.length = 0;
    await r.reconcileAll();
    return reports.at(-1);
  };

  it('closed with no site allowed: ready, with the sentence as its detail', async () => {
    const last = await ready('closed', []);
    expect(last).toMatchObject({ status: 'ready', detail: POD_NETWORK_CLOSED_EMPTY });
    expect(POD_NETWORK_CLOSED_EMPTY).toMatch(/no site is allowed yet/);
  });

  it('closed with a site allowed, or open: ready with no detail', async () => {
    expect((await ready('closed', ['pypi.org']))?.detail).toBeNull();
    expect((await ready('open', []))?.detail).toBeNull();
  });
});

describe('the objects of a closed runner', () => {
  it('match the stored rendering byte for byte (test/golden/closed-runner.json); a second pass changes nothing', async () => {
    const { k8s, r } = setup([runner('team-claude', 'claude', { network: 'closed', maxConcurrent: 2 })], ['pypi.org', 'registry.npmjs.org', '*.githubusercontent.com', 'github.com']);
    signIn(k8s, 'team-claude', 'claude');
    await r.reconcileAll();
    const render = (): string => JSON.stringify([...k8s.store.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, o]) => o), null, 2) + '\n';
    const rendered = render();
    const file = fileURLToPath(new URL('./golden/closed-runner.json', import.meta.url));
    if (process.env['UPDATE_GOLDEN'] === '1') writeFileSync(file, rendered);
    expect(rendered).toBe(readFileSync(file, 'utf8'));
    await r.reconcileAll();
    expect(render()).toBe(rendered);
  });
});
