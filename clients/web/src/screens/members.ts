import type { PendingInvitation, WorkspaceMemberSummary, WorkspaceRole } from '@manythreads/shared';

const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** When a person last used the app, in plain words: "Never signed in", "Active now", "12 minutes ago", "3 hours ago", "Yesterday", "4 days ago", and after 30 days the day ("3 Sep 2026"; the title of the cell carries the full time with its zone). */
export function lastActiveText(iso: string | null, now: Date = new Date()): string {
  if (iso === null) return 'Never signed in';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Unknown';
  const ms = Math.max(0, now.getTime() - at.getTime());
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 5) return 'Active now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(ms / DAY);
  if (days < 2) return 'Yesterday';
  if (days < 30) return `${days} days ago`;
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}

/** The people whose name or email contains the typed words (case and extra spaces do not matter); an empty search keeps everyone. */
export function filterMembers<T extends Pick<WorkspaceMemberSummary, 'displayName' | 'email'>>(members: readonly T[], search: string): T[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...members];
  return members.filter((m) => {
    const hay = `${m.displayName} ${m.email}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

export type StatusFilter = 'all' | 'active' | 'deactivated' | 'invited';
export type RoleFilter = WorkspaceRole | 'all';
export const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'Any status' },
  { value: 'active', label: 'Active' },
  { value: 'deactivated', label: 'Deactivated' },
  { value: 'invited', label: 'Invited' },
];

/** A role or status typed in the address bar that is not one of the choices means "any". */
export const asRoleFilter = (v: string | null): RoleFilter => (v === 'owner' || v === 'admin' || v === 'member' || v === 'guest' ? v : 'all');
export const asStatusFilter = (v: string | null): StatusFilter => (v === 'active' || v === 'deactivated' || v === 'invited' ? v : 'all');

/** People matching the search words, the role and the status. "Invited" holds no people yet: those are the open invitations, listed apart. */
export function filterPeople<T extends Pick<WorkspaceMemberSummary, 'displayName' | 'email' | 'role' | 'status'>>(
  members: readonly T[],
  by: { search: string; role: RoleFilter; status: StatusFilter },
): T[] {
  if (by.status === 'invited') return [];
  return filterMembers(members, by.search).filter(
    (m) => (by.role === 'all' || m.role === by.role) && (by.status === 'all' || (by.status === 'active' ? m.status !== 'suspended' : m.status === 'suspended')),
  );
}

/** Open invitations matching the search words and the role; hidden when the status filter asks for active or deactivated people. */
export function filterInvitations<T extends Pick<PendingInvitation, 'email' | 'role'>>(
  invitations: readonly T[],
  by: { search: string; role: RoleFilter; status: StatusFilter },
): T[] {
  if (by.status === 'active' || by.status === 'deactivated') return [];
  const words = by.search.toLowerCase().split(/\s+/).filter(Boolean);
  return invitations.filter((i) => (by.role === 'all' || i.role === by.role) && words.every((w) => i.email.toLowerCase().includes(w)));
}
