import {
  ArchiveChannelResponse,
  ListConnectionUseResponse,
  ListTemplatesResponse,
  TeamChannelOverview,
  UpdateChannelRequest,
  UpdateChannelResponse,
  archiveChannelRoute,
  listConnectionUseRoute,
  listTemplatesRoute,
  teamChannelOverviewRoute,
  unarchiveChannelRoute,
  updateChannelRoute,
} from '@manythreads/shared';
import { call } from '../../api/client';

/* What the team settings pages ask of the server beyond the roster and the team itself (P56-01). */

/** The team's real channels with their member counts. */
export const fetchChannelOverview = (slug: string) => call(teamChannelOverviewRoute, { response: TeamChannelOverview }, undefined, { slug });

export const renameChannel = (channelId: string, name: string) =>
  call(updateChannelRoute, { request: UpdateChannelRequest, response: UpdateChannelResponse }, { name }, { channelId });

export const archiveChannel = (channelId: string) => call(archiveChannelRoute, { response: ArchiveChannelResponse }, undefined, { channelId });
export const unarchiveChannel = (channelId: string) => call(unarchiveChannelRoute, { response: ArchiveChannelResponse }, undefined, { channelId });

/** Which bots use each connection of the team, who stored its credential and when it was last used. */
export const fetchConnectionUse = (slug: string) => call(listConnectionUseRoute, { response: ListConnectionUseResponse }, undefined, { slug });

/** The templates the server ships now (the newest version of each), to compare with the copy a team holds. */
export const fetchShippedTemplates = () => call(listTemplatesRoute, { response: ListTemplatesResponse });
