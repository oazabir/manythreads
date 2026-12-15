import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { UsageBotRow, UsageRange, UsageTeamRow } from '@manythreads/shared';
import { fetchBotUsage, fetchTeamUsage, fetchWorkspaceUsage } from '../../api/endpoints';
import { useQuery } from '../../app/useQuery';
import { QueryView } from '../../components/states';
import { TeamTitle } from '../team/TeamTitle';
import { count, percent, sortRows, usd, usdOrHidden, type SortDir } from './format';
import { DayChart } from './DayChart';
import { BudgetBar, CsvButton, DailyCsv, Headline, Page, QualityPanel, SortHead, SortSelect, SpendByModel, Toolbar, csvName, nextSort, type UsageBody } from './UsageReport';

// The three usage pages (PLAN P8-11). Each is the same report for a different subject: the workspace (admins), one team (its members) and one bot.

const DEFAULT_DAYS = 30;

type Sort = { key: string; dir: SortDir } | null;

function Charts({ body }: { body: UsageBody }) {
  return (
    <>
      <DayChart
        id="usage-runs-chart"
        title="Bot runs per day"
        days={body.daily}
        rangeDays={body.range.days}
        pick={(d) => d.runs}
        failed={(d) => d.failedRuns}
        unit="bot runs"
        barUnit="runs"
        format={count}
        legend={['Bot runs', 'Failed runs (hatched, at the foot of the bar)']}
      />
      {body.totals.spendUsd !== null ? (
        <DayChart id="usage-spend-chart" title="Model spend per day" days={body.daily} rangeDays={body.range.days} pick={(d) => d.spendUsd ?? 0} unit="dollars of model spend" barUnit="" format={usd} legend={['Model spend']} />
      ) : null}
    </>
  );
}

/** What a failed count reads like: the number, and the share only when something failed. */
const failedText = (b: { failedRuns: number; errorRate: number | null }): string => (b.errorRate === null ? '–' : b.failedRuns > 0 ? `${count(b.failedRuns)} (${percent(b.errorRate)})` : '0');

const BOT_SORTS = [
  { key: 'name', label: 'Name' },
  { key: 'runs', label: 'Runs' },
  { key: 'failed', label: 'Failed' },
  { key: 'tools', label: 'Tool calls' },
  { key: 'answers', label: 'Answers' },
  { key: 'spend', label: 'Spent' },
] as const;

function botValue(b: UsageBotRow, key: string): string | number | null {
  switch (key) {
    case 'name': return (b.name ?? b.slug ?? '').toLowerCase();
    case 'runs': return b.runs;
    case 'failed': return b.failedRuns;
    case 'tools': return b.toolCalls;
    case 'answers': return b.answers;
    default: return b.spendUsd;
  }
}

