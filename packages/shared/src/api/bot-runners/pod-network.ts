import { z } from 'zod';
import { BotRunnerKind, BotRunnerName } from '../../entities/bot-runner.ts';
import { BotRunnerId } from '../../ids.ts';

// What an agent pod (a Claude Code or Codex runner) may reach on the internet, set by a workspace admin (PLAN P47-10, docs/plugins/claude-pods.md "Pod network").
// A pod has either open internet or closed internet with allowed sites only. "Closed" cannot be a network rule alone (a rule names addresses, not host names), so the
// platform runs a small allow-list proxy that a closed pod's web traffic goes through; this file holds what the admin chooses and what the proxy's list is made of.

/** The most host names an admin can add of their own. */
export const POD_NETWORK_HOSTS_MAX = 100;

/** What a closed runner with nothing allowed says on its row (and in its status detail): it is not silently broken. */
export const POD_NETWORK_CLOSED_EMPTY =
  'Closed, and no site is allowed yet: this pod can reach only this platform and its own agent service. Tick a group or add a host in Pod network to let it reach more.';

/** The workspace-wide choice, or a runner's own: `inherit` follows the workspace choice. */
export const PodNetworkMode = z.enum(['open', 'closed']);
export type PodNetworkMode = z.infer<typeof PodNetworkMode>;
export const RunnerNetworkChoice = z.enum(['inherit', 'open', 'closed']);
export type RunnerNetworkChoice = z.infer<typeof RunnerNetworkChoice>;

/** One label of a DNS name: letters, digits and inner hyphens, 1 to 63 characters. */
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Why `host` cannot be on the list, in one plain sentence, or null when it can: a lowercase DNS name with at least two labels (`pypi.org`), optionally starting with `*.`
 * to mean every name under it (`*.office.com`; the bare `office.com` is not included, list it too if it is needed). No scheme, port, path, user name, address or spaces.
 */
