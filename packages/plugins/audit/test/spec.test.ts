import { AUDIT_ACTIONS, eventRegistry, parseEvent } from '@manythreads/shared';
import { describe, expect, it } from 'vitest';
import { AUDITED_EVENT_TYPES, MAPPERS, clip, memoryReason, memoryTarget, pathLabel } from '../src/spec.ts';

// The mapping from events to console rows (PLAN P10-05). The rule it must keep: a row names people, bots, teams and things and holds fixed phrases;
// it never carries text a person wrote or a secret. Each event below has a value in the fields that can hold such text (a message, a file name, a
// commit subject, a command, an email address, an IP address, a URL, the failure detail of an approved action), and none of it may come out.

const C = 'CANARY-SECRET-TEXT';
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const AT = '2026-10-30T08:00:00.000Z';
const W = id(1);

/** A valid payload per audited event type, with the canary in every free-text field the schema has. */
const FIXTURES: Record<string, Record<string, unknown>> = {
  'identity.session.signed_in': { personId: id(10), sessionId: id(11), method: 'password', ip: `203.0.113.7 ${C}` },
  'identity.session.sign_in_failed': { personId: id(10), method: 'password', reason: 'wrong_password', ip: '203.0.113.7' },
  'identity.session.signed_out': { personId: id(10), sessionId: id(11), scope: 'everywhere', revoked: 3 },
  'identity.oidc.signed_in': { personId: id(10), sessionId: id(11), providerId: id(12), kind: 'google', createdPerson: true, ip: '203.0.113.7' },
  'identity.oidc.refused': { providerId: id(12), kind: 'google', reason: 'email_not_verified', email: `someone-${C}@example.com`, ip: '203.0.113.7' },
  'identity.mfa.changed': { personId: id(10), action: 'factor_added', kind: 'totp', ip: '203.0.113.7' },
  'identity.password.changed': { personId: id(10), revokedSessions: 2 },
  'identity.password.reset': { personId: id(10) },
  'identity.password.admin_set': { personId: id(10), sessionsRevoked: 1 },
  'identity.provider.changed': { providerId: id(12), kind: 'google', change: 'enabled', enabled: true, personId: id(10) },
  'identity.workspace.bootstrapped': { personId: id(10), workspaceName: 'Kahf' },
  'workspace.member.role_changed': { personId: id(10), previousRole: 'member', role: 'admin', changedBy: id(13) },
  'workspace.invitation.created': { teamId: id(20), invitationId: id(14), email: `invitee-${C}@example.com`, role: 'member', teamRole: 'member' },
  'workspace.invitation.accepted': { teamId: null, invitationId: id(14), personId: id(10), role: 'member', teamRole: null, createdPerson: true },
  'workspace.invitation.revoked': { teamId: null, invitationId: id(14), email: `invitee-${C}@example.com`, role: 'member', reason: 'revoked' },
  'workspace.team.created': { teamId: id(20), slug: 'eng', name: 'Engineering', template: 'engineering' },
  'workspace.team.renamed': { teamId: id(20), previousName: 'Eng', name: 'Engineering' },
  'workspace.team.archived': { teamId: id(20) },
  'workspace.team.unarchived': { teamId: id(20) },
  'team.member.added': { teamId: id(20), personId: id(10), role: 'member' },
  'team.member.removed': { teamId: id(20), personId: id(10), role: 'member', tags: [`role:${C}`] },
  'team.role.changed': { teamId: id(20), personId: id(10), previousRole: 'member', role: 'lead' },
  'workspace.settings.updated': { personId: id(10), changes: { name: `Name ${C}`, selfSignup: true } },
  'proposals.proposal.created': { teamId: id(20), proposalId: id(30), path: 'skills/review/SKILL.md', op: 'put', authorId: id(13), authorKind: 'person', checksOk: true, at: AT },
  'proposals.proposal.applied': { teamId: id(20), proposalId: id(30), path: 'TEAM.md', op: 'put', authorId: id(13), actorId: id(13), selfApplied: true, commitSha: 'a'.repeat(40), at: AT },
  'proposals.proposal.rejected': { teamId: id(20), proposalId: id(30), path: 'TEAM.md', authorId: id(13), actorId: id(15), reason: 'rejected', at: AT },
  'files.file.uploaded': { channelId: id(40), teamId: id(20), fileId: id(41), uploaderId: id(13), name: `${C}.pdf`, size: 2048, mime: 'application/pdf' },
  'workspace.member.status_changed': { personId: id(10), previousStatus: 'active', status: 'suspended', changedBy: id(13) },
  'personal.space.opened': { personId: id(10), adminActorId: id(13), accessId: id(60), validUntil: '2026-10-30T09:00:00.000Z' },
  'personal.space.exported': { personId: id(10), adminActorId: id(13), accessId: id(60), fileCount: 3, bytes: 4096 },
  'files.file.deleted': { channelId: id(40), teamId: id(20), fileId: id(41), deletedBy: id(13) },
  'channel.channel.created': { channelId: id(40), teamId: id(20), name: 'dev', kind: 'channel', private: false },
  'channel.channel.archived': { channelId: id(40), teamId: id(20), archived: true },
  'channel.member.added': { channelId: id(40), teamId: id(20), personId: id(10), self: false },
  'channel.member.removed': { channelId: id(40), teamId: id(20), personId: id(10), self: true },
  'channel.message.deleted': { channelId: id(40), teamId: id(20), messageId: id(42), deletedBy: id(13), threadRootId: null },
  'channel.message.acked': { channelId: id(40), teamId: id(20), messageId: id(42), actorId: id(13), acked: true },
  'approvals.approval.requested': { teamId: id(20), approvalId: id(50), source: 'dispatch', tool: 'files.write', botId: id(60), runId: id(61), requesterId: id(62) },
  'approvals.approval.decided': { teamId: id(20), approvalId: id(50), source: 'dispatch', tool: 'files.write', botId: id(60), requesterId: id(62), deciderId: id(13), decision: 'denied' },
  'approvals.approval.resumed': { teamId: id(20), approvalId: id(50), source: 'dispatch', tool: 'files.write', botId: id(60), outcome: 'failed', detail: `disk said ${C}` },
  'bots.bot.loaded': { teamId: id(20), botId: id(60), slug: 'helper', path: 'bots/helper/BOT.md', definitionSha: 'b'.repeat(64), mayTag: [] },
  'bots.bot.removed': { teamId: id(20), botId: id(60), slug: 'helper' },
  'bots.pairing.rotated': { teamId: id(20), botId: id(60), actorId: id(13), revoked: 1, at: AT },
  'llm.key.changed': { botId: id(60), action: 'minted', keyPrefix: `sk-${C}` },
  'runners.token.minted': { teamId: id(20), runnerId: id(70), actorId: id(13), at: AT },
  'runners.token.revoked': { teamId: id(20), runnerId: id(70), actorId: id(13), revoked: 1, at: AT },
  'hermes.connection.created': { teamId: id(20), connectionId: id(71), name: 'office-gateway', kind: 'external', actorId: id(13), at: AT },
  'hermes.connection.updated': { teamId: id(20), connectionId: id(71), name: 'office-gateway', baseUrlChanged: true, keyChanged: true, actorId: id(13), at: AT },
  'hermes.connection.deleted': { teamId: id(20), connectionId: id(71), name: 'office-gateway', actorId: id(13), at: AT },
  'connections.oauth_app.changed': { provider: 'google', change: 'set', actorId: id(13), at: AT },
  'connections.connection.changed': { teamId: id(20), connectionId: id(74), slug: 'support-mail', kind: 'email', scope: 'team', change: 'credential_set', actorId: id(13), at: AT },
  'bot_runner.runner.created': { runnerId: id(73), name: 'host', kind: 'hermes_gateway', adopted: true, actorId: id(13), at: AT },
  'bot_runner.runner.updated': { runnerId: id(73), name: 'host', changed: ['address', 'key'], actorId: id(13), at: AT },
  'bot_runner.runner.deleted': { runnerId: id(73), name: 'host', kind: 'hermes_gateway', actorId: id(13), at: AT },
  'bot_runner.runner.tested': { runnerId: id(73), name: 'host', ok: false, actorId: id(13), at: AT },
  'bot_runner.agent_auth.changed': { runnerId: id(73), name: 'host', agent: 'codex', change: 'login_started', actorId: id(13), at: AT },
  'bot_runner.sign_in_scope.changed': { runnerId: id(73), name: 'host', from: 'shared', to: 'per_team', signedOut: 1, actorId: id(13), at: AT },
  'bot_runner.availability.changed': { runnerId: id(73), name: 'host', enabled: true, allTeams: false, teamCount: 2, actorId: id(13), at: AT },
  'bot_runner.default.changed': { runnerId: id(73), previousRunnerId: null, actorId: id(13), at: AT },
  'bot_server.server.changed': { serverId: id(74), name: 'devbox', change: 'enrolled', actorId: id(13), at: AT },
  'bot_runner.node.changed': { runnerId: id(73), name: 'team-pod', wasPinned: false, isPinned: true, recreatesWorkVolume: true, actorId: id(13), at: AT },
  'bot_runner.pod_network.changed': { runnerId: null, mode: 'closed', groupCount: 2, hostCount: 3, actorId: id(13), at: AT },
  'bot_runner.terms.accepted': { runnerId: id(73), name: 'host', acceptedBy: id(13), at: AT },
  'claude_pod.credentials.uploaded': { runnerId: id(73), name: 'claude-a', actorId: id(13), at: AT },
  'claude_pod.credentials.replaced': { runnerId: id(73), name: 'claude-a', actorId: id(13), at: AT },
  'claude_pod.credentials.removed': { runnerId: id(73), name: 'claude-a', actorId: id(13), at: AT },
  'claude_pod.runner.paused': { runnerId: id(73), name: 'claude-a', reason: 'plan_limit', until: AT, at: AT },
  'codex_pod.credentials.uploaded': { runnerId: id(73), name: 'codex-a', actorId: id(13), at: AT },
  'codex_pod.credentials.replaced': { runnerId: id(73), name: 'codex-a', actorId: id(13), at: AT },
  'codex_pod.credentials.removed': { runnerId: id(73), name: 'codex-a', actorId: id(13), at: AT },
  'codex_pod.runner.paused': { runnerId: id(73), name: 'codex-a', reason: 'plan_limit', until: AT, at: AT },
  'bot_runner.run.refused': { teamId: id(20), botId: id(14), runId: id(15), runner: 'host', reason: 'disabled', at: AT },
  'bot_runner.run.unmetered': { teamId: id(20), botId: id(14), runId: id(15), runner: 'team-pod', at: AT },
  'webhooks.hook.created': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), at: AT },
  'webhooks.hook.revoked': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), at: AT },
  'webhooks.hook.rotated': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), at: AT },
  'webhooks.hook.signing_changed': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), enabled: true, at: AT },
  'webhooks.token.changed': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), change: 'rotated', at: AT },
  'webhooks.token.used': { teamId: id(20), channelId: id(40), webhookId: id(72), method: 'chat.postMessage', outcome: 'channel_not_found', messageId: null, at: AT },
  'webhooks.outgoing.changed': { teamId: id(20), channelId: id(40), webhookId: id(72), actorId: id(13), change: 'signing_set', at: AT },
  'webhooks.outgoing.delivered': { teamId: id(20), channelId: id(40), webhookId: id(72), messageId: id(42), outcome: 'dead', statusCode: 500, reason: 'status_500', replied: false, attempt: 5, at: AT },
  'kernel.capability.denied': { actorId: id(60), actorKind: 'bot', runId: null, capability: 'files.write', reason: 'not_granted', path: 'bots/helper/BOT.md', trigger: `mention ${C}` },
  'guardrails.dlp.decided': { destination: 'llm', botId: id(60), preset: 'standard', outcome: 'redact', rules: ['aws_access_key'], at: AT },
  'guardrails.policy.updated': { kind: 'dlp', change: 'rule_added', subject: 'office-wifi', teamId: null, changedBy: id(13), at: AT },
  'guardrails.egress.decided': { destination: 'http', botId: id(60), preset: 'standard', outcome: 'block', target: `https://evil.example/?token=${C}`, host: 'evil.example', at: AT },
  'llm.guard.decided': { botId: id(60), alias: 'smart', preset: 'standard', outcome: 'block', rules: ['private_key'], reason: 'dlp', at: AT },
  'llm.budget.exceeded': { scope: 'bot', teamId: id(20), botId: id(60), sessionId: null, reason: 'budget', window: 'day', limitUsd: 5, requestsPerMinute: null, spentUsd: 5.1, retryAfterMs: null, alias: 'smart', at: AT },
  'runtime.gate.held': { teamId: id(20), botId: id(60), runId: id(61), stage: 'exact', entry: `rm -rf ${C}`, approvalId: id(50), at: AT },
  'answer.answer.posted': { botId: id(60), runId: id(61), askerPersonId: id(10), channelId: id(40), messageId: id(42), threadRootId: null, citationCount: 2, droppedCount: 1, reachedCount: 3 },
  'answer.answer.shared': { kind: 'channel', personId: id(10), botId: id(60), runId: id(61), messageId: id(42), channelId: id(40), copyMessageId: id(43), keptCount: 1, maskedCount: 1, removedCount: 1, maskedNumbers: [2], removedNumbers: [3] },
  'llm.config.applied': { providers: 2, aliases: 3, fallbacks: 1, appliedAt: AT },
  'llm.alias.tested': { alias: 'smart', outcome: 'failed', cause: 'model_not_found', testedBy: id(13), at: AT },
  'onboarding.step.marked': { step: 'code', kind: 'skipped', markedBy: id(13), at: AT },
  'onboarding.goal.launched': { teamId: id(20), channelId: id(40), launchedBy: id(13), at: AT },
  'onboarding.checklist.dismissed': { dismissedBy: id(13), at: AT },
  'knowledge.base.created': { teamId: id(20), baseId: id(90), slug: 'manuals', createdBy: id(13), at: AT },
  'knowledge.base.deleted': { teamId: id(20), baseId: id(90), slug: 'manuals', documents: 3, deletedBy: id(13), at: AT },
  'knowledge.document.added': { teamId: id(20), baseId: id(90), documentId: id(91), kind: 'pdf', status: 'indexed', size: 1200, version: 2, replaced: true, chunks: 4, addedBy: id(13), at: AT },
  'knowledge.document.removed': { teamId: id(20), baseId: id(90), documentId: id(91), removedBy: id(13), at: AT },
  'knowledge.base.resynced': { teamId: id(20), baseId: id(90), checked: 3, updated: 1, added: 0, removed: 0, failed: 0, resyncedBy: id(13), at: AT },
  'retention.settings.changed': { changedBy: id(13), runLogDays: { from: 30, to: 60 }, memoryLogDays: { from: 30, to: 30 }, changedAt: AT },
  'retention.job_history.changed': { changedBy: id(13), keepDays: { from: 7, to: 30 }, changedAt: AT },
  'agent_updates.settings.changed': { changedBy: id(13), changes: [{ setting: 'Codex days', from: 'Sunday', to: 'Sunday, Wednesday' }], changedAt: AT },
  'agent_updates.run.finished': { runId: id(81), agent: 'claude', trigger: 'scheduled', checkOnly: false, result: 'updated', fromVersion: '2.1.323', toVersion: '2.1.334', finishedAt: AT },
  'backups.settings.changed': { changedBy: id(13), changes: [{ setting: 'Destination', from: 'A volume in the cluster', to: 'S3-compatible storage' }], changedAt: AT },
  'backups.run.finished': { runId: id(82), trigger: 'scheduled', result: 'ok', destination: 's3', setName: '20261205T021500Z', bytes: 123456, finishedAt: AT },
  'maintenance.settings.changed': { changedBy: id(13), changes: [{ setting: 'Outbox days', from: '14', to: '30' }], changedAt: AT },
  'maintenance.run.completed': { runId: id(80), dryRun: false, trigger: 'weekly', tasks: [{ id: 'outbox', count: 12 }, { id: 'statistics', count: 3 }], durationMs: 40 },
  'linkpreview.settings.updated': { changedBy: id(13), enabled: { from: true, to: false }, allowCount: { from: 0, to: 2 }, denyCount: { from: 1, to: 1 }, at: AT },
  'channel.custom_emoji.changed': { emojiId: id(92), name: 'party_parrot', change: 'added', changedBy: id(13), at: AT },
  'import.run.uploaded': { runId: id(80), source: 'slack', teamId: id(20), size: 1200, uploadedBy: id(13), at: AT },
  'import.run.analysed': { runId: id(80), source: 'slack', requestedBy: id(13), ok: true, people: 4, channels: 3, messages: 200, skipped: 6, at: AT },
  'import.run.started': { runId: id(80), source: 'mattermost', teamId: id(20), startedBy: id(13), at: AT },
  'import.run.finished': { runId: id(80), source: 'slack', teamId: id(20), startedBy: id(13), outcome: 'done', channels: 3, messages: 190, matchedPeople: 2, placeholders: 2, skipped: 10, at: AT },
  'import.person.claimed': { source: 'slack', personId: id(10), placeholderActorId: id(81), messages: 12, at: AT },
  'notifications.digest.sent': { personId: id(10), itemCount: 14, shownCount: 10, channelCount: 3 },
  'notifications.digest.unsubscribed': { personId: id(10), via: 'link' },
  'retention.sweep.completed': { sweepId: id(80), dryRun: false, runLogCutoff: AT, memoryLogCutoff: AT, counts: { runs: 0, runsSkipped: 0, runSourceLines: 0, runTokens: 0, runMemos: 0, memoryLogLines: 0, memosRemoved: 0 }, durationMs: 5 },
  'workshop.terminal.opened': { teamId: id(20), botId: id(60), sessionId: id(95), adminId: id(13), runId: id(96), credentialsRevoked: 1, at: AT },
  'workshop.terminal.closed': { teamId: id(20), botId: id(60), sessionId: id(95), adminId: id(13), reason: 'idle', durationMs: 4000, bytesIn: 10, bytesOut: 20, truncated: false, at: AT },
  'meetings.meeting.started': { teamId: id(20), channelId: id(40), meetingId: id(97), startedBy: id(13), at: AT },
  'meetings.invite.sent': { teamId: id(20), channelId: id(40), meetingId: id(97), invitedBy: id(13), personIds: [id(10), id(11), id(12)], first: true, at: AT },
  'meetings.share_request.answered': { teamId: id(20), channelId: id(40), meetingId: id(97), requestId: id(98), answeredBy: id(14), askedBy: id(13), answer: 'accept', at: AT },
  'meetings.guest_link.created': { teamId: id(20), channelId: id(40), meetingId: id(97), linkId: id(103), createdBy: id(13), expiresAt: AT, at: AT },
  'meetings.guest_link.revoked': { teamId: id(20), channelId: id(40), meetingId: id(97), linkIds: [id(103)], revokedBy: id(13), reason: 'person', at: AT },
  'meetings.guest.admitted': { teamId: id(20), channelId: id(40), meetingId: id(97), guestId: id(104), decidedBy: id(13), at: AT },
  'meetings.guest.denied': { teamId: id(20), channelId: id(40), meetingId: id(97), guestId: id(104), decidedBy: id(13), at: AT },
  'meetings.guest.removed': { teamId: id(20), channelId: id(40), meetingId: id(97), guestId: id(104), decidedBy: id(13), at: AT },
  'meetings.meeting.ended': { teamId: id(20), channelId: id(40), meetingId: id(97), endedBy: id(13), reason: 'person', durationSeconds: 600, participantCount: 3, at: AT },
  'meetings.consent.changed': { teamId: id(20), channelId: id(40), meetingId: id(97), actorId: id(13), subject: 'transcribe', value: 'yes', at: AT },
  'meetings.notetaker.added': { teamId: id(20), channelId: id(40), meetingId: id(97), botId: id(60), addedBy: id(13), at: AT },
  'meetings.notetaker.removed': { teamId: id(20), channelId: id(40), meetingId: id(97), botId: id(60), removedBy: null, at: AT },
  'meetings.recording.started': { teamId: id(20), channelId: id(40), meetingId: id(97), startedBy: id(13), people: 2, at: AT },
  'meetings.recording.stopped': { teamId: id(20), channelId: id(40), meetingId: id(97), reason: 'turned_off', stoppedBy: id(13), at: AT },
  'meetings.notes.shared': { teamId: id(20), channelId: id(40), meetingId: id(97), sharedBy: id(13), granteeKind: 'person', granteeId: id(10), revoked: false, at: AT },
  'meetings.notes.saved': { teamId: id(20), channelId: id(40), meetingId: id(97), savedBy: id(13), path: 'meetings/2026/11/08-1402-review/notes.md', toMemory: true, at: AT },
  'meetings.series.changed': { teamId: id(20), seriesId: id(99), change: 'stopped', changedBy: id(13), at: AT },
  'meetings.action_items.confirmed': { teamId: id(20), channelId: id(40), meetingId: id(97), confirmedBy: id(13), itemCount: 3, removedCount: 1, ownerIds: [id(10)], at: AT },
  'meetings.scheduled.created': { teamId: id(20), channelId: id(40), scheduledMeetingId: id(98), organizerId: id(13), provider: 'google', startsAt: AT, attendeeCount: 3, outsideCount: 1, at: AT },
  'meetings.scheduled.changed': { teamId: id(20), channelId: id(40), scheduledMeetingId: id(98), changedBy: id(13), fields: ['time'], startsAt: AT, at: AT },
  'meetings.scheduled.cancelled': { teamId: id(20), channelId: id(40), scheduledMeetingId: id(98), cancelledBy: null, reason: 'calendar_deleted', at: AT },
  'knowledge.source.synced': { teamId: id(20), ownerPersonId: null, baseId: id(99), sourceId: id(100), provider: 'google_drive', added: 3, updated: 1, removed: 0, skippedLimited: 2, status: 'ready', at: AT },
  'webhooks.provider_endpoint.changed': { teamId: id(20), channelId: id(40), webhookId: id(75), provider: 'github', change: 'rotated', actorId: id(13), at: AT },
  'webhooks.provider_event.refused': { teamId: id(20), channelId: id(40), webhookId: id(75), provider: 'github', reason: 'bad_signature', count: 3, at: AT },
  'bridges.account.changed': { accountId: id(101), provider: 'telegram', change: 'switched', status: 'on', actorId: id(13), at: AT },
  'bridges.channel.linked': { teamId: id(20), channelId: id(40), accountId: id(101), linkId: id(102), provider: 'telegram', actorId: id(13), at: AT },
  'bridges.channel.unlinked': { teamId: id(20), channelId: id(40), accountId: id(101), linkId: id(102), provider: 'telegram', actorId: null, reason: 'channel_private', at: AT },
  'bridges.identity.linked': { accountId: id(101), provider: 'telegram', personId: id(10), at: AT },
  'bridges.identity.unlinked': { accountId: id(101), provider: 'telegram', personId: id(10), how: 'chat_command', actorId: null, at: AT },
  'bridges.message.refused': { accountId: id(101), provider: 'telegram', reason: 'unverified', count: 2, at: AT },
  'connections.person.offboarded': { personId: id(10), revoked: 4, providerRevoked: 3, providerFailed: 1, moved: 1, newOwnerIds: [id(13)], actorId: id(13), at: AT },
  'audit.export.created': { exportedBy: id(13), rowCount: 12, truncated: false, from: null, to: null, keyId: 'abcdef0123456789', exportedAt: AT },
};

