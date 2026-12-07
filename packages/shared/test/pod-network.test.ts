import { describe, expect, it } from 'vitest';
import {
  DEFAULT_POD_NETWORK,
  POD_NETWORK_GROUPS,
  POD_NETWORK_HOSTS_MAX,
  PodNetworkSetting,
  cleanPodNetwork,
  effectivePodNetwork,
  podNetworkAllowList,
  podNetworkAllows,
  podNetworkHostProblem,
  podNetworkProblem,
} from '../src/index.ts';

// P47-10: the admin's list of sites a closed pod may reach: what a host name may look like, the predefined groups, and how a list allows a host.

describe('podNetworkHostProblem', () => {
  it.each(['pypi.org', 'registry.npmjs.org', '*.office.com', 'a-b.example.co.uk', 'xn--bcher-kva.example'])('accepts %s', (h) => {
    expect(podNetworkHostProblem(h)).toBeNull();
  });
  it.each([
    ['', 'empty'],
    ['https://pypi.org', 'scheme'],
    ['pypi.org:443', 'port'],
    ['pypi.org/simple', 'path'],
    ['user@pypi.org', 'user name'],
    ['PyPI.org', 'upper case'],
    ['pypi', 'one label'],
    ['*.com', 'a wildcard over a whole top-level name'],
    ['a.*.example.com', 'a wildcard inside'],
    ['*example.com', 'a wildcard glued to a label'],
    ['**.example.com', 'two stars'],
    ['10.0.0.1', 'an address'],
    ['-a.example.com', 'a leading hyphen'],
    ['a..example.com', 'an empty part'],
    ['exa mple.com', 'a space'],
    [`${'a'.repeat(64)}.com`, 'a part over 63 characters'],
  ])('refuses %j (%s)', (h) => {
    expect(podNetworkHostProblem(h)).not.toBeNull();
  });
});

describe('the predefined groups', () => {
  it('have unique ids, the owner\'s five groups and a locked platform group, and every host is a valid name', () => {
    const ids = POD_NETWORK_GROUPS.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(['llm-gateway', 'microsoft', 'google', 'npm', 'pypi', 'github']);
    expect(POD_NETWORK_GROUPS.find((g) => g.id === 'llm-gateway')?.locked).toBe(true);
    for (const g of POD_NETWORK_GROUPS) for (const h of g.hosts) expect(podNetworkHostProblem(h), h).toBeNull();
    expect(POD_NETWORK_GROUPS.find((g) => g.id === 'pypi')?.hosts).toEqual(['pypi.org', 'files.pythonhosted.org']);
  });
});

describe('PodNetworkSetting', () => {
  it('takes the default, groups and own hosts, and refuses extra keys, a bad mode and a bad host', () => {
    expect(PodNetworkSetting.safeParse({ default: 'closed', groups: ['npm'], hosts: ['example.com'] }).success).toBe(true);
    expect(PodNetworkSetting.safeParse({ default: 'maybe', groups: [], hosts: [] }).success).toBe(false);
    expect(PodNetworkSetting.safeParse({ default: 'open', groups: [], hosts: ['https://x.com'] }).success).toBe(false);
    expect(PodNetworkSetting.safeParse({ default: 'open', groups: [], hosts: [], extra: 1 }).success).toBe(false);
  });
  it('allows at most 100 own hosts', () => {
    const hosts = Array.from({ length: POD_NETWORK_HOSTS_MAX + 1 }, (_, i) => `h${i}.example.com`);
    expect(PodNetworkSetting.safeParse({ default: 'closed', groups: [], hosts: hosts.slice(0, POD_NETWORK_HOSTS_MAX) }).success).toBe(true);
    expect(PodNetworkSetting.safeParse({ default: 'closed', groups: [], hosts }).success).toBe(false);
  });
});

describe('podNetworkProblem and cleanPodNetwork', () => {
  it('refuses an unknown group and the locked one, and keeps the page order without repeats', () => {
    expect(podNetworkProblem({ groups: ['nope'], hosts: [] })).toMatch(/not a known group/);
    expect(podNetworkProblem({ groups: ['llm-gateway'], hosts: [] })).toMatch(/always on/);
    expect(podNetworkProblem({ groups: ['github', 'npm'], hosts: [] })).toBeNull();
    expect(cleanPodNetwork({ default: 'closed', groups: ['github', 'npm', 'npm'], hosts: ['a.example.com', 'a.example.com'] })).toEqual({ default: 'closed', groups: ['npm', 'github'], hosts: ['a.example.com'] });
  });
});

describe('podNetworkAllowList and podNetworkAllows', () => {
  it('lists the hosts of the ticked groups and the own hosts, once each', () => {
    const list = podNetworkAllowList({ groups: ['npm', 'pypi'], hosts: ['pypi.org', 'x.example.com'] });
    expect(list).toEqual(['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org', 'x.example.com']);
    expect(podNetworkAllowList(DEFAULT_POD_NETWORK)).toEqual([]);
  });
  it('matches an exact name, and a wildcard matches names under it at any depth but not the bare name', () => {
    const list = ['pypi.org', '*.office.com'];
    expect(podNetworkAllows(list, 'pypi.org')).toBe(true);
    expect(podNetworkAllows(list, 'PyPI.org.')).toBe(true);
    expect(podNetworkAllows(list, 'files.pypi.org')).toBe(false);
    expect(podNetworkAllows(list, 'outlook.office.com')).toBe(true);
    expect(podNetworkAllows(list, 'a.b.office.com')).toBe(true);
    expect(podNetworkAllows(list, 'office.com')).toBe(false);
    expect(podNetworkAllows(list, 'evil-office.com')).toBe(false);
    expect(podNetworkAllows(list, 'office.com.evil.io')).toBe(false);
    expect(podNetworkAllows([], 'pypi.org')).toBe(false);
  });
});

describe('effectivePodNetwork', () => {
  it('follows the workspace unless the runner chose', () => {
    expect(effectivePodNetwork('inherit', 'closed')).toBe('closed');
    expect(effectivePodNetwork('inherit', 'open')).toBe('open');
    expect(effectivePodNetwork('open', 'closed')).toBe('open');
    expect(effectivePodNetwork('closed', 'open')).toBe('closed');
  });
});
