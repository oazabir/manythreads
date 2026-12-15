import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * System health and Usage (PLAN P21-19, POLISH 6.4): health lists problems first with a dot and a word per check under a one-line verdict; the usage
 * day chart always draws the whole range, every bar can be focused (one bar in the Tab order, the arrow keys move between bars) and the chart says
 * "No data yet" when nothing happened. Read-only, so it runs on the shared server; the usage answer is rewritten in the browser (the real call is
 * made, then its `daily` list is replaced) because the shared server's runs depend on which specs ran before. Runs on desktop and at 390 px.
 */
test.use({ storageState: authState('omar') });

const RANK: Record<string, number> = { down: 0, warn: 1, note: 2, ok: 3, off: 4 };
// a check over its limit says "Over limit"; the page's own warning about jobs given up on says "Needs a look"; a recent restart is a note
const WORDS: Record<string, string[]> = { down: ['Down'], warn: ['Over limit', 'Needs a look'], note: ['Restarted'], ok: ['Fine'], off: ['Off'] };

test('System health: a verdict line, problems first, an icon and a word on every check', async ({ page }) => {
  await page.goto('/settings/workspace/health');
  await expect(page.getByRole('heading', { level: 1, name: 'System health' })).toBeVisible();
  const rows = page.locator('[data-check]');
  await expect(rows.first()).toBeVisible();
  const statuses = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-status') ?? ''));
  expect(statuses.length).toBeGreaterThan(0);
  const ranks = statuses.map((s) => RANK[s]);
  expect(ranks.every((r) => r !== undefined)).toBe(true);
  expect(ranks, 'worst first, switched-off last').toEqual([...ranks].sort((a, b) => (a ?? 0) - (b ?? 0)));
  // each row says its status in a word, not only in a colour (rows of checks that are fine sit in a folded list: their text is still there)
  for (let i = 0; i < statuses.length; i += 1) {
    const word = ((await rows.nth(i).locator('.health-st').textContent()) ?? '').trim();
    expect(WORDS[statuses[i]!], `row ${i} says "${word}"`).toContain(word);
  }
  // a disk that two folders share is one row, and the page says when it was read
  await expect(page.locator('[data-check*="volume_"]')).not.toHaveCount(3);
  await expect(page.getByTestId('health-updated')).toHaveText(/^Updated \d{2}:\d{2} UTC$/);
  // the verdict counts exactly the rows that are Down or Over limit
  const problems = statuses.filter((s) => s === 'down' || s === 'warn').length;
  await expect(page.getByTestId('health-summary')).toHaveText(problems === 0 ? 'All fine' : problems === 1 ? '1 problem' : `${problems} problems`);
  expect(await noSidewaysScroll(page)).toBe(true);
});

/** The server's answer with `daily` replaced by `days` days ending today (UTC), a few of them with failed runs (or by none at all). */
async function withDays(page: Page, spend: boolean, empty = false): Promise<void> {
  await page.route(/\/api\/workspace\/usage\?/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { range: { days: number; since: string; until: string }; daily: unknown[] };
    const days = Number(new URL(route.request().url()).searchParams.get('days'));
    const end = Date.parse(`${body.range.until}T00:00:00.000Z`);
    body.range.days = days;
    body.daily = empty ? [] : Array.from({ length: days }, (_, i) => ({
      day: new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
      runs: (i % 5) + 1,
      failedRuns: i % 7 === 0 ? 1 : 0,
      toolCalls: i,
      answers: i % 3,
      spendUsd: spend ? (i % 4) / 2 : null,
    }));
    await route.fulfill({ response: res, json: body });
  });
}

