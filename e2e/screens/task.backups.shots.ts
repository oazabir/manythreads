import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * Backups on the live site (P45): opens the page at 1440 and 390 px, takes a backup now and waits for it, and sets the destination. Never prints a secret.
 * BK_MODE: look | now | s3 (BK_S3_ENDPOINT, BK_S3_BUCKET, BK_S3_PREFIX, BK_S3_ACCESS, BK_S3_SECRET) | pvc
 * Run: pnpm -C e2e exec playwright test -c screens/task.config.ts task.backups.shots.ts --retries=0 --workers=1 -g desktop
 */
const BASE = (process.env['MANYTHREADS_URL'] ?? '').replace(/\/+$/, '');
if (!BASE) throw new Error('set MANYTHREADS_URL');
const OUT = process.env['MANYTHREADS_TASK_SHOTS_DIR'] ?? '/tmp';
const MODE = process.env['BK_MODE'] ?? 'look';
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
  test(`backups on the live site: ${label} (${MODE})`, async ({ browser }) => {
    test.setTimeout(900_000);
    const context = await browser.newContext({ baseURL: BASE, viewport: size, reducedMotion: 'reduce', ignoreHTTPSErrors: true });
    const page = await context.newPage();
    page.setDefaultTimeout(T.timeout);
    await signIn(page);
    await page.goto('/settings/workspace/backups');
    await expect(page.getByRole('heading', { level: 1, name: 'Backups' })).toBeVisible();
    await expect(page.getByTestId('backup-schedule')).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`[bk] ${label}: sideways overflow ${sideways}px`);
    expect(sideways).toBeLessThanOrEqual(0);
    console.log(`[bk] job: ${(await page.getByTestId('backup-job-status').textContent()) ?? ''}`);
    console.log(`[bk] next: ${(await page.getByTestId('backup-next').textContent()) ?? ''}`);
    await shoot(page, `bk-${label}-${MODE}-1`);

    if (MODE === 'now' && label === 'desktop') {
      const before = await page.getByTestId('backup-run').count();
      await page.getByTestId('backup-now').click();
      await expect(page.getByTestId('backup-run').first()).toContainText(/Waiting|Running/);
      const deadline = Date.now() + 600_000;
      let text = '';
      while (Date.now() < deadline) {
        await page.waitForTimeout(8000);
        await page.reload();
        text = ((await page.getByTestId('backup-run').first().textContent()) ?? '').trim();
        if (/Done|Failed/.test(text)) break;
      }
      console.log(`[bk] runs before ${before}; newest run: ${text.slice(0, 330)}`);
      await shoot(page, 'bk-desktop-now-done');
    }

    if (MODE === 's3' && label === 'desktop') {
      const e = process.env;
      await page.getByTestId('backup-destination-s3').check();
      await page.getByTestId('backup-s3-endpoint').fill(e['BK_S3_ENDPOINT'] ?? '');
      await page.getByTestId('backup-s3-bucket').fill(e['BK_S3_BUCKET'] ?? '');
      await page.getByTestId('backup-s3-prefix').fill(e['BK_S3_PREFIX'] ?? 'manythreads-backups/');
      await page.getByTestId('backup-s3-access').fill(e['BK_S3_ACCESS'] ?? '');
      await page.getByTestId('backup-s3-secret').fill(e['BK_S3_SECRET'] ?? '');
      if (e['BK_S3_PATHSTYLE'] !== '0') await page.getByTestId('backup-s3-pathstyle').check();
      if (e['BK_S3_WRONG'] === '1') {
        await page.getByTestId('backup-s3-secret').fill('definitely-the-wrong-secret');
        await page.getByTestId('backup-s3-test').click();
        await expect(page.getByTestId('backup-s3-result')).toBeVisible();
        console.log(`[bk] test with a wrong secret: ${(await page.getByTestId('backup-s3-result').textContent()) ?? ''}`);
        await page.getByTestId('backup-s3-secret').fill(e['BK_S3_SECRET'] ?? '');
      }
      await page.getByTestId('backup-s3-test').click();
      await expect(page.getByTestId('backup-s3-result')).toBeVisible();
      console.log(`[bk] test: ${(await page.getByTestId('backup-s3-result').textContent()) ?? ''}`);
      await shoot(page, 'bk-desktop-s3-tested');
      await page.getByTestId('backup-save').click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
      await shoot(page, 'bk-desktop-s3-saved');
    }

    if (MODE === 'pvc' && label === 'desktop') {
      await page.getByTestId('backup-destination-pvc').check();
      await page.getByTestId('backup-save').click();
      await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
      await shoot(page, 'bk-desktop-pvc-saved');
    }
    await context.close();
  });
}
