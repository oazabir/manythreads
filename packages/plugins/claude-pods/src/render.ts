import { createHash } from 'node:crypto';
import type { PodAgent, PodRunnerInfo } from '@manythreads/sdk';
import { GIT_TOOLS, GIT_WRAPPER, POD_NETWORK_AGENT_HOSTS, PUBLISH_TOOL, RECORD_TOOLS, podNetworkHostProblem, whereYouRun } from '@manythreads/shared';
import { HOSTNAME_LABEL, isNodeLabelValue, MOVE_HELD_ANNOTATION, MOVING_ANNOTATION, NODE_ANNOTATION, type K8sObject } from '@manythreads/sdk/pods';
import { runMemoryMiB, type ClaudePodConfig } from './config.ts';

// Pure builders: the Kubernetes objects of one Claude Code runner, from plain values. No network, no clock, no randomness (the one generated secret, the bridge's key,
// is drawn by the caller and passed in), so every object can be asserted in a test. One runner is one pod PER TEAM (P26-21, agents-anywhere §9b): the runner is the sign-in (one `state` volume, one
// sign-in Secret, one keeper identity, shared by every team pod); everything else (Deployment, Service, bridge key, profiles, work volume, repository list, push and deploy mounts) belongs to one team.

export const BRIDGE_PORT = 8650;
/** The scratch folder of the repo-sync container: a memory volume that only that container mounts (deploy/images/agent-pod/repo-sync.sh). */
export const REPO_SYNC_SCRATCH = '/run/sync';
/** The list of repositories the bridge writes (from the controller's `PUT /internal/repos`) and the repo-sync container reads every few seconds. */
export const REPOS_FILE = '/run/repos/repos.txt';
/** Where the publisher container listens, and the folder the run container shares with it to reach it. */
export const PUBLISH_DIR = '/run/publish';
/** Where each team's push Secret is mounted in the publisher container (and nowhere else): `/etc/publisher-push/<team>/<project>`. */
export const PUSH_ROOT = '/etc/publisher-push';
export const PUBLISHER_UID = 1001;
/** Where a team's deployer kubeconfig Secret is mounted in the run container: `/etc/deployer/<team>/<key>`. Only a pod of one team gets it (see `deployMountsFor`). */
export const DEPLOY_ROOT = '/etc/deployer';
/** The pnpm store of the pod: one on the work volume (the same file system as the clones, so an install links files instead of copying them). */
export const PNPM_STORE = '/work/.pnpm-store';
/** The label that lets a pod reach the Kubernetes API (chart: claude-pods.yaml): the keeper's and the deployer's pod only. */
export const KUBE_API_LABEL = 'manythreads.io/kube-api';
export const COMPONENT = 'claude-pod';

// ---- closed internet (P47-10): the allow-list proxy a closed pod's web traffic goes through --------------------------------------------------------------------------------------
/** The proxy's Deployment and Service. Its component label differs from the pods' (`COMPONENT`), so the chart's pod policies never select it and the "runner is gone" sweep never touches it. */
export const EGRESS_PROXY_COMPONENT = 'claude-egress-proxy';
export const EGRESS_PROXY_NAME = 'claude-egress-proxy';
/** The ConfigMap that holds the list the proxy reads (the kubelet puts it at `EGRESS_ALLOW_FILE`; the proxy reads it again every few seconds, so a changed list needs no restart). */
export const EGRESS_ALLOW_MAP = 'claude-egress-allow';
export const EGRESS_PROXY_PORT = 3128;
export const EGRESS_ALLOW_FILE = '/etc/egress/allow.txt';
/** The pod label the chart's closed-internet policy selects (templates/claude-pods.yaml): a pod with it reaches the internet only through the proxy. */
export const EGRESS_LABEL = 'manythreads.io/egress';
export const EGRESS_CLOSED = 'closed';
/** A pod runner as the controller reads it says whether its pods are closed. */
export const isClosed = (runner: { network?: 'open' | 'closed' | undefined }): boolean => runner.network === 'closed';

/** Where a closed pod finds the proxy. */
export const egressProxyUrl = (cfg: Pick<ClaudePodConfig, 'namespace'>): string => `http://${EGRESS_PROXY_NAME}.${cfg.namespace}.svc:${EGRESS_PROXY_PORT}`;

/**
 * The names a closed pod reaches directly: itself, the cluster's own names and the platform's address (the policy lets the pod reach the server, and nothing else in the cluster). A name
 * outside the cluster goes through the proxy.
 */
export function noProxyFor(cfg: Pick<ClaudePodConfig, 'serverUrl'>): string {
  const names = ['localhost', '127.0.0.1', '::1', '.svc', '.cluster.local'];
  try {
    if (cfg.serverUrl !== '') names.push(new URL(cfg.serverUrl).hostname);
  } catch {
    // an address that does not parse stays out: the cluster's own suffixes above cover the in-cluster name
  }
  return [...new Set(names)].join(',');
}

/** The environment that sends a closed pod's web traffic through the proxy (both spellings: tools differ). */
export function proxyEnvFor(cfg: Pick<ClaudePodConfig, 'namespace' | 'serverUrl'>): { name: string; value: string }[] {
  const url = egressProxyUrl(cfg);
  const no = noProxyFor(cfg);
  return [
    { name: 'HTTPS_PROXY', value: url },
    { name: 'HTTP_PROXY', value: url },
    { name: 'https_proxy', value: url },
    { name: 'http_proxy', value: url },
    { name: 'NO_PROXY', value: no },
    { name: 'no_proxy', value: no },
  ];
}

/**
 * The sites the proxy lets through: what the admins allowed, plus the service of each agent that has a closed runner (a Claude Code pod must reach Claude, a Codex pod Codex, whatever was
 * ticked). Names that are not valid host names are dropped (a row written by hand cannot put one on the list), repeats are dropped, the order is fixed so an unchanged list renders the same.
 */
export function allowListFor(allowed: readonly string[], agents: ReadonlySet<PodAgent>): string[] {
  const out = new Set<string>();
  for (const h of allowed) if (podNetworkHostProblem(h) === null) out.add(h);
  for (const a of agents) for (const h of POD_NETWORK_AGENT_HOSTS[a]) out.add(h);
  return [...out].sort();
}

