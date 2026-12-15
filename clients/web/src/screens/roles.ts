import type { WorkspaceMemberSummary, WorkspaceRole } from '@manythreads/shared';

/** The four workspace roles, in the order of how much each can do, with what each can do in one sentence (Roles page, Members role menu). */
export const WORKSPACE_ROLES: ReadonlyArray<{ role: WorkspaceRole; label: string; hint: string; summary: string }> = [
  { role: 'owner', label: 'Owner', hint: 'Everything an admin can do, and can make or remove other owners.', summary: 'Everything an admin can do, and can make or remove other owners. A workspace always keeps at least one active owner.' },
  { role: 'admin', label: 'Admin', hint: 'Changes workspace settings and manages people.', summary: 'Changes workspace settings, invites and manages people, and sees every team. Cannot make or remove owners.' },
  { role: 'member', label: 'Member', hint: 'Works in the teams they belong to.', summary: 'Works in the teams they belong to: channels, threads, files and bots. Has a Personal space.' },
  { role: 'guest', label: 'Guest', hint: 'Sees only the channels they were given.', summary: 'Sees only the channels they were invited to. Has no Personal space and no team.' },
];

export const roleLabel = (role: WorkspaceRole): string => WORKSPACE_ROLES.find((r) => r.role === role)?.label ?? role;

/** How many people hold each workspace role (every status), in the order of {@link WORKSPACE_ROLES}. */
export function countByRole(members: ReadonlyArray<Pick<WorkspaceMemberSummary, 'role'>>): Record<WorkspaceRole, number> {
  const out: Record<WorkspaceRole, number> = { owner: 0, admin: 0, member: 0, guest: 0 };
  for (const m of members) out[m.role] += 1;
  return out;
}

export interface TeamTags {
  slug: string;
  name: string;
  /** everyone on the team's roster */
  memberIds: readonly string[];
  /** the tags the team defines in its own settings */
  tags: readonly string[];
}

/** "role:on-call" is shown as "on-call": every tag starts with "role:", so the prefix only repeats the Role column next to it. The full name stays in titles and for screen readers. */
export const tagLabel = (tag: string): string => (tag.startsWith('role:') ? tag.slice('role:'.length) : tag);

export interface TagRow {
  tag: string;
  /** the teams that define the tag in their settings */
  definedBy: Array<{ slug: string; name: string }>;
  /** the teams that have someone on their roster who holds it (the teams to look at when no team defines the tag) */
  heldIn: Array<{ slug: string; name: string }>;
  people: string[];
}

/**
 * The team tags of the workspace, from BOTH places a tag is recorded: the people who hold it (what the Members page shows) and the teams that define it.
 * A tag held by a person but defined by no team (a hand-made or very old record) still appears, so this page can never say "no tags" while Members
 * shows some; its `heldIn` names the teams its holders belong to. Sorted by tag name.
 */
export function buildTagRows(
  members: ReadonlyArray<{ personId: string; displayName: string; tags: readonly string[] }>,
  teams: readonly TeamTags[],
): TagRow[] {
  const names = new Set<string>();
  const holders = new Map<string, Array<{ personId: string; displayName: string }>>();
  for (const m of members) {
    for (const tag of m.tags) {
      names.add(tag);
      holders.set(tag, [...(holders.get(tag) ?? []), m]);
    }
  }
  for (const t of teams) for (const tag of t.tags) names.add(tag);
  const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name);
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((tag) => {
      const who = holders.get(tag) ?? [];
      const definedBy = teams.filter((t) => t.tags.includes(tag)).map(({ slug, name }) => ({ slug, name })).sort(byName);
      const heldIn = teams.filter((t) => who.some((w) => t.memberIds.includes(w.personId))).map(({ slug, name }) => ({ slug, name })).sort(byName);
      return { tag, definedBy, heldIn, people: who.map((w) => w.displayName).sort((a, b) => a.localeCompare(b)) };
    });
}

/** The team names to show beside one person's tag: the teams of theirs that define it, else every team they are on. Empty when it is not known. */
export function teamsOfPersonTag(personId: string, tag: string, teams: readonly TeamTags[]): string[] {
  const theirs = teams.filter((t) => t.memberIds.includes(personId));
  const defining = theirs.filter((t) => t.tags.includes(tag));
  return (defining.length > 0 ? defining : theirs).map((t) => t.name).sort((a, b) => a.localeCompare(b));
}
