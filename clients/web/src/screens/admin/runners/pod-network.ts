import {
  POD_NETWORK_HOSTS_MAX,
  podNetworkHostProblem,
  type GetPodNetworkResponse,
  type PodNetworkMode,
  type PodNetworkRunner,
  type PodNetworkSetting,
  type RunnerNetworkChoice,
} from '@manythreads/shared';

// Words and small conversions for the Pod network part of Workspace > Runners (P47-10). Plain functions, so a test can read them without a browser.

export const NETWORK_WORDS = {
  title: 'Pod network',
  lede: 'What the pods of Claude Code and Codex runners may reach on the internet. Open means any site. Closed means only the sites you allow here, plus this platform and the agent’s own service.',
  open: 'Open internet',
  openHint: 'A pod can reach any public site on the web, as it does today.',
  closed: 'Closed: allowed sites only',
  closedHint: 'A pod’s web traffic goes through a filter that lets through only the sites below. Anything else is refused with a plain message.',
  groups: 'Sites to allow',
  groupsHint: 'Tick a group to allow every site in it. The sites of each group are shown so you can see exactly what you are allowing.',
  own: 'Your own sites',
  ownHint: 'Add a site by its name, like api.example.com. Start with *. to allow every name under it, like *.example.com (that does not include example.com itself, add it as well if needed).',
  addLabel: 'Add a site',
  add: 'Add',
  noOwn: 'No sites of your own yet.',
  save: 'Save',
  saving: 'Saving…',
  discard: 'Discard',
  unsaved: 'Unsaved changes',
  noChanges: 'No changes',
  saved: 'Pod network saved.',
  notEnforced: 'This install has no agent pods turned on, so the choice is saved but nothing applies it yet. An operator turns the pods on in the chart.',
  locked: 'Always on',
  lockedHint: 'This platform and its model gateway stay reachable in closed mode, so a pod can always report back.',
  perRunner: 'Network',
} as const;

/** One line for a runner row: what it comes to and where that comes from. */
export function networkLine(r: Pick<PodNetworkRunner, 'network' | 'effective'>): string {
  const what = r.effective === 'closed' ? 'Closed, allowed sites only' : 'Open internet';
  return r.network === 'inherit' ? `${what} (follows the workspace)` : `${what} (set on this runner)`;
}

export const RUNNER_CHOICES: ReadonlyArray<{ value: RunnerNetworkChoice; label: string; hint: string }> = [
  { value: 'inherit', label: 'Follow the workspace', hint: 'Uses the choice made in Pod network for every pod.' },
  { value: 'open', label: 'Open internet', hint: 'This runner’s pods reach any public site, whatever the workspace says.' },
  { value: 'closed', label: 'Closed: allowed sites only', hint: 'This runner’s pods reach only the allowed sites, whatever the workspace says.' },
];

/** What the dialog says after a save, naming the runner. */
export function runnerNetworkSavedWords(label: string, choice: RunnerNetworkChoice, workspace: PodNetworkMode): string {
  if (choice === 'inherit') return `${label} now follows the workspace (${workspace === 'closed' ? 'closed, allowed sites only' : 'open internet'}).`;
  return `${label} now has ${choice === 'closed' ? 'closed internet: allowed sites only' : 'open internet'}.`;
}

/**
 * A site typed into the box as the list stores it: lower case, a pasted web address cut down to its host (no scheme, user name, port, path or trailing dot).
 * Not a validity check: `hostProblem` is.
 */
export function normalizeHost(text: string): string {
  let h = text.trim().toLowerCase();
  h = h.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  h = h.replace(/[/?#].*$/, '');
  h = h.replace(/^[^@]*@/, '');
  h = h.replace(/:\d{1,5}$/, '');
  return h.replace(/\.+$/, '');
}

/** The sites typed into the box (one per line, or separated by commas or spaces) as a list, repeats dropped. */
export function hostsFromText(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map(normalizeHost).filter((h) => h !== ''))];
}

/** Why the sites typed cannot be added, in one sentence, or null. `current` counts toward the limit. */
export function addProblem(current: readonly string[], typed: readonly string[]): string | null {
  if (typed.length === 0) return 'Type a site name first.';
  for (const h of typed) {
    const p = podNetworkHostProblem(h);
    if (p !== null) return p;
  }
  const total = new Set([...current, ...typed]).size;
  if (total > POD_NETWORK_HOSTS_MAX) return `At most ${POD_NETWORK_HOSTS_MAX} sites of your own. Remove one first.`;
  return null;
}

/** The list with the typed sites added (repeats dropped, order kept). */
export const withHosts = (current: readonly string[], typed: readonly string[]): string[] => [...new Set([...current, ...typed])];

export const withoutHost = (current: readonly string[], host: string): string[] => current.filter((h) => h !== host);

/** The ticked groups with `id` switched on or off. */
export const toggleGroup = (groups: readonly string[], id: string, on: boolean): string[] => (on ? [...new Set([...groups, id])] : groups.filter((g) => g !== id));

/** Did the draft change from what is saved? Groups and hosts are compared as sets. */
export function isChanged(saved: PodNetworkSetting, draft: PodNetworkSetting): boolean {
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n');
  return saved.default !== draft.default || !same(saved.groups, draft.groups) || !same(saved.hosts, draft.hosts);
}

/** How many sites the list allows, for the heading of the draft: the ticked groups' hosts and the own ones, without repeats. */
export function allowedCount(data: Pick<GetPodNetworkResponse, 'groups'>, draft: Pick<PodNetworkSetting, 'groups' | 'hosts'>): number {
  const out = new Set<string>(draft.hosts);
  for (const g of data.groups) if (!g.locked && draft.groups.includes(g.id)) for (const h of g.hosts) out.add(h);
  return out.size;
}

/** The line under the choice when closed is picked: how much is allowed, or a plain warning that nothing is. */
export function closedSummary(count: number): string {
  if (count === 0) return 'Nothing is allowed yet. A closed pod can reach only this platform and its own agent service, so it cannot install packages or open web pages. Tick a group or add a site.';
  return `${count} ${count === 1 ? 'site is' : 'sites are'} allowed, besides this platform and each agent’s own service.`;
}

/** True when saving this draft turns the workspace from open to closed: the one change that can cut every pod off at once, so it asks first. */
export const closesNetwork = (saved: Pick<PodNetworkSetting, 'default'>, draft: Pick<PodNetworkSetting, 'default'>): boolean => saved.default !== 'closed' && draft.default === 'closed';

/** How many runners follow the workspace's choice (their pods are the ones a change here reaches). */
export const followers = (runners: ReadonlyArray<Pick<PodNetworkRunner, 'network'>>): number => runners.filter((r) => r.network === 'inherit').length;

/** The sentence of the confirmation before the network is closed: how many runners' pods lose access, and what stays reachable. */
export function closeWarning(runnersFollowing: number, allowed: number): string {
  const who =
    runnersFollowing === 0
      ? 'No runner follows this choice right now, so no pod changes yet; a runner set to follow it later will be closed.'
      : `All ${runnersFollowing} ${runnersFollowing === 1 ? 'runner that follows' : 'runners that follow'} the workspace choice will lose access to sites that are not listed.`;
  const what = allowed === 0 ? 'No site is listed, so a pod can reach only this platform and its own agent service.' : `${allowed} ${allowed === 1 ? 'site is' : 'sites are'} listed.`;
  return `${who} ${what}`;
}
