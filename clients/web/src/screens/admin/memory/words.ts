import type { ShareIncoming, ShareLinkState } from '@manythreads/shared';

/** The words of the Workspace → Memory sharing switch, apart from the component so a test can read them. */
export function switchWords(enabled: boolean): { state: string; help: string; done: string } {
  return enabled
    ? {
        state: 'on',
        help: 'Teams can offer part of their memory to other teams. A digest is only sent to a team that accepted it, and only after a lead approves it.',
        done: 'Memory sharing is on. Teams can send and receive digests again.',
      }
    : {
        state: 'off',
        help: 'No team builds, sends or receives a digest. A digest that is already approved waits, and what was received before stays in each team’s memory.',
        done: 'Memory sharing is off. Nothing will be sent or received until it is switched on.',
      };
}

/** One team's side of a share, as the workspace list draws it. */
export type ShareRow = {
  id: string;
  from: string;
  to: string;
  toSlug: string;
  share: string;
  state: ShareLinkState;
  /** When it was accepted (a current share) or asked for (a pending one). */
  since: string;
};

/** What the page lists: the shares that are open now, and the requests that wait for a team's lead. An ended share is history and is left out. */
export type ShareOverview = { current: ShareRow[]; pending: ShareRow[] };

/** Every team's incoming shares, merged into one list for the workspace (the receiving team is where each is decided). Oldest first within each group. */
export function shareOverview(perTeam: ReadonlyArray<{ team: { slug: string; name: string }; incoming: readonly ShareIncoming[] }>): ShareOverview {
  const current: ShareRow[] = [];
  const pending: ShareRow[] = [];
  for (const { team, incoming } of perTeam) {
    for (const l of incoming) {
      if (l.state === 'revoked') continue;
      const row: ShareRow = {
        id: l.id,
        from: l.fromName,
        to: team.name,
        toSlug: team.slug,
        share: l.shareName,
        state: l.state,
        since: l.state === 'requested' ? l.requestedAt : (l.acceptedAt ?? l.requestedAt),
      };
      (l.state === 'requested' ? pending : current).push(row);
    }
  }
  const byTime = (a: ShareRow, b: ShareRow): number => a.since.localeCompare(b.since);
  return { current: current.sort(byTime), pending: pending.sort(byTime) };
}

/** The sentence of the confirmation before sharing is switched off: what stops, what stays, and how many shares it touches. */
export function turnOffWords(open: number, pending: number): string {
  const reach =
    open === 0 && pending === 0
      ? 'No team shares with another team right now.'
      : `${open} ${open === 1 ? 'share is' : 'shares are'} open and ${pending} ${pending === 1 ? 'request waits' : 'requests wait'} for a team lead. They stay as they are, but nothing moves while sharing is off.`;
  return `No team will build, send or receive a digest. A digest that is already approved waits. What teams received before stays in each team’s memory; nothing is deleted. ${reach}`;
}
