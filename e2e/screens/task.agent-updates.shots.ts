import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/** Agent updates on the live site (P44-01/02): opens the page at 1440 and 390 px, makes the updater's key and saves it for the updater, queues checks. Never prints the key. */
const BASE = (process.env['MANYTHREADS_URL'] ?? '').replace(/\/+$/, '');
if (!BASE) throw new Error('set MANYTHREADS_URL');
const OUT = process.env['MANYTHREADS_TASK_SHOTS_DIR'] ?? '/tmp';
const MODE = process.env['AU_MODE'] ?? 'look';
const T = { timeout: 30_000 };

async function signIn(page: Page): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(process.env['OMAR_EMAIL'] ?? '');
  await page.getByLabel('Password', { exact: true }).fill(process.env['OMAR_PASSWORD'] ?? '');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, T);
}
const shoot = async (page: Page, name: string) => {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled', fullPage: true });
};

for (const [label, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`agent updates on the live site: ${label} (${MODE})`, async ({ browser }) => {
    const context = await browser.newContext({ baseURL: BASE, viewport: size, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.setDefaultTimeout(T.timeout);
    await signIn(page);
    await page.goto('/settings/workspace/agent-updates');
    await expect(page.getByRole('heading', { level: 1, name: 'Agent updates' })).toBeVisible();
    await expect(page.getByTestId('agent-update-hermes')).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`[au] ${label}: sideways overflow ${sideways}px`);
    expect(sideways).toBeLessThanOrEqual(0);
    await shoot(page, `au-${label}-1`);
    if (MODE === 'key' && label === 'desktop') {
      await page.getByTestId('agent-updater-key').click();
      const key = (await page.getByTestId('agent-updater-key-shown').locator('code.au-key').textContent()) ?? '';
      expect(key).toMatch(/^mtu_[0-9a-f]{64}$/);
      mkdirSync('/etc/manythreads', { recursive: true });
      writeFileSync('/etc/manythreads/agent-updater.key', `${key}\n`, { mode: 0o600 });
      chmodSync('/etc/manythreads/agent-updater.key', 0o600);
      console.log('[au] key written to /etc/manythreads/agent-updater.key');
      await shoot(page, 'au-desktop-key');
    }
    if (MODE === 'check' && label === 'desktop') {
      for (const a of ['claude', 'codex', 'hermes']) {
        const b = page.getByTestId(`agent-update-${a}-check`);
        if (await b.isEnabled()) await b.click();
      }
      await expect(page.getByTestId('agent-update-run').first()).toBeVisible();
      await shoot(page, 'au-desktop-queued');
    }
    if (MODE === 'result' && label === 'desktop') {
      for (const a of ['claude', 'codex', 'hermes']) console.log(`[au] ${a}: ${(await page.getByTestId(`agent-update-${a}-versions`).textContent()) ?? ''}`);
      for (const row of await page.getByTestId('agent-update-run').all()) console.log(`[au] run: ${((await row.textContent()) ?? '').slice(0, 260)}`);
      await shoot(page, 'au-desktop-result');
    }
    await context.close();
  });
}
