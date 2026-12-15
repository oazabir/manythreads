import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AuditEntry, AuditOutcome } from '@manythreads/shared';
import { exportAudit, fetchAudit, fetchAuditSigningKey, fetchTeams, fetchWorkspaceMembers, type AuditExportFile } from '../../api/endpoints';
import { isApiError } from '../../api/client';
import { useQuery } from '../../app/useQuery';
import { Alert, Notice, Time } from '../../components/ui';
import { StatusBadge, type StatusTone } from '../../components/StatusBadge';
import { formatDay } from '../../components/when';
import { ForbiddenBody } from '../../components/states';
import { CATEGORY_LABELS, CSV_MAX_ROWS, NO_FILTERS, OUTCOME_LABELS, RANGE_LABELS, actionWords, actionsIn, auditCsv, csvFileName, exportFileName, filterCount, foldAudit, foldLabel, foldSpan, foldTarget, outcomeWord, rowDetails, startOfDay, targetWords, toExportRequest, toQuery, topActors, verifyCommands, type ActorChip, type AuditFilters, type AuditGroup, type AuditRange } from './format';
import { PageHeader } from '../../components/PageHeader';
import { EmptyState } from '../../components/EmptyState';
import { SkeletonRows } from '../../components/Skeleton';
import { DownIcon, ExportChatIcon, SearchIcon, SettingsAuditIcon } from '../../shell/icons';
import { AuditChip, ChipMenu } from './chips';

const PAGE = 50;
const WHO_CHIPS = 5;
const CSV_PAGE = 200;

/** Hands a text to the browser as a file to save. */
function saveText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const OUTCOME_TONE: Record<AuditOutcome, StatusTone> = { ok: 'ok', denied: 'bad', failed: 'bad', withheld: 'warn' };
const OUTCOME_HINT: Record<AuditOutcome, string> = {
  ok: 'It happened.',
  denied: 'Somebody or something was refused.',
  failed: 'It was tried and broke.',
  withheld: 'The platform held something back on purpose.',
};

const isForbidden = (e: Error | null): boolean => isApiError(e) && e.status === 403;

/**
 * Settings, Audit. Who did what, when, to what, and what was held back, for workspace owners and admins. The rows are made from the event log and
 * hold names, ids and short fixed phrases, never a message, a file's contents, a secret or a memory's text. "Export CSV" saves the rows that match the
 * filters as a spreadsheet file; "Signed export" saves a signed copy that proves nobody changed it (docs/plugins/audit.md).
 */
