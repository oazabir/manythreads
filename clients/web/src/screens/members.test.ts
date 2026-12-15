import { describe, expect, it } from 'vitest';
import { asRoleFilter, asStatusFilter, filterInvitations, filterPeople, lastActiveText } from './members';

const person = (displayName: string, email: string, role: 'owner' | 'admin' | 'member' | 'guest', status: 'active' | 'suspended' = 'active') => ({ displayName, email, role, status });
const people = [
  person('Omar', 'omar@kahf.example', 'owner'),
  person('Nadia', 'nadia@kahf.example', 'member'),
  person('Rafi', 'rafi@kahf.example', 'member', 'suspended'),
  person('Lena', 'lena@kahf.example', 'guest'),
];
const none = { search: '', role: 'all', status: 'all' } as const;

describe('filterPeople', () => {
  it('keeps everyone with no filter', () => {
    expect(filterPeople(people, none)).toHaveLength(4);
  });
  it('filters by role, by status, and by both with the search words', () => {
    expect(filterPeople(people, { ...none, role: 'member' }).map((p) => p.displayName)).toEqual(['Nadia', 'Rafi']);
    expect(filterPeople(people, { ...none, status: 'deactivated' }).map((p) => p.displayName)).toEqual(['Rafi']);
    expect(filterPeople(people, { ...none, status: 'active', role: 'member' }).map((p) => p.displayName)).toEqual(['Nadia']);
    expect(filterPeople(people, { search: 'LENA', role: 'guest', status: 'active' })).toHaveLength(1);
  });
  it('shows no people for the Invited status: those are the open invitations', () => {
    expect(filterPeople(people, { ...none, status: 'invited' })).toEqual([]);
  });
});

describe('filterInvitations', () => {
  const invites = [{ email: 'a@x.example', role: 'member' as const }, { email: 'g@y.example', role: 'guest' as const }];
  it('follows the role and the search, and hides for active or deactivated', () => {
    expect(filterInvitations(invites, none)).toHaveLength(2);
    expect(filterInvitations(invites, { ...none, role: 'guest' })).toEqual([invites[1]]);
    expect(filterInvitations(invites, { ...none, search: 'x.example' })).toEqual([invites[0]]);
    expect(filterInvitations(invites, { ...none, status: 'active' })).toEqual([]);
    expect(filterInvitations(invites, { ...none, status: 'invited' })).toHaveLength(2);
  });
});

describe('filters read from the address', () => {
  it('treats anything unknown as "any"', () => {
    expect(asRoleFilter('admin')).toBe('admin');
    expect(asRoleFilter('boss')).toBe('all');
    expect(asRoleFilter(null)).toBe('all');
    expect(asStatusFilter('invited')).toBe('invited');
    expect(asStatusFilter('gone')).toBe('all');
  });
});

describe('lastActiveText', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  it('is relative up to a month, then a day', () => {
    expect(lastActiveText(null, now)).toBe('Never signed in');
    expect(lastActiveText('2026-12-15T11:58:00Z', now)).toBe('Active now');
    expect(lastActiveText('2026-12-14T08:00:00Z', now)).toBe('Yesterday');
    expect(lastActiveText('2026-12-08T10:22:00Z', now)).toBe('7 days ago');
    expect(lastActiveText('2026-11-13T20:19:00Z', now)).toBe('13 Nov 2026');
  });
});
