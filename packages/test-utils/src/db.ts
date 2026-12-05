import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_APP_PASSWORD,
  DEFAULT_SYSTEM_PASSWORD,
  kernelMigrationSource,
  runMigrations,
  type MigrationSource,
} from '@manythreads/kernel';
import pg from 'pg';

/** Migrations of the test-only plugin test-kernel (holds `stub_resources`); pass it in `sources` next to the kernel's. */
export const testKernelMigrationSource: MigrationSource = {
  namespace: 'test-kernel',
  dir: fileURLToPath(new URL('../../plugins/test-kernel/migrations/', import.meta.url)),
};

/** Migrations of the teams plugin (holds `team_role_tags`); pass it in `sources` when a test needs those tables. */
export const teamsMigrationSource: MigrationSource = {
  namespace: 'teams',
  dir: fileURLToPath(new URL('../../plugins/teams/migrations/', import.meta.url)),
};

/** Migrations of the channels plugin (channels, messages, threads); pass it in `sources` after `teamsMigrationSource`. */
export const channelsMigrationSource: MigrationSource = {
  namespace: 'channels',
  dir: fileURLToPath(new URL('../../plugins/channels/migrations/', import.meta.url)),
};

/** Migrations of the files plugin (`files`); pass it in `sources` after `channelsMigrationSource`. */
export const filesMigrationSource: MigrationSource = {
  namespace: 'files',
  dir: fileURLToPath(new URL('../../plugins/files/migrations/', import.meta.url)),
};

/** Migrations of the bots plugin (`bots`, `bot_pairing_tokens`, `bot_runs`, `run_source_log`); after `channelsMigrationSource` (bot_runs references app.threads). */
export const botsMigrationSource: MigrationSource = {
  namespace: 'bots',
  dir: fileURLToPath(new URL('../../plugins/bots/migrations/', import.meta.url)),
};

/** Migrations of the webhooks plugin (`webhooks`, `webhook_secrets`, the make/rotate/revoke functions); pass it in `sources` after `channelsMigrationSource` and `botsMigrationSource` (it replaces `app.message_authors`). */
export const webhooksMigrationSource: MigrationSource = {
  namespace: 'webhooks',
  dir: fileURLToPath(new URL('../../plugins/webhooks/migrations/', import.meta.url)),
};

/** Migrations of the audit plugin (`audit_events`, `audit_progress`, `audit_signing_keys`); they read only kernel tables, so they can be passed in `sources` anywhere. */
export const auditMigrationSource: MigrationSource = {
  namespace: 'audit',
  dir: fileURLToPath(new URL('../../plugins/audit/migrations/', import.meta.url)),
};

/** Migrations of the proposals plugin (`proposals` and its create/decide/why-not functions); pass it in `sources` after `teamsMigrationSource` and `botsMigrationSource`. */
export const proposalsMigrationSource: MigrationSource = {
  namespace: 'proposals',
  dir: fileURLToPath(new URL('../../plugins/proposals/migrations/', import.meta.url)),
};

/** Migrations of the workshop plugin (`setup_sessions`, the "Add a bot" conversations); pass it in `sources` after `teamsMigrationSource`. */
export const workshopMigrationSource: MigrationSource = {
  namespace: 'workshop',
  dir: fileURLToPath(new URL('../../plugins/workshop/migrations/', import.meta.url)),
};

/** Migrations of the gateway-llm plugin (`llm_providers`, `llm_aliases`, `llm_keys`); pass it in `sources` after the kernel's. */
export const gatewayLlmMigrationSource: MigrationSource = {
  namespace: 'gateway-llm',
  dir: fileURLToPath(new URL('../../plugins/gateway-llm/migrations/', import.meta.url)),
};

/** Migrations of the gateway-mcp plugin (`mcp_run_tokens`, the credential of a run endpoint); pass it in `sources` after `botsMigrationSource`. */
export const gatewayMcpMigrationSource: MigrationSource = {
  namespace: 'gateway-mcp',
  dir: fileURLToPath(new URL('../../plugins/gateway-mcp/migrations/', import.meta.url)),
};