const proxyLabels = (): Record<string, string> => ({ 'app.kubernetes.io/name': 'manythreads', 'app.kubernetes.io/component': EGRESS_PROXY_COMPONENT, 'app.kubernetes.io/managed-by': MANAGED_BY });

export function buildEgressAllowMap(cfg: Pick<ClaudePodConfig, 'namespace'>, hosts: readonly string[]): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: EGRESS_ALLOW_MAP, namespace: cfg.namespace, labels: proxyLabels() },
    data: { 'allow.txt': `# The sites a closed pod may reach (written by the platform from Settings > Runners > Pod network; one per line).\n${hosts.join('\n')}${hosts.length > 0 ? '\n' : ''}` },
  };
}

export function buildEgressProxyService(cfg: Pick<ClaudePodConfig, 'namespace'>): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: EGRESS_PROXY_NAME, namespace: cfg.namespace, labels: proxyLabels() },
    spec: { selector: { 'app.kubernetes.io/component': EGRESS_PROXY_COMPONENT, 'app.kubernetes.io/managed-by': MANAGED_BY }, ports: [{ name: 'proxy', port: EGRESS_PROXY_PORT, targetPort: EGRESS_PROXY_PORT }] },
  };
}

/** One replica of the proxy (the same image as the pods, started as `egress-proxy.mjs`): no token, no volume but the list, a read-only root, its own non-root user. `replicas` 0 while no runner is closed. */
export function buildEgressProxyDeployment(cfg: Pick<ClaudePodConfig, 'namespace' | 'image' | 'runtimeClassName'>, replicas: number): K8sObject {
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: EGRESS_PROXY_NAME, namespace: cfg.namespace, labels: proxyLabels() },
    spec: {
      replicas,
      selector: { matchLabels: { 'app.kubernetes.io/component': EGRESS_PROXY_COMPONENT, 'app.kubernetes.io/managed-by': MANAGED_BY } },
      template: {
        metadata: { labels: proxyLabels() },
        spec: {
          automountServiceAccountToken: false,
          ...(cfg.runtimeClassName !== undefined && cfg.runtimeClassName !== '' ? { runtimeClassName: cfg.runtimeClassName } : {}),
          enableServiceLinks: false,
          terminationGracePeriodSeconds: 10,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          containers: [
            {
              name: 'proxy',
              image: cfg.image,
              imagePullPolicy: 'IfNotPresent',
              command: ['/usr/bin/tini', '--', 'node', '/opt/claude-pod/egress-proxy.mjs'],
              env: [
                { name: 'EGRESS_ALLOW_FILE', value: EGRESS_ALLOW_FILE },
                { name: 'EGRESS_PORT', value: String(EGRESS_PROXY_PORT) },
              ],
              ports: [{ name: 'proxy', containerPort: EGRESS_PROXY_PORT }],
              securityContext: { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' }, readOnlyRootFilesystem: true },
              readinessProbe: { tcpSocket: { port: EGRESS_PROXY_PORT }, initialDelaySeconds: 2, periodSeconds: 5 },
              livenessProbe: { tcpSocket: { port: EGRESS_PROXY_PORT }, initialDelaySeconds: 15, periodSeconds: 20, failureThreshold: 6 },
              resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { memory: '192Mi' } },
              volumeMounts: [{ name: 'allow', mountPath: '/etc/egress', readOnly: true }],
            },
          ],
          volumes: [{ name: 'allow', configMap: { name: EGRESS_ALLOW_MAP } }],
        },
      },
    },
  };
}
export const MANAGED_BY = 'manythreads-claude-pods';
/** The home of the agent's processes: one folder per team inside the shared state volume (the sign-in is the one thing the teams share, not the shell's home). */
export const homeDirFor = (team: string | null): string => (team === null ? '/state/home' : `/state/home/${team}`);
/** The bridge's own state (its session list): one folder per team, so two bridges never write one file. */
export const bridgeStateDirFor = (team: string | null): string => (team === null ? '/state/bridge' : `/state/bridge/${team}`);
/** The folder a runner's `claude` keeps its sign-in file in (a folder of the state volume, so a refreshed file survives a restart). */
export const CLAUDE_CONFIG_DIR = '/state/claude';
/** The same for a Codex runner (`CODEX_HOME`): `/state/codex/auth.json` is its sign-in file. */
export const CODEX_HOME_DIR = '/state/codex';
/** The file the Codex CLI keeps next to `auth.json` while it renews the tokens; the keeper does not copy anything while it exists. */
export const CODEX_LOCK_FILE = `${CODEX_HOME_DIR}/auth.lock`;

/**
 * A runner as the controller sees it: the catalog's row plus the tool its pod runs. A runner of kind `claude_cli` has no `agent` (or `claude`), a `codex_cli` runner has `codex`.
 * Everything that differs between the two lives in AGENTS below; nothing else in this file asks which tool it is.
 */
export type PodRunner = PodRunnerInfo & { agent?: PodAgent };

export interface AgentSpec {
  /** The start of every object name: `claude-<runner>`, `codex-<runner>`. */
  prefix: string;
  /** The sign-in file's name, and the key it has in the sign-in Secret. */
  file: string;
  /** The folder of the state volume that holds the sign-in file (the keeper mounts only this folder). */
  dir: string;
  /** The variable that tells the tool where its sign-in file is. */
  homeVar: string;
  /** The `agent` of a bridge profile. */
  profileAgent: 'claude-code' | 'codex';
  /** The ACP adapter the bridge starts for this agent (the agent pod image has it on PATH). */
  acpCommand: string;
  /** Who is running, in the note every run gets. */
  title: string;
}

export const AGENTS: Record<PodAgent, AgentSpec> = {
  claude: { prefix: 'claude', file: '.credentials.json', dir: CLAUDE_CONFIG_DIR, homeVar: 'CLAUDE_CONFIG_DIR', profileAgent: 'claude-code', acpCommand: 'claude-agent-acp', title: 'a shared Claude Code runner' },
  codex: { prefix: 'codex', file: 'auth.json', dir: CODEX_HOME_DIR, homeVar: 'CODEX_HOME', profileAgent: 'codex', acpCommand: 'codex-acp', title: 'a shared Codex runner' },
};
export const agentOf = (runner: { agent?: PodAgent | undefined }): PodAgent => runner.agent ?? 'claude';

