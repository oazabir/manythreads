import {
  MfaFactorKind,
  AppointmentStatus,
  IncidentStatus,
  AvatarPhotoType,
  AclPermission,
  BridgeCodePurpose,
  BridgeMessageDirection,
  BridgeMessageStatus,
  BridgeProvider,
  BridgeSecretName,
  BridgeStatus,
  KnowledgeConnectorProvider,
  KnowledgeSourceStatus,
  ScheduledMeetingProvider,
  ScheduledMeetingStatus,
  ApprovalDecisionKind,
  ApprovalOutcome,
  ApprovalResumeKind,
  ApprovalSource,
  ApprovalStatus,
  BotKind,
  BotRuntime,
  BotRunStatus,
  BotRunTrigger,
  BotStatus,
  BookmarkKind,
  BookmarkTargetKind,
  BotVisibility,
  ChannelKind,
  ChatVote,
  ConversationTitleSource,
  ConversationVisibility,
  CustomEmojiType,
  LlmAliasTestCause,
  LlmAliasTestOutcome,
  MemoryRetainOutcome,
  MeetingNotesLocation,
  MeetingNotesStatus,
  MeetingRecordingCap,
  MeetingRecordingStopReason,
  MeetingShareRequestState,
  MeetingGuestState,
  MeetingShareGranteeKind,
  MemorySourceKind,
  MemoryStore,
  AuditActorKind,
  TerminalEndReason,
  TerminalStatus,
  DlpDetectorSetting,
  DlpRuleSetting,
  AuditCategory,
  AuditOutcome,
  AuditSource,
  KnowledgeDocumentKind,
  KnowledgeDocumentStatus,
  KnowledgeBaseState,
  KnowledgeGapOutcome,
  KnowledgeSourceKind,
  ConnectionEnvironment,
  MailDirection,
  ConnectionScope,
  ConnectionStatus,
  PersonConnectionProblem,
  PersonConnectionState,
  InboxFailureStage,
  PersonalMemoryAuthorKind,
  MeetingConsent,
  MeetingEndReason,
  MeetingSegmentSource,
  MeetingKind,
  MeetingSeriesFrequency,
  MeetingSeriesStatus,
  MeetingReviewStatus,
  MeetingState,
  MeetingTranscription,
  InboxHoldReason,
  InboxKind,
  InboxOrigin,
  InboxSenderCheck,
  ShareApproval,
  ShareLinkEnd,
  ShareLinkState,
  ShareMode,
  ShareRunState,
  ShareRunTrigger,
  ShareStatus,
  InboxState,
  BotRunnerKind,
  BotRunnerSignInScope,
  BotRunnerStatus,
  BotRunnerTeamSignInState,
  BotServerStatus,
  HermesConnectionAgent,
  BotRunnerAgent,
  HermesConnectionKind,
  RunActivityKind,
  RunViewState,
  HermesConnectionStatus,
  HandoffMode,
  ScheduledJobEffort,
  RoutineOutputMode,
  PersonalRoutineStopReason,
  ScheduledJobKind,
  ScheduledJobRunStatus,
  RunnerStatus,
  TaskEventType,
  TaskPullRequestState,
  TaskKind,
  TaskPriority,
  TaskState,
  OkfStatus,
  OkfTrustTier,
  SidebarSort,
  ScheduledMessageState,
  MentionKind,
  PresenceStatus,
  AclSubjectType,
  ActorKind,
  AuthProviderKind,
  EntityType,
  EmailVerificationPurpose,
  LlmAliasName,
  LlmBudgetWindow,
  LlmGuardPreset,
  LlmLimitScope,
  LlmProviderKind,
  InvitationRole,
  JobState,
  PersonStatus,
  ReadTargetType,
  EvalMode,
  EvalRunStatus,
  ReassessmentReason,
  ReassessmentStatus,
  RunDecisionKind,
  RunDecisionOutcome,
  EvalTrigger,
  OnboardingMarkKind,
  OnboardingMarkStep,
  ProposalAuthorKind,
  ProposalOp,
  ProposalStatus,
  SetupStatus,
  WorkshopMode,
  WorkshopStatus,
  RunSourceScope,
  SurfaceEventKind,
  ScopedKvScopeType,
  TeamRole,
  ThemeChoice,
  Palette,
  Density,
  WorkspaceRole,
} from '@manythreads/shared';
import {
  createTestDatabase,
  dropTestDatabase,
  approvalsMigrationSource,
  bridgesMigrationSource,
  bookmarksMigrationSource,
  botsMigrationSource,
  channelsMigrationSource,
  conversationsMigrationSource,
  filesMigrationSource,
  gatewayLlmMigrationSource,
  knowledgeMigrationSource,
  connectionsMigrationSource,
  meetingsMigrationSource,
  surfacesMigrationSource,
  memoryInboxMigrationSource,
  memoryMigrationSource,
  memoryShareMigrationSource,
  onboardingMigrationSource,
  proposalsMigrationSource,
  workshopMigrationSource,
  auditMigrationSource,
  guardrailsDlpMigrationSource,
  scheduledJobsMigrationSource,
  botRunnersMigrationSource,
  runtimeHermesMigrationSource,
  tasksMigrationSource,
  teamsMigrationSource,
  testKernelMigrationSource,
  type TestDatabase,
  testClient,
} from '@manythreads/test-utils';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * PLAN Appendix B rule 7: an enum is a `z.enum` in `packages/shared` AND a SQL `CHECK (col IN (...))`, and both list the same
 * values in the same order. The database is the source of truth here (`pg_get_constraintdef` of the migrated schema, so the
 * SQL spelling does not matter), and the map below is complete by construction: a migration that adds a `text` column with
 * `CHECK (col IN (...))` fails the "every enum column is mapped" test until its Zod enum is listed, so the two cannot drift.
 *
 * Adding an enum table (channels, tasks, ...): add `'<table>.<column>': <ZodEnum>` below; plugin tables are migrated here
 * through `sources` in beforeAll.
 */
