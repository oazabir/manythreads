import { describe, expect, it } from 'vitest';
import { WORKSPACE_ROLES, buildTagRows, countByRole, tagLabel, teamsOfPersonTag } from './roles';

describe('countByRole', () => {
  it('counts each workspace role, including those nobody holds', () => {
    expect(countByRole([{ role: 'owner' }, { role: 'member' }, { role: 'member' }, { role: 'guest' }])).toEqual({ owner: 1, admin: 0, member: 2, guest: 1 });
  });
  it('lists the four roles from the most to the least access', () => {
    expect(WORKSPACE_ROLES.map((r) => r.role)).toEqual(['owner', 'admin', 'member', 'guest']);
  });
});

describe('tagLabel', () => {
  it('drops the role: prefix for display and leaves other names alone', () => {
    expect(tagLabel('role:on-call')).toBe('on-call');
    expect(tagLabel('lead')).toBe('lead');
  });
});

describe('buildTagRows', () => {
  const members = [
    { personId: 'n', displayName: 'Nadia', tags: ['role:release-owner'] },
    { personId: 'r', displayName: 'Rafi', tags: ['role:on-call'] },
    { personId: 'p', displayName: 'Priya', tags: ['role:on-call', 'role:support-agent'] },
    { personId: 'o', displayName: 'Omar', tags: [] },
  ];
  const eng = { slug: 'engineering', name: 'Engineering', memberIds: ['n', 'r', 'p'], tags: [] };
  const sup = { slug: 'support', name: 'Customer support', memberIds: ['p'], tags: [] };

  it('lists every tag Members shows, even when no team defines it (the "No role tags yet" bug), with the teams of the people who hold it', () => {
    const rows = buildTagRows(members, [eng, sup]);
    expect(rows.map((r) => r.tag)).toEqual(['role:on-call', 'role:release-owner', 'role:support-agent']);
    expect(rows.find((r) => r.tag === 'role:on-call')).toMatchObject({ definedBy: [], people: ['Priya', 'Rafi'] });
    expect(rows.find((r) => r.tag === 'role:on-call')?.heldIn.map((t) => t.slug)).toEqual(['support', 'engineering']);
    expect(rows.find((r) => r.tag === 'role:support-agent')?.heldIn.map((t) => t.slug)).toEqual(['support', 'engineering']);
    expect(rows.find((r) => r.tag === 'role:release-owner')?.heldIn.map((t) => t.slug)).toEqual(['engineering']);
  });

  it('adds the teams that define a tag, and tags nobody holds yet', () => {
    const rows = buildTagRows(members, [
      { ...eng, tags: ['role:on-call', 'role:reviewer'] },
      { ...sup, tags: ['role:on-call'] },
    ]);
    const onCall = rows.find((r) => r.tag === 'role:on-call');
    expect(onCall?.definedBy.map((t) => t.slug)).toEqual(['support', 'engineering']);
    expect(rows.find((r) => r.tag === 'role:reviewer')).toMatchObject({ people: [], heldIn: [], definedBy: [{ slug: 'engineering' }] });
  });

  it('is empty only when there are really no tags anywhere', () => {
    expect(buildTagRows([{ personId: 'o', displayName: 'Omar', tags: [] }], [{ slug: 'a', name: 'A', memberIds: [], tags: [] }])).toEqual([]);
  });
});

describe('teamsOfPersonTag', () => {
  const teams = [
    { slug: 'e', name: 'Engineering', memberIds: ['p'], tags: ['role:on-call'] },
    { slug: 's', name: 'Support', memberIds: ['p'], tags: [] },
    { slug: 'm', name: 'Marketing', memberIds: ['x'], tags: ['role:on-call'] },
  ];
  it('prefers the person\'s teams that define the tag, else all their teams, else nothing', () => {
    expect(teamsOfPersonTag('p', 'role:on-call', teams)).toEqual(['Engineering']);
    expect(teamsOfPersonTag('p', 'role:other', teams)).toEqual(['Engineering', 'Support']);
    expect(teamsOfPersonTag('nobody', 'role:on-call', teams)).toEqual([]);
  });
});