describe('the audited event types', () => {
  it('are all registered events, and every one has a fixture here', () => {
    for (const type of AUDITED_EVENT_TYPES) expect(Object.keys(eventRegistry), type).toContain(type);
    expect(Object.keys(FIXTURES).sort()).toEqual([...AUDITED_EVENT_TYPES].sort());
  });

  it.each(Object.entries(FIXTURES))('%s: maps to a known action, and nothing a person wrote comes through', (type, fields) => {
    const full = { type, schemaVersion: 1, workspaceId: W, ...fields };
    // the fixture is a valid event of its type, so the mapping is tested on what the log really holds
    let parsed: Record<string, unknown>;
    try {
      parsed = parseEvent(full) as unknown as Record<string, unknown>;
    } catch (e) {
      throw new Error(`${type}: fixture is not a valid event: ${(e as Error).message}`);
    }
    const mapped = MAPPERS[type]!(parsed);
    expect(mapped, type).not.toBeNull();
    expect(Object.keys(AUDIT_ACTIONS), type).toContain(mapped!.action);
    expect(JSON.stringify(mapped), type).not.toContain('CANARY');
    expect(JSON.stringify(mapped), type).not.toMatch(/203\.0\.113|@example\.com|evil\.example\/|sk-/);
  });

  it('a request to share a screen in a direct-message call (no team) leaves no row; letting someone else share first is said so', () => {
    const answered = { answeredBy: id(14), askedBy: id(13), meetingId: id(97), requestId: id(98), channelId: id(40), answer: 'accept', at: AT };
    expect(MAPPERS['meetings.share_request.answered']!({ ...answered, teamId: null })).toBeNull();
    expect(MAPPERS['meetings.share_request.answered']!({ ...answered, teamId: id(20), answer: 'other' })).toMatchObject({ reason: 'Let someone else share first' });
  });

  it('guest links: the end of a call turns them off as the system; nothing a guest typed reaches a row', () => {
    const revoked = { teamId: id(20), channelId: id(40), meetingId: id(97), linkIds: [id(103), id(105)], revokedBy: null, reason: 'ended', at: AT };
    expect(MAPPERS['meetings.guest_link.revoked']!(revoked)).toMatchObject({ who: 'system', reason: '2 links turned off as the call ended' });
    expect(MAPPERS['meetings.guest.admitted']!({ guestId: id(104), decidedBy: id(13), meetingId: id(97), teamId: null, at: AT })).toBeNull();
    const admitted = MAPPERS['meetings.guest.admitted']!({ guestId: id(104), decidedBy: id(13), meetingId: id(97), teamId: id(20), displayName: 'CANARY Ana', at: AT });
    expect(JSON.stringify(admitted)).not.toContain('CANARY');
  });

  it('keeps hostile text out even when a field the mapping reads is hostile', () => {
    // a capability name or reason that is not a plain identifier is dropped, never copied
    const m = MAPPERS['kernel.capability.denied']!({ actorId: id(60), actorKind: 'bot', capability: `files.write ${C}`, reason: `because ${C}`, path: null });
    expect(JSON.stringify(m)).not.toContain('CANARY');
    expect(m).toMatchObject({ outcome: 'denied', reason: 'Refused' });
    // a rule name that is not an identifier is dropped from the reason
    const g = MAPPERS['guardrails.dlp.decided']!({ destination: 'llm', botId: id(60), outcome: 'redact', rules: [`aws ${C}`, 'github_token'] });
    expect(g!.reason).toBe('Redacted by the data-loss check: github_token');
  });

  it('marks what the platform held back as withheld, and a refusal as denied', () => {
    const outcome = (type: string): string | undefined => MAPPERS[type]!(parseEvent({ type, schemaVersion: 1, workspaceId: W, ...FIXTURES[type] }) as unknown as Record<string, unknown>)?.outcome;
    expect(outcome('guardrails.dlp.decided')).toBe('withheld');
    expect(outcome('llm.guard.decided')).toBe('withheld');
    expect(outcome('runtime.gate.held')).toBe('withheld');
    expect(outcome('answer.answer.posted')).toBe('withheld');
    expect(outcome('answer.answer.shared')).toBe('withheld');
    expect(outcome('approvals.approval.decided')).toBe('denied');
    expect(outcome('identity.session.sign_in_failed')).toBe('denied');
    expect(outcome('proposals.proposal.applied')).toBeUndefined(); // undefined means ok
  });

  it('says what was done to an agent sign-in with fixed words (the kind, and code or key), marks a failed or refused one, and carries no code', () => {
    const row = (extra: Record<string, unknown>) =>
      MAPPERS['bot_runner.agent_auth.changed']!(parseEvent({ type: 'bot_runner.agent_auth.changed', schemaVersion: 1, workspaceId: W, ...FIXTURES['bot_runner.agent_auth.changed'], ...extra }) as unknown as Record<string, unknown>)!;
    expect(row({}).reason).toBe('login started');
    expect(row({}).outcome).toBeUndefined();
    expect(row({ change: 'answer_given', answerKind: 'code' }).reason).toBe('answer given, code');
    expect(row({ change: 'login_succeeded', how: 'paste_code' }).reason).toBe('login succeeded, paste code');
    expect(row({ change: 'login_failed', how: 'device_code' }).outcome).toBe('failed');
    expect(row({ refused: true }).outcome).toBe('failed');
  });

  it('leaves out what is routine: an allowed model call, an answer with nothing dropped, a direct-message channel', () => {
    expect(MAPPERS['llm.guard.decided']!({ outcome: 'allow', botId: id(60) })).toBeNull();
    expect(MAPPERS['answer.answer.posted']!({ ...FIXTURES['answer.answer.posted'], droppedCount: 0 })).toBeNull();
    expect(MAPPERS['channel.channel.created']!({ ...FIXTURES['channel.channel.created'], kind: 'dm' })).toBeNull();
  });

  it('leaves out every Personal file event, which carries the space and no one else may know about (P20-02)', () => {
    const space = `person:${id(10)}`;
    expect(MAPPERS['files.file.uploaded']!({ ...FIXTURES['files.file.uploaded'], space })).toBeNull();
    expect(MAPPERS['files.file.deleted']!({ ...FIXTURES['files.file.deleted'], space })).toBeNull();
    expect(MAPPERS['files.file.restored']).toBeUndefined();
  });

  it('shows who opened or downloaded whose Personal space and for how long, and no reason the admin typed (P20-13)', () => {
    const opened = MAPPERS['personal.space.opened']!({ ...FIXTURES['personal.space.opened'], reason: `${C} reason` });
    expect(opened).toMatchObject({ action: 'personal_space.opened', who: { actor: id(13) }, target: { kind: 'person', id: id(10), named: 'person' }, reason: 'Read-only for 60 minutes' });
    expect(JSON.stringify(opened)).not.toContain('CANARY');
    expect(MAPPERS['personal.space.exported']!({ ...FIXTURES['personal.space.exported'] })).toMatchObject({ action: 'personal_space.exported', reason: '3 files, 4 KB' });
    expect(MAPPERS['workspace.member.status_changed']!({ ...FIXTURES['workspace.member.status_changed'], status: 'active' })).toMatchObject({ action: 'member.reactivated' });
  });
});