const ENUM_COLUMNS: Record<string, { options: readonly string[] }> = {
  'actors.kind': ActorKind,
  'jobs.state': JobState,
  'scoped_kv.scope_type': ScopedKvScopeType,
  'workspace_members.role': WorkspaceRole,
  'people.status': PersonStatus,
  'mfa_factors.kind': MfaFactorKind,
  'people.theme': ThemeChoice,
  'people.density': Density,
  'people.palette': Palette,
  'person_photos.content_type': AvatarPhotoType,
  'auth_providers.kind': AuthProviderKind,
  'invitations.role': InvitationRole,
  'email_verifications.purpose': EmailVerificationPurpose,
  'team_members.role': TeamRole,
  'acl_entries.subject_type': AclSubjectType,
  'acl_entries.permission': AclPermission,
  'read_state.target_type': ReadTargetType,
  'entity_links.src_type': EntityType,
  'entity_links.dst_type': EntityType,
  'channels.kind': ChannelKind,
  'channel_bookmarks.kind': BookmarkKind,
  'bookmarks.kind': BookmarkTargetKind,
  'sidebar_prefs.sort': SidebarSort,
  'scheduled_messages.state': ScheduledMessageState,
  'custom_emoji.content_type': CustomEmojiType,
  'message_mentions.kind': MentionKind,
  'presence.status': PresenceStatus,
  'bots.kind': BotKind,
  'bots.runtime': BotRuntime,
  'bots.visibility': BotVisibility,
  'bots.status': BotStatus,
  'bot_runs.trigger_type': BotRunTrigger,
  'bot_runs.status': BotRunStatus,
  'run_source_log.scope': RunSourceScope,
  'llm_providers.kind': LlmProviderKind,
  'llm_aliases.alias': LlmAliasName,
  'llm_limits.scope': LlmLimitScope,
  'llm_limits.budget_window': LlmBudgetWindow,
  'llm_settings.preset': LlmGuardPreset,
  'llm_spend.alias': LlmAliasName,
  'llm_alias_tests.alias': LlmAliasName,
  'llm_alias_tests.outcome': LlmAliasTestOutcome,
  'llm_alias_tests.cause': LlmAliasTestCause,
  'knowledge_bases.status': KnowledgeBaseState,
  'knowledge_gaps.outcome': KnowledgeGapOutcome,
  'knowledge_documents.kind': KnowledgeDocumentKind,
  'knowledge_documents.status': KnowledgeDocumentStatus,
  'knowledge_sources.kind': KnowledgeSourceKind,
  'knowledge_sources.provider': KnowledgeConnectorProvider,
  'knowledge_sources.status': KnowledgeSourceStatus,
  'scheduled_meetings.provider': ScheduledMeetingProvider,
  'scheduled_meetings.status': ScheduledMeetingStatus,
  'bridge_accounts.provider': BridgeProvider,
  'bridge_accounts.status': BridgeStatus,
  'bridge_secrets.name': BridgeSecretName,
  'bridge_link_codes.purpose': BridgeCodePurpose,
  'bridge_messages.direction': BridgeMessageDirection,
  'bridge_messages.status': BridgeMessageStatus,
  'connections.scope': ConnectionScope,
  'connections.status': ConnectionStatus,
  'connections.environment': ConnectionEnvironment,
  'connection_messages.direction': MailDirection,
  'connection_oauth.state': PersonConnectionState,
  'connection_oauth.last_problem': PersonConnectionProblem,
  'meetings.state': MeetingState,
  'meetings.kind': MeetingKind,
  'meetings.end_reason': MeetingEndReason,
  'meetings.transcription': MeetingTranscription,
  'meeting_settings.transcribe_cap': MeetingTranscription,
  'meeting_participants.consent_transcribe': MeetingConsent,
  'meeting_participants.consent_record': MeetingConsent,
  'meeting_segments.source': MeetingSegmentSource,
  'meeting_settings.recording_cap': MeetingRecordingCap,
  'meeting_notes.location': MeetingNotesLocation,
  'meeting_notes.status': MeetingNotesStatus,
  'meeting_shares.grantee_kind': MeetingShareGranteeKind,
  'meeting_recordings.stop_reason': MeetingRecordingStopReason,
  'meeting_share_requests.state': MeetingShareRequestState,
  'meeting_guests.state': MeetingGuestState,
  'meeting_guests.consent_transcribe': MeetingConsent,
  'meeting_series.kind': MeetingKind,
  'meeting_series.frequency': MeetingSeriesFrequency,
  'meeting_series.status': MeetingSeriesStatus,
  'meeting_reviews.status': MeetingReviewStatus,
  'surface_events.kind': SurfaceEventKind,
  'memory_inbox_items.origin': InboxOrigin,
  'memory_inbox_items.state': InboxState,
  'memory_inbox_items.kind': InboxKind,
  'memory_inbox_items.hold_reason': InboxHoldReason,
  'memory_inbox_items.sender_check': InboxSenderCheck,
  'memory_inbox_items.failed_stage': InboxFailureStage,
  'memory_personal_inbox_items.kind': InboxKind,
  'memory_personal_files.status': OkfStatus,
  'memory_personal_files.trust_tier': OkfTrustTier,
  'memory_personal_versions.author_kind': PersonalMemoryAuthorKind,
  'memory_shares.status': ShareStatus,
  'memory_shares.mode': ShareMode,
  'memory_shares.approval': ShareApproval,
  'memory_share_links.state': ShareLinkState,
  'memory_share_links.ended_reason': ShareLinkEnd,
  'memory_share_runs.state': ShareRunState,
  'memory_share_runs.trigger_kind': ShareRunTrigger,
  'memory_share_runs.mode': ShareMode,
  'onboarding_marks.step': OnboardingMarkStep,
  'onboarding_marks.kind': OnboardingMarkKind,
  'approvals.source': ApprovalSource,
  'approvals.status': ApprovalStatus,
  'approvals.outcome': ApprovalOutcome,
  'approvals.resume_kind': ApprovalResumeKind,
  'approval_decisions.decision': ApprovalDecisionKind,
  'conversations.visibility': ConversationVisibility,
  'conversations.title_source': ConversationTitleSource,
  'conversation_feedback.vote': ChatVote,
  'memory_retain_log.store': MemoryStore,
  'memory_retain_log.source_kind': MemorySourceKind,
  'memory_retain_log.outcome': MemoryRetainOutcome,
  'memory_concepts.status': OkfStatus,
  'memory_concepts.trust_tier': OkfTrustTier,
  'tasks.state': TaskState,
  'board_card_places.state': TaskState,
  'tasks.kind': TaskKind,
  'tasks.priority': TaskPriority,
  'task_events.type': TaskEventType,
  'tasks.pull_request_state': TaskPullRequestState,
  'handoffs.mode': HandoffMode,
  'runners.status': RunnerStatus,
  'hermes_connections.kind': HermesConnectionKind,
  'hermes_connections.agent': HermesConnectionAgent,
  'hermes_connections.status': HermesConnectionStatus,
  'run_view.state': RunViewState,
  'run_activity.kind': RunActivityKind,
  'bot_runners.kind': BotRunnerKind,
  'bot_runners.agent': BotRunnerAgent,
  'bot_runners.status': BotRunnerStatus,
  'bot_runners.sign_in_scope': BotRunnerSignInScope,
  'bot_runner_team_signins.state': BotRunnerTeamSignInState,
  'bot_servers.status': BotServerStatus,
  'scheduled_jobs.kind': ScheduledJobKind,
  'scheduled_jobs.effort': ScheduledJobEffort,
  'scheduled_jobs.output_mode': RoutineOutputMode,
  'scheduled_jobs.stopped_reason': PersonalRoutineStopReason,
  'scheduled_job_runs.status': ScheduledJobRunStatus,
  'proposals.author_kind': ProposalAuthorKind,
  'proposals.op': ProposalOp,
  'proposals.status': ProposalStatus,
  'setup_sessions.status': SetupStatus,
  'workshop_sessions.status': WorkshopStatus,
  'workshop_sessions.mode': WorkshopMode,
  'terminal_sessions.status': TerminalStatus,
  'terminal_sessions.end_reason': TerminalEndReason,
  // (terminal_sessions.sandbox_kind has one value, so Postgres stores its CHECK as `= 'rehearsal'`, not `IN (...)`: there is no list for the rule to compare)
  'audit_events.actor_kind': AuditActorKind,
  'audit_events.category': AuditCategory,
  'audit_events.outcome': AuditOutcome,
  'audit_events.source': AuditSource,
  'dlp_detectors.action': DlpDetectorSetting,
  'dlp_custom_rules.action': DlpRuleSetting,
  'bot_eval_runs.trigger': EvalTrigger,
  'bot_eval_runs.mode': EvalMode,
  'bot_eval_runs.status': EvalRunStatus,
  'run_decisions.kind': RunDecisionKind,
  'run_decisions.outcome': RunDecisionOutcome,
  'bot_reassessments.reason': ReassessmentReason,
  'bot_reassessments.status': ReassessmentStatus,
  'appointments.kind': MeetingKind,
  'appointments.status': AppointmentStatus,
  'incidents.status': IncidentStatus,
};