export interface Names {
  /** Which tool the pod runs; decides the prefix of every name below. */
  agent: PodAgent;
  /** The runner's own name: `claude-<runner>` (`codex-<runner>`). A runner's shared objects (the state claim, the sign-in Secret, the keeper) keep it; before P26-21 it was also the one pod's name. */
  runnerBase: string;
  /** The team this pod serves (its slug), or null for the runner's old single pod (`runnerBase`). */
  team: string | null;
  /** The Deployment and the Service: `claude-<runner>-<team>` (`codex-<runner>-<team>`); `claude-<runner>` for the old single pod. */
  base: string;
  /** The runner's one state volume: the agent's home and sign-in, mounted by every team pod of the runner. */
  state: string;
  /**
   * A runner where each team signs in (P35-10): this team pod's own sign-in volume, `<base>-signin`, mounted at /state instead of `state`. Never `<base>-state`: that can spell
   * another runner's `<runnerBase>-state` (runner `a` with team `b`, and a runner called `a-b`).
   */
  signin: string;
  /** This pod's own work volume: the team's clones and files. */
  work: string;
  /** This pod's own bridge key. */
  key: string;
  /** The runner's sign-in Secret (written by the upload route, P19-06; the controller only reads whether it exists). Shared by the runner's pods. */
  credentials: string;
  /** The key of the sign-in file in that Secret: `.credentials.json` or `auth.json`. */
  file: string;
  /** This pod's bridge config: only this team's bots. */
  config: string;
  /** The keeper's ServiceAccount, Role and RoleBinding (P19-06), one set per runner. */
  keeper: string;
}

/**
 * A runner's name as a Kubernetes name. A runner name may hold "." and "_" and run to 63 characters; a Service name may not. A name that fits as it is stays as it is; any other
 * is cut, mapped to "-", and given six letters of its own hash so that two runners never share a name.
 */
export function slugForRunner(name: string): string {
  if (/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/.test(name)) return name;
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 6);
  const clean = name.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '');
  return `${clean === '' ? 'r' : clean}-${hash}`;
}

/** The longest name a team pod gets (its Deployment, Service and the `manythreads.io/pod` label, which is a label value: 63 characters at most; the claims and Secrets add a suffix to it). */
const POD_NAME_MAX = 60;

/**
 * The name of one team's pod: `claude-<runner>-<team>`. A name that is too long for a Service and a label is cut and given six letters of the hash of the runner's and the team's names,
 * so two pairs never share a name by being cut the same way. (Two different pairs may still spell the same plain name, for example runner `a` with team `b-c` and runner `a-b` with
 * team `c`; the controller refuses to touch an object that carries another runner's id, see `foreign` in reconcile.ts.)
 */
export function podBaseFor(agent: PodAgent, runnerName: string, teamSlug: string): string {
  const prefix = AGENTS[agent].prefix;
  const plain = `${prefix}-${slugForRunner(runnerName)}-${teamSlug}`;
  if (plain.length <= POD_NAME_MAX && /^[a-z0-9-]+$/.test(plain) && !plain.endsWith('-')) return plain;
  const hash = createHash('sha256').update(`${runnerName}\u0000${teamSlug}`).digest('hex').slice(0, 6);
  const runner = slugForRunner(runnerName).slice(0, 22).replace(/-+$/, '');
  const team = teamSlug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 16).replace(/^-+|-+$/g, '') || 't';
  return `${prefix}-${runner}-${team}-${hash}`;
}

/**
 * The names of a runner's objects. A Claude runner's are `claude-<runner>…`, a Codex runner's `codex-<runner>…`, so a Claude and a Codex runner never share an object
 * (the two prefixes differ, whatever the runner names are). With a team, the pod's own objects carry the team (`claude-<runner>-<team>`, `-work`, `-key`, `-config`) and the runner's shared
 * ones (`-state`, `-credentials`, `-keeper`) do not. Without a team: the names of the one pod a runner had before P26-21 (the migration looks for them).
 */
export function namesFor(runnerName: string, agent: PodAgent = 'claude', teamSlug: string | null = null): Names {
  const spec = AGENTS[agent];
  const runnerBase = `${spec.prefix}-${slugForRunner(runnerName)}`;
  const base = teamSlug === null ? runnerBase : podBaseFor(agent, runnerName, teamSlug);
  return { agent, runnerBase, team: teamSlug, base, state: `${runnerBase}-state`, signin: `${base}-signin`, work: `${base}-work`, key: `${base}-key`, credentials: `${runnerBase}-credentials`, file: spec.file, config: `${base}-config`, keeper: `${runnerBase}-keeper` };
}

/** The labels of an object a team's pod owns, on top of the runner's. */
export const teamLabels = (team: { id: string; slug: string }): Record<string, string> => ({ 'manythreads.io/team': team.slug, 'manythreads.io/team-id': team.id });

/** The team a pod serves. The placeholder pod of a runner no team uses yet (an admin signs in first) has the id `none` and the slug `default`. */
export interface PodTeam {
  id: string;
  slug: string;
}
export const PLACEHOLDER_TEAM: PodTeam = { id: 'none', slug: 'default' };

/** The runner as one team's pod sees it: this team's bots and no other team's (the pod's profiles, repositories, push and deploy mounts are built from this and nothing else). */
export function runnerForTeam(runner: PodRunner, team: PodTeam): PodRunner {
  return { ...runner, teams: [team], bots: runner.bots.filter((b) => b.teamId === team.id) };
}

export function labelsFor(runner: Pick<PodRunnerInfo, 'id' | 'name'>, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'app.kubernetes.io/name': 'manythreads',
    'app.kubernetes.io/component': COMPONENT,
    'app.kubernetes.io/managed-by': MANAGED_BY,
    'manythreads.io/runner': runner.name,
    'manythreads.io/runner-id': runner.id,
    ...extra,
  };
}

