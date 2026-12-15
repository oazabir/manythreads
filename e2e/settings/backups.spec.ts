import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Backups (PLAN P45-01, P56-01): an admin sees at once whether backups leave this machine and when the last good one was made, chooses the days, the one time and how many backups are kept, and where they go: the cluster's backup volume or an S3-compatible
 * bucket (address, bucket, folder, region, keys). The secret key is written and never shown again. "Test the connection" answers in a sentence. "Back up now" queues a run
 * that a backup job takes (there is none in this stack, so it waits). Every change is put back at the end. Runs on desktop and at 390 px.
 */
test.use({ storageState: authState('omar') });

const open = async (page: Page) => {
  await page.goto('/settings/workspace/backups');
  await expect(page.getByRole('heading', { level: 1, name: 'Backups' })).toBeVisible();
  await expect(page.getByTestId('backup-schedule')).toBeVisible();
};

test('Backups: starts as the chart always ran it, change the time and the number kept, keep it across a reload, then put it back', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('backup-enabled')).toBeChecked();
  await expect(page.getByTestId('backup-time')).toHaveValue('02:15');
  await expect(page.getByTestId('backup-retention')).toHaveValue('7');
  await expect(page.getByTestId('backup-destination-pvc')).toBeChecked();
  await expect(page.getByTestId('backup-next')).toContainText('02:15 UTC');
  const save = page.getByTestId('backup-save');
  await expect(save).toBeDisabled();

  await page.getByTestId('backup-day-0').uncheck();
  await page.getByTestId('backup-day-6').uncheck();
  await page.getByTestId('backup-time').selectOption('04:30');
  await page.getByTestId('backup-retention').fill('14');
  await expect(page.getByTestId('backup-next')).toContainText('Save to see');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
  await expect(page.getByTestId('backup-next')).toContainText('04:30 UTC');
  await expect(page.getByTestId('backup-next')).not.toContainText(/Sunday|Saturday/);

  await page.reload();
  await expect(page.getByTestId('backup-time')).toHaveValue('04:30');
  await expect(page.getByTestId('backup-retention')).toHaveValue('14');
  await expect(page.getByTestId('backup-day-0')).not.toBeChecked();
  await expect(page.getByTestId('backup-day-1')).toBeChecked();
  expect(await noSidewaysScroll(page)).toBe(true);

  // put it back
  await page.getByTestId('backup-day-0').check();
  await page.getByTestId('backup-day-6').check();
  await page.getByTestId('backup-time').selectOption('02:15');
  await page.getByTestId('backup-retention').fill('7');
  await page.getByTestId('backup-save').click();
  await expect(page.getByTestId('backup-next')).toContainText('02:15 UTC');
  await expect(page.getByTestId('backup-save')).toBeDisabled();
});

test('Backups: a schedule with no day, or a number kept outside 1 to 60, is refused on the page, not sent', async ({ page }) => {
  await open(page);
  for (const d of [0, 1, 2, 3, 4, 5, 6]) await page.getByTestId(`backup-day-${d}`).uncheck();
  await expect(page.getByText('Choose at least one day.').first()).toBeVisible();
  await expect(page.getByTestId('backup-save')).toBeDisabled();
  await page.getByTestId('backup-day-1').check();
  await expect(page.getByText('Choose at least one day.')).toHaveCount(0);
  await page.getByTestId('backup-retention').fill('0');
  await expect(page.getByText('Keep between 1 and 60 backups.').first()).toBeVisible();
  await expect(page.getByTestId('backup-save')).toBeDisabled();
  await page.getByTestId('backup-retention').fill('61');
  await expect(page.getByTestId('backup-save')).toBeDisabled();
  await page.reload(); // nothing was saved
  await expect(page.getByTestId('backup-day-0')).toBeChecked();
  await expect(page.getByTestId('backup-retention')).toHaveValue('7');
});