test('Usage: the chart draws every day of the range, one bar is in the Tab order and the arrow keys move between bars', async ({ page }) => {
  await withDays(page, true);
  await page.goto('/settings/workspace/usage');
  const chart = page.getByTestId('usage-chart-usage-runs-chart');
  await expect(chart).toBeVisible();
  const bars = chart.locator('.usage-col');
  await expect(bars).toHaveCount(30);
  const tabbable = chart.locator('.usage-col[tabindex="0"]');
  await expect(tabbable).toHaveCount(1);
  // every bar reads as "3 Nov: 4 runs" (and says how many failed) for a screen reader and for the tooltip
  await expect(bars.last()).toHaveAttribute('aria-label', /^\d{1,2} [A-Z][a-z]{2}: \d+ runs( \(\d+ failed\))?$/);
  await expect(chart.locator('.usage-tip').last()).toHaveText((await bars.last().getAttribute('aria-label'))!);

  await bars.last().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(bars.nth(28)).toBeFocused();
  await expect(bars.nth(28)).toHaveAttribute('tabindex', '0');
  await expect(bars.last()).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('Home');
  await expect(bars.first()).toBeFocused();
  await page.keyboard.press('End');
  await expect(bars.last()).toBeFocused();
  await page.keyboard.press('ArrowRight'); // past the end: stays
  await expect(bars.last()).toBeFocused();

  // the tooltip shows on focus, sits below the chart title (never over it), and Esc puts it away until another bar is focused
  const tip = chart.locator('.usage-tip').last();
  await expect(tip).toBeVisible();
  const title = await chart.locator('.box-h').boundingBox();
  const tipBox = await tip.boundingBox();
  expect(tipBox!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await page.keyboard.press('ArrowLeft');
  await expect(chart.locator('.usage-tip').nth(28)).toBeVisible();

  // a shorter range while the chart stays on screen: still 1 bar in the Tab order (the last bar was the active one)
  await page.getByTestId('usage-range').getByRole('button', { name: '7 days' }).click();
  await expect(page.getByTestId('usage-range').getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
  await expect(chart.locator('.usage-col')).toHaveCount(7);
  await expect(chart.locator('.usage-col[tabindex="0"]')).toHaveCount(1);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Usage: a range with nothing in it says "No data yet" instead of drawing bars', async ({ page }) => {
  await withDays(page, true, true);
  await page.goto('/settings/workspace/usage');
  const chart = page.getByTestId('usage-chart-usage-runs-chart');
  await expect(chart).toBeVisible();
  await expect(chart.getByText('No data yet')).toBeVisible();
  await expect(chart.locator('.usage-col')).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Usage: the period is said in words, the legend names the colours and the as-of line sits at the top', async ({ page }) => {
  await withDays(page, true);
  await page.goto('/settings/workspace/usage');
  const period = page.getByTestId('usage-period');
  await expect(period).toContainText('the last 30 days');
  await expect(period).toContainText('Every number below covers this period');
  const chart = page.getByTestId('usage-chart-usage-runs-chart');
  await expect(chart.getByRole('list', { name: 'What the colours mean' })).toContainText('Failed runs');
  // the as-of line and Refresh are above the first card, with the range chips
  const updated = page.getByTestId('usage-updated');
  await expect(updated).toContainText(/As of \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC/);
  await expect(updated.getByRole('button', { name: 'Refresh' })).toBeVisible();
  const head = await page.getByTestId('usage-headline').boundingBox();
  const upd = await updated.boundingBox();
  expect(upd!.y).toBeLessThan(head!.y);
  // the line under the plot follows the focused bar, and the definitions are one click away
  await chart.locator('.usage-col').last().focus();
  await expect(page.getByTestId('usage-read-usage-runs-chart')).toContainText(/^\d{1,2} [A-Z][a-z]{2}: \d+ runs/);
  await page.getByTestId('usage-help').locator('summary').click();
  await expect(page.getByTestId('usage-help')).toContainText('Model calls');
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Usage: one huge day is cut off so the other days stay readable, and "Show full scale" undoes it', async ({ page }) => {
  await page.route(/\/api\/workspace\/usage\?/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { range: { days: number; until: string }; daily: Array<Record<string, unknown>> };
    const end = Date.parse(`${body.range.until}T00:00:00.000Z`);
    body.daily = Array.from({ length: body.range.days }, (_, i) => ({
      day: new Date(end - (body.range.days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
      runs: 1, failedRuns: 0, toolCalls: 1, answers: 0, spendUsd: i === 3 ? 40 : 0.5,
    }));
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/settings/workspace/usage');
  const chart = page.getByTestId('usage-chart-usage-spend-chart');
  await expect(chart.locator('.usage-bar[data-cut="true"]')).toHaveCount(1);
  await expect(page.getByTestId('usage-cut-usage-spend-chart')).toContainText('cut off');
  await chart.getByRole('button', { name: 'Show full scale' }).click();
  await expect(chart.locator('.usage-bar[data-cut="true"]')).toHaveCount(0);
  await expect(page.getByTestId('usage-cut-usage-spend-chart')).toContainText('full scale');
});

test('Usage: the Bots table sorts by a column header and exports a CSV', async ({ page }) => {
  // the shared server may have had no bot run yet: the answer gets three bots (the page reads them; nothing is written)
  await page.route(/\/api\/workspace\/usage\?/, async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { bots: unknown[] };
    const bot = (n: number, runs: number) => ({
      botId: `00000000-0000-4000-8000-00000000000${n}`, slug: `bot-${n}`, name: `Bot ${n}`, teamId: null, teamSlug: 'engineering', teamName: 'Engineering',
      runs, failedRuns: n === 2 ? 1 : 0, toolCalls: runs * 2, answers: runs, spendUsd: runs / 10, errorRate: n === 2 ? 1 / runs : 0,
    });
    body.bots = [bot(1, 9), bot(2, 4), bot(3, 7)];
    await route.fulfill({ response: res, json: body });
  });
  await page.goto('/settings/workspace/usage');
  const rows = page.getByTestId('usage-bot-row');
  await expect(rows.first()).toBeVisible();
  const header = page.getByTestId('usage-bots').getByRole('columnheader', { name: 'Runs' });
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'descending');
  await header.getByRole('button').click();
  await expect(header).toHaveAttribute('aria-sort', 'ascending');
  const runs = await rows.locator('td.num').evaluateAll((tds) => tds.filter((_, i) => i % 5 === 0).map((td) => Number((td.textContent ?? '').replace(/,/g, ''))));
  expect(runs, 'smallest first').toEqual([...runs].sort((a, b) => a - b));
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('usage-bots').getByRole('button', { name: 'Download CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^manythreads-usage-bots-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('Usage: the team page is titled like the other team pages, and says which bots had no runs', async ({ page }) => {
  await page.goto('/settings/team/engineering/usage');
  const h1 = page.getByRole('heading', { level: 1 });
  await expect(h1).toContainText('Team settings');
  await expect(h1).toContainText('Usage');
  await expect(page.getByTestId('usage-bots')).toBeVisible();
  const caption = page.getByTestId('usage-read-usage-runs-chart');
  const axis = page.getByTestId('usage-chart-usage-runs-chart').locator('.usage-axis');
  if (await caption.count()) expect((await caption.boundingBox())!.y, 'the caption sits under the date axis').toBeGreaterThan((await axis.boundingBox())!.y);
  expect(await noSidewaysScroll(page)).toBe(true);
});
