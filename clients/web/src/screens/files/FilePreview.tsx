import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { fileKind, fileSize } from '../../channels/format';
import { friendlyPath } from '../../components/friendlyPath';
import { ForbiddenBody } from '../../components/states';
import { usePanel } from '../../kernel/panel';
import { usePanelSub, usePanelTitle } from '../../kernel/panel/sub';
import { ViewerMessage } from '../../viewers/common';
import { RowMenu, historyId, useRowActions } from './actions';
import { READ_ONLY_COPY, MEMORY_COPY, isPage, parentOf, type FileRow } from './model';
import { OpenMeeting } from '../meetings/OpenMeeting';
import { WhyReadOnly, lockReason } from './ReadOnlyWhy';
import { personalPanelId, spaceHref } from './spaces';
import { usePanelFiles, type TeamFiles } from './store';
import { whenLabel } from './when';
import { RowViewer } from './RowViewer';
import { useContent } from './useContent';
import { useFileRow } from './useFileRow';
import { BookmarkToggle } from '../../bookmarks/BookmarkButton';
import { useFileBookmarkTarget } from '../../bookmarks/useFileBookmark';

/** The line under the title: where a page lives and who last changed it, or what an attachment is. */
export function describe(row: FileRow): string {
  if (row.store === 'attachments') {
    const kind = fileKind(row.name, row.mime ?? '');
    return [row.size === null ? null : fileSize(row.size), kind.label].filter(Boolean).join(' · ');
  }
  const folder = parentOf(row.path);
  return [friendlyPath(folder), row.by ? `updated by ${row.by.name}` : null, row.modifiedAt ? whenLabel(row.modifiedAt) : null].filter(Boolean).join(' · ');
}

/** A file sent in a direct message or a chat with a bot: it has no place in a team's Files. */
const inDirectMessage = (row: FileRow): boolean => row.store === 'attachments' && row.path.startsWith('dms/');