/** Migrations of the approvals plugin (`approvals`, `approval_decisions`); pass it in `sources` after `botsMigrationSource` (it references bots, bot_runs and channels). */
export const approvalsMigrationSource: MigrationSource = {
  namespace: 'approvals',
  dir: fileURLToPath(new URL('../../plugins/approvals/migrations/', import.meta.url)),
};

/**
 * Migrations of the tasks plugin (`tasks`, `task_claims`, `task_events`, `handoffs`, `environments`, `deploy_requests`,
 * `deploys`, `boards`, `runners`); pass it after `approvalsMigrationSource` (handoffs and the strict-handoff door reference approvals).
 */
export const tasksMigrationSource: MigrationSource = {
  namespace: 'tasks',
  dir: fileURLToPath(new URL('../../plugins/tasks/migrations/', import.meta.url)),
};

/** Migrations of the runtime-hermes plugin (`hermes_connections`, `hermes_profile_secrets`); pass it after `botsMigrationSource` (it references bots and teams). */
export const runtimeHermesMigrationSource: MigrationSource = {
  namespace: 'runtime-hermes',
  dir: fileURLToPath(new URL('../../plugins/runtime-hermes/migrations/', import.meta.url)),
};

/** Migrations of the bot-runners plugin (`bot_runners`, `bot_runner_teams`, `app.bot_runners_for_team`); pass it after `teamsMigrationSource` (add `runtimeHermesMigrationSource` first when adoption of connections is under test). */
export const botRunnersMigrationSource: MigrationSource = {
  namespace: 'bot-runners',
  dir: fileURLToPath(new URL('../../plugins/bot-runners/migrations/', import.meta.url)),
};

/** Migrations of the runners plugin (`runner_tokens`); pass it after `tasksMigrationSource` (the token table references `runners`). */
export const runnersMigrationSource: MigrationSource = {
  namespace: 'runners',
  dir: fileURLToPath(new URL('../../plugins/runners/migrations/', import.meta.url)),
};

/** Migrations of the scheduled jobs plugin (`scheduled_jobs`, `scheduled_job_runs`); pass it after `botsMigrationSource` (a scheduled job runs as a bot). */
export const scheduledJobsMigrationSource: MigrationSource = {
  namespace: 'scheduled-jobs',
  dir: fileURLToPath(new URL('../../plugins/scheduled-jobs/migrations/', import.meta.url)),
};

/**
 * Migrations of the memory plugin (`memory_retain_log`, `memory_feed_pending`, `app.run_retain_verdict`); pass it in `sources` after the files and
 * approvals sources (it reads bots, channels, files, approvals and repo-git) and before `memoryHindsightMigrationSource`.
 */
export const memoryMigrationSource: MigrationSource = {
  namespace: 'memory',
  dir: fileURLToPath(new URL('../../plugins/memory/migrations/', import.meta.url)),
};

/** Migrations of the memory-hindsight plugin (`app.memory_run_scope`, `app.memory_retain_log_run`); pass it in `sources` after `memoryMigrationSource`. */
export const memoryHindsightMigrationSource: MigrationSource = {
  namespace: 'memory-hindsight',
  dir: fileURLToPath(new URL('../../plugins/memory-hindsight/migrations/', import.meta.url)),
};

/** Migrations of the memory-git-mirror plugin (`memory_mirror_pending`, `memory_mirror_teams`); pass it in `sources` after `memoryMigrationSource` and `repoGitMigrationSource`. */
export const memoryGitMirrorMigrationSource: MigrationSource = {
  namespace: 'memory-git-mirror',
  dir: fileURLToPath(new URL('../../plugins/memory-git-mirror/migrations/', import.meta.url)),
};

/** Migrations of the guardrails-dlp plugin (`dlp_detectors`, `dlp_custom_rules`); they read only the kernel's workspaces and actors. */
export const guardrailsDlpMigrationSource: MigrationSource = {
  namespace: 'guardrails-dlp',
  dir: fileURLToPath(new URL('../../plugins/guardrails-dlp/migrations/', import.meta.url)),
};

