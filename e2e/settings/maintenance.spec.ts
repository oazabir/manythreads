import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Maintenance (PLAN P43-01): an admin moves the weekly run, switches a task off, changes the days two tasks keep, sees a number outside the
 * bounds refused before it is sent, counts what a run would remove with a preview, reads the table health report, and sets how long run logs and memory
 * notes are kept. Only a preview is started: a real run would remove old bookkeeping from the shared server. Every change is put back at the end.
 * Runs on desktop and at 390 px.
 */
test.use({ storageState: authState('omar') });

const open = async (page: Page) => {
  await page.goto('/settings/workspace/maintenance');
  await expect(page.getByRole('heading', { level: 1, name: 'Maintenance' })).toBeVisible();
  await expect(page.getByTestId('maintenance')).toBeVisible();
};

test('Maintenance: move the weekly run, switch a task off, keep more days, then put it back', async ({ page }) => {
  await open(page);
  // what a new workspace starts with
  await expect(page.getByTestId('maintenance-enabled')).toBeChecked();
  await expect(page.getByTestId('maintenance-task-outbox')).toBeVisible();
  await expect(page.getByTestId('maintenance-task-statistics')).toBeVisible();

  const save = page.getByTestId('maintenance-save');
  await expect(save).toBeDisabled();
  await page.getByTestId('maintenance-weekday').selectOption('2');
  await page.getByTestId('maintenance-hour').selectOption('4');
  await page.getByTestId('maintenance-days-outbox').fill('20');
  await page.getByLabel('Used sign-in links').uncheck();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
  await expect(page.getByTestId('maintenance-next')).toContainText('Tuesday');
  await expect(page.getByTestId('maintenance-next')).toContainText('04:00 UTC');

  // it was kept on the server
  await page.reload();
  await expect(page.getByTestId('maintenance-weekday')).toHaveValue('2');
  await expect(page.getByTestId('maintenance-hour')).toHaveValue('4');
  await expect(page.getByTestId('maintenance-days-outbox')).toHaveValue('20');
  await expect(page.getByLabel('Used sign-in links')).not.toBeChecked();
  expect(await noSidewaysScroll(page)).toBe(true);

  // put it back
  await page.getByTestId('maintenance-weekday').selectOption('0');
  await page.getByTestId('maintenance-hour').selectOption('3');
  await page.getByTestId('maintenance-days-outbox').fill('14');
  await page.getByLabel('Used sign-in links').check();
  await page.getByTestId('maintenance-save').click();
  await expect(page.getByTestId('maintenance-next')).toContainText('Sunday');
  await expect(page.getByTestId('maintenance-save')).toBeDisabled();
});

test('Maintenance: a number of days outside the bounds is refused on the page, not sent', async ({ page }) => {
  await open(page);
  const days = page.getByTestId('maintenance-days-jobs');
  await days.fill('3');
  await expect(page.getByText('Enter a whole number from 7 to 365.').first()).toBeVisible();
  await expect(page.getByTestId('maintenance-save')).toBeDisabled();
  await days.fill('400');
  await expect(page.getByTestId('maintenance-save')).toBeDisabled();
  await days.fill('30');
  await expect(page.getByText('Enter a whole number from 7 to 365.')).toHaveCount(0);
  await expect(page.getByTestId('maintenance-save')).toBeDisabled(); // 30 is what it was: nothing to save
});

test('Maintenance: a preview counts what a run would remove, removes nothing, and fills the table health report', async ({ page }) => {
  await open(page);
  await page.getByTestId('maintenance-preview').click();
  await expect(page.getByTestId('maintenance-last-preview')).toContainText('would remove', { timeout: 60_000 });
  await expect(page.getByTestId('maintenance-last-preview')).toContainText('would refresh the statistics');
  await expect(page.getByTestId('maintenance-report')).toContainText('The database is');
  await expect(page.getByTestId('maintenance-report').locator('tbody tr').first()).toBeVisible();
  // a preview is not a run
  await expect(page.getByTestId('maintenance-last-run')).toContainText(/No weekly run yet|Weekly run|Run now/);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Logs and memory notes: the windows are saved, refused outside their bounds, and put back', async ({ page }) => {
  await open(page);
  const box = page.getByTestId('retention');
  await expect(box).toBeVisible();
  const run = page.getByTestId('retention-run-days');
  const original = await run.inputValue();
  await run.fill('29');
  await expect(box.getByText('Enter a whole number from 30 to 3650.')).toBeVisible();
  await expect(page.getByTestId('retention-save')).toBeDisabled();
  await run.fill('120');
  await page.getByTestId('retention-save').click();
  await expect(box.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('retention-run-days')).toHaveValue('120');
  await page.getByTestId('retention-run-days').fill(original);
  await page.getByTestId('retention-save').click();
  await expect(page.getByTestId('retention-save')).toBeDisabled();
  await page.reload();
  await expect(page.getByTestId('retention-run-days')).toHaveValue(original);
});

test('Settings navigation lists Maintenance under Operations', async ({ page }) => {
  await page.goto('/settings/workspace/jobs');
  // a link in the side list on a wide screen, an option of the section picker on a phone
  await expect(page.locator('a[href="/settings/workspace/maintenance"], option[value="/settings/workspace/maintenance"]').first()).toBeAttached();
});
