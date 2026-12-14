import { z } from 'zod';

/*
 * Views (P51): one request that brings back several reads a screen needs. The server runs each read through its own route, as the signed-in person, so
 * a view can show nothing the single reads would not. The single routes stay.
 */

/** `/api/views/channel/:channelId`: what an open channel shows around its messages, one line of JSON per read, each sent as soon as it is answered. */
export const channelViewRoute = { method: 'GET', path: '/api/views/channel/:channelId' } as const;

/**
 * The reads of the channel view, as the addresses the web client asks for them one by one (a test holds the two together). The messages are not here:
 * the client asks for them first, on their own.
 */
export function channelViewPaths(channelId: string): string[] {
  const channel = `/api/channels/${encodeURIComponent(channelId)}`;
  return [
    channel,
    `${channel}/members`,
    `${channel}/todos`,
    `${channel}/active-runs`,
    `${channel}/approvals/pending`,
    `${channel}/bookmarks`,
    `${channel}/files?limit=1`,
    `${channel}/boards`,
    `${channel}/scheduled-meetings?upcoming=1&limit=10`,
    `${channel}/scheduled-messages`,
    `${channel}/drafts`,
  ];
}

/** One line of the channel view's answer. `body` is what the read at `path` answers, errors included. */
export const ChannelViewLine = z.object({ path: z.string(), status: z.number().int(), body: z.unknown() });
export type ChannelViewLine = z.infer<typeof ChannelViewLine>;

/** `/api/views/setup`: every fact the setup checklist is drawn from, in one answer. */
export const setupViewRoute = { method: 'GET', path: '/api/views/setup' } as const;

/** `card`: the sidebar card, which needs nothing more once the checklist was put away. `wizard`: the setup page, which always needs everything. */
export const SetupViewQuery = z.object({ mode: z.enum(['card', 'wizard']).default('card') });
export type SetupViewQuery = z.infer<typeof SetupViewQuery>;

export const SetupViewPart = z.object({ key: z.string(), status: z.number().int(), body: z.unknown() });
export type SetupViewPart = z.infer<typeof SetupViewPart>;
export const SetupViewResponse = z.object({ parts: z.array(SetupViewPart) });
export type SetupViewResponse = z.infer<typeof SetupViewResponse>;

/** Facts about teams are read for the first few (by name); a workspace with more teams still gets an honest answer for those. */
export const SETUP_MAX_TEAMS = 8;