export function Audit() {
  const [filters, setFilters] = useState<AuditFilters>(NO_FILTERS);
  const [text, setText] = useState('');
  const [rows, setRows] = useState<AuditEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [error, setError] = useState<Error | null>(null);
  const [more, setMore] = useState(false);
  const [chipActors, setChipActors] = useState<ActorChip[]>([]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState<ReadonlySet<string>>(new Set());
  const [filtersOpen, setFiltersOpen] = useState(false);
  const run = useRef(0);

  const people = useQuery('audit-people', fetchWorkspaceMembers);
  const teams = useQuery('audit-teams', () => fetchTeams(true));

  const load = useCallback((f: AuditFilters) => {
    const mine = ++run.current;
    setState('loading');
    fetchAudit({ ...toQuery(f), limit: PAGE }).then(
      (res) => {
        if (run.current !== mine) return;
        setRows(res.entries);
        setNext(res.nextCursor);
        // the Who chips are the people who appear most; while one person is chosen the rows hold only them, so the chips stay as they were
        if (!f.actor) setChipActors(topActors(res.entries, WHO_CHIPS));
        setState('ok');
      },
      (e: unknown) => {
        if (run.current !== mine) return;
        setError(e instanceof Error ? e : new Error(String(e)));
        setState('error');
      },
    );
  }, []);

  useEffect(() => {
    load(filters);
  }, [filters, load]);

  const loadMore = (): void => {
    if (!next || more) return;
    const mine = run.current;
    setMore(true);
    fetchAudit({ ...toQuery(filters), limit: PAGE, cursor: next }).then(
      (res) => {
        if (run.current !== mine) return;
        setRows((r) => [...r, ...res.entries]);
        setNext(res.nextCursor);
        setMore(false);
      },
      (e: unknown) => {
        setMore(false);
        setError(e instanceof Error ? e : new Error(String(e)));
        setState('error');
      },
    );
  };

  const set = useCallback(<K extends keyof AuditFilters>(key: K, value: AuditFilters[K]): void => {
    setFilters((f) => {
      const n = { ...f, [key]: value };
      // an action belongs to one group: changing the group clears an action that is no longer in it
      if (key === 'category' && n.action && !actionsIn(n.category).some((a) => a.value === n.action)) n.action = '';
      // picking a day means a custom range
      if ((key === 'from' || key === 'to') && value !== '') n.range = 'custom';
      return n;
    });
  }, []);

  // the search box: the words are sent a moment after typing stops; clearing the filters empties the box too
  useEffect(() => {
    setText(filters.q);
  }, [filters.q]);
  useEffect(() => {
    if (text.trim() === filters.q) return;
    const t = setTimeout(() => set('q', text.trim()), 350);
    return () => clearTimeout(t);
  }, [text, filters.q, set]);

  const groups = useMemo(() => foldAudit(rows), [rows]);
  const toggle = (key: string): void =>
    setOpen((o) => {
      const n = new Set(o);
      if (!n.delete(key)) n.add(key);
      return n;
    });
  const toggleDetails = (id: string): void =>
    setDetails((o) => {
      const n = new Set(o);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  const count = filterCount(filters);
  const filtered = count > 0;
  const clear = (): void => setFilters(NO_FILTERS);
  const exports = useExports(filters);

  if (state === 'error' && isForbidden(error)) {
    return (
      <div className="audit-page" data-landmark="audit">
        <div className="inline-state"><ForbiddenBody /></div>
      </div>
    );
  }

  return (
    <div className="audit-page" data-landmark="audit">
      <PageHeader title="Audit" actions={exports.buttons} />
      <p className="lede" data-landmark="lede">
        Who did what, when, and to what, across the workspace, including what the platform held back on purpose. Only workspace admins can see this page.
        Rows hold names and short reasons, never message text, file contents, secrets or memory text. Times are UTC.
      </p>
      <p className="fld-hint audit-what-export" data-testid="audit-export-note">
        Export CSV saves the rows that match the filters as a spreadsheet. Signed export saves the same rows in a file with a digital signature, so an auditor can check that nobody changed it.
      </p>
      {exports.notice}

      <section className="box audit-filters" aria-label="Filters" data-landmark="audit-filters">
        <button
          type="button"
          className="btn audit-filters-toggle"
          aria-expanded={filtersOpen}
          aria-controls="audit-filter-body"
          data-testid="audit-filters-toggle"
          onClick={() => setFiltersOpen((o) => !o)}
        >
          Filters ({count})
          <DownIcon />
        </button>
        <div id="audit-filter-body" className="audit-filter-body" data-open={filtersOpen ? 'true' : 'false'}>
          <label className="audit-search">
            <span className="audit-sr">Search the log</span>
            <SearchIcon />
            <input
              type="search"
              value={text}
              maxLength={80}
              placeholder="Search names, targets and reasons"
              data-testid="audit-search"
              onChange={(e) => setText(e.target.value)}
            />
          </label>

          <div className="audit-chip-rows">
            <WhoChips
              chips={chipActors}
              people={people.status === 'ok' ? people.data.members.map((m) => ({ id: m.personId, name: m.displayName })) : []}
              value={filters.actor}
              onChange={(v) => set('actor', v)}
            />
            <div className="audit-chip-row" role="group" aria-label="Outcome" data-testid="audit-outcome">
              <span className="audit-chip-label" aria-hidden="true">Outcome</span>
              {(Object.keys(OUTCOME_LABELS) as AuditOutcome[]).map((o) => (
                <AuditChip key={o} on={filters.outcome === o} title={OUTCOME_HINT[o]} data-outcome={o} onClick={() => set('outcome', filters.outcome === o ? '' : o)}>
                  {OUTCOME_LABELS[o]}
                </AuditChip>
              ))}
            </div>
            <p className="fld-hint audit-legend">Withheld means the platform held something back on purpose (a data-protection rule, or a memory it chose not to keep).</p>
            <RangeChips filters={filters} onRange={(r) => set('range', r)} />
          </div>

          {filters.range === 'custom' ? (
            <div className="audit-custom">
              <label className="audit-f">
                <span>From (day, UTC)</span>
                <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set('from', e.target.value)} />
              </label>
              <label className="audit-f">
                <span>To (day, UTC)</span>
                <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set('to', e.target.value)} />
              </label>
              <p className="fld-hint audit-readout" data-testid="audit-range-readout">
                {startOfDay(filters.from) || startOfDay(filters.to)
                  ? `Showing ${filters.from ? formatDay(startOfDay(filters.from)) : 'the beginning'} to ${filters.to ? formatDay(startOfDay(filters.to)) : 'now'}, whole days in UTC.`
                  : 'Pick the first and the last day. Days are whole days in UTC, like the times in the table.'}
              </p>
            </div>
          ) : null}

          <div className="audit-filter-grid">
            <label className="audit-f">
              <span>Kind of event</span>
              <select value={filters.category} onChange={(e) => set('category', e.target.value as AuditFilters['category'])}>
                <option value="">All kinds</option>
                {(Object.keys(CATEGORY_LABELS) as Array<keyof typeof CATEGORY_LABELS>).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
              </select>
            </label>
            <label className="audit-f">
              <span>Did what</span>
              <select value={filters.action} onChange={(e) => set('action', e.target.value)}>
                <option value="">Any action</option>
                {actionsIn(filters.category).map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
            </label>
            <label className="audit-f">
              <span>Team</span>
              <select value={filters.team} onChange={(e) => set('team', e.target.value)}>
                <option value="">Any team</option>
                {teams.status === 'ok' ? teams.data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>) : null}
              </select>
            </label>
          </div>
          <div className="audit-filter-actions">
            <button type="button" className="btn quiet" disabled={!filtered} title={filtered ? undefined : 'No filters are on'} onClick={clear}>Clear filters</button>
            <span className="audit-chosen" aria-live="polite">{filtered ? `${count} filter${count === 1 ? '' : 's'} on` : 'No filters on'}</span>
          </div>
        </div>
      </section>

      <section className="box audit-results" aria-label="Audit log" aria-busy={state === 'loading'} data-landmark="audit-results">
        {state === 'loading' && rows.length === 0 ? <SkeletonRows rows={6} label="Loading the audit log" /> : null}
        {state === 'error' ? (
          <div className="inline-state">
            <Alert>{error?.message ?? 'The audit log could not be loaded.'}</Alert>
            <button type="button" className="btn" onClick={() => load(filters)}>Try again</button>
          </div>
        ) : null}
        {state === 'ok' && rows.length === 0 ? (
          <EmptyState
            icon={SettingsAuditIcon}
            testId="audit-empty"
            title={filtered ? 'Nothing matches these filters' : 'Nothing has been recorded yet'}
            {...(filtered ? { action: { label: 'Clear the filters', onClick: clear } } : {})}
          >
            {filtered ? 'Widen the dates or clear a filter to see more.' : 'Sign-ins, approvals, changes to people and teams, and anything the platform held back will show up here as they happen.'}
          </EmptyState>
        ) : null}
        {rows.length > 0 ? (
          <table className="audit-table" data-testid="audit-table">
            <caption className="audit-sr">Audit log, newest first</caption>
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Did what</th>
                <th scope="col">To what</th>
                <th scope="col">Team</th>
                <th scope="col">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) =>
                g.rows.length === 1 ? (
                  <Row key={g.key} e={g.rows[0]!} showDetails={details.has(g.rows[0]!.id)} onDetails={() => toggleDetails(g.rows[0]!.id)} />
                ) : (
                  <FoldedRows key={g.key} g={g} open={open.has(g.key)} onToggle={() => toggle(g.key)} details={details} onDetails={toggleDetails} />
                ),
              )}
            </tbody>
          </table>
        ) : null}
        {state === 'ok' && rows.length > 0 ? (
          <p className="fld-hint audit-count" data-testid="audit-count">
            {rows.length} {rows.length === 1 ? 'row' : 'rows'} loaded, newest first{next ? '. Older rows are available.' : '. That is everything that matches.'}
          </p>
        ) : null}
        {state === 'ok' && next ? (
          <div className="audit-more">
            <button type="button" className="btn" onClick={loadMore} disabled={more}>{more ? 'Loading…' : 'Show older'}</button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

/** The time range: three ready-made ranges and "Custom", each a chip with a check mark when it is on; pressing the one that is on goes back to all time. */
function RangeChips({ filters, onRange }: { filters: AuditFilters; onRange: (r: AuditRange) => void }) {
  return (
    <div className="audit-chip-row" role="group" aria-label="Time range" data-testid="audit-range">
      <span className="audit-chip-label" aria-hidden="true">When</span>
      {(Object.keys(RANGE_LABELS) as Array<Exclude<AuditRange, ''>>).map((r) => (
        <AuditChip key={r} on={filters.range === r} data-range={r} onClick={() => onRange(filters.range === r ? '' : r)}>
          {RANGE_LABELS[r]}
        </AuditChip>
      ))}
    </div>
  );
}

/** The Who filter: the people who appear most as toggles, the rest in a menu chip. Pressing the chosen one again clears it. */
function WhoChips({ chips, people, value, onChange }: { chips: ActorChip[]; people: ActorChip[]; value: string; onChange: (id: string) => void }) {
  const shown = value && !chips.some((c) => c.id === value) ? [...chips, { id: value, name: people.find((p) => p.id === value)?.name ?? 'Chosen person' }] : chips;
  const rest = people.filter((p) => !shown.some((c) => c.id === p.id));
  return (
    <div className="audit-chip-row" role="group" aria-label="Who" data-testid="audit-who">
      <span className="audit-chip-label" aria-hidden="true">Who</span>
      {shown.map((c) => (
        <AuditChip key={c.id} on={value === c.id} mask onClick={() => onChange(value === c.id ? '' : c.id)}>{c.name}</AuditChip>
      ))}
      {rest.length > 0 ? <ChipMenu label="More…" menuLabel="More people" items={rest} onPick={onChange} /> : null}
    </div>
  );
}

/** Who did it: the name, and a small tag for a bot, or for the system when the name does not already say so. */
function WhoCell({ e }: { e: AuditEntry }) {
  const tag = e.actor.kind === 'bot' ? 'bot' : e.actor.kind === 'system' && e.actor.name.trim().toLowerCase() !== 'system' ? 'system' : null;
  return (
    <td data-label="Who" data-vt-mask>
      <div className="audit-cell">
        <span className="audit-who">{e.actor.name}</span>
        {tag ? <span className="audit-kind">{tag}</span> : null}
      </div>
    </td>
  );
}

function OutcomeBadge({ outcome }: { outcome: AuditOutcome }) {
  return (
    <span className={`audit-out ${outcome}`} title={OUTCOME_HINT[outcome]}>
      <StatusBadge tone={OUTCOME_TONE[outcome]}>{outcomeWord(outcome)}</StatusBadge>
    </span>
  );
}

/** A run of the same thing by the same person as one row ("Omar signed in ×7") that opens to the rows it holds. */
function FoldedRows({ g, open, onToggle, details, onDetails }: { g: AuditGroup; open: boolean; onToggle: () => void; details: ReadonlySet<string>; onDetails: (id: string) => void }) {
  const first = g.rows[0]!;
  const n = g.rows.length;
  const teams = new Set(g.rows.map((r) => r.team?.name ?? '—'));
  const span = foldSpan(g);
  return (
    <>
      <tr className="audit-row audit-fold" data-action={first.action} data-outcome={first.outcome} data-folded={n} data-open={open ? 'true' : 'false'}>
        <td data-label="When">
          <div className="audit-when">
            <Time iso={span.from} />
            <span className="audit-span">to <Time iso={span.to} /></span>
          </div>
        </td>
        <WhoCell e={first} />
        <td data-label="Did what">
          <button type="button" className="audit-fold-btn" aria-expanded={open} aria-label={`${foldLabel(g)}. ${open ? 'Hide' : 'Show'} the ${n} rows`} data-testid="audit-fold-toggle" onClick={onToggle}>
            <span className="audit-fold-caret" aria-hidden="true" />
            <span className="audit-what">{actionWords(first)} ×{n}</span>
          </button>
        </td>
        <td data-label="To what" data-vt-mask>{foldTarget(g)}</td>
        <td data-label="Team" data-vt-mask data-empty={teams.size === 1 && teams.has('—') ? 'true' : undefined}>{teams.size === 1 ? [...teams][0] : `${teams.size} teams`}</td>
        <td data-label="Outcome">
          <div className="audit-cell"><OutcomeBadge outcome={first.outcome} /></div>
        </td>
      </tr>
      {open ? g.rows.map((e) => <Row key={e.id} e={e} sub showDetails={details.has(e.id)} onDetails={() => onDetails(e.id)} />) : null}
    </>
  );
}

function Row({ e, sub = false, showDetails, onDetails }: { e: AuditEntry; sub?: boolean; showDetails: boolean; onDetails: () => void }) {
  const what = actionWords(e);
  return (
    <>
      <tr className={sub ? 'audit-row audit-sub' : 'audit-row'} data-action={e.action} data-outcome={e.outcome}>
        <td data-label="When"><div className="audit-when"><Time iso={e.occurredAt} /></div></td>
        <WhoCell e={e} />
        <td data-label="Did what">
          <div className="audit-cell">
            <span className="audit-what">{what}</span>
            {e.reason ? <span className="audit-reason" data-vt-mask>{e.reason}</span> : null}
            <button
              type="button"
              className="audit-details-btn"
              aria-expanded={showDetails}
              aria-label={`${showDetails ? 'Hide' : 'Show'} the details of: ${e.actor.name} ${what}`}
              data-testid="audit-details-toggle"
              onClick={onDetails}
            >
              <span className="audit-fold-caret" aria-hidden="true" />
              Details
            </button>
          </div>
        </td>
        <td data-label="To what" data-vt-mask>{targetWords(e)}</td>
        <td data-label="Team" data-vt-mask data-empty={e.team ? undefined : 'true'}>{e.team?.name ?? '—'}</td>
        <td data-label="Outcome">
          <div className="audit-cell"><OutcomeBadge outcome={e.outcome} /></div>
        </td>
      </tr>
      {showDetails ? (
        <tr className="audit-detail" data-testid="audit-details">
          <td colSpan={6}>
            <dl className="audit-dl" data-vt-mask>
              {rowDetails(e).map((d) => (
                <div key={d.label} className="audit-dl-row">
                  <dt>{d.label}</dt>
                  <dd className="wrap-any">{d.value}</dd>
                </div>
              ))}
            </dl>
            <p className="fld-hint">The log keeps no address or browser of the person, by design: it holds names, ids and short reasons only.</p>
          </td>
        </tr>
      ) : null}
    </>
  );
}

interface ExportsView {
  buttons: ReactNode;
  notice: ReactNode;
}

/** The two downloads in the page header, and what they say when they are done. */
function useExports(filters: AuditFilters): ExportsView {
  const [busy, setBusy] = useState<'csv' | 'signed' | null>(null);
  const [done, setDone] = useState<{ file: AuditExportFile; name: string; truncated: boolean } | null>(null);
  const [csvDone, setCsvDone] = useState<{ name: string; rows: number; capped: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const signed = (): void => {
    setBusy('signed');
    setError(null);
    setDone(null);
    setCsvDone(null);
    exportAudit(toExportRequest(filters)).then(
      (file) => {
        const name = exportFileName(new Date());
        saveText(name, file.text, 'application/x-ndjson');
        const manifest = JSON.parse(file.text.slice(0, file.text.indexOf('\n'))) as { truncated?: boolean };
        setDone({ file, name, truncated: manifest.truncated === true });
        setBusy(null);
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : 'The export failed.');
        setBusy(null);
      },
    );
  };

  // The CSV is made here from the same list the page reads, page by page (a spreadsheet is for looking, the signed file is the proof).
  const csv = (): void => {
    setBusy('csv');
    setError(null);
    setDone(null);
    setCsvDone(null);
    void (async () => {
      try {
        const q = toQuery(filters);
        const all: AuditEntry[] = [];
        let cursor: string | undefined;
        let capped = false;
        for (;;) {
          const res = await fetchAudit({ ...q, limit: CSV_PAGE, ...(cursor ? { cursor } : {}) });
          all.push(...res.entries);
          if (!res.nextCursor) break;
          if (all.length >= CSV_MAX_ROWS) {
            capped = true;
            break;
          }
          cursor = res.nextCursor;
        }
        const name = csvFileName(new Date());
        saveText(name, `\ufeff${auditCsv(all)}`, 'text/csv;charset=utf-8');
        setCsvDone({ name, rows: all.length, capped });
      } catch (e: unknown) {
        setError(e instanceof Error ? e.message : 'The export failed.');
      } finally {
        setBusy(null);
      }
    })();
  };

  const saveKey = (): void => {
    fetchAuditSigningKey().then(
      (key) => saveText('audit-key.pem', key.publicKeyPem, 'application/x-pem-file'),
      (e: unknown) => setError(e instanceof Error ? e.message : 'The key could not be loaded.'),
    );
  };

  const buttons = (
    <>
      <button type="button" className="btn" onClick={csv} disabled={busy !== null} data-testid="audit-export-csv" title="Saves the rows that match the filters now on the page">
        <ExportChatIcon />
        {busy === 'csv' ? 'Preparing…' : 'Export CSV (current filters)'}
      </button>
      <button type="button" className="btn" onClick={signed} disabled={busy !== null} data-testid="audit-export" title="A signed file that proves nobody changed it, for an auditor">
        {busy === 'signed' ? 'Exporting…' : 'Signed export (current filters)'}
      </button>
    </>
  );

  const notice = (
    <>
      {error ? <Alert>{error}</Alert> : null}
      {csvDone ? (
        <div className="audit-export-done" data-testid="audit-export-csv-done">
          <Notice>
            Saved {csvDone.name} with {csvDone.rows} {csvDone.rows === 1 ? 'row' : 'rows'}, oldest first.
            {csvDone.capped ? ` It stopped at ${CSV_MAX_ROWS} rows; narrow the dates and export again for the rest.` : ''} This file is not signed. For a file that shows when it was changed, use Signed export.
          </Notice>
        </div>
      ) : null}
      {done ? (
        <div className="audit-export-done" data-testid="audit-export-done">
          <Notice>
            Saved {done.name}. {done.truncated ? 'The file stopped at the row limit; narrow the dates and export again for the rest. ' : ''}
            The file is signed so nobody can change it without it showing.
          </Notice>
          <div className="audit-export-actions">
            <button type="button" className="btn" onClick={() => saveText(`${done.name}.sig`, `${done.file.signature}\n`, 'text/plain')}>Save signature</button>
            <button type="button" className="btn" onClick={saveKey}>Save public key</button>
          </div>
          <details className="audit-verify">
            <summary>How to check the file</summary>
            <p className="fld-hint">Put the three files in one folder and run these two commands. The second prints “Signature Verified Successfully” when the file is untouched.</p>
            <pre className="audit-code" tabIndex={0}>{verifyCommands(done.name).join('\n')}</pre>
          </details>
        </div>
      ) : null}
    </>
  );
  return { buttons, notice };
}
