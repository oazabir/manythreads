import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Maintenance (PLAN P43-01, P56-01): an admin moves the weekly run, switches a task off, changes the days the delivery receipts keep, sees a number
 * outside the bounds refused before it is sent, counts what a run would remove with a preview, is asked before "Run now" and shown the preview's counts, reads
 * the table health report, and sets how long run logs and memory notes are kept (the boxes are locked, with the reason, while an operator has not turned removing
 * on). The days for jobs are not here: they are the one number of Job history. Only a preview is started, and "Run now" is cancelled: a real run would remove
 * old bookkeeping from the shared server. Every change is put back at the end.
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

test('Maintenance: a number of days outside the bounds is refused on the page, not sent, and jobs have no days of their own here', async ({ page }) => {
  await open(page);
  const days = page.getByTestId('maintenance-days-outbox');
  const original = await days.inputValue();
  await days.fill('3');
  await expect(page.getByText('Enter a whole number from 7 to 365.').first()).toBeVisible();
  await expect(page.getByTestId('maintenance-save')).toBeDisabled();
  await days.fill('400');
  await expect(page.getByTestId('maintenance-save')).toBeDisabled();
  await days.fill(original);
  await expect(page.getByText('Enter a whole number from 7 to 365.')).toHaveCount(0);
  await expect(page.getByTestId('maintenance-save')).toBeDisabled(); // what it was: nothing to save
  // the one number for jobs is on Job history: here it is read, with a link, never typed
  const jobs = page.getByTestId('maintenance-days-jobs');
  await expect(jobs).toContainText('Keeps jobs for');
  await expect(jobs.locator('input')).toHaveCount(0);
  await expect(jobs.getByRole('link', { name: 'Job history' })).toHaveAttribute('href', '/settings/workspace/jobs');
});

test('Maintenance: a preview counts what a run would remove, removes nothing, and fills the results and the table health report', async ({ page }) => {
  await open(page);
  await page.getByTestId('maintenance-preview').click();
  await expect(page.getByTestId('maintenance-results')).toContainText('would remove', { timeout: 60_000 });
  await expect(page.getByTestId('maintenance-results')).toContainText('would refresh');
  await expect(page.getByTestId('maintenance-last-preview')).toContainText(/ago|just now/);
  await expect(page.getByTestId('maintenance-report')).toContainText('The database is');
  await expect(page.getByTestId('maintenance-report').locator('tbody tr').first()).toBeVisible();
  // a preview is not a run
  await expect(page.getByTestId('maintenance-last-run')).toContainText(/No weekly run yet|Weekly run|Run now/);
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Maintenance: "Run now" asks first, shows the counts of the last preview, and Cancel runs nothing', async ({ page }) => {
  await open(page);
  const run = page.getByTestId('maintenance-run');
  await expect(run).toBeEnabled({ timeout: 60_000 });
  const lastRunBefore = await page.getByTestId('maintenance-last-run').textContent();
  await run.click();
  const dialog = page.getByTestId('maintenance-run-confirm');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('cannot be undone');
  await expect(page.getByTestId('maintenance-confirm-counts')).toBeVisible();
  await page.getByTestId('confirm-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('maintenance-last-run')).toHaveText(lastRunBefore ?? '');
});

test('Logs and memory notes: the days are saved when removing is on, and locked with the reason when it is not', async ({ page }) => {
  await open(page);
  const box = page.getByTestId('retention');
  await expect(box).toBeVisible();
  const run = page.getByTestId('retention-run-days');
  if (await run.isDisabled()) {
    // an operator has not turned removing on: changing a day would change nothing, so the boxes say so instead of looking real
    await expect(page.getByTestId('retention-mode')).toContainText('MANYTHREADS_RETENTION');
    await expect(page.getByTestId('retention-mode').locator('code')).toHaveCount(1);
    await expect(page.getByTestId('retention-memory-days')).toBeDisabled();
    await expect(page.getByTestId('retention-save')).toBeDisabled();
    expect(await noSidewaysScroll(page)).toBe(true);
    return;
  }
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
