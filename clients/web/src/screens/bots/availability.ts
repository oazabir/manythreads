import type { BotSummary, HermesConnection, TeamBotRunner } from '@manythreads/shared';
import { useQuery } from '../../app/useQuery';
import { fetchConnections } from '../agents/api';
import { fetchTeamRunners } from './api';
import { useBotPerms } from './store';

/*
 * What the roster and the sidebar say about a bot's state. "Active" in the data only means the definition is loaded and switched on; it
 * says nothing about whether anything can run it. A Hermes bot runs on the agent connection its BOT.md names (`placement.gateway.connection`),
 * so the connection's last check is the one honest signal the page has: a bot is "ready" only when that check passed, and the words say
 * "not set up" or "not working" when the agent behind it is missing or failed. Where the page cannot know (a person who may not see the
 * team's connections, a bot that runs on the server itself or on a runner, a connection nobody has checked yet) it says "active" and does
 * not draw a green dot.
 */

export type BotAvailabilityTone = 'ready' | 'unchecked' | 'warn' | 'bad' | 'off';
export type BotAvailability = { tone: BotAvailabilityTone; label: string; hint: string };

const WHEN_UNKNOWN = 'Its definition is loaded and switched on.';

/**
 * What a bot placed on a runner (`runs_on`, or the workspace's default runner when it names none) can do now, in the four words a person needs (P42-06): Ready, Getting ready, Needs an admin (with the
 * reason) and Off. From the runner's own state, which every member of the team may read. Null when the runner list is not known (an older server), so the caller keeps its older words.
 */
export function runnerAvailability(runnerName: string | undefined, runners: ReadonlyArray<TeamBotRunner> | null): BotAvailability | null {
  if (runners === null) return null;
  const runner = runnerName === undefined ? runners.find((r) => r.isDefault) : runners.find((r) => r.name === runnerName);
  if (runner === undefined) {
    return runnerName === undefined
      ? null
      : { tone: 'warn', label: 'needs an admin', hint: `It is placed on a runner called "${runnerName}", which this team does not have. An admin has to place it somewhere else.` };
  }
  const what = runner.label;
  switch (runner.status) {
    case 'ready':
      return { tone: 'ready', label: 'ready', hint: `${what} is ready, so it can answer now.` };
    case 'starting':
    case 'moving':
    case 'waiting_for_node':
      return { tone: 'unchecked', label: 'getting ready', hint: `${what} is ${runner.status === 'moving' ? 'being moved' : runner.status === 'starting' ? 'starting' : 'waiting for its machine'}. A question asked now waits for it.` };
    case 'waiting_for_sign_in':
    case 'needs_sign_in':
      return { tone: 'warn', label: 'needs an admin', hint: `${what} needs a sign-in. An admin has to sign it in before this bot can answer.` };
    case 'not_set_up':
      return { tone: 'warn', label: 'needs an admin', hint: `${what} is not set up yet. An admin has to finish it.` };
    case 'paused':
      return { tone: 'off', label: 'paused', hint: `${what} is paused (a plan limit or an admin).` };
    case 'off':
      return { tone: 'off', label: 'off', hint: `${what} is switched off.` };
  }
}

export function botAvailability(
  bot: Pick<BotSummary, 'status' | 'runtime' | 'placement'>,
  connections: ReadonlyArray<HermesConnection> | null,
  runners: ReadonlyArray<TeamBotRunner> | null = null,
): BotAvailability {
  if (bot.status === 'invalid') return { tone: 'bad', label: 'needs a fix', hint: 'Its BOT.md failed to load. Open the bot to see why.' };
  if (bot.status === 'disabled') return { tone: 'off', label: 'off', hint: 'This bot is switched off.' };
  if (bot.runtime !== 'hermes') return { tone: 'ready', label: 'ready', hint: 'It runs inside the server, with no agent to start.' };
  const name = bot.placement?.gateway?.connection;
  if (name === undefined) {
    // a bot placed on a runner (`runs_on`) or on none (the workspace's default runner): the runner's own state says what it can do now
    const placed = runnerAvailability(bot.placement?.runs_on, runners);
    if (placed !== null) return placed;
    return { tone: 'unchecked', label: 'active', hint: `${WHEN_UNKNOWN} Whether the runner it is placed on is working is not known here.` };
  }
  if (connections === null) return { tone: 'unchecked', label: 'active', hint: `${WHEN_UNKNOWN} Only a team lead or workspace admin can see whether its agent is working.` };
  const c = connections.find((x) => x.name === name);
  if (!c) return { tone: 'warn', label: 'agent not set up', hint: `It is placed on the "${name}" connection, and this team has none by that name, so nothing will answer.` };
  if (c.status === 'ok') return { tone: 'ready', label: 'ready', hint: `Its agent connection "${name}" passed its last check.` };
  if (c.status === 'error') return { tone: 'bad', label: 'agent not working', hint: `Its agent connection "${name}" failed its last check. Open Agents to see why.` };
  return { tone: 'unchecked', label: 'active', hint: `${WHEN_UNKNOWN} Its agent connection "${name}" has not been checked yet.` };
}

/** The team's agent connections for the people who may see them (a lead or admin); null for everyone else, and when the server has no such plugin. */
export function useAgentConnections(): ReadonlyArray<HermesConnection> | null {
  const { slug, canEdit } = useBotPerms();
  const q = useQuery<ReadonlyArray<HermesConnection> | null>(`bot-availability:${slug}:${canEdit}`, () =>
    canEdit ? fetchConnections(slug).then((r) => r.items, () => null) : Promise.resolve(null),
  );
  return q.status === 'ok' ? q.data : null;
}

/** The team's runners, which any member may read (name, state, whether it is the default); null until they are loaded, and when the server has none to give. */
export function useTeamRunners(): ReadonlyArray<TeamBotRunner> | null {
  const { slug } = useBotPerms();
  const q = useQuery<ReadonlyArray<TeamBotRunner> | null>(`bot-runners-state:${slug}`, () => fetchTeamRunners(slug).then((r) => r.items, () => null));
  return q.status === 'ok' ? q.data : null;
}

/** What a picker adds beside a bot that cannot answer right now ("getting ready", "needs an admin", "off"); null for a bot that is ready or whose state is not known (P42-06). */
export function stateNote(a: BotAvailability): string | null {
  return a.label === 'getting ready' || a.label === 'needs an admin' || a.label === 'off' || a.label === 'paused' || a.label === 'needs a fix' ? a.label : null;
}