function Kv({ row, files }: { row: FileRow; files: TeamFiles }) {
  const channel = row.where?.replace(/^#\s*/, '') ?? null;
  const direct = inDirectMessage(row);
  return (
    <dl className="fp-kv" data-testid="file-details">
      {direct ? null : (<><dt>Path</dt><dd data-testid="file-path" title={row.path}>{friendlyPath(row.path)}</dd></>)}
      {row.by ? (<><dt>Posted by</dt><dd data-vt-mask>{row.by.name}</dd></>) : null}
      {channel ? (<><dt>In</dt><dd>{`# ${channel}`}</dd></>) : null}
      <dt>Visible to</dt>
      <dd>{direct ? 'The people in that conversation' : row.store === 'attachments' && channel ? `Everyone who can read # ${channel}` : files.space === 'personal' ? 'Only you' : `${files.teamName} team`}</dd>
    </dl>
  );
}

/**
 * The right-panel entry `file:<id>`: a file of the team repo (by path) or an attachment (by file id) in its viewer, with what a person can do
 * with it. A page under `pages/` opens as a read view with Edit; History is the next panel on the stack.
 */
export function FilePreview({ entry }: { entry: { type: string; id: string } }) {
  const { files, id } = usePanelFiles(entry.id);
  const state = useFileRow(files, id);
  const row = state.status === 'ok' ? state.row : null;
  usePanelTitle(row?.name ?? null);
  usePanelSub(row ? describe(row) : null);

  if (!files || state.status === 'loading') return <div className="vw-loading" role="status" aria-busy="true">Loading…</div>;
  if (state.status === 'forbidden') return <div className="panel-empty"><ForbiddenBody /></div>;
  if (state.status === 'missing') return <div className="panel-empty" role="alert"><ViewerMessage title="This file no longer exists">It may have been moved, renamed or deleted.</ViewerMessage></div>;
  if (state.status === 'error' || !row) return <ViewerMessage title="This file could not be loaded" tone="alert">{state.status === 'error' ? state.message : null}</ViewerMessage>;
  return <PreviewBody key={row.fileId ?? row.path} files={files} row={row} />;
}

function PreviewBody({ files, row }: { files: TeamFiles; row: FileRow }) {
  const navigate = useNavigate();
  const panel = usePanel();
  const git = row.store === 'git' && row.kind === 'file';
  const personal = row.store === 'personal' && row.kind === 'file';
  const history = git || personal;
  const page = git && isPage(row.path);
  const [editing, setEditing] = useState(false);
  const { content, save, viewerChangedFile } = useContent(files, row);
  const folder = parentOf(row.path);
  const actions = useRowActions(files, {
    onDone: (r) => {
      if (r.action === 'delete' || r.action === 'delete-many' || r.action === 'move-many') panel.close();
      else panel.replace({ type: 'file', id: personal ? personalPanelId(r.to) : r.to });
    },
  });
  const reading = page && !editing;
  const pr = row.readOnlyReason === 'change_by_pull_request';
  const canEdit = git && !row.readOnly && Boolean(save);
  const lock = lockReason(row);
  const bookmark = useFileBookmarkTarget(row, files);

  return (
    <div className={`fp ${reading ? 'reading' : ''}`} data-testid="file-preview" data-store={row.store} data-path={row.path}>
      <div className="fp-bar" data-testid="file-actions">
        {row.kind === 'file' ? <OpenMeeting path={row.path} personal={personal} teamSlug={files.slug} /> : null}
        {history && row.readOnlyReason !== 'admin_view' ? <button type="button" className="btn s" data-testid="open-history" onClick={() => panel.push({ type: 'history', id: historyId(row) })}>{personal ? 'Versions' : 'History'}</button> : null}
        {inDirectMessage(row) ? null : <button type="button" className="btn s" data-testid="open-in-files" onClick={() => void navigate(spaceHref(files.slug, history ? { folder, open: row.path } : { folder, panel: `file:${row.fileId ?? row.path}` }))}>Open in Files</button>}
        {page && canEdit ? <button type="button" className="btn s" aria-pressed={editing} onClick={() => setEditing((e) => !e)}>{editing ? 'Done' : 'Edit'}</button> : null}
        {row.store === 'attachments' && row.where ? <Link className="btn s" to={`/t/${encodeURIComponent(files.slug)}/c/${encodeURIComponent(row.where.replace(/^#\s*/, ''))}`}>Open channel</Link> : null}
        <span className="fp-spacer" />
        {/* the PDF viewer's own toolbar has Download */}
        {row.contentUrl && row.kind === 'file' && !/\.pdf$/i.test(row.name) ? <a className="btn s" href={`${row.contentUrl}?download=1`} download={row.name} data-testid="file-download">Download</a> : null}
        <BookmarkToggle target={bookmark} className="icon-btn" label="Bookmark file" testId="file-bookmark" />
        <RowMenu row={row} files={files} start={actions.start} />
      </div>
      {lock ? <p className="fp-why"><WhyReadOnly reason={lock} look="link" /></p> : null}
      {pr ? (
        <p className="fnote" data-testid="read-only-note" role="note">
          <b>{READ_ONLY_COPY}.</b> You can read this file; a change to it is proposed first, and a team lead or workspace admin applies it.{' '}
          <button type="button" className="flinkish" data-testid="change-by-pr" onClick={() => actions.start('pull-request', row)}>Propose a change</button>
        </p>
      ) : null}
      {row.managedBy ? <p className="fnote memory" role="note"><b>{MEMORY_COPY}.</b> Edits to facts are kept by the team's memory.</p> : null}
      <RowViewer files={files} row={row} content={content} save={save} readOnly={reading || row.readOnly} onFileChanged={viewerChangedFile} />
      {row.store === 'attachments' ? <Kv row={row} files={files} /> : null}
      {actions.dialog}
    </div>
  );
}
