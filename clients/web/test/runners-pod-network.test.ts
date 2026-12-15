import { beforeEach, describe, expect, it } from 'vitest';
import { POD_NETWORK_GROUPS, POD_NETWORK_HOSTS_MAX, type GetPodNetworkResponse } from '@manythreads/shared';
import { setTransport, type TransportRequest } from '../src/api/client';
import { createMockTransport } from '../src/api/mock';
import { createBotRunner, fetchPodNetwork, savePodNetwork, setRunnerNetwork } from '../src/screens/admin/runners/api';
import {
  addProblem,
  allowedCount,
  closedSummary,
  closesNetwork,
  closeWarning,
  followers,
  hostsFromText,
  isChanged,
  NETWORK_WORDS,
  networkLine,
  normalizeHost,
  RUNNER_CHOICES,
  runnerNetworkSavedWords,
  toggleGroup,
  withHosts,
  withoutHost,
} from '../src/screens/admin/runners/pod-network';

/*
 * The words and small checks of Workspace > Runners > Pod network (P47-10). The screen is React; these tests hold the parts a wrong line would break without a sound:
 * what a typed site is turned into, what is refused before the server is asked, when the save bar shows, and the sentences about a closed pod with nothing allowed.
 */

const groups: GetPodNetworkResponse['groups'] = POD_NETWORK_GROUPS.map((g) => ({ id: g.id, label: g.label, hint: g.hint, hosts: [...g.hosts], locked: g.locked === true }));

describe('normalizeHost and hostsFromText', () => {
  it.each([
    ['PyPI.org', 'pypi.org'],
    ['  pypi.org  ', 'pypi.org'],
    ['https://pypi.org/simple/requests', 'pypi.org'],
    ['http://user:pw@example.com:8080/a?b=1#c', 'example.com'],
    ['example.com:443', 'example.com'],
    ['example.com.', 'example.com'],
    ['*.Office.com', '*.office.com'],
  ])('turns %j into %j', (typed, host) => {
    expect(normalizeHost(typed)).toBe(host);
  });

  it('reads one site per line or separated by commas or spaces, and drops blanks and repeats', () => {
    expect(hostsFromText('a.example.com\n b.example.com, a.example.com  ,, \nhttps://c.example.com/x')).toEqual(['a.example.com', 'b.example.com', 'c.example.com']);
    expect(hostsFromText('  \n ')).toEqual([]);
  });
});

describe('addProblem', () => {
  it('asks for a name when nothing was typed, and refuses a name the server would refuse, in the server\'s words', () => {
    expect(addProblem([], [])).toBe('Type a site name first.');
    expect(addProblem([], ['localhost'])).toMatch(/at least two parts/);
    expect(addProblem([], ['10.0.0.1'])).toMatch(/looks like an address/);
    expect(addProblem([], ['a.*.example.com'])).toMatch(/not a valid host name/);
    expect(addProblem([], ['example.com', '*.example.com'])).toBeNull();
  });

  it('refuses more than 100 sites of the admin\'s own, counting a repeat once', () => {
    const full = Array.from({ length: POD_NETWORK_HOSTS_MAX }, (_, i) => `h${i}.example.com`);
    expect(addProblem(full, ['h0.example.com'])).toBeNull();
    expect(addProblem(full, ['extra.example.com'])).toMatch(/At most 100/);
  });
});

describe('editing the draft', () => {
  it('adds without repeats, removes, and switches a group on and off', () => {
    expect(withHosts(['a.example.com'], ['b.example.com', 'a.example.com'])).toEqual(['a.example.com', 'b.example.com']);
    expect(withoutHost(['a.example.com', 'b.example.com'], 'a.example.com')).toEqual(['b.example.com']);
    expect(toggleGroup(['npm'], 'pypi', true)).toEqual(['npm', 'pypi']);
    expect(toggleGroup(['npm', 'pypi'], 'npm', false)).toEqual(['pypi']);
    expect(toggleGroup(['npm'], 'npm', true)).toEqual(['npm']);
  });

  it('is changed only when the mode, the groups or the hosts differ, whatever their order', () => {
    const saved = { default: 'closed' as const, groups: ['npm', 'pypi'], hosts: ['a.example.com', 'b.example.com'] };
    expect(isChanged(saved, { default: 'closed', groups: ['pypi', 'npm'], hosts: ['b.example.com', 'a.example.com'] })).toBe(false);
    expect(isChanged(saved, { ...saved, default: 'open' })).toBe(true);
    expect(isChanged(saved, { ...saved, groups: ['npm'] })).toBe(true);
    expect(isChanged(saved, { ...saved, hosts: ['a.example.com'] })).toBe(true);
  });
});

describe('what a closed pod may reach', () => {
  it('counts the hosts of the ticked groups and the own ones once each, and never counts the locked group', () => {
    expect(allowedCount({ groups }, { groups: [], hosts: [] })).toBe(0);
    expect(allowedCount({ groups }, { groups: ['npm', 'pypi'], hosts: [] })).toBe(3);
    expect(allowedCount({ groups }, { groups: ['npm'], hosts: ['registry.npmjs.org', 'x.example.com'] })).toBe(2);
    expect(allowedCount({ groups }, { groups: ['llm-gateway'], hosts: [] })).toBe(0);
  });

  it('says in words, not by failing, that nothing is allowed yet', () => {
    expect(closedSummary(0)).toMatch(/Nothing is allowed yet/);
    expect(closedSummary(0)).toMatch(/only this platform and its own agent service/);
    expect(closedSummary(1)).toBe('1 site is allowed, besides this platform and each agent’s own service.');
    expect(closedSummary(7)).toMatch(/^7 sites are allowed/);
  });
});

