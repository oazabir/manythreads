import { TERMINAL_END_WORDS, type AuditOutcome, type KnownAuditAction } from '@manythreads/shared';

// What each event type becomes in the audit console (PLAN P10-05). Every mapping below reads only the fields it names and builds its words from
// fixed phrases, ids, numbers and enum values. It never copies a field that can hold something a person wrote or a secret: a message, a file's name or
// contents, a commit subject, an approval's `detail`, a bot definition's error message, a command line, an email address, an IP address, a URL.
// A test (test/spec.test.ts) feeds each mapping a canary in every such field and checks it does not come out.

/** Who did it, as a pointer the projector resolves to a name: a person's id, a bot's id, an actor id (either), or the system itself. */
export type Who = { person: string } | { bot: string } | { actor: string } | 'system';

/** What it was done to. `named` asks the projector to look the name up (a person, a bot, a team or a channel); otherwise `label` is used as given. */
export interface Target {
  kind: string;
  id: string | null;
  label?: string | null;
  named?: 'person' | 'bot' | 'team' | 'channel';
}

/** One event, mapped. `who` and `teamId` left out mean "the actor and team of the event row". */
export interface Mapped {
  action: KnownAuditAction;
  who?: Who;
  teamId?: string | null;
  target?: Target;
  outcome?: AuditOutcome;
  reason?: string | null;
}

type Fields = Readonly<Record<string, unknown>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[a-z0-9_.:-]{1,80}$/i;

