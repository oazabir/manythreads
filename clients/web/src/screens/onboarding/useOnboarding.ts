import { useEffect, useRef } from 'react';
import type { LlmAliasTest, OnboardingState } from '@manythreads/shared';
import { fetchWorkspaceHttps } from '../../api/endpoints';
import { fetchSetupView } from '../../api/views';
import { whenContentDrawn } from '../../app/firstContent';
import { useSession } from '../../app/session';
import { useQuery } from '../../app/useQuery';
import { forgetHttpsAttention, readHttpsProblems } from './httpsFact';
import { readSetupFacts } from './setupFacts';
import { onboardingSteps, type OnboardingSummary, type RunnerFact } from './steps';

/*
 * Reads the facts the setup checklist is derived from in one request (`/api/views/setup`: the server reads each from the page that owns it) and hands
 * them to the pure `onboardingSteps`. Once the card was put away the answer holds only the checklist's own state. Anything that changes a fact calls
 * `announceOnboardingChange()` so the card and the wizard read again.
 */

const CHANGED = 'mt:onboarding-changed';
const HTTPS_CHANGED = 'mt:onboarding-https-changed';
/** Reads the Domain & HTTPS checks again (they run live, so this is only for the button that asks for it). */
export const announceHttpsRecheck = (): void => {
  forgetHttpsAttention();
  window.dispatchEvent(new Event(HTTPS_CHANGED));
};
export const announceOnboardingChange = (): void => {
  window.dispatchEvent(new Event(CHANGED));
};

/** A model alias that is connected to a model. */
export interface BoundAlias {
  alias: string;
  model: string;
  /** The name of the provider (and so the key) the alias runs on; null when the model string carries its own or the provider is gone. */
  provider: string | null;
}

export type OnboardingView =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | {
      status: 'ok';
      summary: OnboardingSummary;
      tests: LlmAliasTest[];
      aliases: BoundAlias[];
      reload: () => void;
      hasProviders: boolean;
      state: OnboardingState;
      /** What the steps that do work need to show: the organization, the runners, the teams made from which templates. */
      facts: WizardFacts;
    };

/** The raw facts the panels draw from, beside the summary the pure logic derives. */
export interface WizardFacts {
  workspace: { name: string; slug: string; timeZone: string | null };
  runners: RunnerFact[];
  teams: Array<{ id: string; slug: string; name: string; template: string | null }>;
  madeTemplates: string[];
}

export function useOnboarding(mode: 'wizard' | 'card'): OnboardingView {
  const session = useSession();
  // the card is not needed to show a conversation: it waits for the messages (P51)
  const view = useQuery(`ob-view:${mode}`, () => (mode === 'card' ? whenContentDrawn() : Promise.resolve()).then(() => fetchSetupView(mode)).then(readSetupFacts));

  // The Domain & HTTPS checks decide whether step 4 is done. Both the page and the card read them (the count is kept for ten minutes), so they agree.
  const https = useQuery(`ob-https:${mode}`, () => readHttpsProblems(fetchWorkspaceHttps));

  const reloadRef = useRef(view.reload);
  const reloadHttpsRef = useRef(https.reload);
  useEffect(() => {
    reloadRef.current = view.reload;
    reloadHttpsRef.current = https.reload;
  });
  useEffect(() => {
    const on = (): void => reloadRef.current();
    const onHttps = (): void => reloadHttpsRef.current();
    window.addEventListener(HTTPS_CHANGED, onHttps);
    window.addEventListener(CHANGED, on);
    return () => {
      window.removeEventListener(CHANGED, on);
      window.removeEventListener(HTTPS_CHANGED, onHttps);
    };
  }, []);

  // A question put to Brain, and a first delivery, are answered later and nobody on the page announces it: while one is waiting, read again every few seconds.
  const waiting = view.status === 'ok' && view.data.waiting;
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(announceOnboardingChange, 5000);
    return () => window.clearInterval(id);
  }, [waiting]);

  if (view.status === 'error') return { status: 'error', error: view.error };
  if (view.status !== 'ok') return { status: 'loading' };
  const f = view.data;
  const madeTemplates = f.teams.flatMap((t) => (t.template ? [t.template] : []));
  const summary = onboardingSteps({
    workspaceName: f.workspace.name,
    enabledSignInProviders: f.signInProviders,
    llmProviders: f.llmProviders,
    boundAliases: f.aliases.map((a) => a.alias),
    tests: f.tests,
    teams: f.teams.map((t) => ({ id: t.id, slug: t.slug, name: t.name })),
    teamBots: f.teamBots,
    projects: f.projects,
    runners: f.runners,
    secure: window.location.protocol === 'https:',
    httpsAttention: https.status === 'ok' ? (https.data?.n ?? null) : null,
    httpsProblems: https.status === 'ok' ? (https.data?.titles ?? []) : [],
    state: f.state,
    palette: session.person.appearance.palette,
    adminRunners: f.adminRunners,
    connectedServers: f.connectedServers,
    templates: f.templates,
    madeTemplates,
    launchAnswered: f.launchAnswered,
    deliveryDone: f.deliveryDone,
  });
  const facts: WizardFacts = { workspace: f.workspace, runners: f.adminRunners, teams: f.teams, madeTemplates };
  return { status: 'ok', summary, tests: f.tests, aliases: f.aliases, reload: view.reload, hasProviders: f.llmProviders > 0, state: f.state, facts };
}