/** The labels of an object one team's pod owns: the runner's, and the team's (the team is the one on the sub-runner `runnerForTeam` made). */
export function ownLabels(runner: PodRunner, names: Names, extra: Record<string, string> = {}): Record<string, string> {
  return labelsFor(runner, { ...(names.team !== null ? teamLabels({ id: runner.teams[0]?.id ?? PLACEHOLDER_TEAM.id, slug: names.team }) : {}), ...extra });
}

/** The name of a bot's profile in the bridge: `<team>--<bot>`. The rule the bridge is asked by is the same, `{team}--{bot}`. */
export const profileName = (teamSlug: string, botSlug: string): string => `${teamSlug}--${botSlug}`;

/** What a repository of a project looks like to the sync step. */
export interface RepoToSync {
  teamSlug: string;
  name: string;
  origin: string;
  branch?: string;
}

/** The note appended after a bot's own definition in every run: where it runs and what it must leave alone. */
export interface InstructionOptions {
  /** The pod runs the agent pod image over ACP: the shared repository of record, the pnpm store and the browser exist. */
  acp?: boolean;
  /** The path of this bot's kubeconfig (the deployer bot of a one-team pod). */
  kubeconfig?: string | null;
  /** The agent (Claude Code or Codex) runs commands without asking in this pod (the runner's full-access switch, P35-01). */
  fullAccess?: boolean;
  /** The run container's memory limit in MiB (capped at the chart's maximum), said in the "Where you run" text. */
  memoryMiB?: number;
  /** The pod's internet is closed (P47-10): only the sites an admin allowed answer. */
  closedNetwork?: boolean;
}

export function instructionsFor(teamSlug: string, botSlug: string, mayPublish = false, agent: PodAgent = 'claude', extra: InstructionOptions = {}): string {
  // The one "Where you run" text (shared with the servers' bridge and the Hermes run prompt): the folders, the repository of record, `mt-git` or git, `mt-publish`, the deployer's kube context.
  const where = whereYouRun({
    place: 'agent_pod',
    agent,
    teamSlug,
    botSlug,
    mayPublish,
    kubeconfig: typeof extra.kubeconfig === 'string' ? extra.kubeconfig : null,
    browser: extra.acp === true,
    ...(extra.memoryMiB !== undefined ? { memoryMiB: extra.memoryMiB } : {}),
  });
  return [
    `Your runner is ${AGENTS[agent].title}.`,
    where,
    'Post your answer and reports with the manythreads tools, not by writing files for people to find.',
    ...(extra.acp === true ? ['Install packages with `pnpm install --frozen-lockfile`; the pod keeps one package store for all clones. There is no database in this pod, so run only tests that need none.'] : []),
    ...(extra.fullAccess === true
      ? [
          extra.closedNetwork === true
            ? 'Your commands run without a question in this pod (the pod is the sandbox): the pod reaches the platform and the sites an admin allowed, and no other address. Still keep to your own folders, and never touch /state, /etc/bridge or the environment.'
            : 'Your commands run without a question in this pod (the pod is the sandbox): the pod reaches the platform and the internet on port 443 and no other address in the cluster. Still keep to your own folders, and never touch /state, /etc/bridge or the environment.',
        ]
      : []),
    ...(extra.closedNetwork === true ? ['Your network is closed: only the sites an admin allowed can be reached, through the pod\'s proxy. A site that is not allowed answers "403 Blocked by the pod network allow list"; do not try to get around it, say which site you need so an admin can allow it.'] : []),
  ].join('\n');
}

// GIT_WRAPPER, GIT_TOOLS, RECORD_TOOLS and PUBLISH_TOOL are the shared ones (packages/shared/src/runners/where-you-run.ts), also used by a server's bridge.
export { GIT_WRAPPER, GIT_TOOLS, RECORD_TOOLS, PUBLISH_TOOL };

/** The pod has a publisher container: it is turned on and the platform's address is known. */
export const publisherOn = (cfg: ClaudePodConfig): boolean => cfg.publisher.enabled && cfg.serverUrl !== '';

/** `team slug` + `bot slug` of the bots whose definition grants `tasks.pull_request`, as one key per bot. */
export const publisherKey = (teamSlug: string, botSlug: string): string => `${teamSlug}/${botSlug}`;

/** Which bots of the pod are the team's deployer, and the Secret each team's kubeconfig comes from. Both empty: no kubeconfig anywhere in the pod. */
export interface DeployPlan {
  /** `team slug/bot slug` of the bots that hold the deployer login. */
  bots: ReadonlySet<string>;
  mounts: readonly { teamSlug: string; secret: string; key: string }[];
}
const NO_DEPLOY: DeployPlan = { bots: new Set(), mounts: [] };

/** Where a team's kubeconfig lies in the run container. */
export const kubeconfigPath = (teamSlug: string, key: string): string => `${DEPLOY_ROOT}/${teamSlug}/${key}`;

