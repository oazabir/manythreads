import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Agent updates (PLAN P44-01): an admin chooses, for Claude Code, Codex and Hermes, whether it updates overnight and on which days and at which hour (UTC),
 * sees the next update, asks for a check, and makes the updater's key (shown once). Only "Check now" is started, never "Update now": a real update would rebuild and
 * restart the pods of the shared server. Every change is put back at the end. Runs on desktop and at 390 px.
 */
test.use({ storageState: authState('omar') });

const open = async (page: Page) => {
  await page.goto('/settings/workspace/agent-updates');
  await expect(page.getByRole('heading', { level: 1, name: 'Agent updates' })).toBeVisible();
  await expect(page.getByTestId('agent-update-claude')).toBeVisible();
};

test('Agent updates: switch Codex on for two days, see the next update, keep it, then put it back', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('agent-update-codex-enabled')).not.toBeChecked();
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('Not scheduled');
  const save = page.getByTestId('agent-updates-save');
  await expect(save).toBeDisabled();

  await page.getByTestId('agent-update-codex-enabled').check();
  await page.getByTestId('agent-update-codex-day-3').check(); // Wednesday, next to the Sunday it starts with
  await page.getByTestId('agent-update-codex-hour').selectOption('2');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('02:00 UTC');
  await expect(page.getByTestId('agent-update-codex-next')).toContainText(/Sunday|Wednesday/);

  await page.reload();
  await expect(page.getByTestId('agent-update-codex-enabled')).toBeChecked();
  await expect(page.getByTestId('agent-update-codex-day-0')).toBeChecked();
  await expect(page.getByTestId('agent-update-codex-day-3')).toBeChecked();
  await expect(page.getByTestId('agent-update-codex-hour')).toHaveValue('2');
  expect(await noSidewaysScroll(page)).toBe(true);

  // put it back
  await page.getByTestId('agent-update-codex-day-3').uncheck();
  await page.getByTestId('agent-update-codex-hour').selectOption('4');
  await page.getByTestId('agent-update-codex-enabled').uncheck();
  await page.getByTestId('agent-updates-save').click();
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('Not scheduled');
  await expect(page.getByTestId('agent-updates-save')).toBeDisabled();
});

test('Agent updates: a schedule with no day is refused on the page, not sent', async ({ page }) => {
  await open(page);
  await page.getByTestId('agent-update-hermes-enabled').check();
  await page.getByTestId('agent-update-hermes-day-0').uncheck();
  await expect(page.getByText('Choose at least one day.').first()).toBeVisible();
  await expect(page.getByTestId('agent-updates-save')).toBeDisabled();
  await page.getByTestId('agent-update-hermes-day-1').check();
  await expect(page.getByText('Choose at least one day.')).toHaveCount(0);
  await expect(page.getByTestId('agent-updates-save')).toBeEnabled();
  await page.reload(); // nothing was saved
  await expect(page.getByTestId('agent-update-hermes-enabled')).not.toBeChecked();
});

test('Agent updates: the updater box says whether an updater is set up, and a new key is shown once', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('agent-updater-status')).toBeVisible();
  await page.getByTestId('agent-updater-key').click();
  const shown = page.getByTestId('agent-updater-key-shown');
  await expect(shown).toContainText('not shown again');
  await expect(shown.locator('code.au-key')).toHaveText(/^mtu_[0-9a-f]{64}$/);
  await page.reload();
  await expect(page.getByTestId('agent-updater-key-shown')).toHaveCount(0);
});

test('Agent updates: a check is queued and shown in the history', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('agent-updates-history')).toBeVisible();
  const check = page.getByTestId('agent-update-claude-check');
  // one open run per agent: an earlier check from this suite may still be waiting for an updater
  if (await check.isEnabled()) {
    await check.click();
    await expect(page.getByTestId('agent-update-claude-update')).toHaveText('Waiting…');
    await expect(page.getByTestId('agent-update-run').first()).toContainText('Claude Code (check)');
  }
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Settings navigation lists Agent updates under Operations', async ({ page }) => {
  await page.goto('/settings/workspace/jobs');
  await expect(page.locator('a[href="/settings/workspace/agent-updates"], option[value="/settings/workspace/agent-updates"]').first()).toBeAttached();
});
