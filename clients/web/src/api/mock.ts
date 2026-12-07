import {
  AcceptInvitationResponse,
  AuthenticatedSession,
  CreateInvitationResponse,
  ChangePasswordRequest,
  CreateOidcProviderRequest,
  GetInvitationResponse,
  GetSessionResponse,
  ListSessionsResponse,
  ListTemplatesResponse,
  NavChannelDirectory,
  OidcProvider,
  TeamTemplate,
  acceptInvitationRoute,
  addTeamMemberRoute,
  applyTeamTemplateRoute,
  archiveTeamRoute,
  assignTeamTagRoute,
  bootstrapWorkspaceRoute,
  changePasswordRoute,
  checkBootstrapRoute,
  createHermesConnectionRoute,
  adoptConnectionRoute,
  createBotRunnerRoute,
  deleteBotRunnerRoute,
  listBotRunnersRoute,
  putClaudeCredentialsRoute,
  removeClaudeCredentialsRoute,
  checkClaudeSigninRoute,
  claudeRunnerUsageRoute,
  inspectClaudeCredentials,
  inspectCodexCredentials,
  codexPlanLabelFrom,
  CODEX_PLAN_LABEL_HEADER,
  CREDENTIALS_TERMS_HEADER,
  CREDENTIALS_SIGNINS_HEADER,
  listLlmAliasesRoute,
  listOldConnectionsRoute,
  listRunnerNodesRoute,
  setBotRunnerTeamsRoute,
  setDefaultBotRunnerRoute,
  setRunnerNodeRoute,
  getPodNetworkRoute,
  putPodNetworkRoute,
  setRunnerNetworkRoute,
  POD_NETWORK_GROUPS,
  cleanPodNetwork,
  podNetworkProblem,
  effectivePodNetwork,
  testBotRunnerRoute,
  updateBotRunnerRoute,
  createProjectRoute,
  deleteProjectRoute,
  listProjectsRoute,
  removePushCredentialRoute,
  setPushCredentialRoute,
  testPushCredentialRoute,
  updateProjectRoute,
  createInvitationRoute,
  deleteHermesConnectionRoute,
  listHermesConnectionsRoute,
  testHermesConnectionRoute,
  updateHermesConnectionRoute,
  createOidcProviderRoute,
  createTeamInvitationRoute,
  createTeamRoute,
  createTeamTagRoute,
  deleteOidcProviderRoute,
  deleteTeamTagRoute,
  disableOidcProviderRoute,
  enableOidcProviderRoute,
  getInvitationRoute,
  getSessionRoute,
  getTeamRoute,
  getTeamRosterRoute,
  getWorkspaceRoute,
  listOidcMethodsRoute,
  listOidcProvidersRoute,
  listSessionsRoute,
  listTeamInvitationsRoute,
  listTeamTagsRoute,
  listTeamsRoute,
  listTemplatesRoute,
  listWorkspaceMembersRoute,
  navChannelDirectoryRoute,
  removeTeamMemberRoute,
  renameTeamRoute,
  requestEmailVerificationRoute,
  requestPasswordResetRoute,
  resetPasswordRoute,
  revokeSessionRoute,
  setTeamMemberRoleRoute,
  beginTotpRoute,
  confirmTotpRoute,
  getMfaRoute,
  signInWithPasswordRoute,
  signOutEverywhereRoute,
  signOutRoute,
  testOidcProviderRoute,
  unarchiveTeamRoute,
  unassignTeamTagRoute,
  updateAccountRoute,
  updateOidcProviderRoute,
  updateWorkspaceMemberRoute,
  updateWorkspaceRoute,
  verifyEmailRoute,
  type ErrorCode,
  type OidcProviderKind,
  type TeamRole,
  type WorkspaceRole,
} from '@manythreads/shared';
import type { Transport } from './client';
import { installConnectionsMock } from './mock-connections';
import { installInboxMock } from './mock-inbox';
import { installPersonalMock } from './mock-personal';
import { installRoutinesMock } from './mock-routines';
import { installSharesMock } from './mock-shares';
import { installPersonConnectionsMock } from './mock-person-connections';
import { installSetupMock } from './mock-setup';
import { installTerminalMock } from './mock-terminal';
import { installWorkshopMock } from './mock-workshop';
import { installReplayMock } from './mock-replay';

/*
 * Mock transport (P2-10a, kept on the real shared schemas in P2-10b). Enabled with `?mock=1` (remembered for the tab)
 * or VITE_MANYTHREADS_MOCK=1. It answers the same routes the server does, with the same response shapes, so every
 * screen renders without a server; it is the offline screenshot path. The real server is the reference: when a route
 * changes, change it here too (mock.test.ts parses every fixture with the shared schemas).
 *
 *   ?mock=1                     signed in as Omar
 *   ?mock=1&as=nadia            signed in as another persona (omar nadia rafi sameera tariq priya lena)
 *   ?mock=1&anon=1              signed out (sign-in screen)
 *   ?mock=1&providers=google,microsoft   which OIDC providers exist and are enabled
 *   ?mock=1&teams=none          no teams yet (empty state)
 * Password for every persona: MOCK_PASSWORD. Bootstrap and invitation tokens `used` and `expired` answer 410.
 */

export const MOCK_PASSWORD = 'correct-horse-battery';
const LATENCY_MS = 40;

const WORKSPACE_ID = '00000000-0000-7000-8000-00000000a001';
const uuid = (kind: string, n: number): string => `00000000-0000-7000-8000-0000000${kind}${String(n).padStart(4, '0')}`;
const NOW = '2026-10-01T14:02:00.000Z';

type Person = { id: string; name: string; email: string; role: WorkspaceRole; joinedAt: string };
const person = (n: number, name: string, email: string, role: WorkspaceRole): Person => ({ id: uuid('c', n), name, email, role, joinedAt: '2026-09-20T09:00:00.000Z' });

const PEOPLE: Person[] = [
  person(1, 'Omar Al Zabir', 'omar@kahf.co', 'owner'),
  person(2, 'Nadia R.', 'nadia@kahf.co', 'member'),
  person(3, 'Rafi K.', 'rafi@kahf.co', 'member'),
  person(4, 'Sameera A.', 'sameera@kahf.co', 'member'),
  person(5, 'Tariq H.', 'tariq@kahf.co', 'member'),
  person(6, 'Priya S.', 'priya@kahf.co', 'member'),
  person(7, 'Lena M.', 'lena@partner.example', 'guest'),
];

type BotSpec = { slug: string; name: string; role: string; automation?: boolean };
const BRAIN: BotSpec = { slug: 'brain', name: 'Brain', role: 'Team memory. Answers from what the team did and wrote.' };
const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const bot = (name: string, role: string, automation = false): BotSpec => ({ slug: slugOf(name), name, role, ...(automation ? { automation } : {}) });

type TemplateSpec = { id: string; name: string; description: string; channels: string[]; board: string; columns: string[]; bots: BotSpec[]; roleTags: string[] };
const SPECS: TemplateSpec[] = [
  {
    id: 'engineering', name: 'Engineering', description: 'Ship and run software. Dev chat, releases, incidents, alerts and a daily standup.',
    channels: ['#general', '#dev', '#releases', '#incidents', '#alerts', '#standup'], board: 'Engineering board', columns: ['Open', 'In progress', 'Verify', 'Waiting on a person', 'Done'],
    bots: [BRAIN, bot('Orchestrator', 'Breaks a goal into tasks and hands them to the right bot.'), bot('Coder', "Owns a task's branch and writes the change."), bot('Reviewer', 'Reviews pull requests and flags risk.'), bot('Tester', 'Writes and runs tests.'), bot('Deploy', 'Ships releases; production deploys wait for a person.'), bot('Standup relay', 'Collects updates and posts the daily standup.', true), bot('Alert triage', 'Groups and classifies alerts.')],
    roleTags: ['role:on-call', 'role:release-manager', 'role:reviewer'],
  },
  {
    id: 'customer-support', name: 'Customer support', description: 'Answer customers from the manuals and escalate what needs a person.',
    channels: ['#support', '#escalations', '#enquiries', '#kb-updates'], board: 'Support queue', columns: ['New', 'Waiting on customer', 'Escalated', 'Resolved'],
    bots: [BRAIN, bot('Support responder', 'Drafts replies from the manuals knowledge base.'), bot('Enquiry bot', 'Handles the sales inbox.'), bot('Escalation router', 'Routes sev1 tickets to the on-call person.', true), bot('KB gardener', 'Keeps the knowledge base fresh.')],
    roleTags: ['role:support-agent'],
  },
  {
    id: 'marketing', name: 'Marketing', description: 'Campaigns, content, social and analytics.',
    channels: ['#campaigns', '#content', '#social', '#analytics', '#brand'], board: 'Content calendar', columns: ['Idea', 'Draft', 'Review', 'Scheduled', 'Published'],
    bots: [BRAIN, bot('Content drafter', 'Drafts pages and posts for review.'), bot('Social scheduler', 'Queues approved posts.', true), bot('Analytics digest', 'Posts the weekly numbers.'), bot('Brand reviewer', 'Checks drafts against the brand guide.')],
    roleTags: ['role:content-lead'],
  },
  {
    id: 'product-design', name: 'Product design', description: 'Design, feedback, specs and critique.',
    channels: ['#design', '#feedback', '#specs', '#critique'], board: 'Design board', columns: ['Backlog', 'Exploring', 'Review', 'Shipped'],
    bots: [BRAIN, bot('Spec writer', 'Turns notes into specs.'), bot('Feedback synthesiser', 'Clusters feedback.'), bot('Design critique', 'Gives a first-pass critique.'), bot('Figma watcher', 'Posts design changes.', true)],
    roleTags: [],
  },
  {
    id: 'research', name: 'Research', description: 'Papers, experiments, notes and a reading group.',
    channels: ['#papers', '#experiments', '#notes', '#reading-group'], board: 'Experiments', columns: ['Idea', 'Running', 'Analysing', 'Written up'],
    bots: [BRAIN, bot('Literature scout', 'Finds new papers.'), bot('Summariser', 'Summarises a paper.'), bot('Experiment tracker', 'Tracks runs.'), bot('Citation checker', 'Checks references.')],
    roleTags: [],
  },
];

