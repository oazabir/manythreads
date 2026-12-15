import { z } from 'zod';
import { ChannelMessagePostedEvent } from './channel.message.posted.ts';
import { ChannelMarkdownRepairedEvent } from './channel.markdown.repaired.ts';
import { ChannelMessageEditedEvent } from './channel.message.edited.ts';
import { ChannelMessageTranscribedEvent } from './channel.message.transcribed.ts';
import { ChannelMessageAckedEvent } from './channel.message.acked.ts';
import { ChannelMessageNudgedEvent } from './channel.message.nudged.ts';
import { ChannelMessageDeletedEvent } from './channel.message.deleted.ts';
import { ChannelReactionChangedEvent } from './channel.reaction.changed.ts';
import { ChannelMessagePinChangedEvent } from './channel.message.pin_changed.ts';
import { ChannelChannelCreatedEvent } from './channel.channel.created.ts';
import { ChannelChannelUpdatedEvent } from './channel.channel.updated.ts';
import { ChannelChannelArchivedEvent } from './channel.channel.archived.ts';
import { ChannelMemberAddedEvent } from './channel.member.added.ts';
import { ChannelMemberRemovedEvent } from './channel.member.removed.ts';
import { ChannelMentionCreatedEvent } from './channel.mention.created.ts';
import { ChannelScheduledMessageChangedEvent } from './channel.scheduled_message.changed.ts';
import { ChannelCustomEmojiChangedEvent } from './channel.custom_emoji.changed.ts';
import { ChannelPollCreatedEvent } from './channel.poll.created.ts';
import { ChannelPollVotedEvent } from './channel.poll.voted.ts';
import { ChannelPollClosedEvent } from './channel.poll.closed.ts';
import { NotificationsDigestSentEvent } from './notifications.digest.sent.ts';
import { NotificationsDigestUnsubscribedEvent } from './notifications.digest.unsubscribed.ts';
import { NotificationsNotificationCreatedEvent } from './notifications.notification.created.ts';
import { PresenceDndChangedEvent } from './presence.dnd.changed.ts';
import { RemindersReminderDueEvent } from './reminders.reminder.due.ts';
import { RemindersReminderChangedEvent } from './reminders.reminder.changed.ts';
import { FilesFileUploadedEvent } from './files.file.uploaded.ts';
import { FilesFileDeletedEvent } from './files.file.deleted.ts';
import { FilesFileRestoredEvent } from './files.file.restored.ts';
import { PersonalSpaceOpenedEvent } from './personal.space.opened.ts';
import { PersonalSpaceExportedEvent } from './personal.space.exported.ts';
import { RepoRepoCommittedEvent } from './repo.repo.committed.ts';
import { PagesPageWrittenEvent } from './pages.page.written.ts';
import { BotsBotLoadedEvent } from './bots.bot.loaded.ts';
import { BotsBotInvalidEvent } from './bots.bot.invalid.ts';
import { BotsBotRemovedEvent } from './bots.bot.removed.ts';
import { BotsRunClosedEvent } from './bots.run.closed.ts';
import { BotsRunOpenedEvent } from './bots.run.opened.ts';
import { AnswerAnswerPostedEvent } from './answer.answer.posted.ts';
import { AnswerAnswerSharedEvent } from './answer.answer.shared.ts';
import { ConversationsConversationStartedEvent } from './conversations.conversation.started.ts';
import { ConversationsConversationRenamedEvent } from './conversations.conversation.renamed.ts';
import { ConversationsConversationMovedEvent } from './conversations.conversation.moved.ts';
import { ConversationsFeedbackGivenEvent } from './conversations.feedback.given.ts';
import { ConversationsTurnRegeneratedEvent } from './conversations.turn.regenerated.ts';
import { RetentionSweepCompletedEvent } from './retention.sweep.completed.ts';
import { RetentionSettingsChangedEvent } from './retention.settings.changed.ts';
import { RetentionJobHistoryChangedEvent } from './retention.job_history.changed.ts';
import { AgentUpdatesRunFinishedEvent } from './agent_updates.run.finished.ts';
import { AgentUpdatesSettingsChangedEvent } from './agent_updates.settings.changed.ts';
import { BackupsRunFinishedEvent } from './backups.run.finished.ts';
import { BackupsSettingsChangedEvent } from './backups.settings.changed.ts';
import { MaintenanceRunCompletedEvent } from './maintenance.run.completed.ts';
import { MaintenanceSettingsChangedEvent } from './maintenance.settings.changed.ts';
import { LinkPreviewSettingsUpdatedEvent } from './linkpreview.settings.updated.ts';
import { ImportPersonClaimedEvent } from './import.person.claimed.ts';
import { ImportRunAnalysedEvent } from './import.run.analysed.ts';
import { ImportRunFinishedEvent } from './import.run.finished.ts';
import { ImportRunStartedEvent } from './import.run.started.ts';
import { ImportRunUploadedEvent } from './import.run.uploaded.ts';
import { OpsHealthChangedEvent } from './ops.health.changed.ts';
import { AuditExportCreatedEvent } from './audit.export.created.ts';
import { ApprovalsApprovalRequestedEvent } from './approvals.approval.requested.ts';
import { ApprovalsApprovalDecidedEvent } from './approvals.approval.decided.ts';
import { ApprovalsApprovalResumedEvent } from './approvals.approval.resumed.ts';
import { TasksBoardCreatedEvent } from './tasks.board.created.ts';
import { TasksBoardUpdatedEvent } from './tasks.board.updated.ts';
import { TasksTaskCreatedEvent } from './tasks.task.created.ts';
import { TasksTaskUpdatedEvent } from './tasks.task.updated.ts';
import { TasksTaskClaimedEvent } from './tasks.task.claimed.ts';
import { TasksTaskCompletedEvent } from './tasks.task.completed.ts';
import { TasksTaskHandedOffEvent } from './tasks.task.handed_off.ts';
import { ScheduledJobsScheduledJobRanEvent } from './scheduled_jobs.scheduled_job.ran.ts';
import { ScheduledJobsScheduledJobStoppedEvent } from './scheduled_jobs.scheduled_job.stopped.ts';
import { HermesConnectionCreatedEvent } from './hermes.connection.created.ts';
import { HermesConnectionUpdatedEvent } from './hermes.connection.updated.ts';
import { HermesConnectionDeletedEvent } from './hermes.connection.deleted.ts';
import { HermesConnectionTestedEvent } from './hermes.connection.tested.ts';
import { HermesProfilesChangedEvent } from './hermes.profiles.changed.ts';
import { BotRunnerCreatedEvent } from './bot_runner.runner.created.ts';
import { BotRunnerUpdatedEvent } from './bot_runner.runner.updated.ts';
import { BotRunnerDeletedEvent } from './bot_runner.runner.deleted.ts';
import { ConnectionsConnectionChangedEvent } from './connections.connection.changed.ts';
import { MeetingsMeetingStartedEvent } from './meetings.meeting.started.ts';
import { MeetingsMeetingEndedEvent } from './meetings.meeting.ended.ts';
import { MeetingsParticipantJoinedEvent } from './meetings.participant.joined.ts';
import { MeetingsParticipantLeftEvent } from './meetings.participant.left.ts';
import { MeetingsConsentChangedEvent } from './meetings.consent.changed.ts';
import { MeetingsTranscriptWrittenEvent } from './meetings.transcript.written.ts';
import { MeetingsNotesWrittenEvent } from './meetings.notes.written.ts';
import { MeetingsNotetakerAddedEvent } from './meetings.notetaker.added.ts';
import { MeetingsNotetakerRemovedEvent } from './meetings.notetaker.removed.ts';
import { MeetingsRecordingStartedEvent } from './meetings.recording.started.ts';
import { MeetingsScheduledCreatedEvent } from './meetings.scheduled.created.ts';
import { MeetingsScheduledChangedEvent } from './meetings.scheduled.changed.ts';
import { MeetingsScheduledCancelledEvent } from './meetings.scheduled.cancelled.ts';
import { MeetingsScheduledStartingSoonEvent } from './meetings.scheduled.starting_soon.ts';
import { MeetingsInviteSentEvent } from './meetings.invite.sent.ts';
import { MeetingsShareRequestAnsweredEvent } from './meetings.share_request.answered.ts';
import { MeetingsGuestLinkCreatedEvent } from './meetings.guest_link.created.ts';
import { MeetingsGuestLinkRevokedEvent } from './meetings.guest_link.revoked.ts';
import { MeetingsGuestAskedEvent } from './meetings.guest.asked.ts';
import { MeetingsGuestAdmittedEvent } from './meetings.guest.admitted.ts';
import { MeetingsGuestDeniedEvent } from './meetings.guest.denied.ts';
import { MeetingsGuestRemovedEvent } from './meetings.guest.removed.ts';
import { MeetingsGuestLeftEvent } from './meetings.guest.left.ts';
import { MeetingsGuestAnsweredEvent } from './meetings.guest.answered.ts';
import { KnowledgeSourceSyncedEvent } from './knowledge.source.synced.ts';
import { WebhooksProviderEndpointChangedEvent } from './webhooks.provider_endpoint.changed.ts';
import { WebhooksProviderEventReceivedEvent } from './webhooks.provider_event.received.ts';
import { WebhooksProviderEventRefusedEvent } from './webhooks.provider_event.refused.ts';
import { BridgesAccountChangedEvent } from './bridges.account.changed.ts';
import { BridgesChannelLinkedEvent } from './bridges.channel.linked.ts';
import { BridgesChannelUnlinkedEvent } from './bridges.channel.unlinked.ts';
import { BridgesIdentityLinkedEvent } from './bridges.identity.linked.ts';
import { BridgesIdentityUnlinkedEvent } from './bridges.identity.unlinked.ts';
import { BridgesMessageRefusedEvent } from './bridges.message.refused.ts';
import { ConnectionsPersonOffboardedEvent } from './connections.person.offboarded.ts';
import { MeetingsRecordingStoppedEvent } from './meetings.recording.stopped.ts';
import { MeetingsNotesSharedEvent } from './meetings.notes.shared.ts';
import { MeetingsNotesSavedEvent } from './meetings.notes.saved.ts';
import { SurfacesSurfaceRenderedEvent } from './surfaces.surface.rendered.ts';
import { SurfacesSurfaceUpdatedEvent } from './surfaces.surface.updated.ts';
import { SurfacesSurfaceEventPostedEvent } from './surfaces.surface.event_posted.ts';
import { BotRunnerTestedEvent } from './bot_runner.runner.tested.ts';
import { BotRunnerAgentAuthChangedEvent } from './bot_runner.agent_auth.changed.ts';
import { BotRunnerSignInScopeChangedEvent } from './bot_runner.sign_in_scope.changed.ts';
import { BotRunnerAvailabilityChangedEvent } from './bot_runner.availability.changed.ts';
import { BotRunnerDefaultChangedEvent } from './bot_runner.default.changed.ts';
import { BotRunnerNodeChangedEvent } from './bot_runner.node.changed.ts';
import { BotRunnerPodNetworkChangedEvent } from './bot_runner.pod_network.changed.ts';
import { BotServerChangedEvent } from './bot_server.server.changed.ts';
import { BotRunnerTermsAcceptedEvent } from './bot_runner.terms.accepted.ts';
import { ClaudePodCredentialsUploadedEvent } from './claude_pod.credentials.uploaded.ts';
import { ClaudePodCredentialsReplacedEvent } from './claude_pod.credentials.replaced.ts';
import { ClaudePodCredentialsRemovedEvent } from './claude_pod.credentials.removed.ts';
import { ClaudePodRunnerPausedEvent } from './claude_pod.runner.paused.ts';
import { CodexPodCredentialsUploadedEvent } from './codex_pod.credentials.uploaded.ts';
import { CodexPodCredentialsReplacedEvent } from './codex_pod.credentials.replaced.ts';
import { CodexPodCredentialsRemovedEvent } from './codex_pod.credentials.removed.ts';
import { CodexPodRunnerPausedEvent } from './codex_pod.runner.paused.ts';
import { BotRunnerRunRefusedEvent } from './bot_runner.run.refused.ts';
import { BotRunnerRunRetriedEvent } from './bot_runner.run.retried.ts';
import { BotRunnerRunUnmeteredEvent } from './bot_runner.run.unmetered.ts';
import { BotsPairingRotatedEvent } from './bots.pairing.rotated.ts';
import { BotsPersonalConsentChangedEvent } from './bots.personal_consent.changed.ts';
import { MemoryPersonalWrittenEvent } from './memory.personal.written.ts';
import { MemoryPersonalItemChangedEvent } from './memory.personal_item.changed.ts';
import { KnowledgePersonalBaseChangedEvent } from './knowledge.personal_base.changed.ts';
import { BotsEvalRunFinishedEvent } from './bots.eval.run.finished.ts';
import { WorkshopReassessmentCreatedEvent } from './workshop.reassessment.created.ts';
import { WorkshopReassessmentClosedEvent } from './workshop.reassessment.closed.ts';
import { WorkshopReplayStartedEvent } from './workshop.replay.started.ts';
import { WorkshopTerminalOpenedEvent } from './workshop.terminal.opened.ts';
import { WorkshopTerminalClosedEvent } from './workshop.terminal.closed.ts';
import { RunnersJobRefusedEvent } from './runners.job.refused.ts';
import { RunnersRunnerConnectedEvent } from './runners.runner.connected.ts';
import { RunnersRunnerDisconnectedEvent } from './runners.runner.disconnected.ts';
import { RunnersTokenMintedEvent } from './runners.token.minted.ts';
import { RunnersTokenRevokedEvent } from './runners.token.revoked.ts';
import { WebhooksHookCreatedEvent } from './webhooks.hook.created.ts';
import { WebhooksHookRotatedEvent } from './webhooks.hook.rotated.ts';
import { WebhooksHookRevokedEvent } from './webhooks.hook.revoked.ts';
import { WebhooksHookSigningChangedEvent } from './webhooks.hook.signing_changed.ts';
import { WebhooksHookUseFailedEvent } from './webhooks.hook.use_failed.ts';
import { WebhooksTokenChangedEvent } from './webhooks.token.changed.ts';
import { WebhooksTokenUsedEvent } from './webhooks.token.used.ts';
import { WebhooksOutgoingChangedEvent } from './webhooks.outgoing.changed.ts';
import { WebhooksOutgoingDeliveredEvent } from './webhooks.outgoing.delivered.ts';
import { ProposalsProposalCreatedEvent } from './proposals.proposal.created.ts';
import { ProposalsProposalAppliedEvent } from './proposals.proposal.applied.ts';
import { ProposalsProposalRejectedEvent } from './proposals.proposal.rejected.ts';
import { LlmConfigAppliedEvent } from './llm.config.applied.ts';
import { LlmKeyChangedEvent } from './llm.key.changed.ts';
import { LlmBudgetExceededEvent } from './llm.budget.exceeded.ts';
import { LlmGuardDecidedEvent } from './llm.guard.decided.ts';
import { LlmAliasTestedEvent } from './llm.alias.tested.ts';
import { OnboardingStepMarkedEvent } from './onboarding.step.marked.ts';
import { OnboardingGoalLaunchedEvent } from './onboarding.goal.launched.ts';
import { OnboardingChecklistDismissedEvent } from './onboarding.checklist.dismissed.ts';
import { GuardrailsDlpDecidedEvent } from './guardrails.dlp.decided.ts';
import { GuardrailsEgressDecidedEvent } from './guardrails.egress.decided.ts';
import { GuardrailsPolicyUpdatedEvent } from './guardrails.policy.updated.ts';
import { KnowledgeBaseCreatedEvent } from './knowledge.base.created.ts';
import { KnowledgeBaseDeletedEvent } from './knowledge.base.deleted.ts';
import { KnowledgeDocumentAddedEvent } from './knowledge.document.added.ts';
import { KnowledgeDocumentRemovedEvent } from './knowledge.document.removed.ts';
import { KnowledgeBaseResyncedEvent } from './knowledge.base.resynced.ts';
import { ConnectionsInboxClaimedEvent } from './connections.inbox.claimed.ts';
import { ConnectionsOauthAppChangedEvent } from './connections.oauth_app.changed.ts';
import { ConnectionsSignInExpiredEvent } from './connections.sign_in.expired.ts';
import { MemoryItemDroppedEvent } from './memory.item.dropped.ts';
import { MemoryItemFiledEvent } from './memory.item.filed.ts';
import { MemoryItemHeldEvent } from './memory.item.held.ts';
import { MemoryItemFailedEvent } from './memory.item.failed.ts';
import { MemoryItemReleasedEvent } from './memory.item.released.ts';
import { MemoryItemDiscardedEvent } from './memory.item.discarded.ts';
import { MemoryShareDefinedEvent } from './memory.share.defined.ts';
import { MemoryShareBuiltEvent } from './memory.share.built.ts';
import { MemoryShareSettledEvent } from './memory.share.settled.ts';
import { MemoryShareLinkedEvent } from './memory.share.linked.ts';
import { MemorySharingSwitchedEvent } from './memory.sharing.switched.ts';
import { MemoryDigestDeliveredEvent } from './memory.digest.delivered.ts';
import { MemoryDigestImportedEvent } from './memory.digest.imported.ts';
import { RuntimeGateHeldEvent } from './runtime.gate.held.ts';
import { RuntimeScheduledJobFinishedEvent } from './runtime.scheduled_job.finished.ts';
import { RuntimeScheduledJobStartedEvent } from './runtime.scheduled_job.started.ts';
import { RuntimeTaskNotWokenEvent } from './runtime.task.not_woken.ts';
import { IdentityEmailVerifiedEvent } from './identity.email.verified.ts';
import { IdentityPasswordAdminSetEvent } from './identity.password.admin_set.ts';
import { IdentityMfaChangedEvent } from './identity.mfa.changed.ts';
import { IdentityPasswordChangedEvent } from './identity.password.changed.ts';
import { IdentityPasswordResetEvent } from './identity.password.reset.ts';
import { IdentitySessionSignInFailedEvent } from './identity.session.sign_in_failed.ts';
import { IdentitySessionSignedInEvent } from './identity.session.signed_in.ts';
import { IdentitySessionSignedOutEvent } from './identity.session.signed_out.ts';
import { IdentityWorkspaceBootstrappedEvent } from './identity.workspace.bootstrapped.ts';
import { WorkspaceTeamCreatedEvent } from './workspace.team.created.ts';
import { WorkspaceTeamRenamedEvent } from './workspace.team.renamed.ts';
import { WorkspaceTeamArchivedEvent } from './workspace.team.archived.ts';
import { WorkspaceTeamUnarchivedEvent } from './workspace.team.unarchived.ts';
import { WorkspaceInvitationCreatedEvent } from './workspace.invitation.created.ts';
import { WorkspaceInvitationAcceptedEvent } from './workspace.invitation.accepted.ts';
import { WorkspaceInvitationRevokedEvent } from './workspace.invitation.revoked.ts';
import { TeamTemplateAppliedEvent } from './team.template.applied.ts';
import { TeamMemberAddedEvent } from './team.member.added.ts';
import { TeamMemberRemovedEvent } from './team.member.removed.ts';
import { TeamRoleChangedEvent } from './team.role.changed.ts';
import { TeamTagCreatedEvent } from './team.tag.created.ts';
import { TeamTagHandleClosedEvent } from './team.tag.handle_closed.ts';
import { TeamTagDeletedEvent } from './team.tag.deleted.ts';
import { TeamTagAssignedEvent } from './team.tag.assigned.ts';
import { TeamTagRemovedEvent } from './team.tag.removed.ts';
import { ProjectCreatedEvent } from './project.project.created.ts';
import { ProjectIssueOpenedEvent } from './project.issue.opened.ts';
import { ChannelIncidentChangedEvent } from './channel.incident.changed.ts';
import { ChannelStandupDigestedEvent } from './channel.standup.digested.ts';
import { MeetingsAppointmentChangedEvent } from './meetings.appointment.changed.ts';
import { MeetingsAppointmentStartingSoonEvent } from './meetings.appointment.starting_soon.ts';
import { MeetingsSeriesChangedEvent } from './meetings.series.changed.ts';
import { MeetingsActionItemsConfirmedEvent } from './meetings.action_items.confirmed.ts';
import { MeetingsReviewOpenedEvent } from './meetings.review.opened.ts';
import { ProjectUpdatedEvent } from './project.project.updated.ts';
import { ProjectDeletedEvent } from './project.project.deleted.ts';
import { IdentityProviderChangedEvent } from './identity.provider.changed.ts';
import { IdentityOidcSignedInEvent } from './identity.oidc.signed_in.ts';
import { IdentityOidcRefusedEvent } from './identity.oidc.refused.ts';
import { WorkspaceMemberRoleChangedEvent } from './workspace.member.role_changed.ts';
import { WorkspaceMemberStatusChangedEvent } from './workspace.member.status_changed.ts';
import { WorkspaceSettingsUpdatedEvent } from './workspace.settings.updated.ts';
import { KernelCapabilityDeniedEvent } from './kernel.capability.denied.ts';
import { ReadingStateChangedEvent } from './reading.state.changed.ts';
import { KernelTestPingedEvent } from './kernel.test.pinged.ts';
import { KernelTestPingedEventV2, upcastKernelTestPingedV1ToV2 } from './kernel.test.pinged.v2.ts';

