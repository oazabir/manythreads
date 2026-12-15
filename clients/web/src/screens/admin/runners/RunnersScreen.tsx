import { PageHeader } from '../../../components/PageHeader';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { BotRunner, GetPodNetworkResponse, OldConnection, PodNetworkRunner, RunnerPlacement } from '@manythreads/shared';
import { isApiError } from '../../../api/client';
import { fetchLlmAliases, fetchTeams } from '../../../api/endpoints';
import { useQuery } from '../../../app/useQuery';
import { QueryView } from '../../../components/states';
import { Alert } from '../../../components/ui';
import { fetchAgentAuthTeams, fetchBotRunners, fetchOldConnections, fetchPodNetwork, fetchRunnerNodes, setDefaultBotRunner, testBotRunner, updateBotRunner } from './api';
import { addedWords, boundAliases, defaultWords, describeOld, hasNodeChoice, isChangingPlacement, switchWords, teamOptions, teamsSavedWords, testWords } from './commands';
import { AddRunnerDialog, AdoptDialog, DeleteDialog, EditRunnerDialog, FullAccessDialog, NodeDialog, TeamsDialog, TestDialog } from './dialogs';
import { CredentialsDialog } from './CredentialsCard';
import { NetworkDialog } from './NetworkDialog';
import { PodNetworkSection } from './PodNetworkSection';
import { AgentSignInDialog } from './AgentSignInDialog';
import { hasAgentSignin, isPerTeam, isPodAgent, type TeamRef } from './agent-auth';
import { SignInScopeDialog, TeamSignInsDialog } from './TeamSignIns';
import { RunnerRow } from './RunnerRow';

/*
 * Workspace → Runners (PLAN P19-04, docs/plugins/bot-runners.md). A runner is a place where bots run; a workspace admin sets them up here once and a team lead
 * only picks one by name. The page lists the runners with their state, the teams that may use each, how many bots run on it and which one is the default.
 * It adds a runner by kind, tests, switches on and off, shares with teams, deletes (the server refuses while bots still run there) and adopts the
 * connections team leads made before runners existed.
 *
 * Admin only at the route (`AdminOnly`), in the settings menu and on the server. A key is never read back: a gateway row says "A key is set".
 * Changes are announced in one polite status line; a failure is an alert under the heading. Every control is a real button, switch or field with a label.
 */

type Dialogs =
  | { kind: 'add' }
  | { kind: 'edit'; runner: BotRunner }
  | { kind: 'teams'; runner: BotRunner }
  | { kind: 'node'; runner: BotRunner }
  | { kind: 'signin'; runner: BotRunner }
  | { kind: 'agent-signin'; runner: BotRunner; team?: TeamRef }
  | { kind: 'team-signins'; runner: BotRunner }
  | { kind: 'scope'; runner: BotRunner }
  | { kind: 'full-access'; runner: BotRunner }
  | { kind: 'network'; runner: BotRunner }
  | { kind: 'test'; runner: BotRunner }
  | { kind: 'delete'; runner: BotRunner }
  | { kind: 'adopt'; connection: OldConnection }
  | null;

/** A pod runner the network list did not name (the list is read after the runners, so it can lag one reload): follows the workspace. */
const NO_NETWORK = (r: BotRunner): PodNetworkRunner => ({ id: r.id, name: r.name, label: r.label, kind: r.kind, network: 'inherit', effective: 'open', note: null });

const message = (e: unknown): string => (isApiError(e) ? e.message : e instanceof Error ? e.message : 'Something went wrong. Try again.');