describe('memory log lines', () => {
  it('become a short phrase from a fixed code, never free text', () => {
    expect(memoryReason('private_source')).toBe('Private source');
    expect(memoryReason(`private ${C}`)).toBe('Not kept');
    expect(memoryTarget('message', 'abc-123')).toEqual({ kind: 'message', id: 'abc-123', label: null });
    expect(memoryTarget('message', `has spaces ${C}`).id).toBeNull();
  });
});

describe('repo paths in a row', () => {
  it('shows a guarded definition by its name and any other path by its top folder only', () => {
    expect(pathLabel('TEAM.md')).toBe('TEAM.md');
    expect(pathLabel('bots/helper/BOT.md')).toBe('bots/helper/BOT.md');
    expect(pathLabel('skills/review/SKILL.md')).toBe('skills/review/SKILL.md');
    // a path that can name something private shows its folder and nothing else
    expect(pathLabel(`memory/people/${C}.md`)).toBe('memory');
    expect(pathLabel(`channels/${id(1)}/${C}-salary.pdf`)).toBe('channels');
    expect(pathLabel(`${C}.txt`)).toBeNull();
    // a guarded folder with an odd part is not shown whole
    expect(pathLabel(`bots/${C} with space/BOT.md`)).toBe('bots');
    expect(pathLabel('Bots/x/BOT.md')).toBeNull();
    expect(pathLabel(null)).toBeNull();
  });

  it('keeps a canary in the path of a refused capability or a proposal out of the row', () => {
    for (const type of ['kernel.capability.denied', 'proposals.proposal.created']) {
      const m = MAPPERS[type]!({ ...FIXTURES[type], path: `memory/${C}/${C}.md`, proposalId: id(30), teamId: id(20), authorId: id(13), capability: 'files.write', actorId: id(60), actorKind: 'bot' });
      expect(JSON.stringify(m), type).not.toContain('CANARY');
    }
  });
});

describe('cutting a text short', () => {
  it('never splits a character outside the basic plane, so the row can be stored as JSON', () => {
    const text = `${'a'.repeat(198)}😀😀`;
    const cut = clip(text);
    expect(cut.length).toBeLessThanOrEqual(200);
    expect(cut.endsWith('…')).toBe(true);
    expect(() => JSON.parse(JSON.stringify(cut))).not.toThrow();
    // no lone half remains
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(cut)).toBe(false);
    expect(clip('short')).toBe('short');
  });
});