/** type -> schemaVersion -> schema. A breaking change adds a new version beside the old one (B.4). */
export const eventRegistry = {
  'channel.message.posted': { 1: ChannelMessagePostedEvent },
  'channel.message.edited': { 1: ChannelMessageEditedEvent },
  'channel.message.transcribed': { 1: ChannelMessageTranscribedEvent },
  'channel.markdown.repaired': { 1: ChannelMarkdownRepairedEvent },
  'channel.message.deleted': { 1: ChannelMessageDeletedEvent },
  'channel.message.acked': { 1: ChannelMessageAckedEvent },
  'channel.message.nudged': { 1: ChannelMessageNudgedEvent },
  'channel.reaction.changed': { 1: ChannelReactionChangedEvent },
  'channel.message.pin_changed': { 1: ChannelMessagePinChangedEvent },
  'channel.channel.created': { 1: ChannelChannelCreatedEvent },
  'channel.channel.updated': { 1: ChannelChannelUpdatedEvent },
  'channel.channel.archived': { 1: ChannelChannelArchivedEvent },
  'channel.member.added': { 1: ChannelMemberAddedEvent },
  'channel.member.removed': { 1: ChannelMemberRemovedEvent },
  'channel.mention.created': { 1: ChannelMentionCreatedEvent },
  'channel.scheduled_message.changed': { 1: ChannelScheduledMessageChangedEvent },
  'channel.custom_emoji.changed': { 1: ChannelCustomEmojiChangedEvent },
  'channel.poll.created': { 1: ChannelPollCreatedEvent },
  'channel.poll.voted': { 1: ChannelPollVotedEvent },
  'channel.poll.closed': { 1: ChannelPollClosedEvent },
  'notifications.notification.created': { 1: NotificationsNotificationCreatedEvent },
  'notifications.digest.sent': { 1: NotificationsDigestSentEvent },
  'notifications.digest.unsubscribed': { 1: NotificationsDigestUnsubscribedEvent },
  'presence.dnd.changed': { 1: PresenceDndChangedEvent },
  'reminders.reminder.due': { 1: RemindersReminderDueEvent },
  'reminders.reminder.changed': { 1: RemindersReminderChangedEvent },
  'files.file.uploaded': { 1: FilesFileUploadedEvent },
  'files.file.deleted': { 1: FilesFileDeletedEvent },
  'files.file.restored': { 1: FilesFileRestoredEvent },
  'personal.space.opened': { 1: PersonalSpaceOpenedEvent },
  'personal.space.exported': { 1: PersonalSpaceExportedEvent },
  'repo.repo.committed': { 1: RepoRepoCommittedEvent },
  'pages.page.written': { 1: PagesPageWrittenEvent },
  'bots.bot.loaded': { 1: BotsBotLoadedEvent },
  'bots.bot.invalid': { 1: BotsBotInvalidEvent },
  'bots.bot.removed': { 1: BotsBotRemovedEvent },
  'bots.run.closed': { 1: BotsRunClosedEvent },
  'bots.run.opened': { 1: BotsRunOpenedEvent },
  'conversations.conversation.started': { 1: ConversationsConversationStartedEvent },
  'conversations.conversation.renamed': { 1: ConversationsConversationRenamedEvent },
  'conversations.conversation.moved': { 1: ConversationsConversationMovedEvent },
  'conversations.feedback.given': { 1: ConversationsFeedbackGivenEvent },
  'conversations.turn.regenerated': { 1: ConversationsTurnRegeneratedEvent },
  'answer.answer.posted': { 1: AnswerAnswerPostedEvent },
  'answer.answer.shared': { 1: AnswerAnswerSharedEvent },
  'retention.sweep.completed': { 1: RetentionSweepCompletedEvent },
  'retention.settings.changed': { 1: RetentionSettingsChangedEvent },
  'retention.job_history.changed': { 1: RetentionJobHistoryChangedEvent },
  'agent_updates.run.finished': { 1: AgentUpdatesRunFinishedEvent },
  'agent_updates.settings.changed': { 1: AgentUpdatesSettingsChangedEvent },
  'backups.run.finished': { 1: BackupsRunFinishedEvent },
  'backups.settings.changed': { 1: BackupsSettingsChangedEvent },
  'maintenance.run.completed': { 1: MaintenanceRunCompletedEvent },
  'maintenance.settings.changed': { 1: MaintenanceSettingsChangedEvent },
  'linkpreview.settings.updated': { 1: LinkPreviewSettingsUpdatedEvent },
  'import.run.uploaded': { 1: ImportRunUploadedEvent },
  'import.run.analysed': { 1: ImportRunAnalysedEvent },
  'import.run.started': { 1: ImportRunStartedEvent },
  'import.run.finished': { 1: ImportRunFinishedEvent },
  'import.person.claimed': { 1: ImportPersonClaimedEvent },
  'ops.health.changed': { 1: OpsHealthChangedEvent },
  'audit.export.created': { 1: AuditExportCreatedEvent },
  'approvals.approval.requested': { 1: ApprovalsApprovalRequestedEvent },
  'approvals.approval.decided': { 1: ApprovalsApprovalDecidedEvent },
  'approvals.approval.resumed': { 1: ApprovalsApprovalResumedEvent },
  'llm.config.applied': { 1: LlmConfigAppliedEvent },
  'llm.key.changed': { 1: LlmKeyChangedEvent },
  'llm.budget.exceeded': { 1: LlmBudgetExceededEvent },
  'llm.guard.decided': { 1: LlmGuardDecidedEvent },
  'llm.alias.tested': { 1: LlmAliasTestedEvent },
  'onboarding.step.marked': { 1: OnboardingStepMarkedEvent },
  'onboarding.goal.launched': { 1: OnboardingGoalLaunchedEvent },
  'onboarding.checklist.dismissed': { 1: OnboardingChecklistDismissedEvent },
  'guardrails.dlp.decided': { 1: GuardrailsDlpDecidedEvent },
  'guardrails.egress.decided': { 1: GuardrailsEgressDecidedEvent },
  'guardrails.policy.updated': { 1: GuardrailsPolicyUpdatedEvent },
  'knowledge.base.created': { 1: KnowledgeBaseCreatedEvent },
  'knowledge.base.deleted': { 1: KnowledgeBaseDeletedEvent },
  'knowledge.document.added': { 1: KnowledgeDocumentAddedEvent },
  'knowledge.document.removed': { 1: KnowledgeDocumentRemovedEvent },
  'knowledge.base.resynced': { 1: KnowledgeBaseResyncedEvent },
  'connections.inbox.claimed': { 1: ConnectionsInboxClaimedEvent },
  'connections.oauth_app.changed': { 1: ConnectionsOauthAppChangedEvent },
  'connections.sign_in.expired': { 1: ConnectionsSignInExpiredEvent },
  'memory.item.dropped': { 1: MemoryItemDroppedEvent },
  'memory.item.filed': { 1: MemoryItemFiledEvent },
  'memory.item.held': { 1: MemoryItemHeldEvent },
  'memory.item.failed': { 1: MemoryItemFailedEvent },
  'memory.item.released': { 1: MemoryItemReleasedEvent },
  'memory.item.discarded': { 1: MemoryItemDiscardedEvent },
  'memory.share.defined': { 1: MemoryShareDefinedEvent },
  'memory.share.built': { 1: MemoryShareBuiltEvent },
  'memory.share.settled': { 1: MemoryShareSettledEvent },
  'memory.share.linked': { 1: MemoryShareLinkedEvent },
  'memory.sharing.switched': { 1: MemorySharingSwitchedEvent },
  'memory.digest.delivered': { 1: MemoryDigestDeliveredEvent },
  'memory.digest.imported': { 1: MemoryDigestImportedEvent },
  'runtime.gate.held': { 1: RuntimeGateHeldEvent },
  'runtime.task.not_woken': { 1: RuntimeTaskNotWokenEvent },
  'runtime.scheduled_job.started': { 1: RuntimeScheduledJobStartedEvent },
  'runtime.scheduled_job.finished': { 1: RuntimeScheduledJobFinishedEvent },
  'identity.email.verified': { 1: IdentityEmailVerifiedEvent },
  'identity.password.admin_set': { 1: IdentityPasswordAdminSetEvent },
  'identity.password.reset': { 1: IdentityPasswordResetEvent },
  'identity.mfa.changed': { 1: IdentityMfaChangedEvent },
  'identity.password.changed': { 1: IdentityPasswordChangedEvent },
  'identity.session.sign_in_failed': { 1: IdentitySessionSignInFailedEvent },
  'identity.session.signed_in': { 1: IdentitySessionSignedInEvent },
  'identity.session.signed_out': { 1: IdentitySessionSignedOutEvent },
  'identity.workspace.bootstrapped': { 1: IdentityWorkspaceBootstrappedEvent },
  'workspace.team.created': { 1: WorkspaceTeamCreatedEvent },
  'workspace.team.renamed': { 1: WorkspaceTeamRenamedEvent },
  'workspace.team.archived': { 1: WorkspaceTeamArchivedEvent },
  'workspace.team.unarchived': { 1: WorkspaceTeamUnarchivedEvent },
  'workspace.invitation.created': { 1: WorkspaceInvitationCreatedEvent },
  'workspace.invitation.accepted': { 1: WorkspaceInvitationAcceptedEvent },
  'workspace.invitation.revoked': { 1: WorkspaceInvitationRevokedEvent },
  'team.template.applied': { 1: TeamTemplateAppliedEvent },
  'team.member.added': { 1: TeamMemberAddedEvent },
  'team.member.removed': { 1: TeamMemberRemovedEvent },
  'team.role.changed': { 1: TeamRoleChangedEvent },
  'team.tag.created': { 1: TeamTagCreatedEvent },
  'team.tag.handle_closed': { 1: TeamTagHandleClosedEvent },
  'team.tag.deleted': { 1: TeamTagDeletedEvent },
  'team.tag.assigned': { 1: TeamTagAssignedEvent },
  'team.tag.removed': { 1: TeamTagRemovedEvent },
  'project.project.created': { 1: ProjectCreatedEvent },
  'project.issue.opened': { 1: ProjectIssueOpenedEvent },
  'channel.incident.changed': { 1: ChannelIncidentChangedEvent },
  'channel.standup.digested': { 1: ChannelStandupDigestedEvent },
  'meetings.appointment.changed': { 1: MeetingsAppointmentChangedEvent },
  'meetings.appointment.starting_soon': { 1: MeetingsAppointmentStartingSoonEvent },
  'meetings.series.changed': { 1: MeetingsSeriesChangedEvent },
  'meetings.action_items.confirmed': { 1: MeetingsActionItemsConfirmedEvent },
  'meetings.review.opened': { 1: MeetingsReviewOpenedEvent },
  'project.project.updated': { 1: ProjectUpdatedEvent },
  'project.project.deleted': { 1: ProjectDeletedEvent },
  'identity.provider.changed': { 1: IdentityProviderChangedEvent },
  'identity.oidc.signed_in': { 1: IdentityOidcSignedInEvent },
  'identity.oidc.refused': { 1: IdentityOidcRefusedEvent },
  'workspace.settings.updated': { 1: WorkspaceSettingsUpdatedEvent },
  'workspace.member.role_changed': { 1: WorkspaceMemberRoleChangedEvent },
  'workspace.member.status_changed': { 1: WorkspaceMemberStatusChangedEvent },
  'reading.state.changed': { 1: ReadingStateChangedEvent },
  'kernel.capability.denied': { 1: KernelCapabilityDeniedEvent },
  'tasks.board.created': { 1: TasksBoardCreatedEvent },
  'tasks.board.updated': { 1: TasksBoardUpdatedEvent },
  'tasks.task.created': { 1: TasksTaskCreatedEvent },
  'tasks.task.updated': { 1: TasksTaskUpdatedEvent },
  'tasks.task.claimed': { 1: TasksTaskClaimedEvent },
  'tasks.task.completed': { 1: TasksTaskCompletedEvent },
  'tasks.task.handed_off': { 1: TasksTaskHandedOffEvent },
  'scheduled_jobs.scheduled_job.ran': { 1: ScheduledJobsScheduledJobRanEvent },
  'scheduled_jobs.scheduled_job.stopped': { 1: ScheduledJobsScheduledJobStoppedEvent },
  'runners.runner.connected': { 1: RunnersRunnerConnectedEvent },
  'runners.runner.disconnected': { 1: RunnersRunnerDisconnectedEvent },
  'runners.job.refused': { 1: RunnersJobRefusedEvent },
  'runners.token.minted': { 1: RunnersTokenMintedEvent },
  'runners.token.revoked': { 1: RunnersTokenRevokedEvent },
  'webhooks.hook.created': { 1: WebhooksHookCreatedEvent },
  'webhooks.hook.rotated': { 1: WebhooksHookRotatedEvent },
  'webhooks.hook.revoked': { 1: WebhooksHookRevokedEvent },
  'webhooks.hook.signing_changed': { 1: WebhooksHookSigningChangedEvent },
  'webhooks.hook.use_failed': { 1: WebhooksHookUseFailedEvent },
  'webhooks.token.changed': { 1: WebhooksTokenChangedEvent },
  'webhooks.token.used': { 1: WebhooksTokenUsedEvent },
  'webhooks.outgoing.changed': { 1: WebhooksOutgoingChangedEvent },
  'webhooks.outgoing.delivered': { 1: WebhooksOutgoingDeliveredEvent },
  'proposals.proposal.created': { 1: ProposalsProposalCreatedEvent },
  'proposals.proposal.applied': { 1: ProposalsProposalAppliedEvent },
  'proposals.proposal.rejected': { 1: ProposalsProposalRejectedEvent },
  'hermes.connection.created': { 1: HermesConnectionCreatedEvent },
  'hermes.connection.updated': { 1: HermesConnectionUpdatedEvent },
  'hermes.connection.deleted': { 1: HermesConnectionDeletedEvent },
  'hermes.connection.tested': { 1: HermesConnectionTestedEvent },
  'hermes.profiles.changed': { 1: HermesProfilesChangedEvent },
  'bot_runner.runner.created': { 1: BotRunnerCreatedEvent },
  'bot_runner.runner.updated': { 1: BotRunnerUpdatedEvent },
  'bot_runner.runner.deleted': { 1: BotRunnerDeletedEvent },
  'connections.connection.changed': { 1: ConnectionsConnectionChangedEvent },
  'bot_runner.runner.tested': { 1: BotRunnerTestedEvent },
  'bot_runner.agent_auth.changed': { 1: BotRunnerAgentAuthChangedEvent },
  'bot_runner.sign_in_scope.changed': { 1: BotRunnerSignInScopeChangedEvent },
  'bot_runner.availability.changed': { 1: BotRunnerAvailabilityChangedEvent },
  'bot_runner.default.changed': { 1: BotRunnerDefaultChangedEvent },
  'bot_runner.node.changed': { 1: BotRunnerNodeChangedEvent },
  'bot_runner.pod_network.changed': { 1: BotRunnerPodNetworkChangedEvent },
  'bot_server.server.changed': { 1: BotServerChangedEvent },
  'bot_runner.terms.accepted': { 1: BotRunnerTermsAcceptedEvent },
  'claude_pod.credentials.uploaded': { 1: ClaudePodCredentialsUploadedEvent },
  'claude_pod.credentials.replaced': { 1: ClaudePodCredentialsReplacedEvent },
  'claude_pod.credentials.removed': { 1: ClaudePodCredentialsRemovedEvent },
  'claude_pod.runner.paused': { 1: ClaudePodRunnerPausedEvent },
  'codex_pod.credentials.uploaded': { 1: CodexPodCredentialsUploadedEvent },
  'codex_pod.credentials.replaced': { 1: CodexPodCredentialsReplacedEvent },
  'codex_pod.credentials.removed': { 1: CodexPodCredentialsRemovedEvent },
  'codex_pod.runner.paused': { 1: CodexPodRunnerPausedEvent },
  'bot_runner.run.refused': { 1: BotRunnerRunRefusedEvent },
  'bot_runner.run.retried': { 1: BotRunnerRunRetriedEvent },
  'bot_runner.run.unmetered': { 1: BotRunnerRunUnmeteredEvent },
  'bots.pairing.rotated': { 1: BotsPairingRotatedEvent },
  'bots.personal_consent.changed': { 1: BotsPersonalConsentChangedEvent },
  'memory.personal.written': { 1: MemoryPersonalWrittenEvent },
  'memory.personal_item.changed': { 1: MemoryPersonalItemChangedEvent },
  'knowledge.personal_base.changed': { 1: KnowledgePersonalBaseChangedEvent },
  'bots.eval.run.finished': { 1: BotsEvalRunFinishedEvent },
  'workshop.reassessment.created': { 1: WorkshopReassessmentCreatedEvent },
  'workshop.reassessment.closed': { 1: WorkshopReassessmentClosedEvent },
  'workshop.replay.started': { 1: WorkshopReplayStartedEvent },
  'workshop.terminal.opened': { 1: WorkshopTerminalOpenedEvent },
  'workshop.terminal.closed': { 1: WorkshopTerminalClosedEvent },
  'meetings.meeting.started': { 1: MeetingsMeetingStartedEvent },
  'meetings.meeting.ended': { 1: MeetingsMeetingEndedEvent },
  'meetings.participant.joined': { 1: MeetingsParticipantJoinedEvent },
  'meetings.participant.left': { 1: MeetingsParticipantLeftEvent },
  'meetings.consent.changed': { 1: MeetingsConsentChangedEvent },
  'meetings.transcript.written': { 1: MeetingsTranscriptWrittenEvent },
  'meetings.notes.written': { 1: MeetingsNotesWrittenEvent },
  'meetings.notetaker.added': { 1: MeetingsNotetakerAddedEvent },
  'meetings.notetaker.removed': { 1: MeetingsNotetakerRemovedEvent },
  'meetings.recording.started': { 1: MeetingsRecordingStartedEvent },
  'meetings.scheduled.created': { 1: MeetingsScheduledCreatedEvent },
  'meetings.scheduled.changed': { 1: MeetingsScheduledChangedEvent },
  'meetings.scheduled.cancelled': { 1: MeetingsScheduledCancelledEvent },
  'meetings.scheduled.starting_soon': { 1: MeetingsScheduledStartingSoonEvent },
  'meetings.invite.sent': { 1: MeetingsInviteSentEvent },
  'meetings.share_request.answered': { 1: MeetingsShareRequestAnsweredEvent },
  'meetings.guest_link.created': { 1: MeetingsGuestLinkCreatedEvent },
  'meetings.guest_link.revoked': { 1: MeetingsGuestLinkRevokedEvent },
  'meetings.guest.asked': { 1: MeetingsGuestAskedEvent },
  'meetings.guest.admitted': { 1: MeetingsGuestAdmittedEvent },
  'meetings.guest.denied': { 1: MeetingsGuestDeniedEvent },
  'meetings.guest.removed': { 1: MeetingsGuestRemovedEvent },
  'meetings.guest.left': { 1: MeetingsGuestLeftEvent },
  'meetings.guest.answered': { 1: MeetingsGuestAnsweredEvent },
  'knowledge.source.synced': { 1: KnowledgeSourceSyncedEvent },
  'webhooks.provider_endpoint.changed': { 1: WebhooksProviderEndpointChangedEvent },
  'webhooks.provider_event.received': { 1: WebhooksProviderEventReceivedEvent },
  'webhooks.provider_event.refused': { 1: WebhooksProviderEventRefusedEvent },
  'bridges.account.changed': { 1: BridgesAccountChangedEvent },
  'bridges.channel.linked': { 1: BridgesChannelLinkedEvent },
  'bridges.channel.unlinked': { 1: BridgesChannelUnlinkedEvent },
  'bridges.identity.linked': { 1: BridgesIdentityLinkedEvent },
  'bridges.identity.unlinked': { 1: BridgesIdentityUnlinkedEvent },
  'bridges.message.refused': { 1: BridgesMessageRefusedEvent },
  'connections.person.offboarded': { 1: ConnectionsPersonOffboardedEvent },
  'meetings.recording.stopped': { 1: MeetingsRecordingStoppedEvent },
  'meetings.notes.shared': { 1: MeetingsNotesSharedEvent },
  'meetings.notes.saved': { 1: MeetingsNotesSavedEvent },
  'surfaces.surface.rendered': { 1: SurfacesSurfaceRenderedEvent },
  'surfaces.surface.updated': { 1: SurfacesSurfaceUpdatedEvent },
  'surfaces.surface.event_posted': { 1: SurfacesSurfaceEventPostedEvent },
  'kernel.test.pinged': { 1: KernelTestPingedEvent, 2: KernelTestPingedEventV2 },
} as const;