/**
 * CHECK (col IN (...)) columns that are deliberately not a shared enum, with the reason. Empty today.
 * (A value set that only the database knows is still an enum; prefer adding the Zod schema.)
 */
const NOT_SHARED_ENUMS: Record<string, string> = {
  'mfa_challenges.purpose': 'which step a one-time challenge belongs to (second sign-in step, saving a passkey, signing in with one); it never leaves the identity-password plugin',
  'memory_inbox_items.stage': 'pipeline bookkeeping (which job runs next); it never leaves the memory-inbox plugin',
  'memory_personal_inbox_items.stage': 'pipeline bookkeeping (which job runs next); it never leaves the memory-inbox plugin',
  'memory_personal_inbox_items.state': 'a subset of InboxState (a person\'s own inbox has no needs_review); the shape the API sends is PersonalInboxItem, which uses InboxState',
  'memory_personal_inbox_items.origin': 'a subset of InboxOrigin (a person drops a file, a note or a message; no email, share or bot door); the API shape uses InboxOrigin',
  'memory_personal_inbox_items.hold_reason': 'a subset of InboxHoldReason (foreign_bundle, dlp, oversize; no team rules); the API shape uses InboxHoldReason',
  'memory_personal_inbox_items.failed_stage': 'a subset of InboxFailureStage (extract, commit); the API shape never carries it',
  'bots.scope': 'no client shape carries it yet; the workspace Brain (P20-07) adds the shared enum with the field',
  'standup_asks.skipped': 'why a stand-up question was not sent (out of office, do not disturb); it stays in the channels plugin and only its plain words reach the summary',
  'test_site_slots.state': 'the lease bookkeeping of a team\'s test sites; it never leaves the tasks plugin (a lease answers with the slot\'s address, not its state)',
};

