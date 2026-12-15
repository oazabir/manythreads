import { fetchRoster, fetchTeamTags, fetchTeams } from '../api/endpoints';
import type { TeamTags } from './roles';

/** Every team with who is on its roster and which tags it defines (two small reads per team). Used by Roles and Members. */
export async function fetchTeamTagData(): Promise<TeamTags[]> {
  const { teams } = await fetchTeams();
  return Promise.all(
    teams.map(async (t) => {
      const [tags, roster] = await Promise.all([fetchTeamTags(t.slug), fetchRoster(t.slug)]);
      return { slug: t.slug, name: t.name, memberIds: roster.members.map((m) => m.personId as string), tags: tags.tags.map((x) => x.name) };
    }),
  );
}
