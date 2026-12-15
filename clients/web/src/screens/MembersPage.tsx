import { useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { isApiError } from '../api/client';
import { fetchPendingInvitations, fetchWorkspaceMembers, requestPasswordReset, resendInvitation, revokeInvitation, updateWorkspaceMember } from '../api/endpoints';
import { useSession } from '../app/session';
import { useQuery } from '../app/useQuery';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Dialog } from '../components/Dialog';
import { PageHeader } from '../components/PageHeader';
import { StatusBadge } from '../components/StatusBadge';
import { QueryView } from '../components/states';
import { Alert, Avatar, Notice } from '../components/ui';
import { ago, formatStamp } from '../components/when';
import { sayToast } from '../kernel/toast';
import { AddIcon, SearchIcon } from '../shell/icons';
import type { ListWorkspaceMembersResponse, PendingInvitation, WorkspaceRole } from '@manythreads/shared';
import { InviteDialog } from './InviteDialog';
import { MoreMenu, type MoreItem } from './bots/MoreMenu';
import { DeactivateDialog, OpenSpaceDialog, reactivate } from './PersonalSpaceAdmin';
import { OffboardDialog } from './admin/connections/OffboardDialog';
import { STATUS_FILTERS, asRoleFilter, asStatusFilter, filterInvitations, filterPeople, lastActiveText, type RoleFilter, type StatusFilter } from './members';
import { TagChip } from './peopleParts';
import { WORKSPACE_ROLES, roleLabel, teamsOfPersonTag } from './roles';
import { fetchTeamTagData } from './tagData';

type Member = ListWorkspaceMembersResponse['members'][number];
const RANK: Record<WorkspaceRole, number> = { guest: 0, member: 1, admin: 2, owner: 3 };
const article = (role: string): string => (role === 'admin' || role === 'owner' ? 'an' : 'a');

