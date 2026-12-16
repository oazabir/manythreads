import type { GetWorkspaceHttpsResponse } from '@manythreads/shared';
import { httpsVerdict } from '../https/verdict';

// How the setup page reads the Domain & HTTPS page's checks: the one reading that page itself uses (`httpsVerdict`, screens/https/verdict.ts), over the same
// server answer (`GET /api/workspace/https`). A check that failed or warned needs attention; one that passed or was skipped (it does not apply here) does not.

/** How many of the page's checks need attention: failed or warned. */
export function httpsAttention(res: Pick<GetWorkspaceHttpsResponse, 'checks'>): number {
  return httpsVerdict(res.checks).ids.length;
}

const TTL_MS = 10 * 60_000;
const KEY = 'mt.setup.https';

/** What the Setup step shows: how many checks need attention and their plain titles ("Visitor address is read correctly"). */
export type HttpsProblems = { n: number; titles: string[] };

/** Drops the kept count, so the next read runs the checks. */
export function forgetHttpsAttention(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}

/**
 * The checks run live against the site's own address and may take several seconds, and the checklist card is in the sidebar of every page. The answer is kept for
 * ten minutes in this tab, so the card and the setup page say the same thing without a new round of checks on every page.
 */
export async function readHttpsProblems(fetchHttps: () => Promise<Pick<GetWorkspaceHttpsResponse, 'checks'>>, now: number = Date.now()): Promise<HttpsProblems | null> {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: number; n: number; titles?: string[] } | null;
    if (kept && now - kept.at < TTL_MS && Number.isInteger(kept.n) && Array.isArray(kept.titles)) return { n: kept.n, titles: kept.titles };
  } catch {
    /* no kept answer: read it */
  }
  try {
    const verdict = httpsVerdict((await fetchHttps()).checks);
    const answer: HttpsProblems = { n: verdict.ids.length, titles: verdict.failing };
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ at: now, ...answer }));
    } catch {
      /* the answer lasts until the next read */
    }
    return answer;
  } catch {
    // the checks could not be read (a member's 404, a network error): the step goes by the address alone
    return null;
  }
}

/** The count alone. */
export async function readHttpsAttention(fetchHttps: () => Promise<Pick<GetWorkspaceHttpsResponse, 'checks'>>, now: number = Date.now()): Promise<number | null> {
  return (await readHttpsProblems(fetchHttps, now))?.n ?? null;
}