/** Migrations of the guardrails-egress plugin (`team_egress`); they read the kernel's teams, workspaces and actors. */
export const guardrailsEgressMigrationSource: MigrationSource = {
  namespace: 'guardrails-egress',
  dir: fileURLToPath(new URL('../../plugins/guardrails-egress/migrations/', import.meta.url)),
};

/** Migrations of the link-preview plugin (`link_previews` and its settings, cache and image tables); pass it in `sources` after `channelsMigrationSource`. */
export const linkPreviewMigrationSource: MigrationSource = {
  namespace: 'link-preview',
  dir: fileURLToPath(new URL('../../plugins/link-preview/migrations/', import.meta.url)),
};

/** Migrations of the reminders plugin (`reminders`, `reminder_senders`, the author function with its `sender` column); pass it in `sources` after `channelsMigrationSource`, `botsMigrationSource` and `webhooksMigrationSource`. */
export const remindersMigrationSource: MigrationSource = {
  namespace: 'reminders',
  dir: fileURLToPath(new URL('../../plugins/reminders/migrations/', import.meta.url)),
};

/** Migrations of the bookmarks plugin (`bookmarks`: a person's bookmarked threads, messages and files); pass it in `sources` after the channels and files sources. */
export const bookmarksMigrationSource: MigrationSource = {
  namespace: 'bookmarks',
  dir: fileURLToPath(new URL('../../plugins/bookmarks/migrations/', import.meta.url)),
};

/**
 * Migrations of the import plugin (`import_runs`, `import_people`, `import_map`, the claim triggers, the replaced `app.message_authors`); pass it in `sources`
 * after `channelsMigrationSource`, `botsMigrationSource`, `webhooksMigrationSource`, `remindersMigrationSource` and `directMessagesMigrationSource`.
 */
export const importMigrationSource: MigrationSource = {
  namespace: 'import',
  dir: fileURLToPath(new URL('../../plugins/import/migrations/', import.meta.url)),
};

/** Migrations of the retention plugin (`retention_settings`, the DELETE policies on the run logs); pass it in `sources` after `botsMigrationSource` and `memoryMigrationSource`. */
export const retentionMigrationSource: MigrationSource = {
  namespace: 'retention',
  dir: fileURLToPath(new URL('../../plugins/retention/migrations/', import.meta.url)),
};

/** Migrations of the agent-updates plugin (`agent_update_settings`, `agent_update_runs`, `agent_updater`); no other plugin is needed. */
export const agentUpdatesMigrationSource: MigrationSource = {
  namespace: 'agent-updates',
  dir: fileURLToPath(new URL('../../plugins/agent-updates/migrations/', import.meta.url)),
};

/** Migrations of the backups plugin (`backup_settings`, `backup_runs`, `backup_job`); no other plugin is needed. */
export const backupsMigrationSource: MigrationSource = {
  namespace: 'backups',
  dir: fileURLToPath(new URL('../../plugins/backups/migrations/', import.meta.url)),
};

/** Migrations of the maintenance plugin (`maintenance_settings`, the statistics door, indexes and vacuum settings of the queue tables); no other plugin is needed. */
export const maintenanceMigrationSource: MigrationSource = {
  namespace: 'maintenance',
  dir: fileURLToPath(new URL('../../plugins/maintenance/migrations/', import.meta.url)),
};

/**
 * Migrations of the conversations plugin (`app.conversations_open`, `app.conversations`); pass it in `sources` after `channelsMigrationSource` and
 * `botsMigrationSource` (it reads the bots table and the bot's runs, and makes a channel of the channels plugin).
 */
export const conversationsMigrationSource: MigrationSource = {
  namespace: 'conversations',
  dir: fileURLToPath(new URL('../../plugins/conversations/migrations/', import.meta.url)),
};

/**
 * Migrations of the answer plugin (`app.answer_run_sources`, `app.answer_resolve`, `app.answer_view`); pass it in `sources` after the channels, files,
 * bots and repo-git sources (the functions read their tables).
 */
export const answerMigrationSource: MigrationSource = {
  namespace: 'answer',
  dir: fileURLToPath(new URL('../../plugins/answer/migrations/', import.meta.url)),
};

