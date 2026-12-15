import type { ReactNode } from 'react';
import type { AnswerQuality, UsageAliasRow, UsageBudget, UsageDay, UsageRange, UsageTotals } from '@manythreads/shared';
import { RANGES, budgetView, count, percent, perAnswer, rangeWords, toCsv, undecidedApprovals, usd, usdOrHidden, waitText, type SortDir } from './format';
import { PageHeader } from '../../components/PageHeader';
import { formatDay, formatStamp } from '../../components/when';

/** What every usage page shares: the answer's common part. */
export interface UsageBody {
  range: UsageRange;
  totals: UsageTotals;
  daily: UsageDay[];
  spendByAlias: UsageAliasRow[];
  quality: AnswerQuality;
  budget: UsageBudget | null;
  generatedAt: string;
}

export function RangePicker({ days, onPick }: { days: number; onPick: (days: number) => void }) {
  return (
    <div className="usage-range" role="group" aria-label="How far back to look" data-testid="usage-range">
      {RANGES.map((r) => (
        <button key={r.days} type="button" className="btn s" aria-pressed={r.days === days} onClick={() => onPick(r.days)}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

/** Gives the browser a text file to save. */
export function downloadText(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** The file name of a download: what it holds and the days it covers. */
export const csvName = (what: string, range: UsageRange): string => `manythreads-usage-${what}-${range.since}-to-${range.until}.csv`;

export function CsvButton({ label, name, head, rows }: { label?: string; name: string; head: readonly string[]; rows: ReadonlyArray<ReadonlyArray<string | number | null>> }) {
  return (
    <button type="button" className="btn s usage-csv" onClick={() => downloadText(name, toCsv(head, rows))}>
      {label ?? 'Download CSV'}
    </button>
  );
}

/** One row per day: what the "per day" charts draw, for a spreadsheet. */
export function DailyCsv({ range, daily, money }: { range: UsageRange; daily: UsageDay[]; money: boolean }) {
  return (
    <CsvButton
      label="Download days as CSV"
      name={csvName('days', range)}
      head={['Day (UTC)', 'Bot runs', 'Failed runs', 'Tool calls', 'Answers', ...(money ? ['Model spend (USD)'] : [])]}
      rows={daily.map((d) => [d.day, d.runs, d.failedRuns, d.toolCalls, d.answers, ...(money ? [d.spendUsd] : [])])}
    />
  );
}

/**
 * The top of every usage page: the period chips, when the numbers were taken and Refresh, and the downloads. The period is said in words under it (the dates the
 * numbers cover), so no number on the page needs a guess about its days.
 */
export function Toolbar({ days, onPick, at, onRefresh, range, children }: { days: number; onPick: (days: number) => void; at?: string; onRefresh: () => void; range?: UsageRange; children?: ReactNode }) {
  return (
    <div className="usage-bar-top">
      <RangePicker days={days} onPick={onPick} />
      <p className="usage-updated" data-testid="usage-updated">
        {at ? <>As of {formatStamp(at)}. Days are counted in UTC. </> : null}
        <button type="button" className="btn s" onClick={onRefresh}>Refresh</button>
        {children}
      </p>
      {range ? <PeriodLine range={range} /> : null}
    </div>
  );
}

function PeriodLine({ range }: { range: UsageRange }) {
  const w = rangeWords(range);
  return (
    <p className="usage-period d" data-testid="usage-period">
      Showing <strong>{w.name}</strong>: {w.dates}. Every number below covers this period unless it says otherwise.
    </p>
  );
}

function Kpi({ label, value, notes, testId }: { label: string; value: string; notes?: string[]; testId: string }) {
  return (
    <div className="usage-kpi" data-testid={testId}>
      <div className="usage-kpi-l">{label}</div>
      <div className="usage-kpi-n">{value}</div>
      {notes?.map((n) => <div className="usage-kpi-note d" key={n}>{n}</div>)}
    </div>
  );
}

/** The headline numbers. Money shows "Admins only" for a reader the server did not give it to. */
export function Headline({ totals }: { totals: UsageTotals }) {
  const undecided = undecidedApprovals(totals);
  return (
    <>
      <div className="usage-kpis" data-testid="usage-headline">
        <Kpi testId="usage-runs" label="Bot runs" value={count(totals.runs)} notes={[totals.failedRuns > 0 ? `${count(totals.failedRuns)} failed` : 'none failed']} />
        <Kpi
          testId="usage-tools"
          label="Tool calls"
          value={count(totals.toolCalls)}
          notes={totals.toolsRefused + totals.toolsHeldForApproval > 0 ? [`${count(totals.toolsRefused)} refused`, `${count(totals.toolsHeldForApproval)} waited for a person`] : ['none refused']}
        />
        <Kpi testId="usage-answers" label="Answers" value={count(totals.answers)} notes={[`${count(totals.answersScoped)} for one person`, `${count(totals.answersFull)} for everyone`]} />
        <Kpi
          testId="usage-approvals"
          label="Approvals asked"
          value={count(totals.approvalsAsked)}
          notes={[
            `${count(totals.approvalsApproved)} approved`,
            `${count(totals.approvalsDenied)} denied`,
            ...(undecided > 0 ? [`${count(undecided)} not decided`] : []),
            `average wait ${waitText(totals.approvalWaitSeconds)}`,
          ]}
        />
        <Kpi
          testId="usage-spend"
          label="Model spend"
          value={usdOrHidden(totals.spendUsd)}
          notes={totals.llmCalls === null ? ['Only workspace admins see money.'] : [`${count(totals.llmCalls)} model calls`, `${count(totals.tokens ?? 0)} tokens`]}
        />
      </div>
      <details className="usage-help" data-testid="usage-help">
        <summary>What do these numbers mean?</summary>
        <dl>
          <dt>Bot runs</dt>
          <dd>One time a bot was started to do something: answer a message, run a routine, work on a task. "Failed" means the run ended with an error.</dd>
          <dt>Tool calls</dt>
          <dd>Each time a bot used a tool during a run (read a page, search, change a file). One run can make many. "Refused" means the rules said no. "Waited for a person" means it needed an approval first.</dd>
          <dt>Model calls</dt>
          <dd>Each request sent to a language model through the workspace's model gateway. A run can make none or several, and a run that uses its own subscription is not counted here, so model calls can be far fewer than runs.</dd>
          <dt>Answers</dt>
          <dd>A reply from a bot that looked things up in what the workspace knows. "For one person": someone asked, so the answer only used what that person may read. "For everyone": nobody asked (a routine or a task).</dd>
          <dt>Approvals</dt>
          <dd>Asked is how many approvals were filed in this period. "Not decided" is asked minus approved and denied: still waiting, expired with no answer, or decided outside this period.</dd>
          <dt>Wait</dt>
          <dd>The average time between an approval being asked and a person deciding it, over the approvals decided in this period.</dd>
        </dl>
      </details>
    </>
  );
}

export function BudgetBar({ budget, subject, range }: { budget: UsageBudget; subject: string; range?: UsageRange }) {
  const v = budgetView(budget);
  // a month budget counts from the first of the month; the picked range usually starts on another day, so the two sums differ
  const differs = range !== undefined && budget.since.slice(0, 10) !== range.since;
  return (
    <section className="box" aria-labelledby="usage-budget" data-testid="usage-budget">
      <h2 className="box-h" id="usage-budget">{subject} budget</h2>
      <div className={`usage-meter ${v.tone}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.fill} aria-label={`${subject} budget used`}>
        <div className="usage-meter-fill" style={{ width: `${Math.max(v.fill, budget.spentUsd > 0 ? 2 : 0)}%` }} />
      </div>
      <p className="usage-budget-text">{v.text}</p>
      {differs ? (
        <p className="d">
          The spend above covers {rangeWords(range).name} ({formatDay(range.since)} to {formatDay(range.until)}), not the budget's period, so the two amounts can differ.
        </p>
      ) : null}
    </section>
  );
}

export function SpendByModel({ rows, range }: { rows: UsageAliasRow[]; range?: UsageRange }) {
  if (rows.length === 0) return null;
  return (
    <section className="box" aria-labelledby="usage-models" data-testid="usage-models">
      <h2 className="box-h" id="usage-models">
        Spend by model
        {range ? <CsvButton label="Download CSV" name={csvName('models', range)} head={['Model name', 'Spent (USD)', 'Calls']} rows={rows.map((r) => [r.alias, r.spendUsd, r.calls])} /> : null}
      </h2>
      <p className="d">A model name is the name you gave a model in the LLM settings. The amount is what the provider charged for the calls made through it.</p>
      <div className="table-wrap">
        <table className="table usage-table usage-compact">
          <thead><tr><th scope="col">Model name</th><th scope="col" className="num">Spent</th><th scope="col" className="num">Calls</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.alias}>
                <td data-label="Model name" className="usage-name">{r.alias}</td>
                <td data-label="Spent" className="num">{usd(r.spendUsd)}</td>
                <td data-label="Calls" className="num">{count(r.calls)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** A column header that sorts its table. `aria-sort` says which column and which way; the button is the only thing to press. */
export function SortHead({ label, k, sort, onSort, num }: { label: string; k: string; sort: { key: string; dir: SortDir } | null; onSort: (k: string) => void; num?: boolean }) {
  const on = sort?.key === k;
  return (
    <th scope="col" className={num ? 'num' : undefined} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="usage-sort" data-on={on ? sort.dir : undefined} onClick={() => onSort(k)}>{label}</button>
    </th>
  );
}

/** Next sort state after a press on a column: a new column sorts biggest first (A to Z for the name), the same column flips. */
export function nextSort(cur: { key: string; dir: SortDir } | null, k: string, textKey: string): { key: string; dir: SortDir } {
  if (cur?.key === k) return { key: k, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
  return { key: k, dir: k === textKey ? 'asc' : 'desc' };
}

/** The phone has no column headers (rows are cards), so the same sort is a select. */
export function SortSelect({ options, sort, onSort }: { options: ReadonlyArray<{ key: string; label: string }>; sort: { key: string; dir: SortDir } | null; onSort: (k: string) => void }) {
  return (
    <label className="usage-sortsel">
      <span className="d">Sort by</span>
      <select value={sort?.key ?? ''} onChange={(e) => onSort(e.target.value)}>
        {sort === null ? <option value="">Busiest first</option> : null}
        {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** How good the answers were, in counts: what they cited, what the asker's access held back, and what the bot reached for. */
export function QualityPanel({ quality, title, hint, empty }: { quality: AnswerQuality; title: string; hint?: string; empty?: string }) {
  return (
    <section className="box" aria-labelledby="usage-quality" data-testid="usage-quality">
      <h2 className="box-h" id="usage-quality">{title}</h2>
      {hint ? <p className="d">{hint}</p> : null}
      {quality.answers === 0 ? (
        <p className="faint">{empty ?? 'No answers in this range.'}</p>
      ) : (
        <>
          <div className="kv"><span className="k">Answers</span><span>{count(quality.answers)} ({count(quality.scoped)} for one person, {count(quality.full)} for everyone)</span></div>
          <div className="kv"><span className="k">Sources cited</span><span>{count(quality.citations)} · {perAnswer(quality.citationsPerAnswer)} per answer</span></div>
          <div className="kv"><span className="k">Sources held back</span><span>{count(quality.dropped)} · {percent(quality.droppedShare)} of what was found</span></div>
          <div className="kv"><span className="k">Sources looked at</span><span>{count(quality.sourcesReached)}</span></div>
          <div className="kv"><span className="k">Knowledge documents used</span><span>{count(quality.knowledgeHits)}</span></div>
        </>
      )}
      <p className="d">Quality here means counts only: how many sources an answer cited, and how many were held back. A source is held back when the person who asked is not allowed to read it. The question, the answer and the source text are never kept.</p>
    </section>
  );
}

export function Page({ title, lede, children, testId, bare }: { title: ReactNode; lede: string; children: ReactNode; testId: string; bare?: boolean }) {
  // `bare`: the page is a route of its own (the bot's), not inside the settings frame, so it keeps its own side gutters
  return (
    <div className={bare ? 'usage-page usage-bare' : 'usage-page'} data-landmark="usage" data-testid={testId}>
      <PageHeader title={title} />
      <p className="lede" data-landmark="lede">{lede}</p>
      {children}
    </div>
  );
}
