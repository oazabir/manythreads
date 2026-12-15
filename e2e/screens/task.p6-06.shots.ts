import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * P6-06 on the live site: the Engineering bots run on the team's runner (the host's Hermes), and one card went through the whole
 * pipeline — Orchestrator split the goal, a lead handed the card to Coder, Coder wrote the fix and its test, Reviewer reviewed it,
 * Tester ran the suite on that commit and completed the card with the tested sha. Read-only.
 * Output: <MANYTHREADS_TASK_SHOTS_DIR>/p6-06-*.png (default temp/screenshots), plus a rebuilt index.html gallery.
 */
const BASE = (process.env['MANYTHREADS_LIVE_URL'] ?? 'https://manythreads.kahf.to').replace(/\/+$/, '');
const PASSWORD = process.env['MANYTHREADS_LIVE_PASSWORD'] ?? '';
const OUT = process.env['MANYTHREADS_TASK_SHOTS_DIR'] ?? join(import.meta.dirname, '..', '..', 'temp', 'screenshots');
const DESKTOP = { width: 1440, height: 900 };
const THREAD_ROOT = process.env['MANYTHREADS_SHOT_THREAD'] ?? '01a16ec0-e763-7ad3-ba7f-d782f4769e81';
const CARD = process.env['MANYTHREADS_SHOT_CARD'] ?? '01a16ec3-95fe-7bbd-a022-96be1e48938e';

test.beforeAll(() => {
  if (PASSWORD.length < 8) throw new Error('MANYTHREADS_LIVE_PASSWORD is not set (the live screenshot password)');
});
test.describe.configure({ mode: 'serial' });

async function signIn(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, viewport: DESKTOP, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill('omar@kahf.example');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  return page;
}

async function shoot(page: Page, name: string, fullPage = false): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), mask: [page.locator('[data-vt-mask]')], animations: 'disabled', fullPage });
}

test('the bot roster: every Engineering bot is placed on the team runner', async ({ browser }) => {
  const page = await signIn(browser);
  try {
    await page.goto('/t/engineering/bots');
    await expect(page.getByText('Reviewer').first()).toBeVisible();
    await shoot(page, 'p6-06-roster');
  } finally {
    await page.context().close();
  }
});

test('the #dev thread: the goal, the card handed along, and each bot reporting its step', async ({ browser }) => {
  const page = await signIn(browser);
  try {
    await page.goto(`/t/engineering/c/dev?message=${THREAD_ROOT}`);
    // `?message=` scrolls to the root; the thread itself opens from its reply count.
    await page.getByText(/\d+ replies/).last().click();
    await expect(page.getByText(/Tested commit|tested commit|Tested at/i).first()).toBeVisible({ timeout: 15_000 });
    await shoot(page, 'p6-06-thread');
    await shoot(page, 'p6-06-thread-full', true);
  } finally {
    await page.context().close();
  }
});

test('the board card: done, with the tested commit and its history', async ({ browser }) => {
  const page = await signIn(browser);
  try {
    await page.goto(`/t/engineering/boards?card=${CARD}`);
    await expect(page.getByTestId('card-panel')).toBeVisible({ timeout: 15_000 });
    await shoot(page, 'p6-06-card');
  } finally {
    await page.context().close();
  }
});
test.afterAll(() => {
  mkdirSync(OUT, { recursive: true });
  const shots: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.toLowerCase().endsWith('.png')) shots.push(relative(OUT, full).split(sep).join('/'));
    }
  };
  walk(OUT);
  shots.sort();
  const figures = shots
    .map((s) => `<figure><a href="${s}"><img src="${s}" alt="${s}" loading="lazy"></a><figcaption>${s}</figcaption></figure>`)
    .join('');
  writeFileSync(
    join(OUT, 'index.html'),
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>manythreads feature screenshots</title><style>
body { font-family: system-ui, sans-serif; margin: 24px; background: rgb(245, 245, 244); color: rgb(28, 28, 30); }
h1 { font-size: 18px; } p { font-size: 13px; color: rgb(90, 90, 92); }
figure { display: inline-block; vertical-align: top; margin: 8px; background: rgb(255, 255, 255); padding: 8px; border: 1px solid rgb(222, 222, 218); border-radius: 6px; }
img { max-width: 640px; display: block; }
figcaption { font-size: 12px; color: rgb(90, 90, 92); margin-top: 6px; }
</style></head><body><h1>manythreads feature screenshots</h1><p>${shots.length} screenshots under temp/screenshots.</p>${figures}</body></html>`,
  );
});
