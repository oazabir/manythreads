import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Bot and people replies on the live site (P40-01): no box round a reply, and the reply text style. Read only: it opens chats and threads that exist and posts nothing.
 * Credentials come from the environment only (OMAR_EMAIL / OMAR_PASSWORD; `source ~/manythreads.passwords.env`).
 * Run: pnpm -C e2e exec playwright test -c screens/task.config.ts task.reply-style.shots.ts --retries=0 --workers=1
 * Output: <MANYTHREADS_TASK_SHOTS_DIR>/rs-*.png. `RS_SCHEME=dark` asks the browser for the dark scheme.
 */
const BASE = (process.env['MANYTHREADS_LIVE_URL'] ?? process.env['MANYTHREADS_URL'] ?? '').replace(/\/+$/, '');
if (!BASE) throw new Error('set MANYTHREADS_URL to the address of the site to check');
const OUT = process.env['MANYTHREADS_TASK_SHOTS_DIR'] ?? join(import.meta.dirname, '..', '..', 'temp', 'screenshots');
const T = { timeout: 20_000 };
test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser, viewport: { width: number; height: number }, mobile: boolean): Promise<Page> {
  const email = process.env['OMAR_EMAIL'] ?? '';
  const password = process.env['OMAR_PASSWORD'] ?? '';
  if (!email || password.length < 8) throw new Error('OMAR_EMAIL / OMAR_PASSWORD are not set (source ~/manythreads.passwords.env)');
  // No trace, no video: the password is typed into the form.
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, viewport, reducedMotion: 'reduce', colorScheme: process.env['RS_SCHEME'] === 'dark' ? 'dark' : 'light', ...(mobile ? { hasTouch: true, isMobile: true } : {}) });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, T);
  return page;
}
async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' });
}

/** Opens chats from the history until one shows a bot's answer; prefers an answer with sources (the one that was drawn in a box). */
async function openAnsweredChat(page: Page): Promise<void> {
  await page.goto('/t/engineering/chat');
  const rows = page.locator('.ch-row-main');
  await expect(rows.first()).toBeVisible(T);
  const n = Math.min(await rows.count(), 12);
  for (let i = 0; i < n; i++) {
    await rows.nth(i).click();
    await page.getByTestId('chat-column').waitFor(T).catch(() => undefined);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    if ((await page.locator('.ch-msg.bot [data-testid="answer"][data-citations]:not([data-citations="0"])').count()) > 0) return;
  }
  await rows.first().click();
  await expect(page.locator('.ch-msg.bot').first()).toBeVisible(T);
}

for (const [name, width, height, mobile] of [['1440', 1440, 900, false], ['390', 390, 844, true]] as const) {
  test(`replies at ${name}`, async ({ browser }) => {
    const page = await signIn(browser, { width, height }, mobile);
    if (!mobile) {
      await openAnsweredChat(page);
      const answer = page.locator('.ch-msg.bot .ch-body').last();
      console.log(`[rs] answers with sources: ${await page.locator('[data-testid="answer"]:not([data-citations="0"])').count()}; url ${new URL(page.url()).search}`);
      const style = await answer.locator('.md').first().evaluate((el) => {
        const s = getComputedStyle(el);
        const box = getComputedStyle(el.closest('.an') ?? el);
        return { size: s.fontSize, line: s.lineHeight, border: box.borderTopWidth, background: box.backgroundColor };
      });
      console.log(`[rs] ${JSON.stringify(style)}`);
      await shoot(page, `rs-chat-${name}`);
      process.env['RS_CHAT'] = new URL(page.url()).pathname + new URL(page.url()).search;
    } else {
      await page.goto(process.env['RS_CHAT'] ?? '/t/engineering/chat');
      await page.waitForLoadState('networkidle').catch(() => undefined);
      await shoot(page, `rs-chat-${name}`);
    }
    await page.goto('/t/engineering/c/dev');
    await expect(page.getByTestId('message').first()).toBeVisible(T);
    await shoot(page, `rs-channel-${name}`);
    const withReplies = page.locator('.msg[data-has-thread]').last();
    if ((await withReplies.count()) > 0) {
      await withReplies.locator('button', { hasText: /repl(y|ies)/ }).first().click();
      await expect(page.getByTestId('thread-view')).toBeVisible(T);
      await shoot(page, `rs-thread-${name}`);
    }
    await page.context().close();
  });
}
