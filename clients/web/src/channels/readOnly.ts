import type { GetChannelResponse } from '@manythreads/shared';

/**
 * Why a person who can read a thread cannot reply (P42-09), in plain words, and whether joining the channel is the way in. The answer comes from the channel's own
 * view: an archived channel is closed to everyone; a person who is not in the channel (an admin reading a team they are not on, or someone looking at a thread from a
 * link) can join it when it is open; the rest have a read-only grant.
 */
export type ReadOnlyReason = { text: string; canJoin: boolean };

export function readOnlyReason(info: Pick<GetChannelResponse, 'channel' | 'isMember' | 'canPost'>): ReadOnlyReason {
  const name = info.channel.name.replace(/^#/, '');
  if (info.channel.archivedAt !== null) return { text: `#${name} is archived, so this thread is closed. Nobody can reply.`, canJoin: false };
  if (!info.isMember) {
    return info.channel.private
      ? { text: `You can read this thread, but #${name} is a private channel you are not in. Ask someone in it to add you.`, canJoin: false }
      : { text: `You can read this thread, but you are not in #${name}. Join the channel to reply.`, canJoin: true };
  }
  return { text: `You can read #${name}, but you have no permission to post in it. Ask a channel manager.`, canJoin: false };
}
