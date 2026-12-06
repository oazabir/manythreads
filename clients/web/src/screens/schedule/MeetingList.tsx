import { useMemo, useState } from 'react';
import { useQuery } from '../../app/useQuery';
import { fetchLiveMeetings, fetchTeamMeetings } from '../../meetings/api';
import { useShell } from '../../shell/context';
import { lengthWords } from '../meetings/words';
import { filterMeetings, groupMeetings, orderMeetings, rowOf, type MeetingRow } from './meetingList';

/*
 * The meeting threads at the left of the Schedule calendar: every call of the teams the person is on (the ones going now first, then the ended ones, newest first, by
 * day). Pressing one opens its thread details beside it: the chat of the call, its transcript and its action items. The server decides which calls a person may read.
 */

export function MeetingList({ selected, onPick, hiddenTeams, now }: { selected: string | null; onPick: (id: string) => void; hiddenTeams: ReadonlySet<string>; now: number }) {
  const { teams } = useShell();
  const [text, setText] = useState('');
  const slugs = teams.map((t) => t.slug).join(',');
  const q = useQuery(`schedule-meetings:${slugs}`, async () => {
    const lists = await Promise.all([
      fetchLiveMeetings().catch(() => ({ meetings: [] })),
      ...teams.map((t) => fetchTeamMeetings(t.slug, 'ended', 50).catch(() => ({ meetings: [] }))),
    ]);
    return orderMeetings(lists.flatMap((l) => l.meetings.map(rowOf)));
  });
  const rows = useMemo(() => (q.status === 'ok' ? q.data : []), [q]);
  const shown = useMemo(() => filterMeetings(rows, text, (teamId) => teamId !== null && hiddenTeams.has(teamId)), [rows, text, hiddenTeams]);
  const groups = useMemo(() => groupMeetings(shown, now), [shown, now]);
  const teamName = (id: string | null): string => teams.find((t) => t.id === id)?.name ?? '';
  const row = (r: MeetingRow) => {
    const seconds = r.endedAt ? Math.max(0, Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000)) : null;
    return (
      <li key={r.id}>
        <button type="button" className={`sc-mt ${selected === r.id ? 'on' : ''} ${r.live ? 'live' : ''}`} aria-current={selected === r.id ? 'true' : undefined} onClick={() => onPick(r.id)} data-testid="schedule-meeting-thread" data-id={r.id}>
          <span className="sc-mt-title">{r.kind === 'video' ? '▶ ' : ''}{r.title}</span>
          <span className="sc-mt-meta">
            {new Date(r.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
            {r.live ? ` · live now${r.presentCount ? ` · ${r.presentCount} in the call` : ''}` : seconds !== null ? ` · ${lengthWords(seconds)}` : ''}
            {teamName(r.teamId) ? ` · ${teamName(r.teamId)}` : ''}
          </span>
        </button>
      </li>
    );
  };
  return (
    <aside className="sc-meetings" aria-label="Meeting threads" data-testid="schedule-meetings">
      <div className="sc-meetings-head">
        <h2 className="sc-meetings-title">Meeting threads</h2>
        <label className="sr-only" htmlFor="sc-meetings-filter">Find a meeting</label>
        <input id="sc-meetings-filter" className="dlg-input" type="search" placeholder="Find a meeting" value={text} onChange={(e) => setText(e.target.value)} data-testid="schedule-meetings-filter" />
      </div>
      <div className="sc-meetings-list">
        {q.status === 'loading' ? <p className="sc-note" role="status" aria-busy="true">Loading the meetings…</p> : null}
        {q.status === 'error' ? (
          <p className="dlg-error" role="alert">
            The meetings could not be loaded. <button type="button" className="btn s" onClick={q.reload}>Try again</button>
          </p>
        ) : null}
        {q.status === 'ok' && groups.length === 0 ? <p className="sc-note" data-testid="schedule-meetings-empty">{rows.length === 0 ? 'No meetings have been held yet.' : 'No meeting matches.'}</p> : null}
        {groups.map((g) => (
          <section key={g.heading} className="sc-mt-group">
            <h3 className="sc-mt-day">{g.heading}</h3>
            <ul className="sc-mt-rows">{g.rows.map(row)}</ul>
          </section>
        ))}
      </div>
    </aside>
  );
}