export function podNetworkHostProblem(host: string): string | null {
  if (host === '') return 'A host name is empty.';
  if (/[\s]/.test(host)) return `"${host}" has a space in it.`;
  if (host !== host.toLowerCase()) return `"${host}" must be in lower case.`;
  if (/[/:@?#]/.test(host)) return `"${host}" must be a host name only: no http://, port, path or user name.`;
  const name = host.startsWith('*.') ? host.slice(2) : host;
  if (name.length > 253) return `"${host}" is too long.`;
  const labels = name.split('.');
  if (labels.length < 2) return `"${host}" needs at least two parts, like example.com.`;
  if (!labels.every((l) => LABEL.test(l))) return `"${host}" is not a valid host name. Use letters, digits and hyphens between dots; a * is only allowed at the start, as in *.example.com.`;
  // an address is not a name (the proxy refuses private addresses anyway, and a list of addresses is not what this is for)
  if (!/[a-z]/.test(labels[labels.length - 1]!)) return `"${host}" looks like an address. List host names, not addresses.`;
  return null;
}

export const PodNetworkHost = z.string().superRefine((v, ctx) => {
  const problem = podNetworkHostProblem(v);
  if (problem !== null) ctx.addIssue({ code: 'custom', message: problem });
});
export type PodNetworkHost = z.infer<typeof PodNetworkHost>;

/** A predefined group of destinations an admin switches on with one tick. `locked`: always on, not editable. */
export interface PodNetworkGroup {
  id: string;
  label: string;
  /** One line for the screen: what the group lets a pod do. */
  hint: string;
  hosts: readonly string[];
  locked?: true;
}

/**
 * The predefined destinations (one list; the Settings page and the proxy's list are both made from it). Order is the order on the screen. `llm-gateway` is the platform's own
 * address and its model gateway: always allowed, so a closed pod can still reach the platform (its hosts are the platform's own, added where the address is known).
 */
export const POD_NETWORK_GROUPS: readonly PodNetworkGroup[] = [
  { id: 'llm-gateway', label: 'This platform and its model gateway', hint: 'Always allowed. A closed pod can still reach this platform and the models it offers.', hosts: [], locked: true },
  {
    id: 'microsoft',
    label: 'Microsoft services',
    hint: 'Sign-in, Microsoft 365, SharePoint, Azure.',
    hosts: ['login.microsoftonline.com', 'graph.microsoft.com', '*.office.com', '*.microsoft.com', '*.live.com', '*.sharepoint.com', '*.azure.com'],
  },
  { id: 'google', label: 'Google services', hint: 'Google sign-in, Drive, Docs, Gmail and the Google APIs.', hosts: ['*.google.com', '*.googleapis.com', '*.gstatic.com', 'accounts.google.com'] },
  { id: 'npm', label: 'npm', hint: 'Install JavaScript packages.', hosts: ['registry.npmjs.org'] },
  { id: 'pypi', label: 'PyPI', hint: 'Install Python packages.', hosts: ['pypi.org', 'files.pythonhosted.org'] },
  {
    id: 'github',
    label: 'GitHub',
    hint: 'Clone and fetch from GitHub, its API and release downloads.',
    hosts: ['github.com', 'api.github.com', '*.githubusercontent.com', 'codeload.github.com', 'objects.githubusercontent.com'],
  },
];

export const POD_NETWORK_GROUP_IDS: readonly string[] = POD_NETWORK_GROUPS.map((g) => g.id);

/** The hosts of the agents themselves (their own service): a Claude pod must reach Claude, a Codex pod Codex, whatever the admin ticked. Added by the platform, not shown as a choice. */
export const POD_NETWORK_AGENT_HOSTS: Readonly<Record<'claude' | 'codex', readonly string[]>> = {
  claude: ['api.anthropic.com', 'claude.ai', 'console.anthropic.com', 'statsig.anthropic.com'],
  codex: ['api.openai.com', 'auth.openai.com', 'chatgpt.com'],
};

/** What the admin saved for the workspace. */
export const PodNetworkSetting = z.strictObject({
  default: PodNetworkMode,
  /** Ids of the predefined groups that are switched on (the locked group is always on and not listed). */
  groups: z.array(z.string().max(40)).max(40),
  /** The admin's own host names. */
  hosts: z.array(PodNetworkHost).max(POD_NETWORK_HOSTS_MAX),
});
export type PodNetworkSetting = z.infer<typeof PodNetworkSetting>;

export const DEFAULT_POD_NETWORK: PodNetworkSetting = { default: 'open', groups: [], hosts: [] };

/** Why a saved list is not acceptable, or null. A group id must be a known, unlocked group; a repeated host is dropped by `cleanPodNetwork`, not refused. */
export function podNetworkProblem(s: Pick<PodNetworkSetting, 'groups' | 'hosts'>): string | null {
  for (const g of s.groups) {
    const known = POD_NETWORK_GROUPS.find((x) => x.id === g);
    if (known === undefined) return `"${g}" is not a known group of sites.`;
    if (known.locked) return `"${known.label}" is always on and is not part of the list.`;
  }
  return null;
}

/** The setting with repeats removed and the groups in the page's order. */
export function cleanPodNetwork(s: PodNetworkSetting): PodNetworkSetting {
  const groups = POD_NETWORK_GROUPS.filter((g) => s.groups.includes(g.id)).map((g) => g.id);
  return { default: s.default, groups, hosts: [...new Set(s.hosts)] };
}

/**
 * Every host a closed pod may reach for this setting: the ticked groups and the admin's own hosts, without repeats. The platform's own hosts and the agents' own hosts are
 * added by the controller (it knows the address and the kinds of runner there are).
 */
export function podNetworkAllowList(s: Pick<PodNetworkSetting, 'groups' | 'hosts'>): string[] {
  const out = new Set<string>();
  for (const g of POD_NETWORK_GROUPS) if (s.groups.includes(g.id)) for (const h of g.hosts) out.add(h);
  for (const h of s.hosts) out.add(h);
  return [...out];
}

/** Does `list` allow `host`? An exact entry matches that name; `*.x.y` matches any name under `x.y` at any depth, not `x.y` itself. Case and a trailing dot are ignored. */
export function podNetworkAllows(list: readonly string[], host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  for (const entry of list) {
    if (entry.startsWith('*.')) {
      if (h.endsWith(entry.slice(1)) && h.length > entry.length - 1) return true;
    } else if (entry === h) return true;
  }
  return false;
}

/** The mode a runner runs in: its own choice, or the workspace's. */
export const effectivePodNetwork = (choice: RunnerNetworkChoice, workspaceDefault: PodNetworkMode): PodNetworkMode => (choice === 'inherit' ? workspaceDefault : choice);

/** Only the Claude Code and Codex pod runners have a network choice (the other kinds run elsewhere or have their own rule). */
export const hasPodNetworkChoice = (r: { kind: string }): boolean => r.kind === 'claude_cli' || r.kind === 'codex_cli';

export const PodNetworkGroupView = z.object({
  id: z.string(),
  label: z.string(),
  hint: z.string(),
  hosts: z.array(z.string()),
  locked: z.boolean(),
});
export type PodNetworkGroupView = z.infer<typeof PodNetworkGroupView>;

/** One pod runner's network: its own choice, what that comes to, and (when closed) one plain line about what is reachable. */
export const PodNetworkRunner = z.object({
  id: BotRunnerId,
  name: BotRunnerName,
  label: z.string(),
  kind: BotRunnerKind,
  network: RunnerNetworkChoice,
  effective: PodNetworkMode,
  /** Closed with nothing the admin switched on: only the platform and the agent's own service are reachable. */
  note: z.string().nullable(),
});
export type PodNetworkRunner = z.infer<typeof PodNetworkRunner>;

export const GetPodNetworkResponse = z.object({
  setting: PodNetworkSetting,
  groups: z.array(PodNetworkGroupView),
  runners: z.array(PodNetworkRunner),
  /** True when this install has agent pods and a proxy to send closed pods through; false: a closed setting is stored but nothing enforces it (an operator turns the pods on). */
  enforced: z.boolean(),
});
export type GetPodNetworkResponse = z.infer<typeof GetPodNetworkResponse>;
export const getPodNetworkRoute = { method: 'GET', path: '/api/admin/pod-network' } as const;

export const PutPodNetworkRequest = PodNetworkSetting;
export type PutPodNetworkRequest = z.infer<typeof PutPodNetworkRequest>;
export const PutPodNetworkResponse = GetPodNetworkResponse;
export type PutPodNetworkResponse = z.infer<typeof PutPodNetworkResponse>;
export const putPodNetworkRoute = { method: 'PUT', path: '/api/admin/pod-network' } as const;

export const SetRunnerNetworkRequest = z.strictObject({ network: RunnerNetworkChoice });
export type SetRunnerNetworkRequest = z.infer<typeof SetRunnerNetworkRequest>;
export const SetRunnerNetworkResponse = GetPodNetworkResponse;
export type SetRunnerNetworkResponse = z.infer<typeof SetRunnerNetworkResponse>;
export const setRunnerNetworkRoute = { method: 'PUT', path: '/api/admin/bot-runners/:id/network' } as const;