/** Migrations of the search plugin (search functions over messages, threads and files); pass it after the files source. */
export const searchMigrationSource: MigrationSource = {
  namespace: 'search',
  dir: fileURLToPath(new URL('../../plugins/search/migrations/', import.meta.url)),
};

/** Migrations of the direct-messages plugin (`app.dms_get_or_create`); pass it in `sources` after `channelsMigrationSource`. */
export const directMessagesMigrationSource: MigrationSource = {
  namespace: 'direct-messages',
  dir: fileURLToPath(new URL('../../plugins/direct-messages/migrations/', import.meta.url)),
};

/** Migrations of the repo-git plugin (`repos`, `repo_entries`, `repo_commits`); pass it in `sources` after `teamsMigrationSource`. */
export const repoGitMigrationSource: MigrationSource = {
  namespace: 'repo-git',
  dir: fileURLToPath(new URL('../../plugins/repo-git/migrations/', import.meta.url)),
};

/**
 * A raw pg pool for tests. `dropTestDatabase` uses `DROP DATABASE ... WITH (FORCE)`, which terminates any connection still
 * open to that database (57P01); a pool with no 'error' listener would then crash the run with an uncaught exception.
 */
export function testPool(config: pg.PoolConfig): pg.Pool {
  const pool = new pg.Pool(config);
  pool.on('error', () => undefined);
  return pool;
}

/** A raw pg client for tests; errors of an idle connection are ignored (they still surface through rejected queries). */
export function testClient(config: pg.ClientConfig | string): pg.Client {
  const client = new pg.Client(config);
  client.on('error', () => undefined);
  return client;
}

export const DEV_TEST_DATABASE_URL = 'postgresql://manythreads_owner:manythreads@localhost:55432/manythreads';

/** Owner connection string of the cluster's admin database; tests create and drop temp databases through it. */
export function testAdminUrl(): string {
  return process.env['MANYTHREADS_TEST_DATABASE_URL'] ?? DEV_TEST_DATABASE_URL;
}

export interface TestDatabase {
  name: string;
  /** Owner (manythreads_owner) connection string to the temp database. */
  ownerUrl: string;
  /** manythreads_app connection string to the temp database. */
  appUrl: string;
  /** manythreads_system connection string to the temp database (the only login for which app.is_system() is true). */
  systemUrl: string;
  /** Files applied by the initial migrate (0 when `migrate: false`). */
  applied: number;
}

export interface CreateTestDatabaseOptions {
  /** Run the kernel (and `sources`) migrations. Default true. */
  migrate?: boolean;
  /** Extra migration sources (plugins) applied after the kernel directory. */
  sources?: readonly MigrationSource[];
}

/** Same server, different database, optionally a different login. */
export function withDatabase(url: string, database: string, user?: { name: string; password: string }): string {
  const u = new URL(url);
  u.pathname = `/${database}`;
  if (user) {
    u.username = user.name;
    u.password = user.password;
  }
  return u.toString();
}

/** Roles are cluster-wide, so concurrent test files must not create/alter them at the same moment. */
const CLUSTER_LOCK_KEY = 7_450_002;

/** Runs `fn` while holding a lock shared by every test process on the cluster (advisory locks are per database). */
export async function withClusterLock<T>(fn: () => Promise<T>): Promise<T> {
  const admin = testClient({ connectionString: testAdminUrl() });
  await admin.connect();
  try {
    await admin.query('SELECT pg_advisory_lock($1)', [CLUSTER_LOCK_KEY]);
    try {
      return await fn();
    } finally {
      await admin.query('SELECT pg_advisory_unlock($1)', [CLUSTER_LOCK_KEY]);
    }
  } finally {
    await admin.end();
  }
}

/** Runs migrations on a test database under the cluster lock (the runner's own lock is per database). */
export function migrateTestDatabase(
  db: Pick<TestDatabase, 'ownerUrl'>,
  sources: readonly MigrationSource[] = [kernelMigrationSource],
  appPassword: string | null = DEFAULT_APP_PASSWORD,
  systemPassword: string | null = DEFAULT_SYSTEM_PASSWORD,
): Promise<number> {
  return withClusterLock(() => runMigrations({ connectionString: db.ownerUrl, sources, appPassword, systemPassword }));
}

