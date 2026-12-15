import { useParams } from 'react-router';
import { TeamTemplate as TemplateDefinition, type TeamDetail } from '@manythreads/shared';
import { isApiError } from '../../api/client';
import { fetchTeam } from '../../api/endpoints';
import { useQuery } from '../../app/useQuery';

/** The slug in the address and the team behind it, for every team settings page. */
export function useTeamPage() {
  const { slug = '' } = useParams();
  return { slug, q: useQuery(`team:${slug}`, () => fetchTeam(slug)) };
}

/** The stored definition is a TeamTemplate kept as JSON on the team record. */
export function definitionOf(team: TeamDetail): TemplateDefinition | null {
  const parsed = TemplateDefinition.safeParse(team.templateDefinition);
  return parsed.success ? parsed.data : null;
}

export const failure = (e: unknown): string => (isApiError(e) ? e.message : 'Something went wrong. Try again.');