const definitionOf = (spec: TemplateSpec): TeamTemplate =>
  TeamTemplate.parse({
    id: spec.id,
    name: spec.name,
    description: spec.description,
    version: 1,
    channels: spec.channels.map((name) => ({ name, purpose: `${spec.name} · ${name.slice(1)}` })),
    board: { name: spec.board, columns: spec.columns },
    bots: spec.bots,
    roleTags: spec.roleTags,
    teamMd: `# ${spec.name}\n`,
  });

type TeamState = {
  id: string;
  slug: string;
  name: string;
  template: string | null;
  archivedAt: string | null;
  members: Array<{ personId: string; role: TeamRole }>;
  /** tag name -> person ids holding it */
  tags: Map<string, Set<string>>;
};
type InvitationState = { id: string; token: string; teamSlug: string | null; teamRole: TeamRole; email: string; role: 'admin' | 'member' | 'guest'; invitedBy: string; expiresAt: string; acceptedAt: string | null };

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'team';

class MockHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly path?: string[],
  ) {
    super(message);
  }
}

export type MockOptions = { as?: string; anon?: boolean; providers?: string[]; noTeams?: boolean; latencyMs?: number };

type Ctx = { params: Record<string, string>; query: URLSearchParams; body: Record<string, unknown>; raw: string; headers: Record<string, string> };
type Reply = { status: number; body: unknown };
const created = (body: unknown): Reply => ({ status: 201, body });

