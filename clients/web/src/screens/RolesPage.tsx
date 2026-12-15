import { Link } from 'react-router';
import { fetchWorkspaceMembers } from '../api/endpoints';
import { useQuery } from '../app/useQuery';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { QueryView } from '../components/states';
import { SettingsRolesIcon } from '../shell/icons';
import { TagChip } from './peopleParts';
import { WORKSPACE_ROLES, buildTagRows, countByRole } from './roles';
import { fetchTeamTagData } from './tagData';

/**
 * Roles: the four workspace roles with what each can do and how many people hold it (each count opens Members for that role), then the team tags
 * (labels a team gives its people, such as on-call). The tags are read from the people who hold them AND from the teams that define them, so this page
 * and Members always agree.
 */
const teamLinks = (teams: ReadonlyArray<{ slug: string; name: string }>) =>
  teams.map((t, i) => <span key={t.slug}>{i > 0 ? ', ' : ''}<Link to={`/settings/team/${t.slug}/roster`}>{t.name}</Link></span>);

export function Roles() {
  const q = useQuery('roles', async () => {
    const [members, teams] = await Promise.all([fetchWorkspaceMembers(), fetchTeamTagData()]);
    return { counts: countByRole(members.members), tags: buildTagRows(members.members, teams), firstTeam: teams[0]?.slug ?? null };
  });
  return (
    <>
      <PageHeader title="Roles" />
      <p className="lede">A workspace role says what a person can do anywhere in the workspace. Team tags are labels a team gives to some of its people.</p>
      <QueryView q={q}>
        {({ counts, tags, firstTeam }) => (
          <>
            <section className="block role-block" aria-labelledby="roles-ws" data-landmark="workspace-roles">
              <h2 className="bh" id="roles-ws">Workspace roles</h2>
              <div className="table-wrap">
                <table className="table role-table">
                  <thead><tr><th scope="col">Role</th><th scope="col">What it can do</th><th scope="col" className="num">People</th></tr></thead>
                  <tbody>
                    {WORKSPACE_ROLES.map((r) => (
                      <tr key={r.role} data-testid="role-row">
                        <td data-label="Role"><span className={`mem-role ${r.role}`}>{r.label}</span></td>
                        <td data-label="What it can do">{r.summary}</td>
                        <td data-label="People" className="num">
                          <Link to={`/settings/workspace/members?role=${r.role}`} aria-label={`${counts[r.role]} ${counts[r.role] === 1 ? 'person is' : 'people are'} ${r.role === 'admin' || r.role === 'owner' ? 'an' : 'a'} ${r.label}. Show them in Members`}>{counts[r.role]}</Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="block role-block" aria-labelledby="roles-tags" data-landmark="roles-table">
              <h2 className="bh" id="roles-tags">Team tags</h2>
              <p className="ppl-note faint">A tag such as <TagChip tag="role:on-call" /> lets a bot or a hand-over reach everyone who holds it. A tag does not give any permission. Tags are added and removed on a team&apos;s roster, under <Link to="/teams">Teams</Link>.</p>
              {tags.length === 0 ? (
                <EmptyState title="No team tags yet" icon={SettingsRolesIcon}>
                  <p>Add a tag such as <b>role:on-call</b> in a team&apos;s settings, under Roster.{firstTeam ? <> <Link to={`/settings/team/${firstTeam}/roster`}>Open a team&apos;s roster</Link>.</> : <> <Link to="/teams">Open Teams</Link>.</>}</p>
                </EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="table role-table">
                    <thead><tr><th scope="col">Tag</th><th scope="col">Team</th><th scope="col">People</th></tr></thead>
                    <tbody>
                      {tags.map((r) => (
                        <tr key={r.tag}>
                          <td data-label="Tag"><TagChip tag={r.tag} /></td>
                          <td data-label="Team" className="d-cell">
                            {r.definedBy.length > 0 ? (
                              teamLinks(r.definedBy)
                            ) : (
                              <>
                                {r.heldIn.length > 0 ? <>{teamLinks(r.heldIn)}<br /></> : null}
                                <span className="faint">Held by people, not defined by a team yet.{r.heldIn.length === 0 ? <> <Link to="/teams">Open Teams</Link>.</> : ' Add it on the roster to manage it there.'}</span>
                              </>
                            )}
                          </td>
                          <td data-label="People">{r.people.join(', ') || <span className="faint">nobody</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </QueryView>
    </>
  );
}
