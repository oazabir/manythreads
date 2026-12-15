import { useState, type FormEvent } from 'react';
import type { TeamSummary } from '@manythreads/shared';
import { fetchLlmSpend, fetchWorkspaceUsage } from '../../../api/endpoints';
import { useQuery } from '../../../app/useQuery';
import { QueryView } from '../../../components/states';
import { DayChart } from '../../usage/DayChart';
import { usd as usdLong } from '../../usage/format';
import { formatDay } from '../../../components/when';
import { chartWindow, count, monthToDate, spendRange } from './spendRange';

/*
 * Workspace → LLM → Spend (SPEC §10.1 "observability", PLAN P5-07/P5-08). What the workspace actually paid, read from
 * the append-only `llm_spend` ledger — the same rows a budget check sums, so the report and the limit that fired can
 * never disagree about what a month cost.
 *
 * The default range is the current month, which is the window a monthly budget uses: open the page and the number you
 * see is the number the workspace cap is measured against. A date input is a calendar day; the range is sent as the
 * day's first instant and the day after, inclusive of the day chosen.
 */

const usd = (n: number) => `$${n.toFixed(2)}`;

/** The label of spend that belongs to no team (a workspace-wide helper, a model test). */
export const NO_TEAM_LABEL = 'Not assigned to a team';
const short = (id: string) => `${id.slice(0, 8)}…`;

/** Plain names for the calls that belong to no bot, by what they were for. */
const PURPOSE_LABELS: Record<string, string> = {
  setup: 'Add a bot helper',
  workshop: 'Workshop helper',
  'alias-test': 'Model test',
  gate: 'Safety check',
  transcribe: 'Meeting transcription',
  eval: 'Scenario test run',
  rehearsal: 'Rehearsal',
  run: 'Bot work',
};
export const purposeLabel = (purpose: string | null): string => (purpose === null ? 'Not tied to a bot' : (PURPOSE_LABELS[purpose] ?? 'Other model calls'));

/** A bot in the by-bot table: its name and team when the server could name it; "Removed bot" when it no longer exists (the whole id is the cell's title either way, never shown as text). */
export function BotCell({ id, name, team, rehearsal = false }: { id: string; name: string | null; team: string | null; rehearsal?: boolean }) {
  if (name === null) return <span className="faint" title={id}>{rehearsal ? 'Rehearsal of a removed bot' : 'Removed bot'}</span>;
  return (
    <span title={id}>
      {rehearsal ? 'Rehearsal of ' : ''}
      {name}
      {team !== null ? <span className="faint"> · {team}</span> : null}
    </span>
  );
}

/**
 * Model spend per day. With `window` it draws exactly the range above (this month so far, or any range that ends today). Without one (an older range) it says plainly that it shows the
 * last 30 days, the Usage page's window, in a part of its own below the tables.
 */
function DailySpend({ window, label }: { window: number | null; label: string }) {
  const days = window ?? 30;
  const q = useQuery(`llm-spend-daily:${days}`, () => fetchWorkspaceUsage(days));
  return (
    <QueryView q={q}>
      {(body) => (body.totals.spendUsd === null ? null : (
        <>
          {window === null ? (
            <>
              <h3 className="sh" data-testid="llm-spend-chart-heading">Daily spend, last 30 days (the Usage page&apos;s window)</h3>
              <p className="fld-hint">This chart does not follow the dates above, because they do not end today.</p>
            </>
          ) : null}
          <DayChart id="llm-spend-chart" title={window === null ? 'Model spend per day, last 30 days' : `Model spend per day, ${label}`} days={body.daily} rangeDays={body.range.days} pick={(d) => d.spendUsd ?? 0} unit="dollars of model spend" barUnit="" format={usdLong} legend={['Model spend']} />
        </>
      ))}
    </QueryView>
  );
}

