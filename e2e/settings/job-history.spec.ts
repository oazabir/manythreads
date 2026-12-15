import { expect, test } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Job history (PLAN P39-03, P56-01): the one number of days the platform keeps its finished and failed jobs. The page says what it covers, links to the
 * weekly Maintenance run (which uses the same number), shows the size of the jobs table, refuses a number outside 1 to 365, and the change is put back at the end.
 */
test.use({ storageState: authState('omar') });

test('Job history: one number of days, said once, with the size of the table and links to the pages that use it', async ({ page }) => {
  await page.goto('/settings/workspace/jobs');
  await expect(page.getByRole('heading', { level: 1, name: 'Job history' })).toBeVisible();
  const box = page.getByTestId('job-history');
  await expect(box.getByRole('link', { name: 'Maintenance' })).toHaveAttribute('href', '/settings/workspace/maintenance');
  await expect(box.getByRole('link', { name: 'System health' })).toHaveAttribute('href', '/settings/workspace/health');
  await expect(page.getByTestId('job-history-size')).toContainText('The jobs table holds about');
  await expect(page.getByTestId('job-history-last')).toContainText(/Last cleanup .* UTC|No cleanup has run yet/);

  const days = box.getByLabel('Days to keep finished and failed jobs');
  const original = await days.inputValue();
  const save = box.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await expect(box.getByRole('status').filter({ hasText: 'No changes to save' })).toBeVisible();
  await days.fill('0');
  await expect(box.getByText('Enter a whole number from 1 to 365.')).toBeVisible();
  await expect(save).toBeDisabled();
  await days.fill('3');
  await expect(page.getByTestId('job-history-short')).toBeVisible();
  await days.fill(String(Number(original) === 9 ? 10 : 9));
  await save.click();
  await expect(box.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

  // the weekly Maintenance page reads the very same number
  await page.goto('/settings/workspace/maintenance');
  await expect(page.getByTestId('maintenance-days-jobs')).toContainText(`${Number(original) === 9 ? 10 : 9} days`);

  // put it back
  await page.goto('/settings/workspace/jobs');
  await box.getByLabel('Days to keep finished and failed jobs').fill(original);
  await box.getByRole('button', { name: 'Save' }).click();
  await expect(box.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(await noSidewaysScroll(page)).toBe(true);
});