export function buildBridgeConfig(cfg: ClaudePodConfig, runner: PodRunner, publishers: ReadonlySet<string> = new Set(), deploy: DeployPlan = NO_DEPLOY, names: Pick<Names, 'team'> = { team: null }): string {
  const profiles: Record<string, unknown> = {};
  const publishing = publisherOn(cfg);
  const agent = agentOf(runner);
  const spec = AGENTS[agent];
  const acp = cfg.driver === 'acp';
  // A pod serves one team (P26-21): its profiles are that team's bots and no other team's. A runner that still names two teams is a bug in the caller, never a pod to build.
  if (new Set(runner.bots.map((b) => b.teamId)).size > 1) throw new Error('a pod serves one team: build a pod per team (runnerForTeam)');
  // Full access is per team pod (agents-anywhere §9b): the pod is the sandbox (non-root, its NetworkPolicy and egress proxy, no host mounts) and holds nothing of another team. Claude Code
  // and Codex alike (P35-01); the stand-in image (not ACP) never gets it.
  const fullAccess = acp && runner.fullAccess === true;
  // A runner with no bot yet still needs one profile: the bridge's sign-in works on the profile of an agent, and an admin signs in before any bot is placed.
  const bots = runner.bots.length > 0 ? runner.bots : [{ teamId: '', teamSlug: 'default', botSlug: 'default' }];
  for (const b of bots) {
    const key = publisherKey(b.teamSlug, b.botSlug);
    const mayPublish = publishing && publishers.has(key);
    const mount = deploy.bots.has(key) ? deploy.mounts.find((m) => m.teamSlug === b.teamSlug) : undefined;
    const kubeconfig = mount ? kubeconfigPath(b.teamSlug, mount.key) : null;
    const where = runner.bots.length > 0 ? `/work/${b.teamSlug}/${b.botSlug}` : '/work';
    // the adapter and the sign-in folder (the Runners page signs the agent in and out through the bridge); the stand-in image has neither
    const driven = acp ? { driver: 'acp', acp: { command: spec.acpCommand }, authHome: spec.dir } : {};
    const tools = acp ? { npm_config_store_dir: PNPM_STORE, PLAYWRIGHT_BROWSERS_PATH: '/ms-playwright' } : {};
    const kube = kubeconfig !== null ? { KUBECONFIG: kubeconfig } : {};
    // a closed pod's agent and every command it runs reach the web through the allow-list proxy (the bridge hands a child only the variables its profile names)
    const net = isClosed(runner) ? Object.fromEntries(proxyEnvFor(cfg).map((e) => [e.name, e.value])) : {};
    profiles[runner.bots.length > 0 ? profileName(b.teamSlug, b.botSlug) : 'default'] =
      agent === 'codex'
        ? {
            agent: 'codex',
            ...driven,
            workdir: where,
            modelAliases: cfg.codexModelAliases,
            // the machine's model and effort (P35-11): the effort wins over the bot's own, an alias above still maps the bot's model
            ...(cfg.codexModel !== '' ? { model: cfg.codexModel } : {}),
            ...(cfg.codexEffort !== '' ? { effort: cfg.codexEffort } : {}),
            // The runner's switch (an admin's; on by default): the bridge also needs the run not to say no. The bridge's other key, "allowed", is for a server and is never written here.
            ...(fullAccess ? { fullAccess: true } : {}),
            ...(mayPublish && acp ? { publish: true } : {}),
            // No `extraAllowedTools`: that list is Claude Code's. Codex runs with its own sandbox and approval policy, set by the bridge's driver.
            env: { CODEX_HOME: CODEX_HOME_DIR, HOME: homeDirFor(names.team), ...tools, ...kube, ...net },
            instructions: instructionsFor(b.teamSlug, b.botSlug, mayPublish, 'codex', { acp, kubeconfig, fullAccess, memoryMiB: runMemoryMiB(cfg.resources), closedNetwork: isClosed(runner) }),
          }
        : {
            agent: 'claude-code',
            ...driven,
            workdir: where,
            modelAliases: cfg.modelAliases,
            extraAllowedTools: [...GIT_TOOLS, ...(acp ? RECORD_TOOLS : []), ...(mayPublish ? [PUBLISH_TOOL] : [])],
            // the same switch as Codex's: `bypassPermissions` without `restricted` (the bridge's adapter), only when the run does not say no
            ...(fullAccess ? { fullAccess: true } : {}),
            ...(mayPublish && acp ? { publish: true } : {}),
            env: { CLAUDE_CONFIG_DIR, HOME: homeDirFor(names.team), DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', ...tools, ...kube, ...net },
            instructions: instructionsFor(b.teamSlug, b.botSlug, mayPublish, 'claude', { acp, kubeconfig, fullAccess, memoryMiB: runMemoryMiB(cfg.resources), closedNetwork: isClosed(runner) }),
          };
  }
  return JSON.stringify({ profiles, maxConcurrentRuns: runner.maxConcurrent ?? cfg.defaultConcurrency }, null, 2);
}

/** One entry per clone the runner's bots need: the platform's list of projects, per bot of the team. Sent to the bridge as JSON and written into the ConfigMap as lines. */
export function reposFor(runner: PodRunner, repos: readonly RepoToSync[]): { team: string; bot: string; project: string; branch: string | null; origin: string }[] {
  return runner.bots.flatMap((b) => repos.filter((r) => r.teamSlug === b.teamSlug).map((r) => ({ team: b.teamSlug, bot: b.botSlug, project: r.name, branch: r.branch ?? null, origin: r.origin })));
}

export function buildConfigMap(cfg: ClaudePodConfig, runner: PodRunner, names: Names, repos: readonly RepoToSync[], publishers: ReadonlySet<string> = new Set(), deploy: DeployPlan = NO_DEPLOY): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'ConfigMap',
    metadata: { name: names.config, namespace: cfg.namespace, labels: ownLabels(runner, names) },
    data: {
      'config.json': buildBridgeConfig(cfg, runner, publishers, deploy, names),
      // one line per clone for the sync step: <team> <bot> <project> <branch or -> <https address>
      'repos.txt': reposFor(runner, repos).map((r) => `${r.team} ${r.bot} ${r.project} ${r.branch ?? '-'} ${r.origin}`).join('\n') + '\n',
    },
  };
}

export function buildKeySecret(cfg: ClaudePodConfig, runner: PodRunner, names: Names, apiKey: string): K8sObject {
  return { apiVersion: 'v1', kind: 'Secret', metadata: { name: names.key, namespace: cfg.namespace, labels: ownLabels(runner, names) }, type: 'Opaque', stringData: { 'api-key': apiKey } };
}

export function buildPvc(cfg: ClaudePodConfig, runner: PodRunnerInfo, name: string, size: string, node: string | null = null, extraLabels: Record<string, string> = {}): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'PersistentVolumeClaim',
    metadata: { name, namespace: cfg.namespace, labels: labelsFor(runner, extraLabels), ...(isNodeLabelValue(node) ? { annotations: { [NODE_ANNOTATION]: node } } : {}) },
    spec: { accessModes: ['ReadWriteOnce'], storageClassName: cfg.storageClass, resources: { requests: { storage: size } } },
  };
}