function BotTable({ bots, teamSlug, money, range, only, onClear, idle }: { bots: UsageBotRow[]; teamSlug?: string; money: boolean; range: UsageRange; only?: { name: string } | null; onClear?: () => void; idle?: Array<{ slug: string; name: string }> }) {
  const [sort, setSort] = useState<Sort>(null);
  const rows = useMemo(() => (sort ? sortRows(bots, (b) => botValue(b, sort.key), sort.dir) : bots), [bots, sort]);
  const press = (k: string) => setSort((cur) => nextSort(cur, k, 'name'));
  const options = BOT_SORTS.filter((o) => money || o.key !== 'spend');
  return (
    <section className="box" aria-labelledby="usage-bots" data-testid="usage-bots">
      <h2 className="box-h" id="usage-bots">
        Bots
        {bots.length > 0 ? (
          <CsvButton
            name={csvName('bots', range)}
            head={['Bot', 'Team', 'Bot runs', 'Failed runs', 'Tool calls', 'Answers', ...(money ? ['Model spend (USD)'] : [])]}
            rows={rows.map((b) => [b.name ?? b.slug ?? 'Removed bot', teamSlug === undefined ? b.teamName : null, b.runs, b.failedRuns, b.toolCalls, b.answers, ...(money ? [b.spendUsd] : [])])}
          />
        ) : null}
      </h2>
      {only ? (
        <p className="d usage-only">
          Only the bots of {only.name}. <button type="button" className="btn s" onClick={onClear}>Show all bots</button>
        </p>
      ) : null}
      {bots.length === 0 ? (
        <p className="faint">{only ? `No bot of ${only.name} did anything in this range.` : 'No bot did anything in this range.'}</p>
      ) : (
        <>
          <SortSelect options={options} sort={sort} onSort={(k) => k && setSort({ key: k, dir: k === 'name' ? 'asc' : 'desc' })} />
          <div className="table-wrap">
            <table className="table usage-table usage-compact">
              <thead>
                <tr>
                  <SortHead label="Bot" k="name" sort={sort} onSort={press} />
                  <SortHead label="Runs" k="runs" sort={sort} onSort={press} num />
                  <SortHead label="Failed" k="failed" sort={sort} onSort={press} num />
                  <SortHead label="Tool calls" k="tools" sort={sort} onSort={press} num />
                  <SortHead label="Answers" k="answers" sort={sort} onSort={press} num />
                  {money ? <SortHead label="Spent" k="spend" sort={sort} onSort={press} num /> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => {
                  const team = teamSlug ?? b.teamSlug;
                  return (
                    <tr key={b.botId} data-testid="usage-bot-row">
                      <td data-label="Bot" className="usage-name">
                        {b.slug !== null && team ? <Link to={`/t/${team}/bots/${b.slug}/usage`}>{b.name ?? b.slug}</Link> : <span className="faint">Removed bot</span>}
                        {teamSlug === undefined && b.teamName ? <span className="usage-sub">{b.teamName}</span> : null}
                      </td>
                      <td data-label="Runs" className="num">{count(b.runs)}</td>
                      <td data-label="Failed" className="num">{failedText(b)}</td>
                      <td data-label="Tool calls" className="num">{count(b.toolCalls)}</td>
                      <td data-label="Answers" className="num">{count(b.answers)}</td>
                      {money ? <td data-label="Spent" className="num">{usdOrHidden(b.spendUsd)}</td> : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {idle && idle.length > 0 ? (
        <p className="d usage-idle" data-testid="usage-idle-bots" title={idle.map((b) => b.name).join(', ')}>
          {idle.length === 1 ? '1 bot' : `${idle.length} bots`} had no runs in this period and {idle.length === 1 ? 'is' : 'are'} not listed: {idle.map((b) => b.name).join(', ')}.
        </p>
      ) : null}
    </section>
  );
}

const TEAM_SORTS = [
  { key: 'name', label: 'Name' },
  { key: 'runs', label: 'Runs' },
  { key: 'failed', label: 'Failed' },
  { key: 'tools', label: 'Tool calls' },
  { key: 'answers', label: 'Answers' },
  { key: 'spend', label: 'Spent' },
] as const;

function teamValue(t: UsageTeamRow, key: string): string | number | null {
  switch (key) {
    case 'name': return (t.name ?? '').toLowerCase();
    case 'runs': return t.runs;
    case 'failed': return t.failedRuns;
    case 'tools': return t.toolCalls;
    case 'answers': return t.answers;
    default: return t.spendUsd;
  }
}

function TeamTable({ teams, range, onlyId, onFilter }: { teams: UsageTeamRow[]; range: UsageRange; onlyId: string | null; onFilter: (t: UsageTeamRow | null) => void }) {
  const [sort, setSort] = useState<Sort>(null);
  const rows = useMemo(() => (sort ? sortRows(teams, (t) => teamValue(t, sort.key), sort.dir) : teams), [teams, sort]);
  const press = (k: string) => setSort((cur) => nextSort(cur, k, 'name'));
  return (
    <section className="box" aria-labelledby="usage-teams" data-testid="usage-teams">
      <h2 className="box-h" id="usage-teams">
        Teams
        {teams.length > 0 ? (
          <CsvButton
            name={csvName('teams', range)}
            head={['Team', 'Bot runs', 'Failed runs', 'Tool calls', 'Answers', 'Model spend (USD)']}
            rows={rows.map((t) => [t.name ?? 'Not tied to a team', t.runs, t.failedRuns, t.toolCalls, t.answers, t.spendUsd])}
          />
        ) : null}
      </h2>
      {teams.length === 0 ? (
        <p className="faint">No team did anything in this range.</p>
      ) : (
        <>
          <SortSelect options={TEAM_SORTS} sort={sort} onSort={(k) => k && setSort({ key: k, dir: k === 'name' ? 'asc' : 'desc' })} />
          <div className="table-wrap">
            <table className="table usage-table usage-compact">
              <thead>
                <tr>
                  <SortHead label="Team" k="name" sort={sort} onSort={press} />
                  <SortHead label="Runs" k="runs" sort={sort} onSort={press} num />
                  <SortHead label="Failed" k="failed" sort={sort} onSort={press} num />
                  <SortHead label="Tool calls" k="tools" sort={sort} onSort={press} num />
                  <SortHead label="Answers" k="answers" sort={sort} onSort={press} num />
                  <SortHead label="Spent" k="spend" sort={sort} onSort={press} num />
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.teamId ?? 'none'} data-testid="usage-team-row">
                    <td data-label="Team" className="usage-name">
                      {t.slug !== null ? (
                        <>
                          <Link to={`/settings/team/${t.slug}/usage`}>{t.name ?? t.slug}</Link>
                          <button type="button" className="usage-link" aria-pressed={onlyId === t.teamId} onClick={() => onFilter(onlyId === t.teamId ? null : t)}>
                            {onlyId === t.teamId ? 'Showing its bots' : 'Show its bots'}
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="faint">Not tied to a team</span>
                          <span className="usage-sub">Spend that no team's bot run caused. It has no runs of its own.</span>
                        </>
                      )}
                    </td>
                    <td data-label="Runs" className="num">{count(t.runs)}</td>
                    <td data-label="Failed" className="num">{count(t.failedRuns)}</td>
                    <td data-label="Tool calls" className="num">{count(t.toolCalls)}</td>
                    <td data-label="Answers" className="num">{count(t.answers)}</td>
                    <td data-label="Spent" className="num">{usdOrHidden(t.spendUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

export function WorkspaceUsage() {
  const [days, setDays] = useState(DEFAULT_DAYS);
  const [only, setOnly] = useState<{ id: string | null; name: string } | null>(null);
  const q = useQuery(`usage:workspace:${days}`, () => fetchWorkspaceUsage(days));
  const got = q.status === 'ok' ? q.data : null;
  return (
    <Page
      testId="usage-workspace"
      title="Usage"
      lede="What the bots in this workspace did and what it cost: runs, tool calls, approvals, answers and model spend. Only counts and amounts are kept, never what anyone wrote or read."
    >
      <Toolbar days={days} onPick={setDays} at={got?.generatedAt} onRefresh={q.reload} range={got?.range}>
        {got ? <DailyCsv range={got.range} daily={got.daily} money /> : null}
      </Toolbar>
      <QueryView q={q}>
        {(b) => (
          <>
            <Headline totals={b.totals} />
            {b.budget ? <BudgetBar budget={b.budget} subject="Workspace" range={b.range} /> : null}
            <Charts body={b} />
            <TeamTable teams={b.teams} range={b.range} onlyId={only?.id ?? null} onFilter={(t) => setOnly(t ? { id: t.teamId, name: t.name ?? 'this team' } : null)} />
            <BotTable bots={only ? b.bots.filter((x) => x.teamId === only.id) : b.bots} money range={b.range} only={only} onClear={() => setOnly(null)} />
            <SpendByModel rows={b.spendByAlias} range={b.range} />
            <QualityPanel quality={b.quality} title="Answer quality" />
            <section className="box" aria-labelledby="usage-signins" data-testid="usage-signins">
              <h2 className="box-h" id="usage-signins">Sign-ins</h2>
              <p className="d">Every successful sign-in in this period (each one starts a new session) and every failed attempt. It counts sign-ins, not people: one person signing in twice counts twice. Sign-ins by scripts, tests and other tools that use the same sign-in form are counted too, so a small workspace can show thousands. It is here so an admin can spot unusual sign-in activity.</p>
              <div className="kv"><span className="k">Signed in</span><span>{count(b.signIns.ok)}</span></div>
              <div className="kv"><span className="k">Failed attempts</span><span>{count(b.signIns.failed)}</span></div>
              {b.signIns.byMethod.map((m) => (
                <div className="kv" key={m.method}><span className="k">By {m.method}</span><span>{count(m.count)}</span></div>
              ))}
            </section>
          </>
        )}
      </QueryView>
    </Page>
  );
}

export function TeamUsage() {
  const { slug = '' } = useParams();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const q = useQuery(`usage:team:${slug}:${days}`, () => fetchTeamUsage(slug, days));
  const got = q.status === 'ok' ? q.data : null;
  return (
    <Page
      testId="usage-team"
      title={<TeamTitle team={got?.team.name ?? slug} page="Usage" />}
      lede="What this team's bots did: runs, tool calls, approvals and answers. Money is shown to workspace admins only; everyone else sees counts. Only counts are kept, never what anyone wrote or read."
    >
      <Toolbar days={days} onPick={setDays} at={got?.generatedAt} onRefresh={q.reload} range={got?.range}>
        {got ? <DailyCsv range={got.range} daily={got.daily} money={got.totals.spendUsd !== null} /> : null}
      </Toolbar>
      <QueryView q={q}>
        {(b) => (
          <>
            <Headline totals={b.totals} />
            {b.budget ? <BudgetBar budget={b.budget} subject={b.team.name} range={b.range} /> : null}
            <Charts body={b} />
            <BotTable bots={b.bots} teamSlug={b.team.slug} money={b.totals.spendUsd !== null} range={b.range} idle={b.idleBots} />
            <SpendByModel rows={b.spendByAlias} range={b.range} />
            <QualityPanel
              quality={b.quality}
              title="Brain quality"
              hint={b.brainSlug ? "The answers of the Brain that were given in this team's chats and channels." : 'This team has no Brain bot, so these numbers cover all of its answers.'}
              empty={b.brainSlug ? 'The Brain gave no answers in this team in this range.' : undefined}
            />
          </>
        )}
      </QueryView>
    </Page>
  );
}

export function BotUsage() {
  const { team = '', botSlug = '' } = useParams();
  const [days, setDays] = useState(DEFAULT_DAYS);
  const q = useQuery(`usage:bot:${team}:${botSlug}:${days}`, () => fetchBotUsage(team, botSlug, days));
  const got = q.status === 'ok' ? q.data : null;
  return (
    <Page
      testId="usage-bot"
      bare
      title={q.status === 'ok' ? `${q.data.bot.name} usage` : 'Bot usage'}
      lede="What this bot did: runs, tool calls, approvals and answers. Money is shown to workspace admins only. Only counts are kept, never what anyone wrote or read."
    >
      <p className="d">
        <Link to={`/t/${team}/bots/${botSlug}`}>Back to the bot</Link>
      </p>
      <Toolbar days={days} onPick={setDays} at={got?.generatedAt} onRefresh={q.reload} range={got?.range}>
        {got ? <DailyCsv range={got.range} daily={got.daily} money={got.totals.spendUsd !== null} /> : null}
      </Toolbar>
      <QueryView q={q}>
        {(b) => (
          <>
            <Headline totals={b.totals} />
            {b.budget ? <BudgetBar budget={b.budget} subject={b.bot.name} range={b.range} /> : null}
            <Charts body={b} />
            <SpendByModel rows={b.spendByAlias} range={b.range} />
            <QualityPanel quality={b.quality} title="Answer quality" />
          </>
        )}
      </QueryView>
    </Page>
  );
}
