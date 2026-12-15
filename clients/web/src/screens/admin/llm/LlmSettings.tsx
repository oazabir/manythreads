import { fetchLlmAliases, fetchLlmLimits, fetchLlmProviders, fetchLlmSettings, fetchTeams } from '../../../api/endpoints';
import { useQuery } from '../../../app/useQuery';
import { QueryView } from '../../../components/states';
import { AliasesSection } from './Aliases';
import { GuardSection } from './Guard';
import { LimitsSection } from './Limits';
import { ProvidersSection } from './Providers';
import { SpendSection } from './Spend';
import { PageHeader } from '../../../components/PageHeader';

/*
 * Workspace → LLM (SPEC §10.1, PLAN P5-08 — `[proto §01 plate 7 · After onboarding · Workspace → LLM]`). The page an
 * owner or admin opens to point the workspace at models and to put a ceiling on what those models may cost.
 *
 * Four of the five sections are the gateway's own vocabulary, read from `@manythreads/shared` rather than re-listed here:
 * the eight aliases a BOT.md speaks (`LLM_ALIASES`), the four guard presets (`LLM_GUARD_PRESETS`), the four budget scopes
 * and the spend rollup. So this page and the plugin that enforces them cannot drift apart on what `smart` is called or
 * what `air-gapped` does.
 *
 * Everything on it is admin-only, at the route (`AdminOnly`), in the settings nav (an admin's group only) and on the
 * server (every route answers 404 to anyone else). The page loads its five reads together so the sections agree on one
 * picture, and a write in any section reloads the whole page: a new provider changes the alias dropdowns, an alias
 * change changes the fallback chains, and a limit changes what the other rows mean.
 */

/** The five parts of the page, in order; the strip under the intro jumps to each, so a person who came to check spend does not scroll past three forms. */
const PARTS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'llm-providers', label: 'Providers' },
  { id: 'llm-aliases', label: 'Aliases' },
  { id: 'llm-limits', label: 'Limits' },
  { id: 'llm-guard', label: 'Guard' },
  { id: 'llm-spend', label: 'Spend' },
];

function jump(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // the heading is not a tab stop; put keyboard focus there so the next Tab continues from the part that was chosen
  el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: true });
}

export function LlmSettings() {
  const q = useQuery('llm-settings-page', async () => {
    const [providers, aliases, limits, settings, teams] = await Promise.all([
      fetchLlmProviders(),
      fetchLlmAliases(),
      fetchLlmLimits(),
      fetchLlmSettings(),
      fetchTeams(),
    ]);
    return {
      providers: providers.providers,
      aliases: aliases.aliases,
      limits: limits.limits,
      settings: settings.settings,
      teams: teams.teams,
    };
  });

  return (
    <>
      <PageHeader
        title="LLM"
        description="Which models this workspace may call, what a bot asks for by name, and the limits the gateway enforces before a call leaves it. A change here reaches the gateway for this workspace only."
      />
      <nav className="llm-jump" aria-label="Parts of this page" data-testid="llm-jump">
        {PARTS.map((part) => (
          <button key={part.id} type="button" className="btn sm" onClick={() => jump(part.id)}>{part.label}</button>
        ))}
      </nav>
      <QueryView q={q}>
        {(data) => (
          <>
            <ProvidersSection providers={data.providers} aliases={data.aliases} reload={q.reload} />
            <AliasesSection providers={data.providers} aliases={data.aliases} reload={q.reload} />
            <LimitsSection limits={data.limits} teams={data.teams} reload={q.reload} />
            <GuardSection settings={data.settings} reload={q.reload} />
            <SpendSection teams={data.teams} />
          </>
        )}
      </QueryView>
    </>
  );
}