/** Members: everyone in the workspace with their role, and the invitations nobody has accepted yet. A role or status in the address (`?role=admin`) filters the list. */
export function Members() {
  const session = useSession();
  const q = useQuery('members', fetchWorkspaceMembers);
  const invites = useQuery('pending-invitations', fetchPendingInvitations);
  // which team each tag belongs to; the list is shown without it when this read fails
  const tagTeams = useQuery('members-tag-teams', fetchTeamTagData);
  const teamData = tagTeams.status === 'ok' ? tagTeams.data : [];
  const [params, setParams] = useSearchParams();
  const role = asRoleFilter(params.get('role'));
  const status = asStatusFilter(params.get('status'));
  const [search, setSearch] = useState('');
  const [inviting, setInviting] = useState(false);
  const [changing, setChanging] = useState<Member | null>(null);
  const [lowering, setLowering] = useState<{ member: Member; to: WorkspaceRole } | null>(null);
  const [opening, setOpening] = useState<Member | null>(null);
  const [deactivating, setDeactivating] = useState<Member | null>(null);
  const [removingConnections, setRemovingConnections] = useState<Member | null>(null);
  const [revoking, setRevoking] = useState<PendingInvitation | null>(null);
  const [resent, setResent] = useState<{ email: string; link: string } | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const searchId = useId();
  const roleId = useId();
  const statusId = useId();

  const setFilter = (key: 'role' | 'status', value: string): void => {
    const next = new URLSearchParams(params);
    if (value === 'all') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  const sendReset = (m: Member): void => {
    requestPasswordReset(m.email).then(
      () => sayToast(`A password reset link is on its way to ${m.email}.`, { testId: 'member-note' }),
      (e: unknown) => sayToast(isApiError(e) ? e.message : 'Could not send the reset link. Try again.', { testId: 'member-note' }),
    );
  };
  // you do not change your own role or deactivate yourself (it could lock you out), and only an owner touches an owner
  const canTouch = (m: Member): boolean => m.personId !== session.person.id && (m.role !== 'owner' || session.role === 'owner');
  const menuFor = (m: Member): ReadonlyArray<MoreItem> => {
    const items: MoreItem[] = [];
    if (canTouch(m)) items.push({ label: 'Change role', testId: 'member-change-role', onSelect: () => setChanging(m) });
    items.push({ label: 'Send a password reset', testId: 'member-reset', onSelect: () => sendReset(m) });
    // a guest has no Personal space; nobody opens their own here (they have it open already)
    if (m.personId !== session.person.id && m.role !== 'guest') {
      items.push({ label: 'Open Personal space', testId: 'member-open-space', onSelect: () => setOpening(m) });
    }
    if (canTouch(m)) {
      items.push(
        m.status === 'suspended'
          ? { label: 'Reactivate', testId: 'member-reactivate', onSelect: () => void reactivate(m.personId, m.displayName, q.reload) }
          : { label: 'Deactivate', testId: 'member-deactivate', onSelect: () => setDeactivating(m) },
      );
    }
    // admins only (the server says 403 to anyone else)
    if ((session.role === 'owner' || session.role === 'admin') && canTouch(m)) {
      items.push({ label: 'Remove their connections', testId: 'member-remove-connections', onSelect: () => setRemovingConnections(m) });
    }
    return items;
  };

  async function applyRole(m: Member, to: WorkspaceRole): Promise<void> {
    await updateWorkspaceMember(m.personId, { role: to });
    sayToast(`${m.displayName} is now ${article(to)} ${to}.`, { testId: 'member-note' });
    q.reload();
  }
  const pickRole = (m: Member, to: WorkspaceRole): void => {
    if (to === m.role) return;
    // a lower role takes things away, so it is asked first; a higher one is done at once
    if (RANK[to] < RANK[m.role]) setLowering({ member: m, to });
    else void applyRole(m, to).catch((e: unknown) => sayToast(isApiError(e) ? e.message : 'Could not change the role. Try again.', { testId: 'member-note' }));
  };

  const resend = (inv: PendingInvitation): void => {
    setResendError(null);
    resendInvitation(inv.id).then(
      (res) => {
        setResent({ email: res.invitation.email, link: `${window.location.origin}/invite/${res.token}` });
        invites.reload();
      },
      (e: unknown) => setResendError(isApiError(e) ? e.message : 'Could not send the invitation again. Try again.'),
    );
  };

  const pending = invites.status === 'ok' ? invites.data.invitations : [];
  const people = q.status === 'ok' ? q.data.members.length : 0;
  const invited = pending.length;

  return (
    <>
      <PageHeader
        title="Members"
        description={q.status === 'ok' ? `${people} ${people === 1 ? 'person' : 'people'} in this workspace${invited > 0 ? `, ${invited} invited` : ''}.` : undefined}
        actions={<button type="button" className="btn primary" data-testid="invite-people" onClick={() => setInviting(true)}><AddIcon size={14} /> Invite people</button>}
      />
      <QueryView q={q}>
        {({ members }) => {
          const by = { search, role, status };
          const shown = filterPeople(members, by);
          const shownInvites = filterInvitations(pending, by);
          return (
            <>
              <div className="mem-tools">
                <div className="mem-search">
                  <label htmlFor={searchId} className="sr-only">Search people</label>
                  <span className="mem-search-ico" aria-hidden="true"><SearchIcon size={14} /></span>
                  <input id={searchId} className="mem-input" type="search" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" data-testid="members-search" />
                </div>
                <div className="mem-filter">
                  <label htmlFor={roleId}>Role</label>
                  <select id={roleId} value={role} onChange={(e) => setFilter('role', e.target.value)} data-testid="members-filter-role">
                    <option value="all">Any role</option>
                    {WORKSPACE_ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
                  </select>
                </div>
                <div className="mem-filter">
                  <label htmlFor={statusId}>Status</label>
                  <select id={statusId} value={status} onChange={(e) => setFilter('status', e.target.value)} data-testid="members-filter-status">
                    {STATUS_FILTERS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>
              </div>
              {status !== 'invited' ? (
                <div className="block mem-wrap" data-landmark="members-table">
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th>
                        <th scope="col" title="Labels a team gives its people, such as on-call. They are not permissions.">Team tags</th>
                        <th scope="col">Last active</th>
                        <th scope="col"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((m) => (
                        <tr key={m.personId} className="mem-row" data-testid="member-row">
                          <td data-label="Name" className="mem-c mem-who">
                            <span className="mem-name">
                              <Avatar name={m.displayName} personId={m.personId} />
                              <span>{m.displayName}{m.personId === session.person.id ? <span className="mem-you"> (you)</span> : null}</span>
                              {m.status === 'suspended' ? <span className="kind ru" data-testid="member-deactivated">Deactivated</span> : null}
                            </span>
                          </td>
                          <td data-label="Email" className="mem-c d-cell mem-email">{m.email}</td>
                          <td data-label="Role" className="mem-c mem-role-cell">
                            {canTouch(m) ? (
                              <select className={`mem-role-select ${m.role}`} aria-label={`Role for ${m.displayName}`} value={m.role} onChange={(e) => pickRole(m, e.target.value as WorkspaceRole)} data-testid="member-role-select">
                                {WORKSPACE_ROLES.filter((r) => r.role !== 'owner' || session.role === 'owner').map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
                              </select>
                            ) : (
                              <span className={`mem-role ${m.role}`} data-testid="member-role">{roleLabel(m.role)}</span>
                            )}
                          </td>
                          <td data-label="Team tags" className="mem-c mem-tags">
                            {m.tags.length ? m.tags.map((t) => <TagChip key={t} tag={t} teams={teamsOfPersonTag(m.personId, t, teamData)} />) : <span className="faint mem-notags" aria-label="No tags" role="img">&ndash;</span>}
                          </td>
                          <td data-label="Last active" className={`mem-c d-cell mem-last${lastActiveText(m.lastActiveAt) === 'Active now' || m.lastActiveAt === null ? ' plain' : ''}`} title={m.lastActiveAt ? formatStamp(m.lastActiveAt) : undefined}><span data-vt-mask>{lastActiveText(m.lastActiveAt)}</span></td>
                          <td className="mem-c mem-act"><MoreMenu compact label={`Options for ${m.displayName}`} testId="member-menu" items={menuFor(m)} /></td>
                        </tr>
                      ))}
                      {shown.length === 0 ? <tr className="mem-none"><td colSpan={6} className="faint" data-testid="members-none">{noneText(search, role, status)}</td></tr> : null}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {resendError ? <Alert>{resendError}</Alert> : null}
              {invites.status === 'ok' && (shownInvites.length > 0 || status === 'invited') ? (
                <section className="mem-invites" aria-labelledby="mem-invites-h" data-landmark="pending-invitations">
                  <h2 className="mem-invites-h" id="mem-invites-h">Invited, not yet joined <span className="faint">({shownInvites.length})</span></h2>
                  <div className="block mem-wrap">
                    <table className="table">
                      <thead>
                        <tr><th scope="col">Email</th><th scope="col">Invited as</th><th scope="col">Sent</th><th scope="col">Link works until</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
                      </thead>
                      <tbody>
                        {shownInvites.map((i) => (
                          <tr key={i.id} className="mem-inv-row" data-testid="invite-row">
                            <td data-label="Email" className="mem-c mem-email"><StatusBadge tone="info">Invited</StatusBadge> <span className="wrap-any">{i.email}</span></td>
                            <td data-label="Invited as" className="mem-c"><span className={`mem-role ${i.role}`}>{roleLabel(i.role)}</span>{i.teamName ? <span className="faint"> on {i.teamName}</span> : null}</td>
                            <td data-label="Sent" className="mem-c d-cell" title={formatStamp(i.createdAt)}>{ago(i.createdAt)}{i.invitedByName ? ` by ${i.invitedByName}` : ''}</td>
                            <td data-label="Link works until" className="mem-c d-cell">{formatStamp(i.expiresAt)}</td>
                            <td className="mem-c mem-inv-act">
                              <button type="button" className="btn s" aria-label={`Send the invitation to ${i.email} again`} data-testid="invite-resend" onClick={() => resend(i)}>Resend</button>
                              <button type="button" className="btn s danger-quiet" aria-label={`Revoke the invitation to ${i.email}`} data-testid="invite-revoke" onClick={() => setRevoking(i)}>Revoke</button>
                            </td>
                          </tr>
                        ))}
                        {shownInvites.length === 0 ? <tr className="mem-none"><td colSpan={5} className="faint">No open invitations{role === 'all' && search.trim() === '' ? '' : ' match'}.</td></tr> : null}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}
              <p className="faint mem-more">Bots are not listed here. They belong to a team: see <Link to="/teams">Teams</Link>. Roles and what they allow are on the <Link to="/settings/workspace/roles">Roles</Link> page.</p>
            </>
          );
        }}
      </QueryView>
      {inviting ? <InviteDialog onClose={() => setInviting(false)} onSent={invites.reload} /> : null}
      {changing ? <ChangeRoleDialog member={changing} onClose={() => setChanging(null)} onChanged={q.reload} /> : null}
      {lowering ? (
        <ConfirmDialog
          title={`Make ${lowering.member.displayName} ${article(lowering.to)} ${roleLabel(lowering.to)}?`}
          confirmLabel={`Make ${roleLabel(lowering.to)}`}
          danger={false}
          testId="lower-role-dialog"
          onCancel={() => setLowering(null)}
          onConfirm={async () => {
            await applyRole(lowering.member, lowering.to);
            setLowering(null);
          }}
        >
          <p>{lowering.member.displayName} is {article(lowering.member.role)} {roleLabel(lowering.member.role)} now. As {article(lowering.to)} {roleLabel(lowering.to)} they will have less access: {WORKSPACE_ROLES.find((r) => r.role === lowering.to)?.hint.toLowerCase()}</p>
        </ConfirmDialog>
      ) : null}
      {revoking ? (
        <ConfirmDialog
          title={`Revoke the invitation for ${revoking.email}?`}
          confirmLabel="Revoke invitation"
          testId="revoke-invite-dialog"
          onCancel={() => setRevoking(null)}
          onConfirm={async () => {
            await revokeInvitation(revoking.id);
            sayToast(`The invitation for ${revoking.email} was revoked.`, { testId: 'member-note' });
            setRevoking(null);
            invites.reload();
          }}
        >
          <p>Their link stops working at once. You can invite them again later.</p>
        </ConfirmDialog>
      ) : null}
      {resent ? (
        <Dialog title="Invitation sent again" onClose={() => setResent(null)} testId="resend-dialog" footer={<button type="button" className="btn primary" onClick={() => setResent(null)}>Done</button>}>
          <Notice>New invitation for {resent.email}: <a href={resent.link} className="mono wrap-any" data-testid="resend-link">{resent.link}</a></Notice>
          <p className="fld-hint">The old link no longer works. The new one works once, and is also mailed when mail is set up.</p>
        </Dialog>
      ) : null}
      {opening ? <OpenSpaceDialog personId={opening.personId} name={opening.displayName} onClose={() => setOpening(null)} /> : null}
      {removingConnections ? <OffboardDialog personId={removingConnections.personId} name={removingConnections.displayName} onClose={() => setRemovingConnections(null)} /> : null}
      {deactivating ? <DeactivateDialog personId={deactivating.personId} name={deactivating.displayName} guest={deactivating.role === 'guest'} onClose={() => setDeactivating(null)} onDone={q.reload} /> : null}
    </>
  );
}

/** What the empty table says: the typed words when there are any, else the filters, so it is never a bare "No one matches ''". */
function noneText(search: string, role: RoleFilter, status: StatusFilter): string {
  const words = search.trim();
  if (words) return `No one matches "${words}".`;
  if (role !== 'all' || status !== 'all') return 'No one has this role and status.';
  return 'No people yet.';
}

function ChangeRoleDialog({ member, onClose, onChanged }: { member: Member; onClose: () => void; onChanged: () => void }) {
  const session = useSession();
  const roleId = useId();
  const [role, setRole] = useState<WorkspaceRole>(member.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choices = WORKSPACE_ROLES.filter((c) => c.role !== 'owner' || session.role === 'owner');

  async function save(): Promise<void> {
    setError(null);
    setBusy(true);
    try {
      await updateWorkspaceMember(member.personId, { role });
      sayToast(`${member.displayName} is now ${article(role)} ${role}.`, { testId: 'member-note' });
      onChanged();
      onClose();
    } catch (e) {
      setError(isApiError(e) ? e.message : 'Could not change the role. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Change role for ${member.displayName}`}
      onClose={onClose}
      testId="change-role-dialog"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn primary" disabled={busy || role === member.role} data-testid="change-role-save" onClick={() => void save()}>Save role</button>
        </>
      }
    >
      <div className="fld">
        <label htmlFor={roleId}>Role</label>
        <select id={roleId} value={role} onChange={(e) => setRole(e.target.value as WorkspaceRole)} data-testid="change-role-select">
          {choices.map((c) => <option key={c.role} value={c.role}>{c.label}</option>)}
        </select>
        <div className="fld-hint">{WORKSPACE_ROLES.find((c) => c.role === role)?.hint}</div>
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </Dialog>
  );
}