export function createMockTransport(options: MockOptions = {}): Transport {
  const people = PEOPLE.map((p) => ({ ...p }));
  let counter = 0;
  const nextId = (kind: string): string => uuid(kind, ++counter);

  const teams: TeamState[] = [];
  const addTeam = (slug: string, name: string, template: string | null, members: Array<[string, TeamRole]>, tags: Record<string, string[]>): TeamState => {
    const t: TeamState = {
      id: uuid('b', teams.length + 1), slug, name, template, archivedAt: null,
      members: members.map(([key, role]) => ({ personId: people.find((p) => p.email.startsWith(`${key}@`))!.id, role })),
      tags: new Map(Object.entries(tags).map(([tag, keys]) => [tag, new Set(keys.map((k) => people.find((p) => p.email.startsWith(`${k}@`))!.id))])),
    };
    teams.push(t);
    return t;
  };
  if (!options.noTeams) {
    addTeam('engineering', 'Engineering', 'engineering', [['omar', 'lead'], ['nadia', 'member'], ['rafi', 'member'], ['priya', 'member']], { 'role:release-manager': ['nadia'], 'role:on-call': ['rafi'], 'role:reviewer': [] });
    addTeam('customer-support', 'Customer support', 'customer-support', [['sameera', 'member']], { 'role:support-agent': ['sameera'] });
    addTeam('marketing', 'Marketing', 'marketing', [['tariq', 'lead'], ['priya', 'member']], { 'role:content-lead': ['tariq'] });
  }
  const invitations: InvitationState[] = [];

  let workspaceName = 'Kahf Software';
  let selfSignup = false;
  let passwordForMembers = true;
  let voiceTranscripts = true;
  let mfaRequired = false;
  /** Per-person passwords changed in this tab; everyone else still has MOCK_PASSWORD. */
  const passwords = new Map<string, string>();
  const passwordOf = (p: Person): string => passwords.get(p.id) ?? MOCK_PASSWORD;
  let currentId: string | null = options.anon ? null : (people.find((p) => p.id === uuid('c', ['omar', 'nadia', 'rafi', 'sameera', 'tariq', 'priya', 'lena'].indexOf(options.as ?? 'omar') + 1))?.id ?? people[0]!.id);
  let sessions = [
    { id: uuid('f', 1), label: 'Chrome on macOS', current: true, createdAt: '2026-10-01T08:00:00.000Z', lastSeenAt: NOW, expiresAt: '2026-10-31T08:00:00.000Z' },
    { id: uuid('f', 2), label: 'Safari on iPhone', current: false, createdAt: '2026-09-28T18:40:00.000Z', lastSeenAt: '2026-09-30T18:40:00.000Z', expiresAt: '2026-10-28T18:40:00.000Z' },
    { id: uuid('f', 3), label: 'Firefox on Linux', current: false, createdAt: '2026-09-20T07:15:00.000Z', lastSeenAt: '2026-09-27T07:15:00.000Z', expiresAt: '2026-10-20T07:15:00.000Z' },
  ];
  const failures = new Map<string, number>();

  // OIDC providers
  const providers: OidcProvider[] = [];
  const makeProvider = (kind: OidcProviderKind, input: { clientId: string; allowedDomains: string[]; tenantId?: string; issuer?: string; enabled: boolean }): OidcProvider => {
    const issuer = kind === 'google' ? 'https://accounts.google.com' : kind === 'microsoft' ? `https://login.microsoftonline.com/${input.tenantId ?? ''}/v2.0` : (input.issuer ?? '');
    const broken = issuer.includes('broken');
    const id = nextId('e');
    return OidcProvider.parse({
      id, kind,
      label: kind === 'google' ? 'Google' : kind === 'microsoft' ? 'Microsoft' : 'Company SSO',
      clientId: input.clientId, issuer, tenantId: kind === 'microsoft' ? (input.tenantId ?? null) : null,
      allowedDomains: input.allowedDomains,
      enabled: input.enabled && !broken,
      disabledReason: broken ? `Could not read the discovery document at ${issuer}/.well-known/openid-configuration: connection refused. The provider stays disabled.` : null,
      hasSecret: true,
      callbackUrl: 'https://manythreads.example/api/auth/oidc/callback',
      lastTest: broken
        ? { ok: false, message: `Could not read the discovery document at ${issuer}: connection refused.`, checkedAt: NOW }
        : { ok: true, message: 'Discovery passed.', checkedAt: NOW },
      createdAt: NOW, updatedAt: NOW,
    });
  };
  for (const kind of (options.providers ?? ['google']) as OidcProviderKind[]) {
    providers.push(makeProvider(kind, { clientId: kind === 'google' ? '847213-9kd.apps.googleusercontent.com' : 'app-registration', allowedDomains: ['kahf.co'], tenantId: '2f6a1c1e-5d3b-4e8a-9c41-7b0d2a9e3f10', issuer: 'https://sso.kahf.co', enabled: true }));
  }

  const me = (): Person => {
    const p = people.find((x) => x.id === currentId);
    if (!p) throw new MockHttpError(401, 'unauthenticated', 'Sign in required');
    return p;
  };
  const isAdmin = (p: Person) => p.role === 'owner' || p.role === 'admin';
  const methods = () => [
    { kind: 'password' as const, label: 'Password' },
    ...providers.filter((p) => p.enabled).map((p) => ({ kind: p.kind, label: p.label })),
  ];
  const sessionBody = () => {
    const p = me();
    return AuthenticatedSession.parse({
      authenticated: true,
      person: { id: p.id, name: p.name, email: p.email },
      workspace: { id: WORKSPACE_ID, name: workspaceName },
      role: p.role,
      teams: teams.flatMap((t) => {
        const m = t.members.find((x) => x.personId === p.id);
        return m ? [{ slug: t.slug, name: t.name, role: m.role }] : [];
      }),
      methods: methods(),
      expiresAt: '2026-10-31T08:00:00.000Z',
    });
  };
  const teamOf = (slug: string | undefined): TeamState => {
    const t = teams.find((x) => x.slug === slug);
    const p = me();
    if (!t) {
      if (isAdmin(p)) throw new MockHttpError(404, 'not_found', 'No such team.');
      throw new MockHttpError(403, 'forbidden', 'You do not have access to this team.');
    }
    if (!isAdmin(p) && !t.members.some((m) => m.personId === p.id)) throw new MockHttpError(403, 'forbidden', 'You do not have access to this team.');
    return t;
  };
  const manage = (t: TeamState): void => {
    const p = me();
    if (!isAdmin(p) && t.members.find((m) => m.personId === p.id)?.role !== 'lead') throw new MockHttpError(403, 'forbidden', 'Only a team lead or a workspace admin can do that.');
    if (t.archivedAt) throw new MockHttpError(409, 'conflict', 'This team is archived. Restore it first.');
  };
  const requireAdmin = (): void => {
    if (!isAdmin(me())) throw new MockHttpError(404, 'not_found', 'Not found.');
  };
  const definition = (t: TeamState) => (t.template ? definitionOf(SPECS.find((s) => s.id === t.template)!) : null);
  const teamDetail = (t: TeamState) => ({
    id: t.id, workspaceId: WORKSPACE_ID, slug: t.slug, name: t.name, template: t.template, templateDefinition: definition(t), archivedAt: t.archivedAt,
    createdAt: '2026-09-24T09:30:00.000Z', updatedAt: '2026-09-24T09:30:00.000Z',
    myRole: t.members.find((m) => m.personId === currentId)?.role ?? null, memberCount: t.members.length,
  });
  const teamSummary = (t: TeamState) => {
    const { templateDefinition: _d, ...rest } = teamDetail(t);
    void _d;
    return rest;
  };
  const rosterMember = (t: TeamState, personId: string) => {
    const p = people.find((x) => x.id === personId)!;
    const m = t.members.find((x) => x.personId === personId)!;
    return {
      personId: p.id, actorId: uuid('d', Number(p.id.slice(-4))), displayName: p.name, email: p.email, workspaceRole: p.role, role: m.role,
      tags: [...t.tags].filter(([, holders]) => holders.has(personId)).map(([tag]) => tag), joinedAt: p.joinedAt,
    };
  };
  const tagBody = (t: TeamState, name: string) => ({ name, roleId: uuid('e', 100 + [...t.tags.keys()].indexOf(name)), holders: [...(t.tags.get(name) ?? [])] });
  const invitationBody = (i: InvitationState) => ({
    id: uuid('9', Number(i.id.slice(-4))), workspaceId: WORKSPACE_ID, teamId: i.teamSlug ? (teams.find((t) => t.slug === i.teamSlug)?.id ?? null) : null,
    email: i.email, role: i.role, grant: i.teamSlug ? { teamRole: i.teamRole } : {}, invitedBy: me().id, expiresAt: i.expiresAt, acceptedAt: i.acceptedAt, createdAt: NOW,
  });
  const newInvitation = (teamSlug: string | null, email: string, role: InvitationState['role'], teamRole: TeamRole): InvitationState => {
    const n = invitations.length + 1;
    const inv: InvitationState = { id: uuid('9', n), token: `mock-invite-token-${n}-abcdefghij`, teamSlug, teamRole, email, role, invitedBy: me().name, expiresAt: '2026-10-08T14:02:00.000Z', acceptedAt: null };
    invitations.push(inv);
    return inv;
  };

  type Handler = (c: Ctx) => unknown;
  const table: Array<{ method: string; re: RegExp; keys: string[]; handler: Handler }> = [];
  const on = (route: { method: string; path: string }, handler: Handler) => {
    const keys: string[] = [];
    const re = new RegExp(`^${route.path.replace(/:([A-Za-z_]+)/g, (_m, k: string) => (keys.push(k), '([^/]+)'))}$`);
    table.push({ method: route.method, re, keys, handler });
  };
  const gone = (what: string): never => {
    throw new MockHttpError(410, 'gone', what);
  };
  const providerOf = (id: string | undefined): OidcProvider => {
    const p = providers.find((x) => x.id === id);
    if (!p) throw new MockHttpError(404, 'not_found', 'No such provider.');
    return p;
  };
  const replaceProvider = (next: OidcProvider): OidcProvider => {
    providers[providers.findIndex((x) => x.id === next.id)] = next;
    return next;
  };

  // ---- session and sign-in
  on(getSessionRoute, () => {
    if (currentId) return GetSessionResponse.parse(sessionBody());
    return { authenticated: false, methods: methods() };
  });
  on(signInWithPasswordRoute, ({ body }) => {
    const email = String(body.email).trim().toLowerCase();
    if ((failures.get(email) ?? 0) >= 5) throw new MockHttpError(429, 'rate_limited', 'Too many failed attempts. Try again in 15 minutes.');
    const found = people.find((p) => p.email === email);
    if (!found || body.password !== passwordOf(found)) {
      failures.set(email, (failures.get(email) ?? 0) + 1);
      throw new MockHttpError(401, 'unauthenticated', 'Incorrect email or password.');
    }
    failures.delete(email);
    currentId = found.id;
    return sessionBody();
  });
  // second sign-in step: the mock keeps one authenticator app per tab; its code is always 123456
  const mfaFactors: Array<{ id: string; kind: 'totp' | 'passkey'; label: string; createdAt: string; lastUsedAt: string | null }> = [];
  const MFA_PENDING = '00000000-0000-4000-8000-00000000f001';
  let mfaPending = false;
  on(getMfaRoute, () => (me(), { factors: mfaFactors, recoveryCodesLeft: mfaFactors.length > 0 ? 10 : 0, required: mfaRequired, hasPassword: true }));
  on(beginTotpRoute, () => {
    me();
    mfaPending = true;
    return { id: MFA_PENDING, secret: 'JBSWY3DPEHPK3PXP', otpauthUrl: 'otpauth://totp/manythreads:mock?secret=JBSWY3DPEHPK3PXP&issuer=manythreads' };
  });
  on(confirmTotpRoute, ({ body }) => {
    me();
    if (!mfaPending || body.id !== MFA_PENDING || String(body.code).replace(/\s/g, '') !== '123456') throw new MockHttpError(400, 'validation_failed', 'That code is not right. Check the app and try the new one.');
    const first = mfaFactors.length === 0;
    const factor = { id: MFA_PENDING, kind: 'totp' as const, label: 'Authenticator app', createdAt: new Date().toISOString(), lastUsedAt: null };
    mfaFactors.push(factor);
    return { factor, recoveryCodes: first ? Array.from({ length: 10 }, (_, i) => `mock${i}-codes${i}`) : null };
  });
  on(requestPasswordResetRoute, () => ({ status: 202, body: { accepted: true } }));
  on(resetPasswordRoute, ({ body }) => {
    if (String(body.token).startsWith('expired')) gone('This link has expired or was already used.');
    return { ok: true };
  });
  on(changePasswordRoute, ({ body }) => {
    const p = me();
    const b = ChangePasswordRequest.parse(body);
    if (b.currentPassword !== passwordOf(p)) throw new MockHttpError(400, 'validation_failed', 'Your current password is incorrect.');
    if (b.newPassword === b.currentPassword) throw new MockHttpError(400, 'validation_failed', 'Choose a password you have not used just now.');
    passwords.set(p.id, b.newPassword);
    const others = sessions.filter((x) => !x.current).length;
    sessions = sessions.filter((x) => x.current);
    return { ok: true, revokedSessions: others };
  });
  on(updateAccountRoute, ({ body }) => {
    const p = me();
    const name = String(body.displayName ?? '').trim();
    if (!name) throw new MockHttpError(400, 'validation_failed', 'Enter your name.', ['displayName']);
    p.name = name;
    return { person: { id: p.id, name: p.name, email: p.email } };
  });
  on(requestEmailVerificationRoute, () => ({ status: 202, body: { accepted: true } }));
  on(verifyEmailRoute, ({ body }) => {
    if (String(body.token).startsWith('expired')) gone('This link has expired or was already used.');
    return { ok: true, email: 'omar@kahf.co' };
  });
  on(signOutRoute, () => {
    me();
    currentId = null;
    return { ok: true };
  });
  on(signOutEverywhereRoute, () => {
    me();
    currentId = null;
    return { ok: true, revoked: sessions.length };
  });
  on(listSessionsRoute, () => (me(), ListSessionsResponse.parse({ sessions })));
  on(revokeSessionRoute, ({ params }) => {
    me();
    if (!sessions.some((x) => x.id === params.id)) throw new MockHttpError(404, 'not_found', 'No such session.');
    sessions = sessions.filter((x) => x.id !== params.id);
    return { ok: true };
  });

  // ---- OIDC
  on(listOidcMethodsRoute, () => ({
    methods: providers.filter((p) => p.enabled).map((p) => ({ id: p.id, kind: p.kind, label: p.label, startUrl: `/api/auth/oidc/${p.id}/start` })),
  }));
  on(listOidcProvidersRoute, () => (requireAdmin(), { providers }));
  on(createOidcProviderRoute, ({ body }) => {
    requireAdmin();
    const b = CreateOidcProviderRequest.parse(body);
    const p = makeProvider(b.kind, { clientId: b.clientId, allowedDomains: b.allowedDomains, enabled: b.enabled, ...(b.kind === 'microsoft' ? { tenantId: b.tenantId } : {}), ...(b.kind === 'oidc' ? { issuer: b.issuer } : {}) });
    providers.push(p);
    return created({ provider: p });
  });
  on(updateOidcProviderRoute, ({ params, body }) => {
    requireAdmin();
    const cur = providerOf(params.providerId);
    const next = makeProvider(cur.kind, {
      clientId: typeof body.clientId === 'string' ? body.clientId : cur.clientId,
      allowedDomains: Array.isArray(body.allowedDomains) ? (body.allowedDomains as string[]) : cur.allowedDomains,
      tenantId: typeof body.tenantId === 'string' ? body.tenantId : (cur.tenantId ?? undefined),
      issuer: typeof body.issuer === 'string' ? body.issuer : cur.issuer,
      enabled: cur.enabled || cur.disabledReason !== null,
    });
    return { provider: replaceProvider({ ...next, id: cur.id, createdAt: cur.createdAt }) };
  });
  on(testOidcProviderRoute, ({ params }) => {
    requireAdmin();
    const cur = providerOf(params.providerId);
    const next = makeProvider(cur.kind, { clientId: cur.clientId, allowedDomains: cur.allowedDomains, tenantId: cur.tenantId ?? undefined, issuer: cur.issuer, enabled: cur.enabled });
    const provider = replaceProvider({ ...next, id: cur.id, createdAt: cur.createdAt, enabled: next.lastTest?.ok ? cur.enabled : false });
    return { result: provider.lastTest ?? { ok: true, message: 'Discovery passed.', checkedAt: NOW }, provider };
  });
  on(enableOidcProviderRoute, ({ params }) => {
    requireAdmin();
    const cur = providerOf(params.providerId);
    const next = makeProvider(cur.kind, { clientId: cur.clientId, allowedDomains: cur.allowedDomains, tenantId: cur.tenantId ?? undefined, issuer: cur.issuer, enabled: true });
    return { provider: replaceProvider({ ...next, id: cur.id, createdAt: cur.createdAt }) };
  });
  on(disableOidcProviderRoute, ({ params }) => {
    requireAdmin();
    const cur = providerOf(params.providerId);
    return { provider: replaceProvider({ ...cur, enabled: false, disabledReason: null }) };
  });
  on(deleteOidcProviderRoute, ({ params }) => {
    requireAdmin();
    const cur = providerOf(params.providerId);
    providers.splice(providers.indexOf(cur), 1);
    return { ok: true };
  });

  // ---- bootstrap and invitations
  on(checkBootstrapRoute, ({ params }) => {
    if (params.token === 'used' || params.token === 'expired') gone('This setup link has already been used or has expired.');
    return { valid: true };
  });
  on(bootstrapWorkspaceRoute, ({ params, body }) => {
    if (params.token === 'used' || params.token === 'expired') gone('This setup link has already been used or has expired.');
    const p: Person = { id: nextId('c'), name: String(body.name), email: String(body.email).toLowerCase(), role: 'owner', joinedAt: NOW };
    people.push(p);
    workspaceName = String(body.workspaceName);
    currentId = p.id;
    return sessionBody();
  });
  on(getInvitationRoute, ({ params }) => {
    if (params.token === 'expired' || params.token === 'used') gone('This invitation has expired or was already used.');
    const inv = invitations.find((i) => i.token === params.token);
    if (params.token !== 'new-person-invite-token' && !inv) throw new MockHttpError(404, 'not_found', 'No such invitation.');
    return GetInvitationResponse.parse({
      workspaceName, teamName: inv ? (teams.find((t) => t.slug === inv.teamSlug)?.name ?? null) : 'Engineering', email: inv?.email ?? 'new.person@kahf.co',
      role: inv?.role ?? 'member', invitedBy: inv?.invitedBy ?? 'Omar Al Zabir', expiresAt: inv?.expiresAt ?? '2026-10-08T14:02:00.000Z',
    });
  });
  on(acceptInvitationRoute, ({ params, body }) => {
    if (params.token === 'expired' || params.token === 'used') gone('This invitation has expired or was already used.');
    const inv = invitations.find((i) => i.token === params.token);
    const email = inv?.email ?? 'new.person@kahf.co';
    let p = people.find((x) => x.email === email);
    const createdPerson = !p;
    if (!p) {
      p = { id: nextId('c'), name: typeof body.name === 'string' ? body.name : email, email, role: 'member', joinedAt: NOW };
      people.push(p);
    }
    const team = teams.find((t) => t.slug === inv?.teamSlug) ?? teams[0];
    if (team && !team.members.some((m) => m.personId === p!.id)) team.members.push({ personId: p.id, role: inv?.teamRole ?? 'member' });
    if (inv) inv.acceptedAt = NOW;
    return AcceptInvitationResponse.parse({ workspaceId: WORKSPACE_ID, personId: p.id, email, workspaceRole: p.role, teamId: team?.id ?? null, teamRole: inv?.teamRole ?? 'member', createdPerson });
  });
  on(createInvitationRoute, ({ body }) => {
    requireAdmin();
    const inv = newInvitation(null, String(body.email), body.role as InvitationState['role'], 'member');
    return created(CreateInvitationResponse.parse({ invitation: invitationBody(inv), token: inv.token }));
  });

  // ---- workspace
  on(listWorkspaceMembersRoute, () => {
    requireAdmin();
    return {
      members: people.map((p) => ({
        personId: p.id, displayName: p.name, email: p.email, status: 'active', suspendedAt: null, role: p.role, joinedAt: p.joinedAt, lastActiveAt: p.id === uuid('c', 1) ? NOW : null,
        tags: [...new Set(teams.flatMap((t) => [...t.tags].filter(([, h]) => h.has(p.id)).map(([tag]) => tag)))],
      })),
    };
  });

  let workspaceTimeZone: string | null = null;
  const workspaceBody = () => ({ workspace: { id: WORKSPACE_ID, name: workspaceName, slug: 'kahf', timeZone: workspaceTimeZone, selfSignup, passwordForMembers, voiceTranscripts, mfaRequired } });
  on(getWorkspaceRoute, () => (requireAdmin(), workspaceBody()));
  on(updateWorkspaceRoute, ({ body }) => {
    requireAdmin();
    if (typeof body.name === 'string') workspaceName = body.name.trim();
    if (typeof body.timeZone === 'string') workspaceTimeZone = body.timeZone.trim();
    if (typeof body.selfSignup === 'boolean') selfSignup = body.selfSignup;
    if (typeof body.passwordForMembers === 'boolean') passwordForMembers = body.passwordForMembers;
    if (typeof body.voiceTranscripts === 'boolean') voiceTranscripts = body.voiceTranscripts;
    if (typeof body.mfaRequired === 'boolean') mfaRequired = body.mfaRequired;
    return workspaceBody();
  });
  on(updateWorkspaceMemberRoute, ({ params, body }) => {
    const caller = me();
    requireAdmin();
    const target = people.find((x) => x.id === params.personId);
    if (!target) throw new MockHttpError(404, 'not_found', 'No such member');
    const role = body.role as WorkspaceRole;
    if ((target.role === 'owner' || role === 'owner') && caller.role !== 'owner') throw new MockHttpError(403, 'forbidden', 'Only an owner can change an owner');
    if (target.role === 'owner' && role !== 'owner' && people.filter((x) => x.role === 'owner').length === 1) {
      throw new MockHttpError(409, 'conflict', 'a workspace must keep at least one owner; make someone else an owner first');
    }
    target.role = role;
    return { personId: target.id, role };
  });

  // ---- teams
  on(listTemplatesRoute, () => {
    me();
    return ListTemplatesResponse.parse({
      templates: SPECS.map((s) => ({ id: s.id, name: s.name, description: s.description, version: 1, channels: s.channels, board: s.board, bots: s.bots.map((b) => ({ slug: b.slug, name: b.name, role: b.role, automation: b.automation ?? false })), roleTags: s.roleTags })),
    });
  });
  on(listTeamsRoute, ({ query }) => {
    const p = me();
    const all = query.get('includeArchived') === 'true';
    return { teams: teams.filter((t) => (all || !t.archivedAt) && (isAdmin(p) || t.members.some((m) => m.personId === p.id))).map(teamSummary) };
  });
  on(getTeamRoute, ({ params }) => ({ team: teamDetail(teamOf(params.slug)) }));
  const makeTeam = (name: string, slug: string, template: string | null): TeamState => {
    const p = me();
    if (!isAdmin(p)) throw new MockHttpError(403, 'forbidden', 'Only a workspace admin can create teams.');
    const t = addTeam(slug, name, template, [], {});
    t.members.push({ personId: p.id, role: 'lead' });
    if (template) for (const tag of SPECS.find((s) => s.id === template)?.roleTags ?? []) t.tags.set(tag, new Set());
    return t;
  };
  on(createTeamRoute, ({ body }) => {
    const slug = typeof body.slug === 'string' ? body.slug : slugify(String(body.name));
    if (teams.some((t) => t.slug === slug)) throw new MockHttpError(409, 'conflict', 'A team with that slug already exists.');
    return created({ team: teamDetail(makeTeam(String(body.name), slug, null)) });
  });
  on(applyTeamTemplateRoute, ({ body }) => {
    const spec = SPECS.find((s) => s.id === body.templateId);
    if (!spec) throw new MockHttpError(404, 'not_found', 'No such template.');
    const name = typeof body.name === 'string' ? body.name : spec.name;
    const slug = typeof body.slug === 'string' ? body.slug : slugify(name);
    const existing = teams.find((t) => t.slug === slug);
    if (existing) {
      if (existing.template !== spec.id) throw new MockHttpError(409, 'conflict', 'A team with that slug already exists.');
      return { team: teamDetail(existing), created: false };
    }
    return created({ team: teamDetail(makeTeam(name, slug, spec.id)), created: true });
  });
  on(renameTeamRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    t.name = String(body.name);
    return { team: teamDetail(t) };
  });
  on(archiveTeamRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    t.archivedAt = NOW;
    return { team: teamDetail(t), changed: true };
  });
  on(unarchiveTeamRoute, ({ params }) => {
    const t = teamOf(params.slug);
    t.archivedAt = null;
    return { team: teamDetail(t), changed: true };
  });
  on(getTeamRosterRoute, ({ params }) => {
    const t = teamOf(params.slug);
    return { members: t.members.map((m) => rosterMember(t, m.personId)) };
  });
  on(addTeamMemberRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const target = people.find((p) => p.id === body.personId);
    if (!target) throw new MockHttpError(404, 'not_found', 'No such person.');
    if (target.role === 'guest') throw new MockHttpError(409, 'conflict', 'A guest cannot be a team member.');
    const had = t.members.some((m) => m.personId === target.id);
    if (!had) t.members.push({ personId: target.id, role: (body.role as TeamRole | undefined) ?? 'member' });
    return created({ member: rosterMember(t, target.id), added: !had });
  });
  on(setTeamMemberRoleRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const m = t.members.find((x) => x.personId === params.personId);
    if (!m) throw new MockHttpError(404, 'not_found', 'Not a member of this team.');
    const next = body.role as TeamRole;
    if (m.role === 'lead' && next !== 'lead' && t.members.filter((x) => x.role === 'lead').length === 1) throw new MockHttpError(409, 'conflict', 'A team needs at least one lead.');
    const changed = m.role !== next;
    m.role = next;
    return { member: rosterMember(t, m.personId), changed };
  });
  on(removeTeamMemberRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const m = t.members.find((x) => x.personId === params.personId);
    if (m?.role === 'lead' && t.members.filter((x) => x.role === 'lead').length === 1) throw new MockHttpError(409, 'conflict', 'A team needs at least one lead.');
    const tags = [...t.tags].filter(([, h]) => h.has(params.personId!)).map(([tag]) => tag);
    t.members = t.members.filter((x) => x.personId !== params.personId);
    for (const h of t.tags.values()) h.delete(params.personId!);
    return { removed: Boolean(m), tags };
  });
  on(listTeamTagsRoute, ({ params }) => {
    const t = teamOf(params.slug);
    return { tags: [...t.tags.keys()].map((n) => tagBody(t, n)) };
  });
  // Hermes connections: the team's own pod is always there; connections made here live in memory.
  const connections = new Map<string, Array<Record<string, unknown>>>();
  const connectionsOf = (t: TeamState): Array<Record<string, unknown>> => {
    let list = connections.get(t.slug);
    if (!list) {
      list = [{
        id: uuid('e', 900 + teams.indexOf(t)), workspaceId: uuid('a', 1), teamId: t.id, name: 'managed', kind: 'managed', agent: 'hermes', baseUrl: null, hasApiKey: false,
        status: 'ok', lastCheckedAt: NOW, lastError: null, createdBy: null, createdAt: NOW, updatedAt: NOW,
      }];
      connections.set(t.slug, list);
    }
    return list;
  };
  const connectionOf = (t: TeamState, id: string | undefined): Record<string, unknown> => {
    const c = connectionsOf(t).find((x) => x['id'] === id);
    if (!c) throw new MockHttpError(404, 'not_found', 'No such connection.');
    return c;
  };
  on(listHermesConnectionsRoute, ({ params }) => ({ items: connectionsOf(teamOf(params.slug)) }));
  on(createHermesConnectionRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const list = connectionsOf(t);
    if (list.some((c) => c['name'] === body.name)) throw new MockHttpError(409, 'conflict', 'A connection with that name already exists.');
    const c = {
      id: nextId('e'), workspaceId: uuid('a', 1), teamId: t.id, name: String(body.name), kind: 'external', agent: body.agent ?? 'hermes', baseUrl: String(body.baseUrl), hasApiKey: true,
      status: 'unknown', lastCheckedAt: null, lastError: null, createdBy: me().id, createdAt: NOW, updatedAt: NOW,
    };
    list.push(c);
    return created({ connection: c });
  });
  on(updateHermesConnectionRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const c = connectionOf(t, params.connectionId);
    if (c['kind'] === 'managed') throw new MockHttpError(409, 'conflict', "The team's own pod is managed by the platform.");
    if (body.baseUrl !== undefined) c['baseUrl'] = body.baseUrl;
    if (body.agent !== undefined) c['agent'] = body.agent;
    if (body.apiKey !== undefined) c['hasApiKey'] = true;
    return { connection: c };
  });
  on(deleteHermesConnectionRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const c = connectionOf(t, params.connectionId);
    connectionsOf(t).splice(connectionsOf(t).indexOf(c), 1);
    return { deleted: true };
  });
  on(testHermesConnectionRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const c = connectionOf(t, params.connectionId);
    c['status'] = 'ok';
    c['lastCheckedAt'] = NOW;
    c['lastError'] = null;
    return { ok: true, error: null, tools: null, manythreadsTools: null, checkedAt: NOW };
  });
  // Runners (P19-04): the catalog of places a bot runs, in memory. One gateway and one old connection are there so the page has something to show.
  const MOCK_ALIASES = ['smart', 'fast'];
  type MockRunner = Record<string, unknown> & { id: string; name: string; teamIds: string[] };
  const runners: MockRunner[] = [];
  let oldConnections: Array<Record<string, unknown>> | null = null;
  const teamRef = (t: TeamState) => ({ teamId: t.id, slug: t.slug, name: t.name });
  const runnerBody = (r: MockRunner): Record<string, unknown> => {
    const { teamIds, ...rest } = r;
    const enabled = Boolean(r['enabled']);
    return { ...rest, teams: r['allTeams'] ? [] : teamIds.map((id) => teamRef(teams.find((t) => t.id === id)!)), status: enabled ? r['status'] : 'off' };
  };
  const runnerOf = (id: string | undefined): MockRunner => {
    const r = runners.find((x) => x.id === id);
    if (!r) throw new MockHttpError(404, 'not_found', 'No such runner.');
    return r;
  };
  const newRunner = (init: { maxConcurrent?: number; name: string; label: string; kind: string; baseUrl?: unknown; profileRule?: unknown; agent?: unknown; modelAlias?: unknown; status?: string; teamIds?: string[]; allTeams?: boolean; botCount?: number }): MockRunner => ({
    id: nextId('8'), workspaceId: WORKSPACE_ID, name: init.name, label: init.label, kind: init.kind, agent: init.kind === 'hermes_gateway' ? ((init.agent as string | undefined) ?? 'hermes') : 'hermes', enabled: true, isDefault: false, allTeams: init.allTeams ?? false,
    teamIds: init.teamIds ?? [], baseUrl: (init.baseUrl as string | undefined) ?? null, hasKey: init.kind === 'hermes_gateway', profileRule: (init.profileRule as string | undefined) ?? (init.kind === 'hermes_gateway' || init.kind === 'hermes_pod' ? '{bot}' : null),
    node: null, modelAlias: (init.modelAlias as string | undefined) ?? null, ownerActorId: null, ownerName: null, planLabel: null, credentialsExpiresAt: null, uploadedAt: null, termsAcceptedBy: null,
    termsAcceptedAt: null, maxConcurrent: init.maxConcurrent ?? null, fullAccess: init.kind === 'claude_cli' || init.kind === 'codex_cli', status: init.status ?? 'not_set_up', statusDetail: null, pausedUntil: null, lastCheckedAt: null, botCount: init.botCount ?? 0, createdAt: NOW, updatedAt: NOW,
  });
  const teamIdsFrom = (body: Record<string, unknown>): { allTeams: boolean; teamIds: string[] } => {
    if (body['all'] === true) return { allTeams: true, teamIds: [] };
    const ids = (body['teams'] as string[] | undefined) ?? [];
    for (const id of ids) if (!teams.some((t) => t.id === id)) throw new MockHttpError(400, 'validation_failed', 'One of the teams does not exist.');
    return { allTeams: false, teamIds: ids };
  };
  const seedRunners = (): void => {
    if (runners.length > 0 || oldConnections) return;
    const eng = teams.find((t) => t.slug === 'engineering');
    runners.push(newRunner({ name: 'host', label: 'Office Hermes', kind: 'hermes_gateway', baseUrl: 'https://hermes.office.example:8642', status: 'ready', teamIds: eng ? [eng.id] : [], botCount: 2 }));
    runners[0]!['isDefault'] = true;
    const mkt = teams.find((t) => t.slug === 'marketing');
    oldConnections = mkt
      ? [{ id: uuid('e', 950), teamId: mkt.id, teamSlug: mkt.slug, teamName: mkt.name, name: 'laptop', kind: 'external', agent: 'hermes', baseUrl: 'http://192.168.1.20:8642', adoptable: true, adoptableReason: null, botCount: 1 }]
      : [];
  };
  on(listBotRunnersRoute, () => (requireAdmin(), seedRunners(), { items: runners.map(runnerBody), claudePodsAvailable: true }));
  on(createBotRunnerRoute, ({ body }) => {
    requireAdmin();
    seedRunners();
    if (runners.some((r) => r.name === body['name'])) throw new MockHttpError(409, 'conflict', 'A runner with that name already exists. Names are used in bot files, so pick a different one.');
    const r = newRunner({ name: String(body['name']), label: String(body['label']), kind: String(body['kind']), baseUrl: body['baseUrl'], profileRule: body['profileRule'], agent: body['agent'], modelAlias: body['modelAlias'], ...(typeof body['maxConcurrent'] === 'number' ? { maxConcurrent: body['maxConcurrent'] } : {}), ...(body['teams'] ? teamIdsFrom(body['teams'] as Record<string, unknown>) : {}), status: body['kind'] === 'claude_cli' || body['kind'] === 'codex_cli' ? 'waiting_for_sign_in' : body['kind'] === 'hermes_pod' || (body['kind'] === 'llm_gateway' && MOCK_ALIASES.includes(String(body['modelAlias']))) ? 'ready' : 'not_set_up' });
    runners.push(r);
    return created({ runner: runnerBody(r) });
  });
  on(updateBotRunnerRoute, ({ params, body }) => {
    requireAdmin();
    const r = runnerOf(params.id);
    const changed: string[] = (['label', 'baseUrl', 'profileRule', 'agent', 'modelAlias', 'enabled'] as const).filter((k) => body[k] !== undefined && body[k] !== r[k]);
    if (body['apiKey'] !== undefined) changed.push('enabled');
    if (body['fullAccess'] !== undefined) {
      if (r['kind'] !== 'codex_cli' && r['kind'] !== 'claude_cli' && !(r['kind'] === 'server_agent' && (r['agent'] === 'claude-code' || r['agent'] === 'codex'))) throw new MockHttpError(400, 'validation_failed', 'Full access belongs to a Claude Code or Codex runner only.');
      changed.push('fullAccess');
    }
    if (changed.length === 0) throw new MockHttpError(400, 'validation_failed', 'Nothing to change');
    if (body['enabled'] === false && r['isDefault']) throw new MockHttpError(409, 'conflict', 'This is the default runner. Make another runner the default (or none) before switching it off.');
    for (const k of ['label', 'baseUrl', 'profileRule', 'agent', 'modelAlias', 'enabled', 'fullAccess'] as const) if (body[k] !== undefined) r[k] = body[k];
    if (body['apiKey'] !== undefined) r['hasKey'] = true;
    if (body['baseUrl'] !== undefined || body['apiKey'] !== undefined || body['agent'] !== undefined) r['status'] = 'not_set_up';
    if (body['modelAlias'] !== undefined && r['kind'] === 'llm_gateway') r['status'] = MOCK_ALIASES.includes(String(body['modelAlias'])) ? 'ready' : 'not_set_up';
    return { runner: runnerBody(r) };
  });
  on(deleteBotRunnerRoute, ({ params }) => {
    requireAdmin();
    const r = runnerOf(params.id);
    if (Number(r['botCount']) > 0) {
      const names = teams.filter((t) => r.teamIds.includes(t.id)).map((t) => t.name).join(', ');
      const bots = Number(r['botCount']) === 1 ? '1 bot is' : `${r['botCount']} bots are`;
      throw new MockHttpError(409, 'conflict', `${bots} still placed on "${r['label']}" (teams: ${names || 'none'}). Move them to another runner first.`);
    }
    runners.splice(runners.indexOf(r), 1);
    return { deleted: true };
  });
  on(testBotRunnerRoute, ({ params, body }) => {
    requireAdmin();
    const r = runnerOf(params.id);
    // the bridge is asked its health, not a Hermes profile (P19-14)
    const ok = r['kind'] !== 'hermes_gateway' || r['agent'] !== 'hermes' || body['profile'] === 'probe';
    if (r['kind'] === 'hermes_gateway') {
      r['status'] = ok ? 'ready' : 'not_set_up';
      r['statusDetail'] = ok ? null : 'The gateway did not answer as a Hermes gateway for that profile.';
      r['lastCheckedAt'] = NOW;
    }
    return { ok, error: ok ? null : String(r['statusDetail']), status: r['enabled'] ? r['status'] : 'off', checkedAt: NOW };
  });
  on(setBotRunnerTeamsRoute, ({ params, body }) => {
    requireAdmin();
    const r = runnerOf(params.id);
    Object.assign(r, teamIdsFrom(body));
    return { runner: runnerBody(r) };
  });
  // The Claude and Codex sign-in (P19-06, P19-13): the same file rules and sentences as the server (shared readers, signin.ts of the bot-runners plugin). The file is read and dropped;
  // only the plan and expiry stay. A Codex file's plan name comes in the `x-plan-label` header (the browser read it from the tokens), as it does to the server.
  const WORDS = {
    claude_cli: { name: 'Claude', terms: "Confirm that the Claude plan's terms allow sharing this runner.", ok: 'The sign-in works.', belongs: 'A sign-in file belongs to a Claude Code or Codex runner only.' },
    codex_cli: { name: 'Codex', terms: "Confirm that the ChatGPT plan's terms allow sharing this runner.", ok: 'The sign-in works.', belongs: 'A sign-in file belongs to a Claude Code or Codex runner only.' },
  } as const;
  const signinRunnerOf = (id: string | undefined): { r: MockRunner; kind: 'claude_cli' | 'codex_cli' } => {
    const r = runnerOf(id);
    const kind = r['kind'];
    if (kind !== 'claude_cli' && kind !== 'codex_cli') throw new MockHttpError(400, 'validation_failed', WORDS.claude_cli.belongs);
    return { r, kind };
  };
  const mockLogins = new Map<string, string>();
  on(putClaudeCredentialsRoute, ({ params, raw, headers }) => {
    requireAdmin();
    const { r, kind } = signinRunnerOf(params.id);
    if (headers[CREDENTIALS_TERMS_HEADER] !== '1') throw new MockHttpError(400, 'validation_failed', WORDS[kind].terms);
    if (headers[CREDENTIALS_SIGNINS_HEADER] !== '1') throw new MockHttpError(400, 'validation_failed', 'Confirm that the other sign-ins in the file may be stored as they are.');
    let login: string;
    let plan: string;
    let expires: string | null;
    if (kind === 'claude_cli') {
      const looked = inspectClaudeCredentials(raw);
      if (!looked.ok) throw new MockHttpError(400, 'validation_failed', looked.message);
      login = `claude|${looked.refreshToken}`;
      plan = looked.summary.planLabel;
      expires = new Date(looked.summary.expiresAt).toISOString();
    } else {
      const looked = inspectCodexCredentials(raw);
      if (!looked.ok) throw new MockHttpError(400, 'validation_failed', looked.message);
      login = `codex|${looked.loginKey}`;
      plan = codexPlanLabelFrom(headers[CODEX_PLAN_LABEL_HEADER]);
      expires = null;
    }
    for (const [other, known] of mockLogins) {
      if (other !== r.id && known === login) {
        const label = String(runners.find((x) => x.id === other)?.['label'] ?? 'another runner');
        throw new MockHttpError(409, 'conflict', `This ${kind === 'codex_cli' ? 'ChatGPT' : 'Claude'} login is already used by "${label}". A shared login can sign the other copy out, so every ${WORDS[kind].name} runner needs its own sign-in file. Log in again and upload that one.`);
      }
    }
    mockLogins.set(r.id, login);
    const replaced = r['uploadedAt'] !== null;
    Object.assign(r, { planLabel: plan, credentialsExpiresAt: expires, uploadedAt: NOW, ownerActorId: me().id, ownerName: me().name, termsAcceptedBy: me().id, termsAcceptedAt: NOW, status: 'ready', statusDetail: null });
    return { runner: runnerBody(r), replaced };
  });
  on(removeClaudeCredentialsRoute, ({ params }) => {
    requireAdmin();
    const { r } = signinRunnerOf(params.id);
    mockLogins.delete(r.id);
    Object.assign(r, { planLabel: null, credentialsExpiresAt: null, uploadedAt: null, ownerActorId: null, ownerName: null, status: 'waiting_for_sign_in', statusDetail: 'Waiting for a sign-in file. Upload one to start this runner.' });
    return { runner: runnerBody(r) };
  });
  on(checkClaudeSigninRoute, ({ params }) => {
    requireAdmin();
    const { r, kind } = signinRunnerOf(params.id);
    if (r['uploadedAt'] === null) throw new MockHttpError(409, 'conflict', 'This runner has no sign-in file yet.');
    r['lastCheckedAt'] = NOW;
    return { result: 'ok', message: WORDS[kind].ok, runner: runnerBody(r) };
  });
  on(claudeRunnerUsageRoute, () => {
    requireAdmin();
    seedRunners();
    const eng = teams.find((t) => t.slug === 'engineering');
    if (!eng) return { items: [] };
    return { items: runners.filter((r) => (r['kind'] === 'claude_cli' || r['kind'] === 'codex_cli') && r['uploadedAt'] !== null).map((r) => ({ runnerId: r.id, teamId: eng.id, teamName: eng.name, day: '2026-10-06', runs: 4, seconds: 540, cliCost: 0.31 })) };
  });
  on(setDefaultBotRunnerRoute, ({ body }) => {
    requireAdmin();
    seedRunners();
    const target = body['runnerId'] === null ? null : runnerOf(String(body['runnerId']));
    if (target && !target['enabled']) throw new MockHttpError(409, 'conflict', 'A runner that is switched off cannot be the default.');
    for (const r of runners) r['isDefault'] = r === target;
    return { defaultRunnerId: target?.id ?? null };
  });
  // The machines of the cluster for pod runners (P19-08): three in memory, one of them not Ready. The words of every refusal are the server's (nodes.ts of
  // the bot-runners plugin). A pod "starts" on the machine it was first given, and a later change to another machine says the work volume is made again.
  const MOCK_NODES = [
    { name: 'ubuntu-vm', ready: true, architecture: 'amd64', cpuAllocatableMillis: 4000, memoryAllocatableBytes: 16 * 1024 ** 3 },
    { name: 'worker-2', ready: true, architecture: 'arm64', cpuAllocatableMillis: 8000, memoryAllocatableBytes: 32 * 1024 ** 3 },
    { name: 'worker-3', ready: false, architecture: 'amd64', cpuAllocatableMillis: 2000, memoryAllocatableBytes: 8 * 1024 ** 3 },
  ];
  const volumeNode = new Map<string, string>();
  const podRunnerOf = (id: string | undefined): MockRunner => {
    const r = runnerOf(id);
    if (r['kind'] !== 'hermes_pod') throw new MockHttpError(400, 'validation_failed', 'A machine can be chosen for a pod runner only.');
    return r;
  };
  on(listRunnerNodesRoute, ({ query }) => {
    requireAdmin();
    seedRunners();
    const runnerId = query.get('runnerId');
    const r = runnerId ? podRunnerOf(runnerId) : null;
    const held = r ? volumeNode.get(r.id) : undefined;
    const nodes = MOCK_NODES.map((n) => ({ ...n, hasWorkVolume: n.name === held, workVolumes: n.name === held ? 1 : 0 }));
    const chosen = r ? ((r['node'] as string | null) ?? null) : null;
    const target = chosen ? MOCK_NODES.find((n) => n.name === chosen) : undefined;
    const placement = r
      ? held === undefined
        ? { state: 'idle', node: chosen, reason: null }
        : chosen !== null && target && !target.ready
          ? { state: 'waiting', node: chosen, reason: 'node_not_ready' }
          : { state: 'running', node: held, reason: null }
      : null;
    return { available: true, nodes, singleNode: false, placement, note: null };
  });
  on(setRunnerNodeRoute, ({ params, body }) => {
    requireAdmin();
    const r = podRunnerOf(params.id);
    const node = body['node'] as string | null;
    let recreates = false;
    if (node !== null) {
      const chosen = MOCK_NODES.find((n) => n.name === node);
      if (!chosen) throw new MockHttpError(400, 'validation_failed', 'That machine is not one this install may use. Pick one from the list.');
      if (!chosen.ready) throw new MockHttpError(409, 'conflict', 'That machine is not Ready, so a pod could not start on it. Pick a machine that is Ready.');
      const held = volumeNode.get(r.id);
      recreates = held !== undefined && held !== node;
      if (held === undefined || recreates) volumeNode.set(r.id, node);
    }
    r['node'] = node;
    return { runner: runnerBody(r), recreatesWorkVolume: recreates };
  });
  // What pods may reach on the internet (P47-10): the workspace choice and each Claude Code or Codex runner's own, in memory. The words of every refusal are the server's (pod-network.ts of the bot-runners plugin).
  let podNetwork = { default: 'open', groups: [] as string[], hosts: [] as string[] };
  const networkOf = new Map<string, string>();
  const podNetworkBody = () => {
    seedRunners();
    const nothing = podNetwork.groups.length === 0 && podNetwork.hosts.length === 0;
    return {
      setting: podNetwork,
      groups: POD_NETWORK_GROUPS.map((g) => ({ id: g.id, label: g.label, hint: g.hint, hosts: [...g.hosts], locked: g.locked === true })),
      runners: runners
        .filter((r) => r['kind'] === 'claude_cli' || r['kind'] === 'codex_cli')
        .map((r) => {
          const network = networkOf.get(r.id) ?? 'inherit';
          const effective = effectivePodNetwork(network as 'inherit', podNetwork.default as 'open');
          return { id: r.id, name: r.name, label: r['label'], kind: r['kind'], network, effective, note: effective === 'closed' && nothing ? 'Closed, and no site is allowed yet: this pod can reach only this platform and its own agent service. Tick a group or add a host in Pod network to let it reach more.' : null };
        }),
      enforced: true,
    };
  };
  on(getPodNetworkRoute, () => (requireAdmin(), podNetworkBody()));
  on(putPodNetworkRoute, ({ body }) => {
    requireAdmin();
    const problem = podNetworkProblem({ groups: body['groups'] as string[], hosts: body['hosts'] as string[] });
    if (problem !== null) throw new MockHttpError(400, 'validation_failed', problem);
    podNetwork = cleanPodNetwork(body as never);
    return podNetworkBody();
  });
  on(setRunnerNetworkRoute, ({ params, body }) => {
    requireAdmin();
    const r = runnerOf(params.id);
    if (r['kind'] !== 'claude_cli' && r['kind'] !== 'codex_cli') throw new MockHttpError(400, 'validation_failed', 'A network choice belongs to a Claude Code or Codex runner only.');
    networkOf.set(r.id, String(body['network']));
    return podNetworkBody();
  });
  on(listOldConnectionsRoute, () => (requireAdmin(), seedRunners(), { items: oldConnections ?? [] }));
  on(adoptConnectionRoute, ({ params, body }) => {
    requireAdmin();
    seedRunners();
    const c = (oldConnections ?? []).find((x) => x['id'] === params.connectionId);
    if (!c) throw new MockHttpError(404, 'not_found', 'No such connection.');
    const name = typeof body['name'] === 'string' ? body['name'] : String(c['name']);
    if (runners.some((r) => r.name === name)) throw new MockHttpError(409, 'conflict', 'A runner with that name already exists. Pick a different name for this one.');
    const r = newRunner({ name, label: `${String(c['name'])} (${String(c['teamName'])})`, kind: 'hermes_gateway', baseUrl: c['baseUrl'], status: 'not_set_up', teamIds: [String(c['teamId'])], botCount: Number(c['botCount']) });
    runners.push(r);
    oldConnections = (oldConnections ?? []).filter((x) => x !== c);
    return created({ runner: runnerBody(r) });
  });
  on(listLlmAliasesRoute, () => (requireAdmin(), { aliases: [{ alias: 'smart', providerId: null, model: 'anthropic/claude-sonnet-4', fallbacks: [], updatedAt: NOW }, { alias: 'fast', providerId: null, model: 'anthropic/claude-haiku-4', fallbacks: [], updatedAt: NOW }] }));
  // Projects: a team's repositories, each tied to at most one channel; they live in memory.
  const projects = new Map<string, Array<Record<string, unknown>>>();
  const projectsOf = (t: TeamState): Array<Record<string, unknown>> => {
    let list = projects.get(t.slug);
    if (!list) projects.set(t.slug, (list = []));
    return list;
  };
  const projectOf = (t: TeamState, id: string | undefined): Record<string, unknown> => {
    const pr = projectsOf(t).find((x) => x['id'] === id);
    if (!pr) throw new MockHttpError(404, 'not_found', 'No such project.');
    return pr;
  };
  const freeChannel = (t: TeamState, channelId: unknown, except: unknown): void => {
    if (channelId == null) return;
    const other = projectsOf(t).find((x) => x['channelId'] === channelId && x['id'] !== except);
    if (other) throw new MockHttpError(409, 'conflict', `That channel already belongs to the project ${String(other['name'])}`);
  };
  on(listProjectsRoute, ({ params }) => ({ items: projectsOf(teamOf(params.slug)) }));
  on(createProjectRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const list = projectsOf(t);
    if (list.some((x) => x['name'] === body.name)) throw new MockHttpError(409, 'conflict', 'That already exists');
    freeChannel(t, body.channelId, null);
    const pr = {
      id: nextId('f'), workspaceId: uuid('a', 1), teamId: t.id, name: String(body.name), repoUrl: String(body.repoUrl), defaultBranch: body.defaultBranch ?? 'main',
      provider: body.provider ?? (/^https:\/\/gitlab\.com\//.test(String(body.repoUrl)) ? 'gitlab' : 'github'), commitAs: body.commitAs ?? 'bot',
      channelId: body.channelId ?? null, createdBy: me().id, pushCredentialSetAt: null, pushUsername: null, pushCredentialExpiresAt: null, pushCredentialStatus: null, pushCredentialShared: false, createdAt: NOW, updatedAt: NOW,
    };
    list.push(pr);
    return created({ project: pr });
  });
  on(updateProjectRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const pr = projectOf(t, params.projectId);
    if (body.channelId !== undefined) freeChannel(t, body.channelId, pr['id']);
    for (const k of ['repoUrl', 'defaultBranch', 'channelId', 'provider', 'commitAs'] as const) if (body[k] !== undefined) pr[k] = body[k];
    pr['updatedAt'] = NOW;
    return { project: pr };
  });
  // The mock never keeps the token: it answers that one is set, like the server.
  on(setPushCredentialRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const pr = projectOf(t, params.projectId);
    pr['pushCredentialSetAt'] = NOW;
    pr['pushUsername'] = body.username;
    pr['pushCredentialExpiresAt'] = '2027-01-15T00:00:00.000Z';
    pr['pushCredentialStatus'] = 'ok';
    pr['pushCredentialShared'] = body.shareWithOwner === true;
    // the same owner's other projects share the token (the server checks each against GitHub; the mock says all can write)
    const owner = (u: unknown): string => String(u).split('/').slice(0, 4).join('/').toLowerCase();
    const same = body.shareWithOwner === true ? projectsOf(t).filter((x) => x !== pr && owner(x['repoUrl']) === owner(pr['repoUrl'])) : [];
    // a project that already has a token of its own is left as it was
    const keptOwn = same.filter((x) => x['pushCredentialSetAt'] && !x['pushCredentialShared']);
    const others = same.filter((x) => !keptOwn.includes(x));
    for (const o of others) {
      o['pushCredentialSetAt'] = NOW;
      o['pushUsername'] = body.username;
      o['pushCredentialExpiresAt'] = '2027-01-15T00:00:00.000Z';
      o['pushCredentialStatus'] = 'ok';
      o['pushCredentialShared'] = true;
    }
    return { project: pr, alsoConnected: others.map((o) => String(o['name'])), notConnected: [], keptOwn: keptOwn.map((o) => String(o['name'])) };
  });
  on(testPushCredentialRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const pr = projectOf(t, params.projectId);
    return { project: pr, ok: true, login: pr['pushUsername'] ?? null, expiresAt: pr['pushCredentialExpiresAt'] ?? null, message: null };
  });
  on(removePushCredentialRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const pr = projectOf(t, params.projectId);
    pr['pushCredentialSetAt'] = null;
    pr['pushUsername'] = null;
    pr['pushCredentialExpiresAt'] = null;
    pr['pushCredentialStatus'] = null;
    pr['pushCredentialShared'] = false;
    return { project: pr };
  });
  on(deleteProjectRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const pr = projectOf(t, params.projectId);
    projectsOf(t).splice(projectsOf(t).indexOf(pr), 1);
    return { deleted: true };
  });
  on(createTeamTagRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const name = String(body.name);
    const had = t.tags.has(name);
    if (!had) t.tags.set(name, new Set());
    return created({ tag: tagBody(t, name), created: !had });
  });
  on(deleteTeamTagRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    const holders = [...(t.tags.get(params.tag!) ?? [])];
    return { deleted: t.tags.delete(params.tag!), removedFrom: holders };
  });
  on(assignTeamTagRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    if (!t.members.some((m) => m.personId === params.personId)) throw new MockHttpError(404, 'not_found', 'Not a member of this team.');
    const name = params.tag!;
    if (!/^role:[a-z][a-z0-9-]*$/.test(name)) throw new MockHttpError(400, 'validation_failed', "role tag like 'role:on-call'");
    const holders = t.tags.get(name) ?? new Set<string>();
    t.tags.set(name, holders);
    const assigned = !holders.has(params.personId!);
    holders.add(params.personId!);
    return { tag: tagBody(t, name), assigned };
  });
  on(unassignTeamTagRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    return { removed: t.tags.get(params.tag!)?.delete(params.personId!) ?? false };
  });
  // The sidebar's channel groups. A guest gets only the channel granted to them (Lena: #releases), whatever the team.
  on(navChannelDirectoryRoute, ({ params }) => {
    const p = me();
    const spec = SPECS.find((s) => s.id === (teams.find((t) => t.slug === params.slug)?.template ?? params.slug));
    const names = p.role === 'guest' ? ['#releases'] : (teamOf(params.slug) && spec ? spec.channels : []);
    return NavChannelDirectory.parse({
      groups: names.length === 0 ? [] : [{
        id: uuid('7', 1), name: 'Channels',
        channels: names.map((name, i) => ({ id: uuid('7', 10 + i), name, isPrivate: false, unread: p.role !== 'guest' && name === '#dev' ? 4 : 0 })),
      }],
    });
  });
  on(createTeamInvitationRoute, ({ params, body }) => {
    const t = teamOf(params.slug);
    manage(t);
    const inv = newInvitation(t.slug, String(body.email), 'member', (body.teamRole as TeamRole | undefined) ?? 'member');
    return created({ invitation: invitationBody(inv), token: inv.token });
  });
  on(listTeamInvitationsRoute, ({ params }) => {
    const t = teamOf(params.slug);
    manage(t);
    return { invitations: invitations.filter((i) => i.teamSlug === t.slug).map(invitationBody) };
  });

  // Connections (P8-06): a team's links to outside services, in mock-connections.ts
  installConnectionsMock(on, {
    workspaceId: WORKSPACE_ID,
    isAdmin: () => isAdmin(me()),
    actorId: () => uuid('d', Number(me().id.slice(-4))),
    team: (slug) => {
      const t = teamOf(slug);
      return { id: t.id, slug: t.slug };
    },
    nextId: () => nextId('6'),
    now: NOW,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // The connected-accounts page (P8-02): Google, Microsoft and Notion for the signed-in person, in mock-person-connections.ts
  installPersonConnectionsMock(on, {
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // A person's own memory, inbox, knowledge bases and bot answers (P20-04/05/06/09), in mock-personal.ts
  const personal = installPersonalMock(on, {
    me: () => ({ id: me().id, name: me().name, role: me().role }),
    team: (slug) => {
      const t = teamOf(slug);
      return { id: t.id, slug: t.slug, name: t.name };
    },
    workspaceId: WORKSPACE_ID,
    nextId: () => nextId('7'),
    now: NOW,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // A person's own routines and action items (P20-10 to P20-12), in mock-routines.ts
  installRoutinesMock(on, {
    me: () => ({ id: me().id, role: me().role }),
    workspaceId: WORKSPACE_ID,
    nextId: () => nextId('7'),
    now: NOW,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // The Memory screen's Inbox tab (P8-21): a team's drops and the concepts they became, in mock-inbox.ts
  installInboxMock(on, {
    sendToPersonal: personal.sendToPersonal,
    team: (slug) => {
      const t = teamOf(slug);
      return { id: t.id, slug: t.slug };
    },
    me: () => ({ actorId: uuid('d', Number(me().id.slice(-4))), name: me().name }),
    canManage: (slug) => {
      const p = me();
      return isAdmin(p) || teamOf(slug).members.find((m) => m.personId === p.id)?.role === 'lead';
    },
    canSetUp: () => isAdmin(me()),
    workspaceId: WORKSPACE_ID,
    nextId: () => nextId('7'),
    now: NOW,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // The Memory screen's Sharing tab and the workspace Memory sharing switch (P8-26): outgoing shares, requests and received digests, in mock-shares.ts
  installSharesMock(on, {
    team: (slug) => {
      const t = teamOf(slug);
      return { id: t.id, slug: t.slug, name: t.name };
    },
    named: (slug) => {
      const t = teams.find((x) => x.slug === slug);
      if (!t) throw new MockHttpError(404, 'not_found', 'No such team.');
      return { id: t.id, slug: t.slug, name: t.name };
    },
    me: () => ({ actorId: uuid('d', Number(me().id.slice(-4))), name: me().name }),
    canManage: (slug) => {
      const p = me();
      return isAdmin(p) || teamOf(slug).members.find((m) => m.personId === p.id)?.role === 'lead';
    },
    isAdmin: () => isAdmin(me()),
    nextId: () => nextId('7'),
    now: NOW,
    workspaceId: WORKSPACE_ID,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  // "Add a bot" (P7-04): a scripted helper and the proposals it files, in mock-setup.ts
  installSetupMock(on, {
    canApprove: () => isAdmin(me()),
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
    teamName: (slug) => teamOf(slug).name,
  });

  // The Workshop tab (P7-05): a scripted helper, a pretend rehearsal and pretend run records, in mock-workshop.ts
  const leadsTeam = (slug: string): boolean => {
    const p = me();
    return isAdmin(p) || teamOf(slug).members.find((m) => m.personId === p.id)?.role === 'lead';
  };
  const workshop = installWorkshopMock(on, {
    canRehearse: leadsTeam,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });
  // Replay and re-assessment (P7-07): pretend run records and notices, in mock-replay.ts
  installReplayMock(on, {
    canManage: leadsTeam,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
    begin: workshop.begin,
  });

  // The Terminal view (P7-09): the routes of a terminal into a bot's sandbox, for a workspace admin, in mock-terminal.ts
  installTerminalMock(on, {
    isAdmin: () => isAdmin(me()),
    adminName: () => me().name,
    adminId: () => me().id,
    fail: (status, code, message) => {
      throw new MockHttpError(status, code, message);
    },
  });

  return async (req) => {
    await new Promise((r) => setTimeout(r, options.latencyMs ?? LATENCY_MS));
    const [path = '', qs = ''] = req.url.split('?');
    const hit = table.find((t) => t.method === req.method && t.re.test(path));
    try {
      if (!hit) throw new MockHttpError(404, 'not_found', `No mock for ${req.method} ${path}`);
      const m = hit.re.exec(path)!;
      const params = Object.fromEntries(hit.keys.map((k, i) => [k, decodeURIComponent(m[i + 1]!)]));
      // A sign-in file goes up as it is (`rawBody`), so a body that is not JSON is the handler's to refuse; it reads `raw`.
      let body: Record<string, unknown> = {};
      try {
        body = req.body ? (JSON.parse(req.body) as Record<string, unknown>) : {};
      } catch {
        if (!hit.method.startsWith('P') || !/\/credentials$/.test(path)) throw new MockHttpError(400, 'validation_failed', 'The request body is not valid JSON.');
      }
      const out = hit.handler({ params, query: new URLSearchParams(qs), body, raw: req.body ?? '', headers: req.headers });
      if (out && typeof out === 'object' && 'status' in out && 'body' in out) return out as Reply;
      return { status: 200, body: out };
    } catch (e) {
      if (e instanceof MockHttpError) {
        return { status: e.status, body: { error: { code: e.code, message: e.message, ...(e.path ? { path: e.path } : {}) } } };
      }
      throw e;
    }
  };
}