export type EventType = keyof typeof eventRegistry;

/** Every stored shape, any version. */
export type AnyEvent =
  | z.infer<typeof IdentityEmailVerifiedEvent>
  | z.infer<typeof IdentityPasswordAdminSetEvent>
  | z.infer<typeof IdentityPasswordResetEvent>
  | z.infer<typeof IdentityMfaChangedEvent>
  | z.infer<typeof IdentityPasswordChangedEvent>
  | z.infer<typeof IdentitySessionSignInFailedEvent>
  | z.infer<typeof IdentitySessionSignedInEvent>
  | z.infer<typeof IdentitySessionSignedOutEvent>
  | z.infer<typeof IdentityWorkspaceBootstrappedEvent>
  | z.infer<typeof WorkspaceTeamCreatedEvent>
  | z.infer<typeof WorkspaceTeamRenamedEvent>
  | z.infer<typeof WorkspaceTeamArchivedEvent>
  | z.infer<typeof WorkspaceTeamUnarchivedEvent>
  | z.infer<typeof WorkspaceInvitationCreatedEvent>
  | z.infer<typeof WorkspaceInvitationAcceptedEvent>
  | z.infer<typeof TeamTemplateAppliedEvent>
  | z.infer<typeof TeamMemberAddedEvent>
  | z.infer<typeof TeamMemberRemovedEvent>
  | z.infer<typeof TeamRoleChangedEvent>
  | z.infer<typeof TeamTagCreatedEvent>
  | z.infer<typeof TeamTagHandleClosedEvent>
  | z.infer<typeof TeamTagDeletedEvent>
  | z.infer<typeof TeamTagAssignedEvent>
  | z.infer<typeof TeamTagRemovedEvent>
  | z.infer<typeof ProjectCreatedEvent>
  | z.infer<typeof ProjectUpdatedEvent>
  | z.infer<typeof ProjectDeletedEvent>
  | z.infer<typeof IdentityProviderChangedEvent>
  | z.infer<typeof IdentityOidcSignedInEvent>
  | z.infer<typeof IdentityOidcRefusedEvent>
  | z.infer<typeof WorkspaceSettingsUpdatedEvent>
  | z.infer<typeof WorkspaceMemberRoleChangedEvent>
  | z.infer<typeof WorkspaceMemberStatusChangedEvent>
  | z.infer<typeof ChannelMessagePostedEvent>
  | z.infer<typeof ChannelMessageEditedEvent>
  | z.infer<typeof ChannelMessageTranscribedEvent>
  | z.infer<typeof ChannelMarkdownRepairedEvent>
  | z.infer<typeof ChannelMessageDeletedEvent>
  | z.infer<typeof ChannelReactionChangedEvent>
  | z.infer<typeof ChannelMessagePinChangedEvent>
  | z.infer<typeof ChannelChannelCreatedEvent>
  | z.infer<typeof ChannelChannelUpdatedEvent>
  | z.infer<typeof ChannelChannelArchivedEvent>
  | z.infer<typeof ChannelMemberAddedEvent>
  | z.infer<typeof ChannelMemberRemovedEvent>
  | z.infer<typeof ChannelMentionCreatedEvent>
  | z.infer<typeof ChannelPollCreatedEvent>
  | z.infer<typeof ChannelPollVotedEvent>
  | z.infer<typeof ChannelPollClosedEvent>
  | z.infer<typeof NotificationsNotificationCreatedEvent>
  | z.infer<typeof FilesFileUploadedEvent>
  | z.infer<typeof FilesFileDeletedEvent>
  | z.infer<typeof FilesFileRestoredEvent>
  | z.infer<typeof PersonalSpaceOpenedEvent>
  | z.infer<typeof PersonalSpaceExportedEvent>
  | z.infer<typeof RepoRepoCommittedEvent>
  | z.infer<typeof PagesPageWrittenEvent>
  | z.infer<typeof BotsBotLoadedEvent>
  | z.infer<typeof BotsBotInvalidEvent>
  | z.infer<typeof BotsBotRemovedEvent>
  | z.infer<typeof BotsRunClosedEvent>
  | z.infer<typeof BotsRunOpenedEvent>
  | z.infer<typeof ConversationsConversationStartedEvent>
  | z.infer<typeof ConversationsConversationRenamedEvent>
  | z.infer<typeof ConversationsConversationMovedEvent>
  | z.infer<typeof ConversationsFeedbackGivenEvent>
  | z.infer<typeof ConversationsTurnRegeneratedEvent>
  | z.infer<typeof RetentionSweepCompletedEvent>
  | z.infer<typeof RetentionSettingsChangedEvent>
  | z.infer<typeof RetentionJobHistoryChangedEvent>
  | z.infer<typeof LinkPreviewSettingsUpdatedEvent>
  | z.infer<typeof ImportRunUploadedEvent>
  | z.infer<typeof ImportRunAnalysedEvent>
  | z.infer<typeof ImportRunStartedEvent>
  | z.infer<typeof ImportRunFinishedEvent>
  | z.infer<typeof ImportPersonClaimedEvent>
  | z.infer<typeof AuditExportCreatedEvent>
  | z.infer<typeof LlmConfigAppliedEvent>
  | z.infer<typeof ApprovalsApprovalRequestedEvent>
  | z.infer<typeof ApprovalsApprovalDecidedEvent>
  | z.infer<typeof ApprovalsApprovalResumedEvent>
  | z.infer<typeof LlmKeyChangedEvent>
  | z.infer<typeof ReadingStateChangedEvent>
  | z.infer<typeof KernelCapabilityDeniedEvent>
  | z.infer<typeof KernelTestPingedEvent>
  | z.infer<typeof KernelTestPingedEventV2>
  | z.infer<typeof TasksTaskCreatedEvent>
  | z.infer<typeof TasksTaskUpdatedEvent>
  | z.infer<typeof TasksTaskClaimedEvent>
  | z.infer<typeof TasksTaskCompletedEvent>
  | z.infer<typeof TasksTaskHandedOffEvent>
  | z.infer<typeof ScheduledJobsScheduledJobRanEvent>
  | z.infer<typeof ScheduledJobsScheduledJobStoppedEvent>
  | z.infer<typeof WorkshopTerminalOpenedEvent>
  | z.infer<typeof WorkshopTerminalClosedEvent>
  | z.infer<typeof MeetingsMeetingStartedEvent>
  | z.infer<typeof MeetingsMeetingEndedEvent>
  | z.infer<typeof MeetingsParticipantJoinedEvent>
  | z.infer<typeof MeetingsParticipantLeftEvent>
  | z.infer<typeof MeetingsConsentChangedEvent>
  | z.infer<typeof MeetingsTranscriptWrittenEvent>
  | z.infer<typeof MeetingsNotesWrittenEvent>
  | z.infer<typeof MeetingsScheduledCreatedEvent>
  | z.infer<typeof MeetingsScheduledChangedEvent>
  | z.infer<typeof MeetingsScheduledCancelledEvent>
  | z.infer<typeof MeetingsScheduledStartingSoonEvent>
  | z.infer<typeof KnowledgeSourceSyncedEvent>
  | z.infer<typeof WebhooksProviderEndpointChangedEvent>
  | z.infer<typeof WebhooksProviderEventReceivedEvent>
  | z.infer<typeof WebhooksProviderEventRefusedEvent>
  | z.infer<typeof BridgesAccountChangedEvent>
  | z.infer<typeof BridgesChannelLinkedEvent>
  | z.infer<typeof BridgesChannelUnlinkedEvent>
  | z.infer<typeof BridgesIdentityLinkedEvent>
  | z.infer<typeof BridgesIdentityUnlinkedEvent>
  | z.infer<typeof BridgesMessageRefusedEvent>
  | z.infer<typeof ConnectionsPersonOffboardedEvent>
  | z.infer<typeof SurfacesSurfaceRenderedEvent>
  | z.infer<typeof SurfacesSurfaceUpdatedEvent>
  | z.infer<typeof SurfacesSurfaceEventPostedEvent>;