export function buildService(cfg: ClaudePodConfig, runner: PodRunner, names: Names): K8sObject {
  return {
    apiVersion: 'v1',
    kind: 'Service',
    metadata: { name: names.base, namespace: cfg.namespace, labels: ownLabels(runner, names) },
    spec: { selector: { 'manythreads.io/pod': names.base }, ports: [{ name: 'bridge', port: BRIDGE_PORT, targetPort: BRIDGE_PORT }] },
  };
}

/**
 * The keeper's identity (P19-06): a ServiceAccount, and a Role that can get and patch this runner's one sign-in Secret and nothing else. Only the keeper container mounts its token.
 * Plain `Role`/`RoleBinding` in the pods namespace; the controller needs `create`, `get` and `patch` on those kinds there (chart: claude-pods.yaml).
 */
export function buildKeeperRbac(cfg: ClaudePodConfig, runner: PodRunnerInfo, names: Names): K8sObject[] {
  const meta = (name: string): K8sObject['metadata'] => ({ name, namespace: cfg.namespace, labels: labelsFor(runner) });
  return [
    { apiVersion: 'v1', kind: 'ServiceAccount', metadata: meta(names.keeper), automountServiceAccountToken: false },
    { apiVersion: 'rbac.authorization.k8s.io/v1', kind: 'Role', metadata: meta(names.keeper), rules: [{ apiGroups: [''], resources: ['secrets'], resourceNames: [names.credentials], verbs: ['get', 'patch'] }] },
    {
      apiVersion: 'rbac.authorization.k8s.io/v1',
      kind: 'RoleBinding',
      metadata: meta(names.keeper),
      roleRef: { apiGroup: 'rbac.authorization.k8s.io', kind: 'Role', name: names.keeper },
      subjects: [{ kind: 'ServiceAccount', name: names.keeper, namespace: cfg.namespace }],
    },
  ];
}

export interface DeploymentOptions {
  replicas: number;
  node?: string | null;
  moving?: boolean;
  held?: string | null;
  /** The id of the stored sign-in upload; a new one rolls the pod so it starts from the new file. */
  uploadId?: string | null;
  /** The push Secret of each team on the runner (decision E2): mounted in the publisher container and nowhere else. Empty or absent: no token is mounted. */
  pushSecrets?: readonly { teamSlug: string; secret: string }[];
  /**
   * The pod holds a sign-in Secret (an upload, the old way): the keeper, its ServiceAccount and the mount of the Secret exist only then. A runner signed in through the Runners page
   * keeps its sign-in in the state volume and has no keeper. Absent: true (the old shape).
   */
  keeper?: boolean;
  /**
   * The pod mounts the uploaded sign-in Secret and its start-up step copies the file into the state volume. Absent: the same as `keeper`. A runner's pods all do it when the runner has an upload, but
   * only one of them (`keeper`) runs the keeper container that writes a renewed file back.
   */
  signinFile?: boolean;
  /** The kubeconfig Secrets mounted in the run container (one team's deployer; see `deployPlanFor`). Empty or absent: none. */
  deployMounts?: readonly { teamSlug: string; secret: string; key: string }[];
  /** A hash of the bridge's profiles (config.json). The bridge reads them once at start, so a changed set rolls the pod; the repository list is not part of it. */
  profilesSha?: string | null;
  /**
   * The claim mounted at /state: the runner's shared `state` (absent: that one), or the team's own `signin` claim on a runner where each team signs in (P35-10). A change of it
   * changes the pod template, so the pod restarts on the new volume.
   */
  stateClaim?: string;
}

/** The Secret of a team's push tokens made by the Hermes pods' controller (`hermes-<team>-push`, one key per project): the same name rule as there, so the two pod kinds read one Secret. */
export function pushSecretName(team: { id: string; slug: string }, disambiguate = false): string {
  const slug = team.slug.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'team';
  return disambiguate ? `hermes-${slug.slice(0, 30)}-${team.id.replace(/-/g, '').slice(0, 8)}-push` : `hermes-${slug}-push`;
}