const uuid = (v: unknown): string | null => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
/** A value that is a short identifier (a capability name, a rule name, a host) and nothing else; anything else is dropped. */
const code = (v: unknown): string | null => (typeof v === 'string' && CODE.test(v) ? v : null);
const words = (v: unknown): string | null => (typeof v === 'string' && /^[a-z_]{1,40}$/.test(v) ? v.replace(/_/g, ' ') : null);
/** Cuts a text to `n` UTF-16 units with an ellipsis, never between the two halves of a character outside the basic plane (a lone half cannot be stored as JSON). */
export const clip = (s: string, n = 200): string => {
  if (s.length <= n) return s;
  let end = n - 1;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${s.slice(0, end)}…`;
};
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const person = (v: unknown): Who | undefined => {
  const id = uuid(v);
  return id ? { person: id } : undefined;
};
const actor = (v: unknown): Who | undefined => {
  const id = uuid(v);
  return id ? { actor: id } : undefined;
};
const bot = (v: unknown): Who => {
  const id = uuid(v);
  return id ? { bot: id } : 'system';
};
const of = (kind: string, id: unknown, label?: string | null, named?: Target['named']): Target => {
  const t: Target = { kind, id: typeof id === 'string' && id.length > 0 && id.length <= 80 ? id : null, label: label ?? null };
  if (named) t.named = named;
  return t;
};
const team = (v: unknown): string | null => uuid(v);

const BOT_SERVER_CHANGES: Readonly<Record<string, string>> = {
  code_minted: 'A one-time enrolment code was made',
  enrolled: 'The installer enrolled the server',
  connected: 'The server connected',
  disconnected: 'The server disconnected',
  key_rotated: 'A new key was made for the server',
  removed: 'The server was removed',
};

const GUARDED_ROOTS = /^(TEAM\.md|(bots|skills|routines)(\/[A-Za-z0-9._-]{1,80}){0,4})$/;
/**
 * The label of a repo path. A path can name something private (`memory/people/jane.md`, `channels/<id>/salary.pdf`), so only the guarded places a
 * proposal may change (`TEAM.md`, `bots/`, `skills/`, `routines/`: a bot's, skill's or routine's own name) are shown whole, and only when every part is a
 * plain file name; any other path shows its top folder and nothing more, and a bare file name shows nothing.
 */
export const pathLabel = (v: unknown): string | null => {
  if (typeof v !== 'string' || v.length === 0) return null;
  if (GUARDED_ROOTS.test(v)) return clip(v, 120);
  const top = v.split('/')[0] ?? '';
  return v.includes('/') && /^[a-z_]{1,20}$/.test(top) ? top : null;
};

const LLM_OUTCOME: Record<string, string> = { redact: 'Redacted', require_approval: 'Held for approval', block: 'Blocked' };
const GATE_STAGE: Record<string, string> = {
  exact: 'Held: matches a listed command',
  regex: 'Held: matches a command pattern',
  classifier: 'Held: judged risky',
  classifier_unavailable: 'Held: the risk check was unavailable',
};
const SIGN_IN_FAILED: Record<string, string> = {
  wrong_password: 'Wrong password',
  locked: 'Account locked after too many tries',
  suspended: 'Account suspended',
  method_disabled: 'Password sign-in is switched off',
};
const BUDGET_REFUSAL: Record<string, string> = {
  budget: 'Spending limit reached',
  rate: 'Too many requests a minute',
  preset: 'Blocked by the guard preset',
  dlp: 'Blocked by the data-loss check',
};
const MEETING_CONSENT_SUBJECT: Record<string, string> = {
  transcribe: 'Voice written down',
  record: 'Voice recorded',
  room_transcription: 'Room transcription',
  room_recording: 'Room recording',
};
const MEETING_RECORDING_STOP: Record<string, string> = {
  turned_off: 'Turned off',
  left: 'The person left',
  ended: 'The room ended',
  consent_withdrawn: 'Someone took back their yes',
  joined_without_yes: 'Someone joined without saying yes',
  failed: 'The recorder failed',
};
const SCHEDULED_CANCEL_REASON: Record<string, string> = {
  person: 'Cancelled by the organizer',
  calendar_deleted: 'The event was deleted at the calendar',
  channel_archived: 'The channel was archived',
};
const PROVIDER_ENDPOINT_CHANGE: Record<string, string> = {
  created: 'Made',
  rotated: 'Got a new signing secret',
  secret_set: "The app's own signing secret was put in",
  revoked: 'Turned off',
};
const PROVIDER_REFUSAL: Record<string, string> = {
  bad_signature: 'Wrong signature',
  stale: 'Too old',
  replayed: 'Sent twice',
  too_large: 'Too large',
  unknown_endpoint: 'No such address',
  bot_busy: 'The bot was too busy',
};
const BRIDGE_ACCOUNT_CHANGE: Record<string, string> = {
  created: 'Made',
  updated: 'Renamed',
  switched: 'Switched on or off',
  credential_set: 'A credential was put in',
  deleted: 'Removed',
};
const BRIDGE_UNLINK_REASON: Record<string, string> = {
  person: 'Taken off by a lead or admin',
  channel_private: 'The channel became private',
  channel_archived: 'The channel was archived',
  account_removed: 'The chat app account was removed',
};
const BRIDGE_IDENTITY_UNLINK: Record<string, string> = {
  person: 'The person unlinked it',
  chat_command: 'Unlinked in the chat',
  admin: 'Removed by an admin',
  offboarded: 'The person left the workspace',
};
const BRIDGE_REFUSAL: Record<string, string> = {
  unverified: 'From someone who is not linked',
  disabled: 'The account is switched off',
  bad_signature: 'Wrong signature',
};
const APPROVAL_SOURCE: Record<string, string> = {
  environment: 'Asked by the environment rules',
  dispatch: 'Asked by a command rule',
  dlp: 'Asked by the data-loss check',
  grant: 'Asked by a capability grant',
};

/** The rules that fired, as a short list of identifiers. */
const ruleList = (rules: unknown): string => {
  const list = Array.isArray(rules) ? rules.map(code).filter((r): r is string => r !== null) : [];
  return list.length === 0 ? '' : `: ${clip([...new Set(list)].slice(0, 6).join(', '), 120)}`;
};

const changedParts = (e: Fields): string | null => {
  const parts = [e['baseUrlChanged'] === true ? 'address' : '', e['keyChanged'] === true ? 'key' : ''].filter(Boolean);
  return parts.length === 0 ? null : `Changed: ${parts.join(' and ')}`;
};

const RUNNER_SETTINGS: Readonly<Record<string, string>> = { label: 'name', address: 'address', key: 'key', profile_rule: 'profile rule', node: 'node', model_alias: 'model alias', enabled: 'on/off switch', agent: 'agent', full_access: 'full access' };
/** The settings of a runner that changed, by fixed name (the event carries names, never values). */
const runnerChanged = (e: Fields): string | null => {
  const list = Array.isArray(e['changed']) ? e['changed'].map((c) => (typeof c === 'string' ? RUNNER_SETTINGS[c] : undefined)).filter((c): c is string => c !== undefined) : [];
  return list.length === 0 ? null : `Changed: ${list.join(', ')}`;
};
const runnerAvailability = (e: Fields): string => {
  const on = e['enabled'] === true ? 'switched on' : 'switched off';
  return e['allTeams'] === true ? `Every team may use it; ${on}` : `${plural(num(e['teamCount']), 'team')} may use it; ${on}`;
};

type Mapper = (e: Fields) => Mapped | null;

/** The mapping of every event type the console shows, by event type. An event type not listed here is not audited. */
export const MAPPERS: Readonly<Record<string, Mapper>> = {
  'identity.session.signed_in': (e) => ({
    action: 'sign_in.succeeded',
    who: person(e['personId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['method'] === 'bootstrap' ? 'First sign-in after setup' : 'With a password',
  }),
  'identity.session.sign_in_failed': (e) => ({
    action: 'sign_in.failed',
    who: person(e['personId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    outcome: 'denied',
    reason: SIGN_IN_FAILED[String(e['reason'])] ?? 'Refused',
  }),
  'identity.session.signed_out': (e) => ({
    action: 'sign_in.signed_out',
    who: person(e['personId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['scope'] === 'everywhere' ? `Ended every session (${num(e['revoked'])})` : e['scope'] === 'other_session' ? 'Ended another session' : 'Ended this session',
  }),
  'identity.oidc.signed_in': (e) => ({
    action: 'sign_in.single_sign_on',
    who: person(e['personId']),
    target: of('provider', uuid(e['providerId']), words(e['kind'])),
    reason: e['createdPerson'] === true ? 'Account created on first sign-in' : null,
  }),
  'identity.oidc.refused': (e) => {
    const why = words(e['reason']);
    return { action: 'sign_in.single_sign_on_refused', who: 'system', target: of('provider', uuid(e['providerId']), words(e['kind'])), outcome: 'denied', reason: why ? sentence(why) : 'Refused' };
  },
  'identity.mfa.changed': (e) => ({
    action: e['action'] === 'factor_added' ? 'mfa.factor_added' : e['action'] === 'factor_removed' ? 'mfa.factor_removed' : e['action'] === 'recovery_codes_made' ? 'mfa.recovery_codes_made' : e['action'] === 'locked' ? 'mfa.locked' : 'mfa.second_step_failed',
    who: person(e['personId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    ...(e['action'] === 'second_step_failed' || e['action'] === 'locked' ? { outcome: 'denied' as const } : {}),
    reason: e['kind'] === 'totp' ? 'Authenticator app' : e['kind'] === 'passkey' ? 'Passkey' : null,
  }),
  'identity.password.changed': (e) => ({
    action: 'password.changed',
    who: person(e['personId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: num(e['revokedSessions']) > 0 ? `Ended ${plural(num(e['revokedSessions']), 'other session')}` : null,
  }),
  'identity.password.reset': (e) => ({ action: 'password.reset', who: person(e['personId']), target: of('person', uuid(e['personId']), null, 'person') }),
  'identity.password.admin_set': (e) => ({
    action: 'password.set_by_admin',
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: num(e['sessionsRevoked']) > 0 ? `Ended ${plural(num(e['sessionsRevoked']), 'session')}` : null,
  }),
  'identity.provider.changed': (e) => ({
    action: 'sign_in_method.changed',
    who: person(e['personId']),
    target: of('provider', uuid(e['providerId']), words(e['kind'])),
    reason: words(e['change']) ? sentence(String(words(e['change']))) : null,
  }),
  'identity.workspace.bootstrapped': (e) => ({
    action: 'sign_in.workspace_created',
    who: person(e['personId']),
    target: of('workspace', null, typeof e['workspaceName'] === 'string' ? clip(e['workspaceName']) : null),
  }),
  'workspace.member.role_changed': (e) => ({
    action: 'member.role_changed',
    who: person(e['changedBy']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `From ${words(e['previousRole']) ?? 'unknown'} to ${words(e['role']) ?? 'unknown'}`,
  }),
  'workspace.member.status_changed': (e) => ({
    action: e['status'] === 'suspended' ? 'member.deactivated' : 'member.reactivated',
    who: person(e['changedBy']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['status'] === 'suspended' ? 'Cannot sign in; Personal space deleted after 30 days' : null,
  }),
  'workspace.invitation.created': (e) => ({
    action: 'invitation.created',
    teamId: team(e['teamId']),
    target: of('invitation', uuid(e['invitationId'])),
    reason: `As ${words(e['role']) ?? 'a member'}`,
  }),
  'workspace.invitation.revoked': (e) => ({
    action: 'invitation.revoked',
    teamId: team(e['teamId']),
    target: of('invitation', uuid(e['invitationId'])),
    reason: e['reason'] === 'resent' ? 'Replaced by a new invitation' : null,
  }),
  'workspace.invitation.accepted': (e) => ({
    action: 'invitation.accepted',
    who: person(e['personId']),
    teamId: team(e['teamId']),
    target: of('invitation', uuid(e['invitationId'])),
    reason: e['createdPerson'] === true ? 'New account' : null,
  }),
  'workspace.team.created': (e) => ({
    action: 'team.created',
    teamId: team(e['teamId']),
    target: of('team', uuid(e['teamId']), typeof e['name'] === 'string' ? clip(e['name']) : null, 'team'),
    reason: typeof e['template'] === 'string' && code(e['template']) ? `From the ${e['template']} template` : null,
  }),
  'workspace.team.renamed': (e) => ({
    action: 'team.renamed',
    teamId: team(e['teamId']),
    target: of('team', uuid(e['teamId']), typeof e['name'] === 'string' ? clip(e['name']) : null, 'team'),
    reason: typeof e['previousName'] === 'string' ? clip(`Was ${e['previousName']}`) : null,
  }),
  'workspace.team.archived': (e) => ({ action: 'team.archived', teamId: team(e['teamId']), target: of('team', uuid(e['teamId']), null, 'team') }),
  'workspace.team.unarchived': (e) => ({ action: 'team.unarchived', teamId: team(e['teamId']), target: of('team', uuid(e['teamId']), null, 'team') }),
  'team.member.added': (e) => ({
    action: 'team.member_added',
    teamId: team(e['teamId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `As ${words(e['role']) ?? 'a member'}`,
  }),
  'team.member.removed': (e) => ({
    action: 'team.member_removed',
    teamId: team(e['teamId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `Was ${words(e['role']) ?? 'a member'}`,
  }),
  'team.role.changed': (e) => ({
    action: 'team.role_changed',
    teamId: team(e['teamId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `From ${words(e['previousRole']) ?? 'unknown'} to ${words(e['role']) ?? 'unknown'}`,
  }),
  'workspace.settings.updated': (e) => {
    const changes = e['changes'] && typeof e['changes'] === 'object' ? Object.keys(e['changes'] as object) : [];
    const known = changes.filter((k) => ['name', 'timeZone', 'selfSignup', 'passwordForMembers', 'voiceTranscripts', 'mfaRequired'].includes(k)).map((k) => (k === 'name' ? 'name' : k === 'timeZone' ? 'time zone' : k === 'selfSignup' ? 'self sign-up' : k === 'voiceTranscripts' ? 'voice message transcripts' : k === 'mfaRequired' ? 'second sign-in step required' : 'passwords for members'));
    return { action: 'workspace.settings_updated', who: person(e['personId']), target: of('workspace', null), reason: known.length > 0 ? `Changed: ${known.join(', ')}` : null };
  },
  'proposals.proposal.created': (e) => ({
    action: 'proposal.created',
    who: actor(e['authorId']),
    teamId: team(e['teamId']),
    target: of('proposal', uuid(e['proposalId']), pathLabel(e['path'])),
    reason: `${e['op'] === 'delete' ? 'Removal' : 'Edit'}${e['checksOk'] === false ? ', its checks failed' : ''}`,
  }),
  'proposals.proposal.applied': (e) => ({
    action: 'proposal.applied',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('proposal', uuid(e['proposalId']), pathLabel(e['path'])),
    reason: e['selfApplied'] === true ? 'Applied by its own author' : 'Applied by a reviewer',
  }),
  'proposals.proposal.rejected': (e) => ({
    action: 'proposal.rejected',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('proposal', uuid(e['proposalId']), pathLabel(e['path'])),
    outcome: e['reason'] === 'withdrawn' ? 'ok' : 'denied',
    reason: e['reason'] === 'withdrawn' ? 'Withdrawn by its author' : 'Turned down by a reviewer',
  }),
  'workshop.terminal.opened': (e) => ({
    action: 'terminal.opened',
    who: actor(e['adminId']),
    teamId: team(e['teamId']),
    target: of('bot', uuid(e['botId']), null, 'bot'),
    reason: `A test terminal; ${plural(num(e['credentialsRevoked']), 'credential')} revoked as it opened`,
  }),
  'workshop.terminal.closed': (e) => ({
    action: 'terminal.closed',
    who: actor(e['adminId']),
    teamId: team(e['teamId']),
    target: of('bot', uuid(e['botId']), null, 'bot'),
    reason: typeof e['reason'] === 'string' && Object.hasOwn(TERMINAL_END_WORDS, e['reason']) ? (TERMINAL_END_WORDS as Record<string, string>)[e['reason']]! : null,
  }),
  // A Personal file (the event carries `space`) is private to its person: it is not audited, so the console never shows that a file was made or removed.
  'files.file.uploaded': (e) => {
    if (e['space'] !== undefined) return null;
    const mime = typeof e['mime'] === 'string' && /^[a-z0-9][\w.+-]{0,60}\/[\w.+-]{1,80}$/i.test(e['mime']) ? e['mime'] : null;
    const kb = Math.max(1, Math.round(num(e['size']) / 1024));
    return { action: 'file.uploaded', who: actor(e['uploaderId']), teamId: team(e['teamId']), target: of('file', uuid(e['fileId'])), reason: `${mime ?? 'File'}, ${kb} KB` };
  },
  'personal.space.opened': (e) => ({
    action: 'personal_space.opened',
    who: actor(e['adminActorId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: 'Read-only for 60 minutes',
  }),
  'personal.space.exported': (e) => ({
    action: 'personal_space.exported',
    who: actor(e['adminActorId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `${plural(num(e['fileCount']), 'file')}, ${Math.max(1, Math.round(num(e['bytes']) / 1024))} KB`,
  }),
  'files.file.deleted': (e) =>
    e['space'] !== undefined ? null : { action: 'file.deleted', who: actor(e['deletedBy']), teamId: team(e['teamId']), target: of('file', uuid(e['fileId'])) },
  'channel.channel.created': (e) =>
    e['kind'] === 'channel'
      ? { action: 'channel.created', teamId: team(e['teamId']), target: of('channel', uuid(e['channelId']), null, 'channel'), reason: e['private'] === true ? 'Private channel' : 'Open channel' }
      : null,
  'channel.channel.archived': (e) => ({
    action: 'channel.archived',
    teamId: team(e['teamId']),
    target: of('channel', uuid(e['channelId']), null, 'channel'),
    reason: e['archived'] === false ? 'Restored' : 'Archived',
  }),
  'channel.member.added': (e) => ({
    action: 'channel.member_added',
    who: e['self'] === true ? person(e['personId']) : undefined,
    teamId: team(e['teamId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['self'] === true ? 'Joined by themselves' : null,
  }),
  'channel.member.removed': (e) => ({
    action: 'channel.member_removed',
    who: e['self'] === true ? person(e['personId']) : undefined,
    teamId: team(e['teamId']),
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['self'] === true ? 'Left by themselves' : null,
  }),
  'channel.message.deleted': (e) => ({ action: 'message.deleted', who: actor(e['deletedBy']), teamId: team(e['teamId']), target: of('message', uuid(e['messageId'])) }),
  'channel.message.acked': (e) => ({
    action: 'message.acknowledged',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('message', uuid(e['messageId'])),
    reason: e['acked'] === false ? 'Took the acknowledgement back' : 'Acknowledged',
  }),
  'approvals.approval.requested': (e) => ({
    action: 'approval.requested',
    who: actor(e['requesterId']),
    teamId: team(e['teamId']),
    target: of('approval', uuid(e['approvalId']), code(e['tool'])),
    reason: APPROVAL_SOURCE[String(e['source'])] ?? null,
  }),
  'approvals.approval.decided': (e) => ({
    action: 'approval.decided',
    who: actor(e['deciderId']),
    teamId: team(e['teamId']),
    target: of('approval', uuid(e['approvalId']), code(e['tool'])),
    outcome: e['decision'] === 'denied' ? 'denied' : 'ok',
    reason: e['decision'] === 'denied' ? 'Denied' : 'Approved',
  }),
  'approvals.approval.resumed': (e) => ({
    action: 'approval.resumed',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('approval', uuid(e['approvalId']), code(e['tool'])),
    outcome: e['outcome'] === 'failed' ? 'failed' : 'ok',
    reason: e['outcome'] === 'failed' ? 'Failed after it was approved' : 'Ran after it was approved',
  }),
  'bots.bot.loaded': (e) => ({ action: 'bot.loaded', teamId: team(e['teamId']), target: of('bot', uuid(e['botId']), code(e['slug']), 'bot') }),
  'bots.bot.removed': (e) => ({ action: 'bot.removed', teamId: team(e['teamId']), target: of('bot', uuid(e['botId']), code(e['slug'])) }),
  'bots.pairing.rotated': (e) => ({
    action: 'bot.pairing_rotated',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('bot', uuid(e['botId']), null, 'bot'),
    reason: `Ended ${plural(num(e['revoked']), 'pairing')}`,
  }),
  'llm.key.changed': (e) => ({
    action: 'bot.key_changed',
    target: of('bot', uuid(e['botId']), null, 'bot'),
    reason: e['action'] === 'revoked' ? 'Key revoked' : e['action'] === 'updated' ? 'Key replaced' : 'Key created',
  }),
  'runners.token.minted': (e) => ({ action: 'runner.token_minted', who: actor(e['actorId']), teamId: team(e['teamId']), target: of('runner', uuid(e['runnerId'])) }),
  'runners.token.revoked': (e) => ({
    action: 'runner.token_revoked',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('runner', uuid(e['runnerId'])),
    reason: `Ended ${plural(num(e['revoked']), 'connection')}`,
  }),
  // A connection to an outside service (P8-06): who changed it, which one (by short name), and what kind of change. A credential is never in the event, so none can be here.
  'connections.connection.changed': (e) => ({
    action:
      e['change'] === 'created'
        ? 'connection.created'
        : e['change'] === 'switched'
          ? 'connection.switched'
          : e['change'] === 'credential_set'
            ? 'connection.credential_set'
            : e['change'] === 'deleted'
              ? 'connection.deleted'
              : 'connection.updated',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('connection', uuid(e['connectionId']), code(e['slug'])),
  }),
  // The OAuth app a workspace signs people in with (P16-02): which provider (by its short id) and whether an admin set or removed it. The client id and the secret are
  // never in the event, so none can be here.
  'connections.oauth_app.changed': (e) => ({
    action: e['change'] === 'cleared' ? 'connection.deleted' : 'connection.credential_set',
    who: actor(e['actorId']),
    teamId: null,
    target: of('oauth_app', null, code(e['provider'])),
  }),
  'hermes.connection.created': (e) => ({
    action: 'hermes.connection_created',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('connection', uuid(e['connectionId']), typeof e['name'] === 'string' ? clip(e['name']) : null),
  }),
  'hermes.connection.updated': (e) => ({
    action: 'hermes.connection_updated',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('connection', uuid(e['connectionId']), typeof e['name'] === 'string' ? clip(e['name']) : null),
    reason: changedParts(e),
  }),
  'hermes.connection.deleted': (e) => ({
    action: 'hermes.connection_deleted',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('connection', uuid(e['connectionId']), typeof e['name'] === 'string' ? clip(e['name']) : null),
  }),
  'bot_runner.runner.created': (e) => ({
    action: 'bot_runner.created',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason: e['adopted'] === true ? 'Made from a team\'s old connection' : null,
  }),
  'bot_runner.runner.updated': (e) => ({
    action: 'bot_runner.updated',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason: runnerChanged(e),
  }),
  'bot_runner.runner.deleted': (e) => ({ action: 'bot_runner.deleted', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'bot_runner.runner.tested': (e) => ({
    action: 'bot_runner.tested',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    outcome: e['ok'] === true ? undefined : 'failed',
  }),
  'bot_runner.agent_auth.changed': (e) => ({
    action: 'bot_runner.agent_sign_in_changed',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    // What was done, with the kind of sign-in and whether a code or a key was given: fixed words only, never the code or the key.
    reason: [words(e['change']), words(e['how']), words(e['answerKind'])].filter((x): x is string => x !== null).join(', ') || undefined,
    outcome: e['change'] === 'login_failed' || e['refused'] === true ? 'failed' : undefined,
    // a team's own sign-in, on a runner where each team signs in
    ...(uuid(e['teamId']) !== null ? { teamId: team(e['teamId']) } : {}),
  }),
  'bot_runner.sign_in_scope.changed': (e) => ({
    action: 'bot_runner.sign_in_scope_changed',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    // fixed words only: the new scope and how many sign-ins were signed out
    reason: `${e['to'] === 'per_team' ? 'Each team signs in' : 'One sign-in for all teams'}; ${typeof e['signedOut'] === 'number' ? e['signedOut'] : 0} signed out`,
  }),
  'bot_runner.availability.changed': (e) => ({
    action: 'bot_runner.availability_changed',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason: runnerAvailability(e),
  }),
  'bot_runner.default.changed': (e) => ({
    action: 'bot_runner.default_changed',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId'])),
    reason: uuid(e['runnerId']) === null ? 'No default runner now' : null,
  }),
  // The machine's name is not in the event, so it is not in the row: only whether one is chosen and whether the pods' work volumes start empty.
  'bot_runner.node.changed': (e) => ({
    action: 'bot_runner.node_changed',
    who: actor(e['actorId']),
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason:
      e['isPinned'] === true
        ? e['recreatesWorkVolume'] === true
          ? 'A machine was chosen; the work volumes start empty there'
          : 'A machine was chosen'
        : 'The cluster chooses the machine again',
  }),
  // Only the mode and the counts: a host name an admin typed is not in the event, so it is not in the row.
  'bot_runner.pod_network.changed': (e) => ({
    action: 'bot_runner.pod_network_changed',
    who: actor(e['actorId']),
    target: uuid(e['runnerId']) === null ? of('workspace', null) : of('bot_runner', uuid(e['runnerId'])),
    reason: e['mode'] === 'closed' ? 'Pods reach only the allowed sites' : 'Pods have open internet',
  }),
  // The server is named by its slug; the words say what kind of change it was, from a fixed list, and never a code, a key or anything about the machine.
  'bot_server.server.changed': (e) => ({
    action: 'bot_server.changed',
    who: actor(e['actorId']),
    target: of('bot_server', uuid(e['serverId']), code(e['name'])),
    reason: BOT_SERVER_CHANGES[String(e['change'])] ?? null,
  }),
  'bot_runner.terms.accepted': (e) => ({ action: 'bot_runner.terms_accepted', who: actor(e['acceptedBy']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'claude_pod.credentials.uploaded': (e) => ({ action: 'claude_pod.credentials_uploaded', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'claude_pod.credentials.replaced': (e) => ({ action: 'claude_pod.credentials_replaced', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'claude_pod.credentials.removed': (e) => ({ action: 'claude_pod.credentials_removed', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'claude_pod.runner.paused': (e) => ({
    action: 'claude_pod.runner_paused',
    who: 'system',
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason: e['reason'] === 'plan_limit' ? "The Claude plan's limit was reached" : 'The sign-in was refused',
  }),
  'codex_pod.credentials.uploaded': (e) => ({ action: 'codex_pod.credentials_uploaded', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'codex_pod.credentials.replaced': (e) => ({ action: 'codex_pod.credentials_replaced', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'codex_pod.credentials.removed': (e) => ({ action: 'codex_pod.credentials_removed', who: actor(e['actorId']), target: of('bot_runner', uuid(e['runnerId']), code(e['name'])) }),
  'codex_pod.runner.paused': (e) => ({
    action: 'codex_pod.runner_paused',
    who: 'system',
    target: of('bot_runner', uuid(e['runnerId']), code(e['name'])),
    reason: e['reason'] === 'plan_limit' ? "The Codex plan's limit was reached" : 'The sign-in was refused',
  }),
  'bot_runner.run.refused': (e) => ({
    action: 'bot_runner.run_refused',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('bot_runner', null, code(e['runner'])),
    outcome: 'denied',
    reason: words(e['reason']) ? sentence(words(e['reason']) as string) : 'Refused',
  }),
  'bot_runner.run.unmetered': (e) => ({
    action: 'bot_runner.run_unmetered',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('bot_runner', null, code(e['runner'])),
    outcome: 'failed',
    reason: 'No spend line at the model gateway',
  }),
  'webhooks.hook.created': (e) => ({ action: 'webhook.created', who: actor(e['actorId']), teamId: team(e['teamId']), target: of('webhook', uuid(e['webhookId'])) }),
  'webhooks.hook.revoked': (e) => ({ action: 'webhook.revoked', who: actor(e['actorId']), teamId: team(e['teamId']), target: of('webhook', uuid(e['webhookId'])) }),
  'webhooks.hook.rotated': (e) => ({ action: 'webhook.rotated', who: actor(e['actorId']), teamId: team(e['teamId']), target: of('webhook', uuid(e['webhookId'])) }),
  'webhooks.hook.signing_changed': (e) => ({
    action: 'webhook.signing_changed',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('webhook', uuid(e['webhookId'])),
    reason: e['enabled'] === true ? 'Signing switched on' : 'Signing switched off',
  }),
  'webhooks.token.changed': (e) => ({
    action: e['change'] === 'rotated' ? 'integration.token_rotated' : e['change'] === 'revoked' ? 'integration.token_revoked' : 'integration.token_created',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('integration', uuid(e['webhookId'])),
  }),
  'webhooks.token.used': (e) => ({
    action: 'integration.api_called',
    who: 'system',
    teamId: team(e['teamId']),
    target: of('integration', uuid(e['webhookId']), typeof e['method'] === 'string' && /^[a-zA-Z.]{1,30}$/.test(e['method']) ? e['method'] : null),
    outcome: e['outcome'] === 'ok' ? undefined : 'denied',
    reason: e['outcome'] === 'ok' ? null : (words(e['outcome']) ?? null),
  }),
  'webhooks.outgoing.changed': (e) => ({
    action: 'integration.outgoing_changed',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('integration', uuid(e['webhookId'])),
    reason: words(e['change']) ? sentence(words(e['change']) as string) : null,
  }),
  'webhooks.outgoing.delivered': (e) => {
    if (e['outcome'] === 'retry') return null;
    const ok = e['outcome'] === 'delivered';
    return {
      action: ok ? 'integration.outgoing_sent' : 'integration.outgoing_failed',
      who: 'system',
      teamId: team(e['teamId']),
      target: of('integration', uuid(e['webhookId'])),
      ...(ok ? {} : { outcome: 'failed' as const, reason: words(e['reason']) ? sentence(words(e['reason']) as string) : null }),
    };
  },
  'kernel.capability.denied': (e) => {
    const cap = code(e['capability']);
    const kind = e['actorKind'];
    const id = uuid(e['actorId']);
    return {
      action: 'capability.denied',
      who: id && kind === 'bot' ? { bot: id } : id && kind === 'person' ? { actor: id } : 'system',
      target: of('capability', cap, pathLabel(e['path'])),
      outcome: 'denied',
      reason: code(e['reason']) ? sentence(String(e['reason']).replace(/[_:]/g, ' ')) : 'Refused',
    };
  },
  'guardrails.dlp.decided': (e) => ({
    action: 'guard.dlp_decided',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('destination', code(e['destination'])),
    outcome: 'withheld',
    reason: `${LLM_OUTCOME[String(e['outcome'])] ?? 'Held'} by the data-loss check${ruleList(e['rules'])}`,
  }),
  'guardrails.egress.decided': (e) => {
    const host = typeof e['host'] === 'string' && /^[a-z0-9.-]{1,80}$/i.test(e['host']) ? e['host'] : null;
    return { action: 'guard.egress_blocked', who: bot(e['botId']), teamId: team(e['teamId']), target: of('host', host), outcome: 'denied', reason: 'Blocked by the outgoing-request policy' };
  },
  'guardrails.policy.updated': (e) => ({
    action: 'guard.policy_changed',
    who: actor(e['changedBy']),
    teamId: team(e['teamId']),
    target: of(e['kind'] === 'egress' ? 'egress_policy' : 'dlp_policy', code(e['subject'])),
    reason: `${words(e['change']) ?? 'changed'}${e['kind'] === 'egress' ? ' (reachable hosts)' : ' (data-loss check)'}`,
  }),
  'llm.guard.decided': (e) =>
    e['outcome'] === 'allow'
      ? null
      : {
          action: 'guard.model_decided',
          who: bot(e['botId']),
          target: of('model_alias', code(e['alias'])),
          outcome: 'withheld',
          reason: `${LLM_OUTCOME[String(e['outcome'])] ?? 'Held'} by the model guard${ruleList(e['rules'])}`,
        },
  'llm.budget.exceeded': (e) => ({
    action: 'guard.budget_refused',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('model_alias', code(e['alias'])),
    outcome: 'denied',
    reason: `${BUDGET_REFUSAL[String(e['reason'])] ?? 'Refused'}${words(e['scope']) ? ` (${words(e['scope'])} limit)` : ''}`,
  }),
  'runtime.gate.held': (e) => ({
    action: 'guard.gate_held',
    who: bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('approval', uuid(e['approvalId'])),
    outcome: 'withheld',
    reason: GATE_STAGE[String(e['stage'])] ?? 'Held',
  }),
  'answer.answer.posted': (e) => {
    const dropped = num(e['droppedCount']);
    if (dropped === 0) return null;
    return {
      action: 'answer.sources_held_back',
      who: person(e['askerPersonId']) ?? bot(e['botId']),
      target: of('bot', uuid(e['botId']), null, 'bot'),
      outcome: 'withheld',
      reason: `${plural(dropped, 'source')} held back, ${num(e['citationCount'])} shown`,
    };
  },
  'answer.answer.shared': (e) => {
    const masked = num(e['maskedCount']);
    const removed = num(e['removedCount']);
    return {
      action: 'answer.shared',
      who: person(e['personId']),
      target: of('bot', uuid(e['botId']), null, 'bot'),
      outcome: masked + removed > 0 ? 'withheld' : 'ok',
      reason: `Shared to a ${words(e['kind']) ?? 'place'}: ${num(e['keptCount'])} kept, ${masked} masked, ${removed} removed`,
    };
  },
  'llm.config.applied': (e) => ({
    action: 'model_config.applied',
    target: of('model_config', null),
    reason: `${plural(num(e['providers']), 'provider')}, ${plural(num(e['aliases']), 'alias', 'aliases')}`,
  }),
  'llm.alias.tested': (e) => ({
    action: 'model_alias.tested',
    who: actor(e['testedBy']),
    target: of('model_alias', code(e['alias'])),
    outcome: e['outcome'] === 'ok' ? 'ok' : 'failed',
    reason: e['outcome'] === 'ok' ? 'The model answered' : `Did not answer${words(e['cause']) ? `: ${words(e['cause'])}` : ''}`,
  }),
  'onboarding.step.marked': (e) => ({
    action: 'setup.step_marked',
    who: actor(e['markedBy']),
    target: of('setup_step', code(e['step'])),
    reason:
      e['kind'] === 'acknowledged'
        ? 'Confirmed'
        : e['kind'] === 'skipped'
          ? 'Set aside'
          : e['kind'] === 'checked'
            ? 'A runner answered a test'
            : e['kind'] === 'started'
              ? 'Started'
              : 'Taken back',
  }),
  'onboarding.goal.launched': (e) => ({
    action: 'setup.goal_launched',
    who: actor(e['launchedBy']),
    teamId: team(e['teamId']),
    target: of('conversation', uuid(e['channelId'])),
  }),
  'onboarding.checklist.dismissed': (e) => ({
    action: 'setup.checklist_dismissed',
    who: actor(e['dismissedBy']),
    target: of('setup_checklist', null),
  }),
  'knowledge.base.created': (e) => ({
    action: 'knowledge.base_created',
    who: actor(e['createdBy']),
    teamId: team(e['teamId']),
    target: of('knowledge_base', uuid(e['baseId']), code(e['slug'])),
  }),
  'knowledge.base.deleted': (e) => ({
    action: 'knowledge.base_deleted',
    who: actor(e['deletedBy']),
    teamId: team(e['teamId']),
    target: of('knowledge_base', uuid(e['baseId']), code(e['slug'])),
    reason: plural(num(e['documents']), 'document'),
  }),
  'knowledge.document.added': (e) => ({
    action: 'knowledge.document_added',
    who: actor(e['addedBy']),
    teamId: team(e['teamId']),
    target: of('knowledge_document', uuid(e['documentId'])),
    outcome: e['status'] === 'failed' ? 'failed' : 'ok',
    reason:
      e['status'] === 'failed'
        ? 'The file could not be read'
        : `${e['replaced'] === true ? 'New version' : 'Version'} ${Math.max(1, num(e['version']))}, ${plural(num(e['chunks']), 'passage')}`,
  }),
  'knowledge.document.removed': (e) => ({
    action: 'knowledge.document_removed',
    who: actor(e['removedBy']),
    teamId: team(e['teamId']),
    target: of('knowledge_document', uuid(e['documentId'])),
  }),
  'knowledge.base.resynced': (e) => ({
    action: 'knowledge.base_resynced',
    who: actor(e['resyncedBy']),
    teamId: team(e['teamId']),
    target: of('knowledge_base', uuid(e['baseId'])),
    outcome: num(e['failed']) > 0 ? 'failed' : 'ok',
    reason: `${plural(num(e['checked']), 'document')} checked, ${num(e['updated'])} updated, ${num(e['added'])} added, ${num(e['removed'])} removed, ${num(e['failed'])} unreadable`,
  }),
  'retention.settings.changed': (e) => {
    const win = (v: unknown): string => {
      const o = v && typeof v === 'object' ? (v as Fields) : {};
      return `${num(o['from'])} to ${num(o['to'])} days`;
    };
    return { action: 'retention.settings_changed', who: actor(e['changedBy']), target: of('retention', null), reason: `Run logs ${win(e['runLogDays'])}; memory log ${win(e['memoryLogDays'])}` };
  },
  'retention.job_history.changed': (e) => {
    const o = e['keepDays'] && typeof e['keepDays'] === 'object' ? (e['keepDays'] as Fields) : {};
    return { action: 'retention.job_history_changed', who: actor(e['changedBy']), target: of('retention', null), reason: `Finished timer jobs kept ${num(o['from'])} to ${num(o['to'])} days` };
  },
  'maintenance.settings.changed': (e) => {
    const changes = Array.isArray(e['changes']) ? (e['changes'] as Fields[]) : [];
    const text = (v: unknown): string => (typeof v === 'string' ? v : '');
    return {
      action: 'maintenance.settings_changed',
      who: actor(e['changedBy']),
      target: of('maintenance', null),
      reason: changes.map((c) => `${text(c['setting'])}: ${text(c['from'])} to ${text(c['to'])}`).join('; '),
    };
  },
  'backups.settings.changed': (e) => {
    const changes = Array.isArray(e['changes']) ? (e['changes'] as Fields[]) : [];
    const text = (v: unknown): string => (typeof v === 'string' ? v : '');
    return {
      action: 'backups.settings_changed',
      who: actor(e['changedBy']),
      target: of('backups', null),
      reason: changes.map((c) => `${text(c['setting'])}: ${text(c['from'])} to ${text(c['to'])}`).join('; '),
    };
  },
  'agent_updates.settings.changed': (e) => {
    const changes = Array.isArray(e['changes']) ? (e['changes'] as Fields[]) : [];
    const text = (v: unknown): string => (typeof v === 'string' ? v : '');
    return {
      action: 'agent_updates.settings_changed',
      who: actor(e['changedBy']),
      target: of('agent_updates', null),
      reason: changes.map((c) => `${text(c['setting'])}: ${text(c['from'])} to ${text(c['to'])}`).join('; '),
    };
  },
  'linkpreview.settings.updated': (e) => {
    const flag = (v: unknown): boolean | null => (v && typeof v === 'object' && typeof (v as Fields)['to'] === 'boolean' ? ((v as Fields)['to'] as boolean) : null);
    const count = (v: unknown): number => (v && typeof v === 'object' ? num((v as Fields)['to']) : 0);
    const on = flag(e['enabled']);
    return {
      action: 'linkpreview.settings_changed',
      who: actor(e['changedBy']),
      target: of('linkpreview', null),
      reason: `Link previews ${on === null ? 'changed' : on ? 'on' : 'off'}; ${plural(count(e['allowCount']), 'allowed site')}, ${plural(count(e['denyCount']), 'blocked site')}`,
    };
  },
  'channel.custom_emoji.changed': (e) => {
    // the name is 2 to 32 lower-case letters, digits and underscores (the event schema), so it can be shown; anything else is left out
    const name = code(e['name']);
    return {
      action: e['change'] === 'deleted' ? 'emoji.deleted' : 'emoji.added',
      who: actor(e['changedBy']),
      target: of('emoji', uuid(e['emojiId']), name === null ? null : `:${name}:`),
      reason: e['change'] === 'deleted' ? 'A custom emoji was removed' : 'A custom emoji was added',
    };
  },
  'import.run.uploaded': (e) => ({
    action: 'import.uploaded',
    who: actor(e['uploadedBy']),
    teamId: team(e['teamId']),
    target: of('import', uuid(e['runId'])),
    reason: `An export from ${e['source'] === 'mattermost' ? 'Mattermost' : 'Slack'}, ${num(e['size'])} bytes`,
  }),
  'import.run.analysed': (e) => ({
    action: 'import.analysed',
    who: actor(e['requestedBy']),
    target: of('import', uuid(e['runId'])),
    outcome: e['ok'] === false ? 'failed' : 'ok',
    reason: e['ok'] === false ? 'The export could not be read' : `${plural(num(e['people']), 'person', 'people')}, ${plural(num(e['channels']), 'channel')}, ${plural(num(e['messages']), 'message')} found, ${num(e['skipped'])} left out. Nothing was written.`,
  }),
  'import.run.started': (e) => ({
    action: 'import.started',
    who: actor(e['startedBy']),
    teamId: team(e['teamId']),
    target: of('import', uuid(e['runId'])),
  }),
  'import.run.finished': (e) => ({
    action: 'import.finished',
    who: actor(e['startedBy']),
    teamId: team(e['teamId']),
    target: of('import', uuid(e['runId'])),
    outcome: e['outcome'] === 'done' ? 'ok' : e['outcome'] === 'cancelled' ? 'ok' : 'failed',
    reason: `${words(e['outcome']) ?? 'ended'}: ${plural(num(e['channels']), 'channel')}, ${plural(num(e['messages']), 'message')}, ${plural(num(e['matchedPeople']), 'person', 'people')} matched, ${plural(num(e['placeholders']), 'placeholder')}, ${num(e['skipped'])} left out`,
  }),
  'import.person.claimed': (e) => ({
    action: 'import.person_claimed',
    who: person(e['personId']) ?? 'system',
    target: of('import_placeholder', uuid(e['placeholderActorId'])),
    reason: `${plural(num(e['messages']), 'message')} moved to the person who signed in`,
  }),
  // Voice rooms (P15-16): who and what, never the title, the words or a file. A direct-message call has no team, so a call opened or ended there leaves no row.
  'meetings.meeting.started': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return { action: 'meeting.started', who: actor(e['startedBy']), teamId, target: of('meeting', uuid(e['meetingId'])) };
  },
  // People asked to a call (P15-27): who asked and how many, never who (the people are in the event log) or the call's title. A direct-message call invites nobody.
  'meetings.invite.sent': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    const n = Array.isArray(e['personIds']) ? e['personIds'].length : 0;
    return {
      action: 'meeting.invited',
      who: actor(e['invitedBy']),
      teamId,
      target: of('meeting', uuid(e['meetingId'])),
      reason: `Invited ${plural(n, 'person', 'people')}${e['first'] === true ? ' as the call started' : ''}`,
    };
  },
  // "Ask to share" (P17-02): a request for a turn to share a screen that was answered; ids only. A request never answered has no event. A direct-message call has no team,
  // so it leaves no row, as for the other call events.
  'meetings.share_request.answered': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return {
      action: 'meeting.share_answered',
      who: actor(e['answeredBy']),
      teamId,
      target: of('meeting', uuid(e['meetingId'])),
      reason: e['answer'] === 'accept' ? 'Stopped sharing to let them share' : e['answer'] === 'other' ? 'Let someone else share first' : 'Said not now',
    };
  },
  // Guest links (P17-04): who made or turned off links and who let a guest in, turned one away or took one out; ids only, never the name a guest typed or their
  // address. A direct-message call has no guest links (and no team), so it leaves no row.
  'meetings.guest_link.created': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return { action: 'meeting.guest_link_created', who: actor(e['createdBy']), teamId, target: of('meeting', uuid(e['meetingId'])) };
  },
  'meetings.guest_link.revoked': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    const n = Array.isArray(e['linkIds']) ? e['linkIds'].length : 0;
    return {
      action: 'meeting.guest_links_revoked',
      who: actor(e['revokedBy']) ?? 'system',
      teamId,
      target: of('meeting', uuid(e['meetingId'])),
      reason: `${plural(n, 'link')} turned off${e['reason'] === 'ended' ? ' as the call ended' : ''}`,
    };
  },
  'meetings.guest.admitted': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return { action: 'meeting.guest_admitted', who: actor(e['decidedBy']), teamId, target: of('meeting', uuid(e['meetingId'])) };
  },
  'meetings.guest.denied': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return { action: 'meeting.guest_denied', who: actor(e['decidedBy']), teamId, target: of('meeting', uuid(e['meetingId'])) };
  },
  'meetings.guest.removed': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return { action: 'meeting.guest_removed', who: actor(e['decidedBy']), teamId, target: of('meeting', uuid(e['meetingId'])) };
  },
  'meetings.meeting.ended': (e) => {
    const teamId = team(e['teamId']);
    if (!teamId) return null;
    return {
      action: 'meeting.ended',
      who: actor(e['endedBy']) ?? 'system',
      teamId,
      target: of('meeting', uuid(e['meetingId'])),
      reason: `${e['reason'] === 'empty' ? 'Everyone left' : 'Ended by a person'}; ${plural(num(e['participantCount']), 'person', 'people')} took part`,
    };
  },
  'meetings.consent.changed': (e) => ({
    action: 'meeting.consent_changed',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: MEETING_CONSENT_SUBJECT[String(e['subject'])] ? `${MEETING_CONSENT_SUBJECT[String(e['subject'])]}: ${e['value'] === 'yes' ? 'yes' : e['value'] === 'no' ? 'no' : 'not answered'}` : null,
  }),
  'meetings.notetaker.added': (e) => ({ action: 'meeting.notetaker_added', who: actor(e['addedBy']), teamId: team(e['teamId']), target: of('bot', uuid(e['botId']), null, 'bot') }),
  'meetings.notetaker.removed': (e) => ({
    action: 'meeting.notetaker_removed',
    who: actor(e['removedBy']) ?? bot(e['botId']),
    teamId: team(e['teamId']),
    target: of('bot', uuid(e['botId']), null, 'bot'),
    reason: e['removedBy'] ? 'Taken out by a person' : 'Left when the room ended',
  }),
  'meetings.recording.started': (e) => ({
    action: 'meeting.recording_started',
    who: actor(e['startedBy']),
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: `${plural(num(e['people']), 'person', 'people')} recorded`,
  }),
  'meetings.recording.stopped': (e) => ({
    action: 'meeting.recording_stopped',
    who: actor(e['stoppedBy']) ?? 'system',
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: MEETING_RECORDING_STOP[String(e['reason'])] ?? 'Stopped',
  }),
  'meetings.notes.shared': (e) => ({
    action: 'meeting.notes_shared',
    who: actor(e['sharedBy']),
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: `${e['revoked'] === true ? 'Stopped sharing with' : 'Shared with'} ${e['granteeKind'] === 'channel' ? 'a channel' : 'a person'}`,
  }),
  'meetings.notes.saved': (e) => ({
    action: 'meeting.notes_saved',
    who: actor(e['savedBy']),
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: e['toMemory'] === true ? 'Also sent to the team memory inbox' : null,
  }),
  // Rooms planned ahead (Bundle D, P16-05): who and when, never the title, the agenda or an address. The five-minute reminder is routine and leaves no row.
  'meetings.scheduled.created': (e) => ({
    action: 'meeting.scheduled',
    who: actor(e['organizerId']),
    teamId: team(e['teamId']),
    target: of('scheduled_meeting', uuid(e['scheduledMeetingId'])),
    reason: `${plural(num(e['attendeeCount']), 'person', 'people')} invited, ${num(e['outsideCount'])} outside`,
  }),
  'meetings.scheduled.changed': (e) => ({
    action: 'meeting.schedule_changed',
    who: actor(e['changedBy']) ?? 'system',
    teamId: team(e['teamId']),
    target: of('scheduled_meeting', uuid(e['scheduledMeetingId'])),
    reason: e['changedBy'] ? 'Changed by the organizer' : 'Copied from a change at the calendar',
  }),
  'meetings.scheduled.cancelled': (e) => ({
    action: 'meeting.schedule_cancelled',
    who: actor(e['cancelledBy']) ?? 'system',
    teamId: team(e['teamId']),
    target: of('scheduled_meeting', uuid(e['scheduledMeetingId'])),
    reason: SCHEDULED_CANCEL_REASON[String(e['reason'])] ?? 'Cancelled',
  }),
  // Meeting series (P17-05): who made, changed or stopped one, never its title, its agenda or its people.
  'meetings.series.changed': (e) => ({
    action: e['change'] === 'created' ? 'meeting.series_created' : e['change'] === 'stopped' ? 'meeting.series_stopped' : 'meeting.series_changed',
    who: actor(e['changedBy']),
    teamId: team(e['teamId']),
    target: of('meeting_series', uuid(e['seriesId'])),
  }),
  // The end-of-call review (P17-06 step 2): who confirmed a call's action items, and how many were kept and removed; never an item's words or an owner's name.
  'meetings.action_items.confirmed': (e) => ({
    action: 'meeting.action_items_confirmed',
    who: actor(e['confirmedBy']),
    teamId: team(e['teamId']),
    target: of('meeting', uuid(e['meetingId'])),
    reason: `${plural(num(e['itemCount']), 'action item')} kept, ${num(e['removedCount'])} removed`,
  }),
  // A connected app read into a knowledge base (Bundle D, P16-08): counts only, and only a pass that moved or left something out; an idle pass is routine.
  'knowledge.source.synced': (e) => {
    const moved = num(e['added']) + num(e['updated']) + num(e['removed']);
    if (moved === 0 && num(e['skippedLimited']) === 0 && e['status'] === 'ready') return null;
    return {
      action: 'knowledge.source_synced',
      who: 'system',
      teamId: team(e['teamId']),
      target: of('knowledge_source', uuid(e['sourceId']), code(e['provider'])),
      reason: `${num(e['added'])} added, ${num(e['updated'])} updated, ${num(e['removed'])} removed, ${num(e['skippedLimited'])} left out because not everyone on the team can open them`,
    };
  },
  // The address a work app calls (Bundle D, P16-10): who made, rotated, gave a secret to or turned off which one, by the app's short name. A delivery that was understood is routine
  // and leaves no row; one that was turned away does.
  'webhooks.provider_endpoint.changed': (e) => ({
    action: 'webhook.provider_endpoint_changed',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('webhook', uuid(e['webhookId']), code(e['provider'])),
    reason: PROVIDER_ENDPOINT_CHANGE[String(e['change'])] ?? 'Changed',
  }),
  'webhooks.provider_event.refused': (e) => ({
    action: 'webhook.provider_event_refused',
    who: 'system',
    teamId: team(e['teamId']),
    target: of('webhook', uuid(e['webhookId']), code(e['provider'])),
    outcome: 'denied',
    reason: `${PROVIDER_REFUSAL[String(e['reason'])] ?? 'Turned away'}, ${plural(Math.max(1, num(e['count'])), 'time')}`,
  }),
  // Chat apps (Bundle D, P16-09): which service and who, never a credential, a chat's name or a word that was said.
  'bridges.account.changed': (e) => ({
    action: 'bridge.account_changed',
    who: actor(e['actorId']) ?? 'system',
    teamId: null,
    target: of('bridge_account', uuid(e['accountId']), code(e['provider'])),
    reason: BRIDGE_ACCOUNT_CHANGE[String(e['change'])] ?? 'Changed',
  }),
  'bridges.channel.linked': (e) => ({
    action: 'bridge.channel_linked',
    who: actor(e['actorId']),
    teamId: team(e['teamId']),
    target: of('channel', uuid(e['channelId']), null, 'channel'),
    reason: `Joined to ${words(e['provider']) ?? 'a chat app'}`,
  }),
  'bridges.channel.unlinked': (e) => ({
    action: 'bridge.channel_unlinked',
    who: actor(e['actorId']) ?? 'system',
    teamId: team(e['teamId']),
    target: of('channel', uuid(e['channelId']), null, 'channel'),
    reason: BRIDGE_UNLINK_REASON[String(e['reason'])] ?? 'Taken off',
  }),
  'bridges.identity.linked': (e) => ({
    action: 'bridge.identity_linked',
    who: person(e['personId']),
    teamId: null,
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `Linked to ${words(e['provider']) ?? 'a chat app'}`,
  }),
  'bridges.identity.unlinked': (e) => ({
    action: 'bridge.identity_unlinked',
    who: actor(e['actorId']) ?? person(e['personId']) ?? 'system',
    teamId: null,
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: BRIDGE_IDENTITY_UNLINK[String(e['how'])] ?? 'Unlinked',
  }),
  'bridges.message.refused': (e) => ({
    action: 'bridge.message_refused',
    who: 'system',
    teamId: null,
    target: of('bridge_account', uuid(e['accountId']), code(e['provider'])),
    outcome: 'denied',
    reason: `${BRIDGE_REFUSAL[String(e['reason'])] ?? 'Turned away'}, ${plural(Math.max(1, num(e['count'])), 'message')}`,
  }),
  // A leaving person's connections (Bundle D, P16-11): counts and who pressed the button; never a token or an address.
  'connections.person.offboarded': (e) => ({
    action: 'connection.person_offboarded',
    who: actor(e['actorId']) ?? 'system',
    teamId: null,
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `${plural(num(e['revoked']), 'connection')} removed, ${num(e['providerRevoked'])} forgotten by the service, ${num(e['moved'])} moved to another owner`,
  }),
  'notifications.digest.sent': (e) => ({
    action: 'digest.sent',
    who: 'system',
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: `${plural(num(e['shownCount']), 'item')} listed of ${num(e['itemCount'])} unread, in ${plural(num(e['channelCount']), 'conversation')}`,
  }),
  'notifications.digest.unsubscribed': (e) => ({
    action: 'digest.unsubscribed',
    who: person(e['personId']) ?? 'system',
    target: of('person', uuid(e['personId']), null, 'person'),
    reason: e['via'] === 'link' ? 'With the link at the foot of the mail' : 'In the account settings',
  }),
  'retention.sweep.completed': (e) => ({
    action: 'retention.sweep_completed',
    who: 'system',
    target: of('retention', uuid(e['sweepId'])),
    reason: e['dryRun'] === true ? 'Preview only, nothing deleted' : 'Old logs deleted',
  }),
  'maintenance.run.completed': (e) => {
    const tasks = Array.isArray(e['tasks']) ? (e['tasks'] as Fields[]) : [];
    const total = tasks.filter((t) => t['id'] !== 'statistics').reduce((sum, t) => sum + num(t['count']), 0);
    return {
      action: 'maintenance.run_completed',
      who: 'system',
      target: of('maintenance', uuid(e['runId'])),
      reason: e['dryRun'] === true ? `Preview only, nothing removed (${plural(total, 'row')} would go)` : `${plural(total, 'old bookkeeping row')} removed`,
    };
  },
  'backups.run.finished': (e) => {
    const where = e['destination'] === 's3' ? 'to S3-compatible storage' : e['destination'] === 'pvc' ? 'to the cluster volume' : '';
    const set = typeof e['setName'] === 'string' ? ` ${e['setName']}` : '';
    const reason = e['result'] === 'ok' ? `Backup${set} written ${where}`.trim() : `Backup${set} failed ${where}`.trim();
    return { action: 'backups.run_finished', who: 'system', target: of('backups', uuid(e['runId'])), reason };
  },
  'agent_updates.run.finished': (e) => {
    const name = (v: unknown): string => (v === 'claude' ? 'Claude Code' : v === 'codex' ? 'Codex' : v === 'hermes' ? 'Hermes' : 'An agent program');
    const version = (v: unknown): string => (typeof v === 'string' ? v : 'unknown');
    const result = e['result'];
    const what =
      result === 'updated'
        ? `${name(e['agent'])} updated from ${version(e['fromVersion'])} to ${version(e['toVersion'])}`
        : result === 'current'
          ? `${name(e['agent'])} is already the newest (${version(e['fromVersion'])})`
          : result === 'held'
            ? `${name(e['agent'])} update held back for now`
            : `${name(e['agent'])} update failed; ${version(e['fromVersion'])} stays`;
    return { action: 'agent_updates.run_finished', who: 'system', target: of('agent_updates', uuid(e['runId'])), reason: e['checkOnly'] === true ? `Check only: ${what}` : what };
  },
  'audit.export.created': (e) => ({
    action: 'audit.exported',
    who: actor(e['exportedBy']),
    target: of('audit_export', code(e['keyId'])),
    reason: `${plural(num(e['rowCount']), 'row')}${e['truncated'] === true ? ', cut short at the row limit' : ''}`,
  }),
};

/** Every event type the console shows. */
export const AUDITED_EVENT_TYPES: readonly string[] = Object.keys(MAPPERS);

/** A memory retain-log reason is a fixed code (`private_source`, `run_open`); anything else becomes a generic phrase. */
export function memoryReason(reasonCode: unknown): string {
  const w = words(reasonCode);
  return w ? sentence(w) : 'Not kept';
}

/** The safe form of a memory log's source kind and id for a target. */
export function memoryTarget(sourceKind: unknown, sourceId: unknown): Target {
  const kind = typeof sourceKind === 'string' && /^[a-z_]{1,40}$/.test(sourceKind) ? sourceKind : 'source';
  const id = typeof sourceId === 'string' && sourceId.length > 0 && sourceId.length <= 80 && CODE.test(sourceId) ? sourceId : null;
  return { kind, id, label: null };
}