let db: TestDatabase;
let owner: pg.Client;
let found: Map<string, string[]>;

/** `CHECK (((role)::text = ANY ((ARRAY['lead'::character varying, ...])::text[])))` -> ['lead', ...], in written order. */
const checkValues = (definition: string): string[] => [...definition.matchAll(/'((?:[^']|'')*)'::/g)].map((m) => (m[1] ?? '').replace(/''/g, "'"));

beforeAll(async () => {
  db = await createTestDatabase({
    sources: [testKernelMigrationSource, teamsMigrationSource, channelsMigrationSource, filesMigrationSource, botsMigrationSource, gatewayLlmMigrationSource, approvalsMigrationSource, memoryMigrationSource, conversationsMigrationSource, tasksMigrationSource, scheduledJobsMigrationSource, runtimeHermesMigrationSource, botRunnersMigrationSource, proposalsMigrationSource, workshopMigrationSource, auditMigrationSource, guardrailsDlpMigrationSource, onboardingMigrationSource, knowledgeMigrationSource, connectionsMigrationSource, memoryInboxMigrationSource, memoryShareMigrationSource, meetingsMigrationSource, surfacesMigrationSource, bridgesMigrationSource, bookmarksMigrationSource],
  });
  owner = testClient({ connectionString: db.ownerUrl });
  await owner.connect();
  const rows = await owner.query<{ table: string; column: string; def: string }>(`
    SELECT c.relname AS "table", a.attname AS "column", pg_get_constraintdef(con.oid) AS def
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
    WHERE con.contype = 'c' AND n.nspname = 'app' AND cardinality(con.conkey) = 1
      AND pg_get_constraintdef(con.oid) ~ '= ANY \\(\\(?ARRAY\\['
    ORDER BY 1, 2
  `);
  found = new Map(rows.rows.map((r) => [`${r.table}.${r.column}`, checkValues(r.def)]));
}, 120_000);

