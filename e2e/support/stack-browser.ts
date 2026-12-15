import { expect, type APIRequestContext, type Browser, type BrowserContext, type Locator, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import type { Stack } from '../fixtures/stack.ts';
import { personaEmail, type PersonaKey } from './env.ts';
import { openManage } from '../pages/runner-manage.ts';

/*
 * Helpers of the specs that start a stack of their own (fixtures/stack.ts): a persona's API calls and browser context against that
 * stack's origin. Sign-in is the test-only session route (docs/testing.md), the same cookies a password sign-in leaves.
 */

export interface StackApi {
  ctx: APIRequestContext;
  headers(): Promise<Record<string, string>>;
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, data?: unknown): Promise<T>;
  /** The status of a request, for refusals. */
  status(method: 'GET' | 'POST', path: string, data?: unknown): Promise<number>;
}

export async function apiOn(playwright: PlaywrightWorkerArgs['playwright'], stack: Stack, who: PersonaKey | string): Promise<StackApi> {
  const email = who.includes('@') ? who : personaEmail(who as PersonaKey);
  const ctx = await playwright.request.newContext({ baseURL: stack.origin });
  const signIn = await ctx.post('/api/test/session', { data: { email }, headers: { 'x-test-auth': stack.testAuthToken } });
  expect(signIn.status(), `test sign-in as ${email}`).toBe(200);
  const headers = async (): Promise<Record<string, string>> => {
    const cookie = (await ctx.storageState()).cookies.find((c) => c.name === 'manythreads_csrf' || c.name === '__Host-manythreads_csrf');
    return cookie ? { 'x-csrf-token': cookie.value } : {};
  };
  return {
    ctx,
    headers,
    async get<T>(path: string) {
      const res = await ctx.get(path);
      expect(res.status(), `GET ${path}: ${await res.text()}`).toBe(200);
      return (await res.json()) as T;
    },
    async post<T>(path: string, data?: unknown) {
      const res = await ctx.post(path, { data, headers: await headers() });
      expect(res.status(), `POST ${path}: ${await res.text()}`).toBeLessThan(300);
      const text = await res.text();
      return (text ? JSON.parse(text) : undefined) as T;
    },
    async status(method, path, data) {
      const res = method === 'GET' ? await ctx.get(path) : await ctx.post(path, { data, headers: await headers() });
      return res.status();
    },
  };
}

export const DESKTOP = { width: 1440, height: 900 } as const;
export const PHONE = { width: 390, height: 844 } as const;

/** A browser context of the persona on the stack, with a page open at `path`. */
export async function openOn(
  browser: Browser,
  playwright: PlaywrightWorkerArgs['playwright'],
  stack: Stack,
  who: PersonaKey | string,
  path: string,
  opts: { viewport?: { width: number; height: number }; mobile?: boolean; init?: () => void } = {},
): Promise<{ page: Page; context: BrowserContext }> {
  const api = await apiOn(playwright, stack, who);
  const storageState = await api.ctx.storageState();
  await api.ctx.dispose();
  const context = await browser.newContext({
    baseURL: stack.origin,
    viewport: opts.viewport ?? DESKTOP,
    storageState,
    reducedMotion: 'reduce',
    ...(opts.mobile ? { isMobile: true, hasTouch: true } : {}),
  });
  if (opts.init) await context.addInitScript(opts.init);
  const page = await context.newPage();
  await page.goto(path);
  return { page, context };
}

/** Channels of a team as the person's sidebar directory lists them, by name. */
export async function channelsOf(api: StackApi, team = 'engineering'): Promise<Record<string, string>> {
  const dir = await api.get<{ groups: Array<{ channels: Array<{ id: string; name: string }> }> }>(`/api/teams/${team}/channels`);
  return Object.fromEntries(dir.groups.flatMap((g) => g.channels).map((c) => [c.name.replace(/^#/, ''), c.id]));
}

export const messagesIn = (page: Page) => page.locator('[data-testid="message"]');

export async function postAs(api: StackApi, channelId: string, body: string, threadRootId: string | null = null): Promise<{ id: string }> {
  return api.post<{ id: string }>(`/api/channels/${channelId}/messages`, { channelId, body, threadRootId });
}

export async function noSidewaysScroll(page: Page): Promise<boolean> {
  return page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth && document.body.scrollWidth <= window.innerWidth);
}

/**
 * A change to bots/, TEAM.md, skills/ or routines/ as the caller (PLAN P7-01): these places take no direct commit, so the change goes in as a proposal
 * applied in the same step, which is what a lead or admin's "Propose and apply" does. Answers the response so a spec can assert a refusal; `content: null`
 * removes the file.
 */
export async function applyGuarded(
  api: StackApi,
  path: string,
  content: string | null,
  title: string,
  options: { team?: string; baseBlobSha?: string | null } = {},
): Promise<{ status: number; text: string; sha: string | null }> {
  const res = await api.ctx.post(`/api/teams/${options.team ?? 'engineering'}/proposals`, {
    data: {
      path,
      op: content === null ? 'delete' : 'put',
      ...(content === null ? {} : { content }),
      ...(options.baseBlobSha !== undefined ? { baseBlobSha: options.baseBlobSha } : {}),
      title,
      applyNow: true,
    },
    headers: await api.headers(),
  });
  const text = await res.text();
  let sha: string | null = null;
  try {
    sha = (JSON.parse(text) as { proposal?: { proposal?: { appliedCommitSha?: string | null } } }).proposal?.proposal?.appliedCommitSha ?? null;
  } catch {
    sha = null;
  }
  return { status: res.status(), text, sha };
}

/**
 * Opens the sign-in FILE dialog of a pod runner's row. A pod runner that has no uploaded file signs in from the page (the agent dialog); the older way, a file, is one button inside it.
 * A runner that already has a file opens the file dialog directly.
 */
export async function openFileSignin(row: Locator): Promise<void> {
  // the row is a summary; its Sign-in button is in the panel the Manage button opens (P56-01)
  await openManage(row);
  const direct = row.getByTestId('runner-signin-open');
  if ((await direct.count()) > 0) {
    await direct.click();
    return;
  }
  await row.getByTestId('runner-agent-signin-open').click();
  await row.page().getByTestId('agent-auth-use-file').click();
}
