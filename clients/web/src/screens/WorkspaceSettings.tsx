import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { isApiError } from '../api/client';
import { fetchTeams, fetchWorkspace, fetchWorkspaceMembers, updateWorkspace } from '../api/endpoints';
import { useSession, useSessionState } from '../app/session';
import { useQuery } from '../app/useQuery';
import { QueryView } from '../components/states';
import { Alert, Field } from '../components/ui';
import type { UpdateWorkspaceRequest, WorkspaceSettings } from '@manythreads/shared';
import { PageHeader } from '../components/PageHeader';
import { SavedNote, SwitchRow, useSavedNote } from './peopleParts';

export { Members } from './MembersPage';
export { Roles } from './RolesPage';

/** General: the workspace name and voice transcripts. Who may join and how people sign in is on Sign-in, so each fact has one switch. */
export function WorkspaceGeneral() {
  const session = useSession();
  const { setSession } = useSessionState();
  const q = useQuery('workspace-summary', async () => {
    const [members, teams, ws] = await Promise.all([fetchWorkspaceMembers(), fetchTeams(), fetchWorkspace()]);
    return { people: members.members.length, teams: teams.teams.length, workspace: ws.workspace };
  });
  const [saved, setSaved] = useState<WorkspaceSettings | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameNote = useSavedNote();
  const voiceNote = useSavedNote();

  async function save(change: UpdateWorkspaceRequest, flash: () => void) {
    setError(null);
    setBusy(true);
    try {
      const { workspace } = await updateWorkspace(change);
      setSaved(workspace);
      setName(workspace.name);
      // The header shows the workspace name from the session, so it follows the edit.
      setSession({ ...session, workspace: { ...session.workspace, name: workspace.name } });
      flash();
    } catch (err) {
      setError(isApiError(err) ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="General" />
      <p className="lede">The name of the workspace and voice message transcripts. Who can join and how people sign in are on the <Link to="/settings/workspace/sign-in">Sign-in</Link> page.</p>
      <QueryView q={q}>
        {(summary) => {
          const ws = saved ?? summary.workspace;
          const draft = name ?? ws.name;
          const unchanged = draft.trim() === ws.name;
          const onName = (e: FormEvent) => {
            e.preventDefault();
            void save({ name: draft }, nameNote.flash);
          };
          return (
            <>
              {error ? <Alert>{error}</Alert> : null}
              <section className="block" aria-labelledby="ws-name">
                <h2 className="bh" id="ws-name">Workspace</h2>
                <div className="block-body">
                  <form className="inline-form ppl-name-form" onSubmit={onName} noValidate>
                    <Field label="Workspace name" value={draft} onChange={(e) => setName(e.target.value)} maxLength={80} />
                    <div className="ppl-save">
                      <button type="submit" className="btn primary" disabled={busy || draft.trim() === '' || unchanged}>Save name</button>
                      {unchanged ? <span className="faint">No changes</span> : null}
                      <SavedNote saved={nameNote.saved} />
                    </div>
                  </form>
                  <p className="faint ppl-name-hint">Shown in the header and in invitations.</p>
                  <div className="kv"><span className="k">People</span><span><Link to="/settings/workspace/members">{summary.people}</Link></span></div>
                  <div className="kv"><span className="k">Teams</span><span><Link to="/teams">{summary.teams}</Link></span></div>
                </div>
              </section>
              <section className="block" aria-labelledby="ws-voice">
                <h2 className="bh" id="ws-voice">Voice messages</h2>
                <p className="ppl-note faint">Switches on this card save as soon as you change them.</p>
                <ul className="rows">
                  <SwitchRow
                    id="ws-voice-transcripts"
                    title="Write transcripts of voice messages on this server"
                    description="A speech model that runs inside this deployment writes out the first 20 seconds of each voice message; the rest of a longer message is not transcribed. The audio goes nowhere else. Messages already sent keep what they have."
                    checked={ws.voiceTranscripts}
                    disabled={busy}
                    saved={voiceNote.saved}
                    onChange={(v) => void save({ voiceTranscripts: v }, voiceNote.flash)}
                  />
                </ul>
              </section>
            </>
          );
        }}
      </QueryView>
    </>
  );
}