describe('the words of a runner', () => {
  it('names what the network comes to and where that comes from', () => {
    expect(networkLine({ network: 'inherit', effective: 'open' })).toBe('Open internet (follows the workspace)');
    expect(networkLine({ network: 'inherit', effective: 'closed' })).toBe('Closed, allowed sites only (follows the workspace)');
    expect(networkLine({ network: 'closed', effective: 'closed' })).toBe('Closed, allowed sites only (set on this runner)');
    expect(networkLine({ network: 'open', effective: 'open' })).toBe('Open internet (set on this runner)');
  });

  it('offers follow, open and closed, and says what a save did', () => {
    expect(RUNNER_CHOICES.map((c) => c.value)).toEqual(['inherit', 'open', 'closed']);
    expect(runnerNetworkSavedWords('Claude A', 'inherit', 'closed')).toBe('Claude A now follows the workspace (closed, allowed sites only).');
    expect(runnerNetworkSavedWords('Claude A', 'open', 'closed')).toBe('Claude A now has open internet.');
    expect(runnerNetworkSavedWords('Claude A', 'closed', 'open')).toBe('Claude A now has closed internet: allowed sites only.');
  });

  it('keeps plain words: no phase or task ids on the screen', () => {
    for (const text of Object.values(NETWORK_WORDS)) expect(text).not.toMatch(/\bP\d{2}-\d{2}\b|phase/i);
  });
});

describe('the calls reach the routes the plugin mounts', () => {
  it('reads, saves and sets a runner\'s own choice', async () => {
    const seen: TransportRequest[] = [];
    setTransport(async (req) => {
      seen.push(req);
      return { status: 418, body: { error: { code: 'internal', message: 'stop' } } };
    });
    const id = '00000000-0000-7000-8000-0000000d0001';
    await fetchPodNetwork().catch(() => undefined);
    await savePodNetwork({ default: 'closed', groups: ['npm'], hosts: ['api.example.com'] }).catch(() => undefined);
    await setRunnerNetwork(id, 'open').catch(() => undefined);
    expect(seen.map((r) => [r.method, r.url, typeof r.body === 'string' ? JSON.parse(r.body) : r.body])).toEqual([
      ['GET', '/api/admin/pod-network', undefined],
      ['PUT', '/api/admin/pod-network', { default: 'closed', groups: ['npm'], hosts: ['api.example.com'] }],
      ['PUT', `/api/admin/bot-runners/${id}/network`, { network: 'open' }],
    ]);
  });
});

describe('the mock answers the pod network routes like the server', () => {
  beforeEach(() => setTransport(createMockTransport({ latencyMs: 0 })));

  it('starts open with the groups, saves a cleaned list, refuses an unknown group and says in words that a closed runner with nothing allowed reaches almost nothing', async () => {
    const claude = (await createBotRunner({ name: 'cl', label: 'Claude', kind: 'claude_cli', teams: { all: true } })).runner;
    await createBotRunner({ name: 'hp', label: 'Hermes pod', kind: 'hermes_pod', teams: { all: true } });
    const first = await fetchPodNetwork();
    expect(first.setting).toEqual({ default: 'open', groups: [], hosts: [] });
    expect(first.groups.map((g) => g.id)).toEqual(['llm-gateway', 'microsoft', 'google', 'npm', 'pypi', 'github']);
    // only the Claude Code and Codex runners have a network choice
    expect(first.runners.map((r) => r.name)).toEqual(['cl']);
    await expect(savePodNetwork({ default: 'closed', groups: ['nope'], hosts: [] })).rejects.toMatchObject({ status: 400 });
    const saved = await savePodNetwork({ default: 'closed', groups: ['github', 'npm'], hosts: ['api.example.com'] });
    expect(saved.setting).toEqual({ default: 'closed', groups: ['npm', 'github'], hosts: ['api.example.com'] });
    expect(saved.runners[0]).toMatchObject({ network: 'inherit', effective: 'closed', note: null });
    const empty = await savePodNetwork({ default: 'closed', groups: [], hosts: [] });
    expect(empty.runners[0]!.note).toMatch(/no site is allowed yet/);
    const own = await setRunnerNetwork(claude.id, 'open');
    expect(own.runners[0]).toMatchObject({ network: 'open', effective: 'open', note: null });
  });
});

describe('closing the network for every pod asks first (P56-01)', () => {
  it('asks only when the workspace goes from open to closed', () => {
    expect(closesNetwork({ default: 'open' }, { default: 'closed' })).toBe(true);
    expect(closesNetwork({ default: 'closed' }, { default: 'closed' })).toBe(false);
    expect(closesNetwork({ default: 'closed' }, { default: 'open' })).toBe(false);
    expect(closesNetwork({ default: 'open' }, { default: 'open' })).toBe(false);
  });

  it('counts the runners that follow the workspace choice', () => {
    expect(followers([{ network: 'inherit' }, { network: 'open' }, { network: 'inherit' }, { network: 'closed' }])).toBe(2);
    expect(followers([])).toBe(0);
  });

  it('says how many runners lose access and what stays reachable', () => {
    expect(closeWarning(3, 0)).toMatch(/All 3 runners that follow the workspace choice will lose access to sites that are not listed/);
    expect(closeWarning(3, 0)).toMatch(/No site is listed/);
    expect(closeWarning(1, 4)).toMatch(/All 1 runner that follows/);
    expect(closeWarning(1, 4)).toMatch(/4 sites are listed/);
    expect(closeWarning(0, 1)).toMatch(/No runner follows this choice/);
    expect(closeWarning(2, 1)).toMatch(/1 site is listed/);
  });

  it('has a plain word for the saved state when nothing changed', () => {
    expect(NETWORK_WORDS.noChanges).toBe('No changes');
  });
});
