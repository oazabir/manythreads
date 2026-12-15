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

/** Drops the kept count, so the next read runs the checks. */
export function forgetHttpsAttention(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}

/**
 * The checks run live against the site's own address and may take several seconds, and the checklist card is in the sidebar of every page. The count is kept for
 * ten minutes in this tab, so the card and the setup page say the same thing without a new round of checks on every page.
 */
export async function readHttpsAttention(fetchHttps: () => Promise<Pick<GetWorkspaceHttpsResponse, 'checks'>>, now: number = Date.now()): Promise<number | null> {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { at: number; n: number } | null;
    if (kept && now - kept.at < TTL_MS && Number.isInteger(kept.n)) return kept.n;
  } catch {
    /* no kept answer: read it */
  }
  try {
    const n = httpsAttention(await fetchHttps());
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ at: now, n }));
    } catch {
      /* the answer lasts until the next read */
    }
    return n;
  } catch {
    // the checks could not be read (a member's 404, a network error): the step goes by the address alone
    return null;
  }
}