afterAll(async () => {
  await owner?.end();
  if (db) await dropTestDatabase(db);
});

describe('Zod enums vs SQL CHECK (Appendix B rule 7)', () => {
  it('finds the CHECK (col IN (...)) columns of the migrated schema', () => {
    expect(found.size).toBeGreaterThanOrEqual(Object.keys(ENUM_COLUMNS).length);
    expect(found.get('team_members.role')).toEqual(['lead', 'member']);
  });

  it('every enum column in the database is mapped to a shared enum (or explained)', () => {
    const unmapped = [...found.keys()].filter((k) => !(k in ENUM_COLUMNS) && !(k in NOT_SHARED_ENUMS));
    expect(unmapped, `add these to ENUM_COLUMNS with their Zod enum: ${unmapped.join(', ')}`).toEqual([]);
  });

  it('every mapped column still exists with a CHECK', () => {
    const stale = Object.keys(ENUM_COLUMNS).filter((k) => !found.has(k));
    expect(stale, `no CHECK (col IN (...)) in the database for: ${stale.join(', ')}`).toEqual([]);
    const staleExplained = Object.keys(NOT_SHARED_ENUMS).filter((k) => !found.has(k));
    expect(staleExplained).toEqual([]);
  });

  it.each(Object.entries(ENUM_COLUMNS))('%s lists the same values, in the same order, as its z.enum', (column, schema) => {
    expect([...schema.options], `${column}: z.enum vs SQL CHECK`).toEqual(found.get(column));
  });

  it('notices a drifted CHECK (the comparison is not vacuous)', async () => {
    await owner.query(`CREATE TABLE app.enum_probe (id uuid PRIMARY KEY, state text NOT NULL CHECK (state IN ('a', 'b', 'c')))`);
    try {
      const r = await owner.query<{ def: string }>(
        `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'app.enum_probe'::regclass AND contype = 'c'`,
      );
      expect(checkValues(r.rows[0]?.def ?? '')).toEqual(['a', 'b', 'c']);
      expect(checkValues(r.rows[0]?.def ?? '')).not.toEqual(['a', 'b']);
    } finally {
      await owner.query('DROP TABLE app.enum_probe');
    }
  });
});