export function RunnersScreen({ servers, reloadSignal = 0 }: { servers?: ReactNode; reloadSignal?: number }) {
  const q = useQuery('runners-page', async () => {
    const [runners, old, teams, aliases] = await Promise.all([
      fetchBotRunners(),
      fetchOldConnections(),
      fetchTeams(),
      // The model names only matter for an LLM gateway runner; the list of runners must not wait on, or fail with, the LLM page.
      fetchLlmAliases().catch(() => ({ aliases: [] })),
    ]);
    // Where each pod runner's pods stand comes from the cluster, live. A runner whose answer fails shows no state line; it must not fail the page.
    const placements: Record<string, RunnerPlacement | null> = {};
    await Promise.all(
      runners.items.filter(hasNodeChoice).map(async (r) => {
        placements[r.id] = await fetchRunnerNodes(r.id).then((n) => n.placement, () => null);
      }),
    );
    // what pods may reach on the internet (P47-10): a failure here must not fail the list of runners
    const network: GetPodNetworkResponse | null = await fetchPodNetwork().catch(() => null);
    return { network, runners: runners.items, claudePodsAvailable: runners.claudePodsAvailable, placements, old: old.items, teams: teams.teams.map((t) => ({ id: t.id as string, name: t.name })), aliases: boundAliases(aliases.aliases) };
  });
  // The servers part (above the list) changed the runners (an agent signed in, a server added): read the list again without rebuilding the page.
  const seenSignal = useRef(reloadSignal);
  const reloadList = q.reload;
  useEffect(() => {
    if (seenSignal.current === reloadSignal) return;
    seenSignal.current = reloadSignal;
    reloadList();
  }, [reloadSignal, reloadList]);
  const heading = useRef<HTMLHeadingElement>(null);
  const [dialog, setDialog] = useState<Dialogs>(null);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the rows that are saving a change; one row at a time may be busy, but another row stays usable
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  const say = (text: string): void => {
    setError(null);
    setNote(text);
  };
  // `?signin=<runner>` (the attention bar's "Sign in"): open that runner's sign-in once the list is in
  const [params, setParams] = useSearchParams();
  const signinFor = params.get('signin');
  useEffect(() => {
    if (signinFor === null || q.status !== 'ok') return;
    const r = q.data.runners.find((x) => x.id === signinFor);
    if (r !== undefined) {
      // a runner where each team signs in: `&team=<slug>` opens that team's sign-in (the slug is checked by the server), else the list of its teams
      const team = params.get('team');
      if (isPerTeam(r)) {
        if (team === null || team === '') setDialog({ kind: 'team-signins', runner: r });
        else {
          // the team's name comes from the runner's own list of teams (a runner open to every team lists none on the row); a slug it does not serve opens the list instead
          void fetchAgentAuthTeams(r.id).then(
            (res) => {
              const found = res.items.find((t) => t.slug === team);
              setDialog(found ? { kind: 'agent-signin', runner: r, team: { slug: found.slug, name: found.name } } : { kind: 'team-signins', runner: r });
            },
            () => setDialog({ kind: 'team-signins', runner: r }),
          );
        }
      }
      else if (hasAgentSignin(r) || (r.kind === 'server_agent' && (r.agent === 'claude-code' || r.agent === 'codex'))) setDialog({ kind: 'agent-signin', runner: r });
      else if (isPodAgent(r)) setDialog({ kind: 'signin', runner: r });
    }
    const next = new URLSearchParams(params);
    next.delete('signin');
    next.delete('team');
    setParams(next, { replace: true });
  }, [signinFor, q, params, setParams]);
  const fail = (e: unknown): void => {
    setNote(null);
    setError(message(e));
  };
  /**
   * A row can vanish (delete, adopt moves it): put keyboard focus on the page heading rather than let it fall to the page’s start. It waits for the
   * fresh list, because the closing dialog hands focus back to the button that opened it, and that button only goes away when the list is reloaded.
   */
  const listed = q.status === 'ok' ? q.data : null;
  const staleList = useRef<unknown>(null);
  const toHeading = (): void => {
    staleList.current = listed;
  };
  useEffect(() => {
    if (staleList.current === null || listed === null || listed === staleList.current || dialog !== null) return;
    staleList.current = null;
    heading.current?.focus();
  }, [listed, dialog]);
  const close = (): void => setDialog(null);

  // A pod that waits or moves is changing: look again every few seconds while any is, so the state line does not go stale.
  // Only while one is changing by itself (a pod that waits for the admin's word is not), and not while the tab is hidden: the page looks again when it comes back.
  // A pod runner without an uploaded file that waits for a sign-in is also looked at again: the pod's own pass says "signed in" a moment after the admin finished the sign-in here.
  const changing =
    listed !== null &&
    (Object.values(listed.placements).some(isChangingPlacement) || listed.runners.some((r) => isPodAgent(r) && r.uploadedAt === null && r.status === 'waiting_for_sign_in'));
  const reload = q.reload;
  useEffect(() => {
    if (!changing) return undefined;
    const visible = (): boolean => document.visibilityState !== 'hidden';
    const timer = setInterval(() => {
      if (visible()) reload();
    }, 8000);
    const back = (): void => {
      if (visible()) reload();
    };
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [changing, reload]);

  const working = useRef(new Set<string>());
  async function act(key: string, work: () => Promise<string>): Promise<void> {
    if (working.current.has(key)) return;
    working.current.add(key);
    setBusy(new Set(working.current));
    setError(null);
    try {
      say(await work());
      q.reload();
    } catch (e) {
      fail(e);
    } finally {
      working.current.delete(key);
      setBusy(new Set(working.current));
    }
  }

  return (
    <>
      <div className="rn-head">
        <PageHeader
          title="Runners"
          headingRef={heading}
          description="A runner is a place where bots run. You set each one up here once, choose which teams may use it, and a team lead picks it by name when editing a bot."
          actions={<button type="button" className="btn primary" onClick={() => setDialog({ kind: 'add' })} data-testid="runner-add">Add runner</button>}
        />
      </div>

      {error ? <Alert>{error}</Alert> : null}
      {/* one polite status line for every change, so a screen reader hears what happened */}
      <div className="rn-status" role="status" aria-live="polite" data-testid="runner-status">{note ? <p className="notice ok">{note}</p> : null}</div>

      {servers}

      <QueryView q={q}>
        {(data) => (
          <>
            {data.runners.length === 0 ? (
              <Empty onAdd={() => setDialog({ kind: 'add' })} />
            ) : (
              <section className="block" aria-labelledby="runners-list">
                <h2 className="bh" id="runners-list">Your runners <span className="cnt">{data.runners.length}</span></h2>
                <p className="rn-note">Each row is a summary. Press Manage for its switch, Test, teams, sign-in, network and Delete.</p>
                <details className="rn-gloss" data-testid="runner-glossary">
                  <summary>What do these words mean?</summary>
                  <dl>
                    <dt>Pod</dt>
                    <dd>A container this platform starts inside your cluster for one team, so the team&apos;s agent has a place of its own to work.</dd>
                    <dt>Bridge</dt>
                    <dd>A small program on one of your machines that starts an agent such as Claude Code or Codex for each run.</dd>
                    <dt>Gateway</dt>
                    <dd>An address a program answers on. A Hermes gateway is a Hermes you run yourself; an LLM gateway only answers questions through a model name.</dd>
                    <dt>ACP</dt>
                    <dd>The Agent Client Protocol: the way the bridge talks to an agent program.</dd>
                  </dl>
                </details>
                <ul className="rn-list" data-testid="runner-list">
                  {data.runners.map((r) => (
                    <RunnerRow
                      key={r.id}
                      runner={r}
                      placement={data.placements[r.id] ?? null}
                      busy={busy.has(r.id)}
                      onTest={() => {
                        if (r.kind === 'hermes_gateway') return setDialog({ kind: 'test', runner: r });
                        void act(r.id, async () => testWords(r, await testBotRunner(r.id)));
                      }}
                      onEdit={() => setDialog({ kind: 'edit', runner: r })}
                      onTeams={() => setDialog({ kind: 'teams', runner: r })}
                      onNode={() => setDialog({ kind: 'node', runner: r })}
                      network={data.network?.runners.find((n) => n.id === r.id) ?? null}
                      onNetwork={() => setDialog({ kind: 'network', runner: r })}
                      onFullAccess={() => setDialog({ kind: 'full-access', runner: r })}
                      onSignin={() => setDialog(isPerTeam(r) ? { kind: 'team-signins', runner: r } : { kind: hasAgentSignin(r) ? 'agent-signin' : 'signin', runner: r })}
                      onScope={() => setDialog({ kind: 'scope', runner: r })}
                      onDelete={() => setDialog({ kind: 'delete', runner: r })}
                      onSwitch={(on) => void act(r.id, async () => switchWords((await updateBotRunner(r.id, { enabled: on })).runner, on))}
                      onDefault={() =>
                        void act(r.id, async () => {
                          const makeIt = !r.isDefault;
                          await setDefaultBotRunner(makeIt ? r.id : null);
                          return defaultWords(makeIt ? r : null);
                        })
                      }
                    />
                  ))}
                </ul>
              </section>
            )}

            {data.network ? (
              <PodNetworkSection
                key={JSON.stringify(data.network.setting)}
                data={data.network}
                onSaved={(_next, text) => {
                  say(text);
                  q.reload();
                }}
              />
            ) : null}

            <OldSection items={data.old} onAdopt={(connection) => setDialog({ kind: 'adopt', connection })} />

            {dialog?.kind === 'add' ? (
              <AddRunnerDialog
                claudePodsAvailable={data.claudePodsAvailable}
                teams={data.teams}
                aliases={data.aliases}
                onClose={close}
                onDone={(r) => {
                  close();
                  say(addedWords(r));
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'edit' ? (
              <EditRunnerDialog
                runner={dialog.runner}
                aliases={data.aliases}
                onClose={close}
                onDone={(_r, text) => {
                  close();
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'teams' ? (
              <TeamsDialog
                runner={dialog.runner}
                teams={teamOptions(data.teams, dialog.runner.teams)}
                onClose={close}
                onDone={(r) => {
                  close();
                  say(teamsSavedWords(r));
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'node' ? (
              <NodeDialog
                runner={dialog.runner}
                onClose={close}
                onDone={(_r, text) => {
                  close();
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'signin' ? (
              <CredentialsDialog
                runner={data.runners.find((x) => x.id === dialog.runner.id) ?? dialog.runner}
                onClose={close}
                onChanged={(_r, text) => {
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'agent-signin' ? (
              <AgentSignInDialog
                runner={data.runners.find((x) => x.id === dialog.runner.id) ?? dialog.runner}
                {...(dialog.team ? { team: dialog.team } : {})}
                onClose={() => {
                  // a team's sign-in goes back to the list of the runner's teams
                  if (dialog.team) setDialog({ kind: 'team-signins', runner: dialog.runner });
                  else close();
                  q.reload(); // the runner's state moves when the page sees the agent signed in or out, which can be after the last change it was told of
                }}
                onChanged={(text) => {
                  say(text);
                  q.reload();
                }}
                onUseFile={() => setDialog({ kind: 'signin', runner: dialog.runner })}
              />
            ) : null}
            {dialog?.kind === 'team-signins' ? (
              <TeamSignInsDialog
                runner={data.runners.find((x) => x.id === dialog.runner.id) ?? dialog.runner}
                onClose={close}
                onTeam={(team) => setDialog({ kind: 'agent-signin', runner: dialog.runner, team })}
                onScope={() => setDialog({ kind: 'scope', runner: dialog.runner })}
              />
            ) : null}
            {dialog?.kind === 'scope' ? (
              <SignInScopeDialog
                runner={data.runners.find((x) => x.id === dialog.runner.id) ?? dialog.runner}
                onClose={close}
                onDone={(_r, text) => {
                  close();
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'network' ? (
              <NetworkDialog
                runner={dialog.runner}
                current={data.network?.runners.find((n) => n.id === dialog.runner.id) ?? NO_NETWORK(dialog.runner)}
                onClose={close}
                onDone={(_next, text) => {
                  close();
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'full-access' ? (
              <FullAccessDialog
                runner={data.runners.find((x) => x.id === dialog.runner.id) ?? dialog.runner}
                onClose={close}
                onDone={(_r, text) => {
                  close();
                  say(text);
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'test' ? (
              <TestDialog
                runner={dialog.runner}
                onClose={close}
                onTested={(r, ok, text) => {
                  say(testWords(r, { ok, error: ok ? null : text, status: ok ? 'ready' : 'not_set_up' }));
                  q.reload();
                }}
              />
            ) : null}
            {dialog?.kind === 'delete' ? (
              <DeleteDialog
                runner={dialog.runner}
                onClose={close}
                onDone={(r) => {
                  close();
                  say(`${r.label} was deleted.`);
                  q.reload();
                  toHeading();
                }}
              />
            ) : null}
            {dialog?.kind === 'adopt' ? (
              <AdoptDialog
                connection={dialog.connection}
                onClose={close}
                onDone={(r) => {
                  close();
                  say(`${r.label} is now a runner. ${teamsSavedWords(r)}`);
                  q.reload();
                  toHeading();
                }}
              />
            ) : null}
          </>
        )}
      </QueryView>
    </>
  );
}

function Empty({ onAdd }: { onAdd: () => void }) {
  return (
    <section className="block" aria-labelledby="runners-empty" data-testid="runner-empty">
      <h2 className="bh" id="runners-empty">No runner yet</h2>
      <div className="block-body">
        <p className="lede">Bots need a place to run. It takes three steps.</p>
        <ol className="rn-steps">
          <li><strong>Add a runner.</strong> Choose the kind: a Hermes you already run, the team Hermes pod, or an LLM gateway.</li>
          <li><strong>Choose the teams</strong> that may use it. A team that is not on the list cannot see it.</li>
          <li><strong>Make it the default</strong> if bots with no choice of their own should run there.</li>
        </ol>
        <button type="button" className="btn primary" onClick={onAdd}>Add runner</button>
      </div>
    </section>
  );
}

function OldSection({ items, onAdopt }: { items: OldConnection[]; onAdopt: (c: OldConnection) => void }) {
  return (
    <section className="block" aria-labelledby="runners-old" data-testid="runner-old">
      <h2 className="bh" id="runners-old">Older team connections <span className="cnt">{items.length}</span></h2>
      <div className="block-body">
        <p className="lede">
          Before runners existed, a team lead could connect a Hermes to their own team. Those connections still work. Adopting one turns it into a runner you own, so
          you can rotate its key in one place. Nothing changes for the bots that use it.
        </p>
        {items.length === 0 ? (
          <p className="faint" data-testid="runner-old-none">None left. Every old connection has been adopted.</p>
        ) : (
          <ul className="rn-list">
            {items.map((c) => (
              <li key={c.id} className="rn-row" data-testid="runner-old-row" data-connection={`${c.teamSlug}/${c.name}`}>
                <div className="rn-main">
                  <div className="rn-title"><strong className="rn-label">{c.name}</strong></div>
                  <div className="rn-meta"><span>{describeOld(c)}</span></div>
                  {c.baseUrl ? <div className="rn-detail mono">{c.baseUrl}</div> : null}
                  {c.adoptable ? null : <div className="rn-detail faint">{c.adoptableReason ?? 'This connection cannot be adopted yet.'}</div>}
                </div>
                <div className="rn-actions">
                  {c.adoptable ? (
                    <button type="button" className="btn sm" onClick={() => onAdopt(c)} aria-label={`Adopt ${c.name} of ${c.teamName}`} data-testid="runner-adopt">Adopt</button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