export function SpendSection({ teams }: { teams: TeamSummary[] }) {
  // The boxes show the range in use: this month so far, which is also the window a monthly budget counts.
  const [initial] = useState(() => monthToDate(new Date()));
  const [since, setSince] = useState(initial.since);
  const [until, setUntil] = useState(initial.until);
  const [range, setRange] = useState<{ since?: string; until?: string }>({});
  // the days of the range in use, to decide whether the daily chart can follow them
  const [applied, setApplied] = useState(initial);
  const today = initial.until;
  const window = chartWindow(applied.since, applied.until, today);

  const q = useQuery(`llm-spend:${range.since ?? ''}:${range.until ?? ''}`, async () => (await fetchLlmSpend(range)).summary);
  // Keyed by the plain id string: the entity brands it as TeamId, the ledger's rows carry it unbranded.
  const teamName = new Map(teams.map((t) => [t.id as string, t.name]));

  function show(e: FormEvent) {
    e.preventDefault();
    // the unchanged default asks for "this month" with no dates, so the number is the one a monthly budget is measured against
    setRange(since === initial.since && until === initial.until ? {} : spendRange(since, until));
    setApplied({ since, until });
  }

  return (
    <section className="block" aria-labelledby="llm-spend">
      <h2 className="bh" id="llm-spend">Spend</h2>
      <div className="block-body">
        <p className="lede">What model calls cost, and where the cost came from. This month unless you narrow it.</p>

        <form className="inline-form" onSubmit={show} data-testid="llm-spend-range">
          <div className="fld sp-day">
            <label htmlFor="llm-spend-since">From</label>
            <input id="llm-spend-since" type="date" value={since} max={until || undefined} onChange={(e) => setSince(e.target.value)} />
          </div>
          <div className="fld sp-day">
            <label htmlFor="llm-spend-until">To</label>
            <input id="llm-spend-until" type="date" value={until} min={since || undefined} onChange={(e) => setUntil(e.target.value)} />
          </div>
          <button type="submit" className="btn">Show</button>
        </form>

        <QueryView q={q}>
          {(summary) => (
            <>
              <div className="kv" data-testid="llm-spend-total">
                <span className="k">Total</span>
                <span data-testid="llm-spend-total-usd">{usd(summary.totalUsd)}</span>
              </div>
              <div className="kv"><span className="k">Calls</span><span>{count(summary.calls)}</span></div>
              <div className="kv"><span className="k">Tokens</span><span>{count(summary.promptTokens + summary.completionTokens)} ({count(summary.promptTokens)} in · {count(summary.completionTokens)} out)</span></div>

              {window !== null ? <DailySpend window={window} label={applied.since === initial.since ? 'this month so far' : `${formatDay(applied.since)} to ${formatDay(applied.until)}`} /> : null}

              <h3 className="sh">By team</h3>
              {summary.byTeam.length === 0 ? (
                <p className="faint llm-help">Nothing spent in this range.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table" data-testid="llm-spend-by-team">
                    <thead><tr><th scope="col">Team</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Calls</th></tr></thead>
                    <tbody>
                      {summary.byTeam.map((row) => (
                        <tr key={row.teamId ?? 'none'}>
                          <td data-label="Team">{row.teamId ? (teamName.get(row.teamId) ?? short(row.teamId)) : <span className="faint" title="Spend by helpers that work for the whole workspace, such as model tests and the Add a bot helper">{NO_TEAM_LABEL}</span>}</td>
                          <td data-label="Spent" className="d-cell num">{usd(row.spentUsd)}</td>
                          <td data-label="Calls" className="d-cell num">{count(row.calls)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <p className="fld-hint">{NO_TEAM_LABEL} is spend by helpers that work for the whole workspace, such as model tests.</p>

              <h3 className="sh">By bot</h3>
              {summary.byBot.length === 0 ? (
                <p className="faint llm-help">Nothing spent in this range.</p>
              ) : (
                <div className="table-wrap">
                  <table className="table" data-testid="llm-spend-by-bot">
                    <thead><tr><th scope="col">Bot</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Calls</th></tr></thead>
                    <tbody>
                      {summary.byBot.map((row) => (
                        <tr key={`${row.botId ?? 'none'}:${row.purpose ?? ''}`}>
                          <td data-label="Bot" data-testid="llm-spend-bot">
                            {row.botId === null ? <span data-testid="llm-spend-purpose">{purposeLabel(row.purpose)}</span> : <BotCell id={row.botId} name={row.botName} team={row.teamName} rehearsal={row.purpose === 'rehearsal'} />}
                          </td>
                          <td data-label="Spent" className="d-cell num">{usd(row.spentUsd)}</td>
                          <td data-label="Calls" className="d-cell num">{count(row.calls)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="fld-hint">"Other model calls" are calls made for a reason this page has no name for.</p>
            </>
          )}
        </QueryView>
      </div>
    </section>
  );
}