const NO_PRIVILEGE = { allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'] }, seccompProfile: { type: 'RuntimeDefault' } } as const;

export function buildDeployment(cfg: ClaudePodConfig, runner: PodRunner, names: Names, opts: DeploymentOptions): K8sObject {
  if (new Set(runner.bots.map((b) => b.teamId)).size > 1) throw new Error('a pod serves one team: build a pod per team (runnerForTeam)');
  const spec = AGENTS[names.agent];
  const codex = names.agent === 'codex';
  const keeper = opts.keeper !== false;
  const signinFile = opts.signinFile ?? keeper;
  const deployMounts = [...(opts.deployMounts ?? [])].sort((a, b) => a.teamSlug.localeCompare(b.teamSlug));
  // The pod may reach the Kubernetes API (the chart's second policy): only the keeper's pod and the deployer's pod.
  // A closed pod (P47-10) carries the label the chart's closed-internet policy selects, and its containers that reach the web get the proxy's address.
  const closed = isClosed(runner);
  const net = closed ? proxyEnvFor(cfg) : [];
  const podLabels = ownLabels(runner, names, { 'manythreads.io/pod': names.base, ...(keeper || deployMounts.length > 0 ? { [KUBE_API_LABEL]: 'true' } : {}), ...(closed ? { [EGRESS_LABEL]: EGRESS_CLOSED } : {}) });
  const acp = cfg.driver === 'acp';
  const node = isNodeLabelValue(opts.node) ? opts.node : null;
  const publishing = publisherOn(cfg);
  const pushSecrets = publishing ? [...(opts.pushSecrets ?? [])].sort((a, b) => a.teamSlug.localeCompare(b.teamSlug)) : [];
  const annotations: Record<string, string> = {};
  if (opts.moving === true && node !== null) annotations[MOVING_ANNOTATION] = node;
  if (isNodeLabelValue(opts.held)) annotations[MOVE_HELD_ANNOTATION] = opts.held;
  return {
    apiVersion: 'apps/v1',
    kind: 'Deployment',
    metadata: { name: names.base, namespace: cfg.namespace, labels: ownLabels(runner, names), ...(Object.keys(annotations).length > 0 ? { annotations } : {}) },
    spec: {
      replicas: opts.replicas,
      // both volumes are ReadWriteOnce: the old pod lets go of them before the new one starts
      strategy: { type: 'Recreate' },
      selector: { matchLabels: { 'manythreads.io/pod': names.base } },
      template: {
        metadata: {
          labels: podLabels,
          ...(opts.uploadId || opts.profilesSha ? { annotations: { ...(opts.uploadId ? { 'manythreads.io/upload-id': opts.uploadId } : {}), ...(opts.profilesSha ? { 'manythreads.io/profiles-sha': opts.profilesSha } : {}) } } : {}),
        },
        spec: {
          // no ServiceAccount token in the pod: neither the bridge nor a bot can talk to the Kubernetes API with the pod's identity
          // The pod's own token stays off. Only the keeper container mounts one (a projected volume below), for the ServiceAccount that can patch the sign-in Secret.
          automountServiceAccountToken: false,
          ...(keeper ? { serviceAccountName: names.keeper } : {}),
          // gVisor (or another sandbox runtime) when the chart names one (claudePod.runtimeClassName, decision E22); the same for a Claude and a Codex pod
          ...(cfg.runtimeClassName !== undefined && cfg.runtimeClassName !== '' ? { runtimeClassName: cfg.runtimeClassName } : {}),
          ...(node !== null ? { nodeSelector: { [HOSTNAME_LABEL]: node } } : {}),
          enableServiceLinks: false,
          terminationGracePeriodSeconds: 30,
          securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
          initContainers: [
            {
              // The kubelet creates a volume's folders owned by root. This step only makes the folders and hands them to the run user; it copies the sign-in file
              // in when the volume has none yet (byte for byte, mode 0600), and touches nothing else.
              name: 'prepare',
              image: cfg.image,
              imagePullPolicy: 'IfNotPresent',
              command: [
                'sh',
                '-c',
                `install -d -o 1000 -g 1000 -m 0700 ${spec.dir} /state/home /state/bridge ${homeDirFor(names.team)} ${bridgeStateDirFor(names.team)} && install -d -o 1000 -g 1000 -m 0755 /work${acp ? ` ${PNPM_STORE}` : ''}` +
                  (signinFile
                    ? // the file is copied when the volume has none, or when the Secret holds a newer upload (its upload-id differs from the one the volume last took)
                      ` && if [ -f /creds/${spec.file} ] && { [ ! -f ${spec.dir}/${spec.file} ] || [ "$(cat /creds/upload-id 2>/dev/null)" != "$(cat ${spec.dir}/.upload-id 2>/dev/null)" ]; }; then` +
                      ` install -o 1000 -g 1000 -m 0600 /creds/${spec.file} ${spec.dir}/${spec.file} && install -o 1000 -g 1000 -m 0600 /creds/upload-id ${spec.dir}/.upload-id; fi`
                    : ''),
              ],
              securityContext: { runAsNonRoot: false, runAsUser: 0, allowPrivilegeEscalation: false, capabilities: { drop: ['ALL'], add: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER'] }, seccompProfile: { type: 'RuntimeDefault' } },
              resources: { limits: { memory: '64Mi' } },
              volumeMounts: [
                { name: 'state', mountPath: '/state' },
                { name: 'work', mountPath: '/work' },
                ...(signinFile ? [{ name: 'creds', mountPath: '/creds', readOnly: true }] : []),
              ],
            },
          ],
          containers: [
            {
              name: 'bridge',
              image: cfg.image,
              imagePullPolicy: 'IfNotPresent',
              command: ['/usr/bin/tini', '--', 'node', '/opt/bridge/bridge.mjs', '--config', '/etc/bridge/config.json', '--listen', `0.0.0.0:${BRIDGE_PORT}`, '--state-dir', bridgeStateDirFor(names.team), '--repos-file', REPOS_FILE],
              ports: [{ name: 'bridge', containerPort: BRIDGE_PORT }],
              env: [
                { name: 'AGENT_BRIDGE_API_KEY', valueFrom: { secretKeyRef: { name: names.key, key: 'api-key' } } },
                { name: 'HOME', value: homeDirFor(names.team) },
                { name: spec.homeVar, value: spec.dir },
                // A Codex process in a pod loses OPENAI_API_KEY (an API key would go around the platform's model gateway): the bridge reads this switch.
                ...(codex ? [{ name: 'MANYTHREADS_BRIDGE_IN_POD', value: '1' }] : []),
                ...net,
              ],
              securityContext: { ...NO_PRIVILEGE, readOnlyRootFilesystem: true },
              // /health wants the key, which a probe cannot carry: the port answering is the signal
              readinessProbe: { tcpSocket: { port: BRIDGE_PORT }, initialDelaySeconds: 3, periodSeconds: 5, failureThreshold: 12 },
              livenessProbe: { tcpSocket: { port: BRIDGE_PORT }, initialDelaySeconds: 30, periodSeconds: 20, failureThreshold: 6 },
              resources: cfg.resources,
              volumeMounts: [
                { name: 'state', mountPath: '/state' },
                { name: 'work', mountPath: '/work' },
                { name: 'tmp', mountPath: '/tmp' },
                // a browser needs more shared memory than a container gets by default
                ...(acp ? [{ name: 'dshm', mountPath: '/dev/shm' }] : []),
                { name: 'config', mountPath: '/etc/bridge', readOnly: true },
                // the controller's repository list lands here (the bridge writes it, the repo-sync container reads it)
                { name: 'repos', mountPath: '/run/repos' },
                // the socket the `mt-publish` command talks to; the publisher container owns the other end. No token, no Secret and no push folder is mounted in this container.
                ...(publishing ? [{ name: 'publish', mountPath: PUBLISH_DIR }] : []),
                // the deployer's kubeconfig (a pod of one team): readable by every bot of the pod, because they all run as one user; only the deployer's profile names it in KUBECONFIG
                ...deployMounts.map((d, i) => ({ name: `deployer-${i}`, mountPath: `${DEPLOY_ROOT}/${d.teamSlug}`, readOnly: true })),
              ],
            },
            ...(keeper
              ? [
            {
              // Copies a renewed sign-in file back into its Secret (keeper.mjs). Reads the sign-in folder read-only; has the one Kubernetes token in the pod.
              name: 'keeper',
              image: cfg.image,
              imagePullPolicy: 'IfNotPresent',
              command: ['node', '/opt/claude-pod/keeper.mjs'],
              env: [
                { name: 'KEEPER_NAMESPACE', value: cfg.namespace },
                { name: 'KEEPER_SECRET', value: names.credentials },
                // The keeper's defaults are the Claude runner's; a Codex runner names its own file, the Secret's key for it, and the lock file it waits for.
                ...(codex ? [{ name: 'KEEPER_KIND', value: 'codex' }, { name: 'KEEPER_FILE', value: `${spec.dir}/${spec.file}` }, { name: 'KEEPER_KEY', value: spec.file }, { name: 'KEEPER_LOCK', value: CODEX_LOCK_FILE }] : []),
              ],
              securityContext: { ...NO_PRIVILEGE, readOnlyRootFilesystem: true },
              resources: { requests: { cpu: '5m', memory: '24Mi' }, limits: { memory: '96Mi' } },
              volumeMounts: [
                { name: 'state', mountPath: spec.dir, subPath: spec.dir.replace('/state/', ''), readOnly: true },
                { name: 'keeper-token', mountPath: '/var/run/secrets/keeper', readOnly: true },
              ],
            },
              ]
              : []),
            {
              // Clones and fetches the projects of the teams on the list into /work. It has no Kubernetes token and no access to the sign-in folder.
              name: 'repo-sync',
              image: cfg.image,
              imagePullPolicy: 'IfNotPresent',
              command: ['sh', '/opt/claude-pod/repo-sync.sh'],
              env: [
                { name: 'HOME', value: '/tmp' },
                { name: 'REPO_SYNC_SCRATCH', value: REPO_SYNC_SCRATCH },
                ...net,
              ],
              securityContext: { ...NO_PRIVILEGE, readOnlyRootFilesystem: true },
              resources: { requests: { cpu: '10m', memory: '32Mi' }, limits: { memory: '256Mi' } },
              volumeMounts: [
                { name: 'work', mountPath: '/work' },
                { name: 'tmp', mountPath: '/tmp' },
                // the one place this container writes that the bot's container cannot: /work and /tmp are shared with the bot, which writes them as the same user, so a git config
                // or a state file kept there could be changed under the script's feet (repo-sync.sh makes its private git folder here)
                { name: 'repo-sync-scratch', mountPath: REPO_SYNC_SCRATCH },
                { name: 'config', mountPath: '/etc/bridge', readOnly: true },
                { name: 'repos', mountPath: '/run/repos', readOnly: true },
              ],
            },
            ...(publishing
              ? [
                  {
                    // The publisher (P19-09): pushes a bot's branch and opens its pull request. The only container that mounts a team's push Secret. It has its own user, a read-only root, the work
                    // volume read-only and no Kubernetes token; it learns which team and bot a request comes from by asking the platform with the run's own token, never from the request.
                    name: 'publisher',
                    image: cfg.image,
                    imagePullPolicy: 'IfNotPresent',
                    command: ['node', '/opt/claude-pod/publisher.mjs', 'serve'],
                    env: [
                      { name: 'PUBLISHER_SERVER_URL', value: cfg.serverUrl },
                      { name: 'HOME', value: '/tmp' },
                      ...net,
                    ],
                    securityContext: { ...NO_PRIVILEGE, readOnlyRootFilesystem: true, runAsNonRoot: true, runAsUser: PUBLISHER_UID, runAsGroup: PUBLISHER_UID },
                    resources: cfg.publisher.resources,
                    volumeMounts: [
                      { name: 'work', mountPath: '/work', readOnly: true },
                      { name: 'publish', mountPath: PUBLISH_DIR },
                      { name: 'publisher-tmp', mountPath: '/tmp' },
                      ...pushSecrets.map((p, i) => ({ name: `push-${i}`, mountPath: `${PUSH_ROOT}/${p.teamSlug}`, readOnly: true })),
                    ],
                  },
                ]
              : []),
          ],
          volumes: [
            { name: 'state', persistentVolumeClaim: { claimName: opts.stateClaim ?? names.state } },
            { name: 'work', persistentVolumeClaim: { claimName: names.work } },
            { name: 'tmp', emptyDir: { sizeLimit: acp ? '2Gi' : '512Mi' } },
            { name: 'config', configMap: { name: names.config } },
            { name: 'repos', emptyDir: { sizeLimit: '8Mi' } },
            { name: 'repo-sync-scratch', emptyDir: { medium: 'Memory', sizeLimit: '4Mi' } },
            ...(publishing
              ? [
                  { name: 'publish', emptyDir: { sizeLimit: '1Mi' } },
                  // the publisher's scratch space (a private copy of one token file per request, removed at the end); memory, so no token reaches a disk
                  { name: 'publisher-tmp', emptyDir: { medium: 'Memory', sizeLimit: '32Mi' } },
                  // optional: the Secret exists only once a lead has saved a token for a project of the team. Files are readable by the publisher's user; no other container mounts them.
                  ...pushSecrets.map((p, i) => ({ name: `push-${i}`, secret: { secretName: p.secret, defaultMode: 0o444, optional: true } })),
                ]
              : []),
            ...(acp ? [{ name: 'dshm', emptyDir: { medium: 'Memory', sizeLimit: cfg.shmSize } }] : []),
            ...deployMounts.map((d, i) => ({ name: `deployer-${i}`, secret: { secretName: d.secret, defaultMode: 0o444, optional: true } })),
            ...(keeper
              ? [
                  {
                    name: 'keeper-token',
                    projected: {
                      sources: [
                        { serviceAccountToken: { path: 'token', expirationSeconds: 3600 } },
                        { configMap: { name: 'kube-root-ca.crt', items: [{ key: 'ca.crt', path: 'ca.crt' }] } },
                      ],
                    },
                  },
                ]
              : []),
            // optional: the Secret exists only once an admin has uploaded a sign-in file
            ...(signinFile ? [{ name: 'creds', secret: { secretName: names.credentials, defaultMode: 0o400, optional: true } }] : []),
          ],
        },
      },
    },
  };
}