test('Backups: choosing S3-compatible storage asks for the bucket and keys, tests the connection in a sentence, and keeps the secret key out of the page', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('backup-s3')).toBeHidden();
  await page.getByTestId('backup-destination-s3').check();
  await expect(page.getByTestId('backup-s3')).toBeVisible();
  // an earlier run of this suite may have left a bucket saved: start from empty fields
  await page.getByTestId('backup-s3-bucket').fill('');
  await page.getByTestId('backup-s3-access').fill('');
  await expect(page.getByText('Fill in the bucket name.')).toBeVisible();
  await expect(page.getByTestId('backup-save')).toBeDisabled();
  await expect(page.getByTestId('backup-s3-test')).toBeDisabled();

  await page.getByTestId('backup-s3-endpoint').fill('http://127.0.0.1:1');
  await page.getByTestId('backup-s3-bucket').fill('team-backups');
  await page.getByTestId('backup-s3-prefix').fill('manythreads/');
  await expect(page.getByText('Fill in the access key ID.')).toBeVisible();
  await page.getByTestId('backup-s3-access').fill('AKIAEXAMPLE');
  if (!((await page.getByTestId('backup-s3-secret').getAttribute('placeholder')) ?? '').includes('Saved')) await expect(page.getByText('Fill in the secret access key.')).toBeVisible();
  await page.getByTestId('backup-s3-secret').fill('example-secret-key-0123456789');
  await expect(page.getByTestId('backup-save')).toBeEnabled();

  // nothing answers at that address: the answer is a sentence, not an error page
  await page.getByTestId('backup-s3-test').click();
  await expect(page.getByTestId('backup-s3-result')).toContainText('Nothing answers at that address and port.');
  expect(await noSidewaysScroll(page)).toBe(true);

  // save it: the secret key stays out of the page afterwards
  await page.getByTestId('backup-save').click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('backup-destination-s3')).toBeChecked();
  await expect(page.getByTestId('backup-s3-bucket')).toHaveValue('team-backups');
  await expect(page.getByTestId('backup-s3-access')).toHaveValue('AKIAEXAMPLE');
  await expect(page.getByTestId('backup-s3-secret')).toHaveValue('');
  await expect(page.getByTestId('backup-s3-secret')).toHaveAttribute('placeholder', /Saved/);
  expect(await page.content()).not.toContain('example-secret-key-0123456789');

  // put it back (the destination and the bucket's fields; a saved secret key cannot be cleared from the page, and is unused while the destination is the volume)
  await page.getByTestId('backup-s3-endpoint').fill('');
  await page.getByTestId('backup-s3-bucket').fill('');
  await page.getByTestId('backup-s3-access').fill('');
  await page.getByTestId('backup-destination-pvc').check();
  await page.getByTestId('backup-save').click();
  await expect(page.getByTestId('backup-save')).toBeDisabled();
  await expect(page.getByTestId('backup-s3')).toBeHidden();
});

test('Backups: "Back up now" says it uses the saved settings, queues a run that waits for the backup job, and says so in the history', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('backup-job-status')).toBeVisible();
  await expect(page.getByTestId('backup-history')).toBeVisible();
  await expect(page.getByTestId('backup-now-note')).toContainText('Uses the saved settings: destination');
  const now = page.getByTestId('backup-now');
  // one open run at a time: an earlier run from this suite may still be waiting for a job
  if (await now.isEnabled()) {
    await now.click();
    await expect(now).toHaveText('Waiting…');
    await expect(page.getByTestId('backup-run').first()).toContainText('Waiting for the backup job');
  }
  // a change that is not saved yet is not used, and the page says so
  await page.getByTestId('backup-retention').fill('9');
  await expect(now).toBeDisabled();
  await expect(page.getByTestId('backup-now-note')).toContainText('unsaved changes');
  await page.reload(); // nothing was saved
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Backups: a backup that stays on the cluster volume is warned about, the last good backup is one line, and each good backup says how to restore it', async ({ page }) => {
  await open(page);
  const pvc = await page.getByTestId('backup-destination-pvc').isChecked();
  const warning = page.getByTestId('backup-offmachine-warning');
  if (pvc) {
    await expect(warning).toContainText('Not off-machine');
    await expect(warning).toContainText('you lose these backups if this machine is lost');
  } else {
    await expect(warning).toHaveCount(0);
  }
  await expect(page.getByTestId('backup-summary')).toContainText(/Last good backup: .* ago|No good backup yet/);
  await expect(page.getByTestId('backup-status')).toBeVisible();
  // the history is columns: when, kind, where, size, result, still kept, restore
  const history = page.getByTestId('backup-history');
  if ((await page.getByTestId('backup-run').count()) > 0) {
    for (const heading of ['When', 'Kind', 'Where', 'Size', 'Result', 'Still kept', 'Restore']) await expect(history.getByRole('columnheader', { name: heading })).toBeVisible();
    const restore = page.getByTestId('backup-restore').first();
    if ((await restore.count()) > 0) {
      await restore.locator('summary').click();
      await expect(restore).toContainText('tools/backup/restore.sh --set');
      await expect(restore).toContainText('--check-only');
    }
  }
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Settings navigation lists Backups under Operations', async ({ page }) => {
  await page.goto('/settings/workspace/jobs');
  await expect(page.locator('a[href="/settings/workspace/backups"], option[value="/settings/workspace/backups"]').first()).toBeAttached();
});