/** The newest version of every event: what `upcast` returns and emitters write. */
export type LatestEvent =
  | z.infer<typeof IdentityEmailVerifiedEvent>
  | z.infer<typeof IdentityPasswordAdminSetEvent>
  | z.infer<typeof IdentityPasswordResetEvent>
  | z.infer<typeof IdentityMfaChangedEvent>
  | z.infer<typeof IdentityPasswordChangedEvent>
  | z.infer<typeof IdentitySessionSignInFailedEvent>
  | z.infer<typeof IdentitySessionSignedInEvent>
  | z.infer<typeof IdentitySessionSignedOutEvent>
  | z.infer<typeof IdentityWorkspaceBootstrappedEvent>
  | z.infer<typeof WorkspaceTeamCreatedEvent>
  | z.infer<typeof WorkspaceTeamRenamedEvent>
  | z.infer<typeof WorkspaceTeamArchivedEvent>
  | z.infer<typeof WorkspaceTeamUnarchivedEvent>
  | z.infer<typeof WorkspaceInvitationCreatedEvent>
  | z.infer<typeof WorkspaceInvitationAcceptedEvent>
  | z.infer<typeof TeamTemplateAppliedEvent>
  | z.infer<typeof TeamMemberAddedEvent>
  | z.infer<typeof TeamMemberRemovedEvent>
  | z.infer<typeof TeamRoleChangedEvent>
  | z.infer<typeof TeamTagCreatedEvent>
  | z.infer<typeof TeamTagHandleClosedEvent>
  | z.infer<typeof TeamTagDeletedEvent>
  | z.infer<typeof TeamTagAssignedEvent>
  | z.infer<typeof TeamTagRemovedEvent>
  | z.infer<typeof ProjectCreatedEvent>
  | z.infer<typeof ProjectUpdatedEvent>
  | z.infer<typeof ProjectDeletedEvent>
  | z.infer<typeof IdentityProviderChangedEvent>
  | z.infer<typeof IdentityOidcSignedInEvent>
  | z.infer<typeof IdentityOidcRefusedEvent>
  | z.infer<typeof WorkspaceSettingsUpdatedEvent>
  | z.infer<typeof WorkspaceMemberRoleChangedEvent>
  | z.infer<typeof WorkspaceMemberStatusChangedEvent>
  | z.infer<typeof ChannelMessagePostedEvent>
  | z.infer<typeof ChannelMessageEditedEvent>
  | z.infer<typeof ChannelMessageTranscribedEvent>
  | z.infer<typeof ChannelMarkdownRepairedEvent>
  | z.infer<typeof ChannelMessageDeletedEvent>
  | z.infer<typeof ChannelReactionChangedEvent>
  | z.infer<typeof ChannelMessagePinChangedEvent>
  | z.infer<typeof ChannelChannelCreatedEvent>
  | z.infer<typeof ChannelChannelUpdatedEvent>
  | z.infer<typeof ChannelChannelArchivedEvent>
  | z.infer<typeof ChannelMemberAddedEvent>
  | z.infer<typeof ChannelMemberRemovedEvent>
  | z.infer<typeof ChannelMentionCreatedEvent>
  | z.infer<typeof ChannelPollCreatedEvent>
  | z.infer<typeof ChannelPollVotedEvent>
  | z.infer<typeof ChannelPollClosedEvent>
  | z.infer<typeof NotificationsNotificationCreatedEvent>
  | z.infer<typeof FilesFileUploadedEvent>
  | z.infer<typeof FilesFileDeletedEvent>
  | z.infer<typeof FilesFileRestoredEvent>
  | z.infer<typeof PersonalSpaceOpenedEvent>
  | z.infer<typeof PersonalSpaceExportedEvent>
  | z.infer<typeof ReadingStateChangedEvent>
  | z.infer<typeof KernelCapabilityDeniedEvent>
  | z.infer<typeof KernelTestPingedEventV2>
  | z.infer<typeof BotsBotLoadedEvent>
  | z.infer<typeof BotsBotInvalidEvent>
  | z.infer<typeof BotsBotRemovedEvent>
  | z.infer<typeof BotsRunClosedEvent>
  | z.infer<typeof BotsRunOpenedEvent>
  | z.infer<typeof ConversationsConversationStartedEvent>
  | z.infer<typeof ConversationsConversationRenamedEvent>
  | z.infer<typeof ConversationsConversationMovedEvent>
  | z.infer<typeof ConversationsFeedbackGivenEvent>
  | z.infer<typeof ConversationsTurnRegeneratedEvent>
  | z.infer<typeof RetentionSweepCompletedEvent>
  | z.infer<typeof RetentionSettingsChangedEvent>
  | z.infer<typeof RetentionJobHistoryChangedEvent>
  | z.infer<typeof LinkPreviewSettingsUpdatedEvent>
  | z.infer<typeof ImportRunUploadedEvent>
  | z.infer<typeof ImportRunAnalysedEvent>
  | z.infer<typeof ImportRunStartedEvent>
  | z.infer<typeof ImportRunFinishedEvent>
  | z.infer<typeof ImportPersonClaimedEvent>
  | z.infer<typeof AuditExportCreatedEvent>
  | z.infer<typeof LlmConfigAppliedEvent>
  | z.infer<typeof ApprovalsApprovalRequestedEvent>
  | z.infer<typeof ApprovalsApprovalDecidedEvent>
  | z.infer<typeof ApprovalsApprovalResumedEvent>
  | z.infer<typeof LlmKeyChangedEvent>
  | z.infer<typeof TasksTaskCreatedEvent>
  | z.infer<typeof TasksTaskUpdatedEvent>
  | z.infer<typeof TasksTaskClaimedEvent>
  | z.infer<typeof TasksTaskCompletedEvent>
  | z.infer<typeof TasksTaskHandedOffEvent>
  | z.infer<typeof ScheduledJobsScheduledJobRanEvent>
  | z.infer<typeof ScheduledJobsScheduledJobStoppedEvent>
  | z.infer<typeof WorkshopTerminalOpenedEvent>
  | z.infer<typeof WorkshopTerminalClosedEvent>
  | z.infer<typeof MeetingsMeetingStartedEvent>
  | z.infer<typeof MeetingsMeetingEndedEvent>
  | z.infer<typeof MeetingsParticipantJoinedEvent>
  | z.infer<typeof MeetingsParticipantLeftEvent>
  | z.infer<typeof MeetingsConsentChangedEvent>
  | z.infer<typeof MeetingsTranscriptWrittenEvent>
  | z.infer<typeof MeetingsNotesWrittenEvent>
  | z.infer<typeof SurfacesSurfaceRenderedEvent>
  | z.infer<typeof SurfacesSurfaceUpdatedEvent>
  | z.infer<typeof SurfacesSurfaceEventPostedEvent>;

