import {
  ErrorEnvelope,
  GetWorkspaceResponse,
  ListBotRunnersResponse,
  ListBotServersResponse,
  ListBotsResponse,
  ListLlmAliasTestsResponse,
  ListLlmAliasesResponse,
  ListLlmProvidersResponse,
  ListOidcProvidersResponse,
  ListProjectsResponse,
  ListRunnersResponse,
  ListTasksResponse,
  ListTeamsResponse,
  ListTemplatesResponse,
  ListThreadRunsResponse,
  OnboardingStateResponse,
  SETUP_MAX_TEAMS,
  type LlmAliasTest,
  type OnboardingState,
  type SetupViewResponse,
} from '@manythreads/shared';
import type { z } from 'zod';
import { ApiError } from '../../api/client';
import type { RunnerFact } from './steps';
import type { BoundAlias, WizardFacts } from './useOnboarding';

/** What the setup view answered, as the facts the checklist is derived from. */
export interface SetupFacts {
  state: OnboardingState;
  workspace: WizardFacts['workspace'];
  adminRunners: RunnerFact[];
  connectedServers: number;
  templates: number;
  signInProviders: number;
  llmProviders: number;
  aliases: BoundAlias[];
  tests: LlmAliasTest[];
  teams: WizardFacts['teams'];
  teamBots: Record<string, Array<{ slug: string; status?: string }>>;
  projects: number;
  runners: number;
  /** The Brain question's thread has a run that ended with an answer; null when no question was asked. */
  launchAnswered: boolean | null;
  /** A card made since the first delivery was started carries a pull request; null when none was started. */
  deliveryDone: boolean | null;
  /** An answer or a delivery is awaited: worth reading again soon. */
  waiting: boolean;
}

const NOTHING = {
  workspace: { name: '', slug: '', timeZone: null },
  adminRunners: [],
  connectedServers: 0,
  templates: 0,
  signInProviders: 0,
  llmProviders: 0,
  aliases: [],
  tests: [],
  teams: [],
  teamBots: {},
  projects: 0,
  runners: 0,
  launchAnswered: null,
  deliveryDone: null,
  waiting: false,
} satisfies Omit<SetupFacts, 'state'>;

export function readSetupFacts(view: SetupViewResponse): SetupFacts {
  const parts = new Map(view.parts.map((p) => [p.key, p]));
  /** One read of the view, checked as if it had been asked for alone; a refused or missing one is the error it would have been. */
  const need = <S extends z.ZodType>(key: string, schema: S): z.infer<S> => {
    const part = parts.get(key);
    if (!part || part.status !== 200) {
      const envelope = ErrorEnvelope.safeParse(part?.body);
      throw new ApiError(envelope.success ? { code: envelope.data.error.code, message: envelope.data.error.message, status: part?.status ?? 0 } : { code: 'internal', message: 'The setup checklist could not be read.', status: part?.status ?? 0 });
    }
    const parsed = schema.safeParse(part.body);
    if (!parsed.success) throw new ApiError({ code: 'bad_response', status: 200, message: 'The server sent a response this app does not understand.' });
    return parsed.data;
  };

  const { state } = need('state', OnboardingStateResponse);
  // the card of a checklist that was put away: the view stopped at the state
  if (!parts.has('workspace')) return { state, ...NOTHING };

  const { workspace } = need('workspace', GetWorkspaceResponse);
  const providerList = need('providers', ListLlmProvidersResponse).providers;
  const providers = new Map(providerList.map((p) => [p.id as string, p.name]));
  const teams = need('teams', ListTeamsResponse).teams.map((t) => ({ id: t.id as string, slug: t.slug, name: t.name, template: t.template }));
  const read = teams.slice(0, SETUP_MAX_TEAMS).map((t) => t.slug);
  const launchRoot = state.launch?.messageId ?? null;
  const deliveryAt = state.marks.find((m) => m.step === 'delivery' && m.kind === 'started')?.markedAt ?? null;
  const launchAnswered = launchRoot === null ? null : need('launchRuns', ListThreadRunsResponse).runs.some((r) => r.state === 'done');
  const deliveryDone =
    deliveryAt === null
      ? null
      : read.some((slug) => {
          // a team whose board cannot be read has delivered nothing that can be seen
          const part = parts.get(`tasks:${slug}`);
          const tasks = part?.status === 200 ? ListTasksResponse.safeParse(part.body) : null;
          return tasks?.success === true && tasks.data.items.some((t) => t.pullRequest !== null && t.createdAt >= deliveryAt);
        });

  return {
    state,
    workspace: { name: workspace.name, slug: workspace.slug, timeZone: workspace.timeZone },
    adminRunners: need('adminRunners', ListBotRunnersResponse).items.map((x): RunnerFact => ({ id: x.id as string, name: x.name, kind: x.kind, enabled: x.enabled, status: x.status, isDefault: x.isDefault })),
    connectedServers: need('servers', ListBotServersResponse).items.filter((x) => x.status === 'connected').length,
    templates: need('templates', ListTemplatesResponse).templates.length,
    signInProviders: need('oidc', ListOidcProvidersResponse).providers.filter((p) => p.enabled).length,
    llmProviders: providerList.length,
    aliases: need('aliases', ListLlmAliasesResponse).aliases.map((a) => ({ alias: a.alias as string, model: a.model as string, provider: providers.get(a.providerId ?? '') ?? null })),
    tests: need('tests', ListLlmAliasTestsResponse).tests,
    teams,
    teamBots: Object.fromEntries(read.map((slug) => [slug, need(`bots:${slug}`, ListBotsResponse).bots.map((b) => ({ slug: b.slug, status: b.status }))])),
    projects: read.reduce((n, slug) => n + need(`projects:${slug}`, ListProjectsResponse).items.length, 0),
    runners: read.reduce((n, slug) => n + need(`runners:${slug}`, ListRunnersResponse).items.length, 0),
    launchAnswered,
    deliveryDone,
    waiting: (launchRoot !== null && launchAnswered !== true) || (deliveryAt !== null && deliveryDone !== true),
  };
}
