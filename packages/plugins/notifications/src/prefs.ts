import { DEFAULT_NOTIFICATION_PREFS, NotificationPrefs, type NotificationKind } from '@manythreads/shared';

/**
 * Settings as stored, made whole: a document written by an older or newer version (a missing kind, an extra key, a wrong type)
 * falls back to the defaults for what it does not say properly, never to an error.
 */
export function normalizePrefs(raw: unknown): NotificationPrefs {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return DEFAULT_NOTIFICATION_PREFS;
  const stored = raw as Record<string, unknown>;
  const merged = { ...DEFAULT_NOTIFICATION_PREFS };
  for (const kind of ['mention', 'reply', 'dm'] as const) {
    const one = NotificationPrefs.shape[kind].safeParse(stored[kind]);
    if (one.success) merged[kind] = one.data;
  }
  // a document saved before approvals told anyone: they come in the app as the default says, and outside it only for someone who already allowed alerts for something else
  const approval = NotificationPrefs.shape.approval.safeParse(stored['approval']);
  if (stored['approval'] === undefined) merged.approval = { inApp: true, browser: merged.mention.browser || merged.reply.browser || merged.dm.browser };
  else if (approval.success) merged.approval = approval.data;
  const muted = NotificationPrefs.shape.mutedChannels.safeParse(stored['mutedChannels']);
  if (muted.success) merged.mutedChannels = muted.data;
  return merged;
}

/**
 * Which of the three settings rows governs a kind: a message from a channel set to "all messages" is treated like a direct message, and a reminder
 * uses the mentions row for its browser alert (its in-app switch is never read: the person asked for the reminder); action items from a meeting, a planned room about to
 * start and an invitation to a call use it the same way. A waiting approval has a row of its own.
 */
export function prefKey(kind: NotificationKind): 'mention' | 'reply' | 'dm' | 'approval' {
  if (kind === 'message') return 'dm';
  if (kind === 'approval') return 'approval';
  return kind === 'reminder' || kind === 'meeting_actions' || kind === 'meeting_soon' || kind === 'meeting_invite' || kind === 'appointment_invite' || kind === 'appointment_soon' ? 'mention' : kind;
}

/** Does a person with these settings want `kind` for a message in `channelId`, in the app? */
export function wantsInApp(prefs: NotificationPrefs, kind: NotificationKind, channelId: string): boolean {
  // a muted channel does not silence a question that blocks a bot's work
  if (kind === 'approval') return prefs.approval.inApp;
  return prefs[prefKey(kind)].inApp && !prefs.mutedChannels.some((id) => id === channelId);
}