type Upcaster = (event: AnyEvent) => AnyEvent;

/** type -> fromVersion -> function producing fromVersion + 1. */
const upcasters: Readonly<Record<string, Readonly<Record<number, Upcaster>>>> = {
  'kernel.test.pinged': {
    // The registry guarantees the input was validated as v1 before this runs.
    1: (event) => upcastKernelTestPingedV1ToV2(event as z.infer<typeof KernelTestPingedEvent>),
  },
};

const schemasByType: Readonly<Record<string, Readonly<Record<number, z.ZodType>>>> = eventRegistry;

const Envelope = z.looseObject({ type: z.string(), schemaVersion: z.number().int() });

const fail = (path: string, message: string): never => {
  throw new z.ZodError([{ code: 'custom', path: [path], message, input: undefined }]);
};

export const latestVersion = (type: EventType): number => {
  const versions = Object.keys(eventRegistry[type]).map(Number);
  return Math.max(...versions);
};

/** Validate `raw` against the schema for its own type + schemaVersion. Throws a ZodError naming the field. */
export const parseEvent = (raw: unknown): AnyEvent => {
  const { type, schemaVersion } = Envelope.parse(raw);
  const versions = Object.hasOwn(schemasByType, type) ? schemasByType[type] : undefined;
  if (!versions) return fail('type', `unknown event type "${type}"`);
  const schema = Object.hasOwn(versions, schemaVersion) ? versions[schemaVersion] : undefined;
  if (!schema) return fail('schemaVersion', `unknown schemaVersion ${schemaVersion} for event type "${type}"`);
  // Safe by construction: every registered schema infers to a member of AnyEvent.
  return schema.parse(raw) as AnyEvent;
};

/** Parse, then upcast step by step to the newest registered version. */
export const upcast = (raw: unknown): LatestEvent => {
  let event = parseEvent(raw);
  const type = event.type;
  const latest = latestVersion(type);
  while (event.schemaVersion < latest) {
    const step = upcasters[type]?.[event.schemaVersion];
    if (!step) return fail('schemaVersion', `no upcaster from v${event.schemaVersion} for "${type}"`);
    event = parseEvent(step(event));
  }
  return event as LatestEvent;
};