/** Creates a fresh `manythreads_test_*` database and (by default) migrates it. Drop it with dropTestDatabase. */
export async function createTestDatabase(options: CreateTestDatabaseOptions = {}): Promise<TestDatabase> {
  const adminUrl = testAdminUrl();
  const name = `manythreads_test_${randomBytes(6).toString('hex')}`;
  const ownerUrl = withDatabase(adminUrl, name);
  const appUrl = withDatabase(adminUrl, name, { name: 'manythreads_app', password: DEFAULT_APP_PASSWORD });
  const systemUrl = withDatabase(adminUrl, name, { name: 'manythreads_system', password: DEFAULT_SYSTEM_PASSWORD });
  const admin = testClient({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
  const db: TestDatabase = { name, ownerUrl, appUrl, systemUrl, applied: 0 };
  if (options.migrate !== false) {
    db.applied = await migrateTestDatabase(db, [kernelMigrationSource, ...(options.sources ?? [])]);
  }
  return db;
}

/** Drops the temp database, terminating any connection still open to it. */
export async function dropTestDatabase(db: TestDatabase): Promise<void> {
  if (!/^manythreads_test_[0-9a-f]+$/.test(db.name)) throw new Error(`Refusing to drop ${db.name}`);
  const admin = testClient({ connectionString: testAdminUrl() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${db.name}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}

/** Valid kinds in a `COMMENT ON TABLE x IS 'rls: <kind>'` (PLAN.md P2-00; global tables are exempt from the comment). */
export const RLS_KINDS = ['team', 'person', 'workspace', 'system', 'global'] as const;
export type RlsKind = (typeof RLS_KINDS)[number];

const RLS_COMMENT = /^rls:\s*(team|person|workspace|system|global)\b/;

/** The kind named by a table comment, or undefined when it has none (or an unknown one). */
export function parseRlsComment(comment: string | null | undefined): RlsKind | undefined {
  const kind = comment ? RLS_COMMENT.exec(comment)?.[1] : undefined;
  return kind as RlsKind | undefined;
}

export interface RlsProblem {
  name: string;
  problems: string[];
}

interface Queryable {
  query(text: string): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/**
 * Tables in schema `app` that break the RLS rule (PLAN.md D3, P1-04, P2-00), with the reasons: not on the
 * `global_tables` allowlist and missing ENABLE, FORCE, a policy, or a valid `rls: <kind>` table comment; or tagged
 * `rls: global` without being on the allowlist. Run it as the owner.
 */
export async function explainRlsViolations(client: Queryable): Promise<RlsProblem[]> {
  const result = await client.query(`
    SELECT c.relname AS name,
           c.relrowsecurity AS enabled,
           c.relforcerowsecurity AS forced,
           EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS has_policy,
           obj_description(c.oid, 'pg_class') AS comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'app'
      AND c.relkind IN ('r', 'p')
      AND NOT c.relispartition
      AND c.relname NOT IN (SELECT name FROM app.global_tables)
    ORDER BY c.relname
  `);
  const out: RlsProblem[] = [];
  for (const row of result.rows) {
    const problems: string[] = [];
    if (!row['enabled']) problems.push('row level security is not enabled');
    if (!row['forced']) problems.push('row level security is not forced');
    if (!row['has_policy']) problems.push('no policy');
    const kind = parseRlsComment(row['comment'] as string | null);
    if (!kind) problems.push("missing table comment 'rls: team|person|workspace|system|global'");
    else if (kind === 'global') problems.push("tagged 'rls: global' but not in app.global_tables");
    if (problems.length > 0) out.push({ name: String(row['name']), problems });
  }
  return out;
}

/** Names of the tables explainRlsViolations reports. */
export async function findRlsViolations(client: Queryable): Promise<string[]> {
  return (await explainRlsViolations(client)).map((p) => p.name);
}

/**
 * Policy helpers that answer "may the caller see this team / resource?" for ONE row. In a read policy they run once per row
 * (70 to 250 microseconds each, so an unscoped count over 300,000 rows took 77 s); the policy must instead probe a set
 * computed once per statement: `team_id = ANY ((SELECT app.readable_team_ids('read'))::uuid[])` (kernel 0011, which also
 * documents the idiom). Names are matched schema-qualified in the plan.
 */
export const PER_ROW_POLICY_FUNCTIONS = ['can', 'can_in_team', 'is_team_member', 'team_role', 'has_role'] as const;

/** A per-row call the planner left in a scan, join or index condition of a table's read plan. */
export interface PerRowPolicyCall {
  table: string;
  /** Plan node type, e.g. `Seq Scan`. */
  node: string;
  /** Which condition: `Filter`, `Index Cond`, ... */
  clause: string;
  /** The offending function, e.g. `app.can_in_team`. */
  function: string;
  /** The full condition text from EXPLAIN. */
  condition: string;
}

interface PlanNode {
  'Node Type'?: string;
  'Parent Relationship'?: string;
  Plans?: PlanNode[];
  [key: string]: unknown;
}

const PLAN_CONDITIONS = ['Filter', 'Index Cond', 'Join Filter', 'Recheck Cond', 'One-Time Filter', 'Hash Cond', 'Merge Cond', 'TID Cond'];
const PER_ROW_CALL = new RegExp(`\\bapp\\.(${PER_ROW_POLICY_FUNCTIONS.join('|')})\\s*\\(`);

function collectPerRowCalls(node: PlanNode, table: string, out: PerRowPolicyCall[]): void {
  // An InitPlan runs once per statement, so a call inside it is exactly what the idiom wants.
  if (node['Parent Relationship'] === 'InitPlan') return;
  for (const clause of PLAN_CONDITIONS) {
    const condition = node[clause];
    if (typeof condition !== 'string') continue;
    const hit = PER_ROW_CALL.exec(condition);
    if (hit) out.push({ table, node: String(node['Node Type'] ?? '?'), clause, function: `app.${hit[1]}`, condition });
  }
  for (const child of node.Plans ?? []) collectPerRowCalls(child, table, out);
}

/**
 * EXPLAIN (VERBOSE) of `SELECT count(*) FROM app.<table>` as the non-system role manythreads_app (the plan carries the
 * table's row-level-security conditions) and every per-row call of app.can / can_in_team / is_team_member / team_role /
 * has_role left outside an InitPlan. Empty means the read policy hoists its team visibility. Tables manythreads_app cannot
 * read at all (system-only) have no plan to check and give []. Runs in a rolled-back transaction, so `client` may be the
 * owner connection (a superuser may SET ROLE; the plan does not depend on who the actor is).
 */
export async function findPerRowPolicyCalls(
  client: { query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }> },
  table: string,
): Promise<PerRowPolicyCall[]> {
  if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error(`Unsafe table name "${table}"`);
  const readable = await client.query(`SELECT has_table_privilege('manythreads_app', 'app.${table}', 'SELECT') AS ok`);
  if (readable.rows[0]?.['ok'] !== true) return [];
  const out: PerRowPolicyCall[] = [];
  await client.query('BEGIN');
  try {
    await client.query('SET LOCAL ROLE manythreads_app');
    await client.query('SET LOCAL search_path = pg_catalog'); // EXPLAIN qualifies function names that are not on the path
    const res = await client.query(`EXPLAIN (VERBOSE, FORMAT JSON) SELECT count(*) FROM app.${table}`);
    const raw = res.rows[0]?.['QUERY PLAN'];
    const parsed = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Array<{ Plan: PlanNode }>;
    const root = parsed[0]?.Plan;
    if (root) collectPerRowCalls(root, table, out);
  } finally {
    await client.query('ROLLBACK');
  }
  return out;
}

/** One query as the database owner (bypasses RLS): for specs that arrange or inspect state the API cannot reach. */
export async function ownerSql<T extends Record<string, unknown> = Record<string, unknown>>(
  ownerUrl: string,
  text: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const client = testClient({ connectionString: ownerUrl });
  await client.connect();
  try {
    return (await client.query<T>(text, [...params])).rows;
  } finally {
    await client.end();
  }
}

/** Migrations of the projects plugin (`app.projects`); pass it in `sources` after `channelsMigrationSource` (a project is tied to a channel). */
export const projectsMigrationSource: MigrationSource = {
  namespace: 'projects',
  dir: fileURLToPath(new URL('../../plugins/projects/migrations/', import.meta.url)),
};

/** Migrations of the onboarding plugin (`onboarding_state`, `onboarding_marks`, the setup checklist); needs only the kernel's. */
export const onboardingMigrationSource: MigrationSource = {
  namespace: 'onboarding',
  dir: fileURLToPath(new URL('../../plugins/onboarding/migrations/', import.meta.url)),
};

/** Migrations of the knowledge plugin (`knowledge_bases`, `knowledge_sources`, `knowledge_documents`, `knowledge_chunks`); needs the kernel's and the teams plugin's. */
export const knowledgeMigrationSource: MigrationSource = {
  namespace: 'knowledge',
  dir: fileURLToPath(new URL('../../plugins/knowledge/migrations/', import.meta.url)),
};

/** Migrations of the memory-inbox plugin (`memory_inbox_items`, `memory_inbox_extracts`); needs the kernel's, teams, channels, files and bots migrations. */
export const memoryInboxMigrationSource: MigrationSource = {
  namespace: 'memory-inbox',
  dir: fileURLToPath(new URL('../../plugins/memory-inbox/migrations/', import.meta.url)),
};

/** Migrations of the memory-share plugin (`memory_shares`, `memory_share_links`, `memory_share_runs`, the digest approval doors, deliveries, the Memory sharing switch, accept/pause/revoke); needs the kernel's, teams, channels, files, bots, approvals, memory and memory-inbox migrations (deliveries point at inbox items). */
export const memoryShareMigrationSource: MigrationSource = {
  namespace: 'memory-share',
  dir: fileURLToPath(new URL('../../plugins/memory-share/migrations/', import.meta.url)),
};

/** Migrations of the analytics plugin (`analytics_events` and its monthly partitions, `analytics_daily`, `analytics_progress`); they read only kernel tables, so they can be passed in `sources` anywhere after the kernel's. */
export const analyticsMigrationSource: MigrationSource = {
  namespace: 'analytics',
  dir: fileURLToPath(new URL('../../plugins/analytics/migrations/', import.meta.url)),
};

/** Migrations of the connections plugin (`connections`, `connection_grants`, `connection_secrets`); needs the kernel's, the teams plugin's and (for the compile) the bots plugin's. */
export const connectionsMigrationSource: MigrationSource = {
  namespace: 'connections',
  dir: fileURLToPath(new URL('../../plugins/connections/migrations/', import.meta.url)),
};

/** Migrations of the meetings plugin (`meetings`, `meeting_participants`, `meeting_segments`, `meeting_presence`); needs the kernel's, teams, channels, files and bots migrations. */
export const meetingsMigrationSource: MigrationSource = {
  namespace: 'meetings',
  dir: fileURLToPath(new URL('../../plugins/meetings/migrations/', import.meta.url)),
};

/** Migrations of the bridges plugin (`bridge_accounts`, `bridge_secrets`, `bridge_identities`, `bridge_link_codes`, `bridge_links`, `bridge_dm_sessions`, `bridge_messages`, `bridge_unlinked_chats`); needs the kernel's, teams, channels and bots migrations. */
export const bridgesMigrationSource: MigrationSource = {
  namespace: 'bridges',
  dir: fileURLToPath(new URL('../../plugins/bridges/migrations/', import.meta.url)),
};

/** Migrations of the surfaces plugin (`surfaces`, `surface_events`); needs the kernel's, teams, channels, files and bots migrations. */
export const surfacesMigrationSource: MigrationSource = {
  namespace: 'surfaces',
  dir: fileURLToPath(new URL('../../plugins/surfaces/migrations/', import.meta.url)),
};
