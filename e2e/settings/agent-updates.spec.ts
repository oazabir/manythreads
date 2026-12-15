import { expect, test, type Page } from '@playwright/test';
import { authState } from '../support/env.ts';
import { noSidewaysScroll } from '../support/stack-browser.ts';

/*
 * Settings → Agent updates (PLAN P44-01, P56-01): an admin sees one status badge per agent (what the pods run against the newest release), chooses in one compact table
 * whether each of Claude Code, Codex and Hermes updates overnight and on which days and at which hour (UTC; days and time are hidden while an agent is off), sees the next
 * update, asks for a check, and makes the updater's key (shown once; a new key asks first because the old one stops working). Only "Check now" is started, never "Update now": a real update would rebuild and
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
  await expect(page.getByTestId('agent-update-codex-enabled')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('Not scheduled');
  const save = page.getByTestId('agent-updates-save');
  await expect(save).toBeDisabled();

  await page.getByTestId('agent-update-codex-enabled').click();
  await page.getByTestId('agent-update-codex-day-3').check(); // Wednesday, next to the Sunday it starts with
  await page.getByTestId('agent-update-codex-hour').selectOption('2');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' }).first()).toBeVisible();
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('02:00 UTC');
  await expect(page.getByTestId('agent-update-codex-next')).toContainText(/Sunday|Wednesday/);

  await page.reload();
  await expect(page.getByTestId('agent-update-codex-enabled')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('agent-update-codex-day-0')).toBeChecked();
  await expect(page.getByTestId('agent-update-codex-day-3')).toBeChecked();
  await expect(page.getByTestId('agent-update-codex-hour')).toHaveValue('2');
  expect(await noSidewaysScroll(page)).toBe(true);

  // put it back
  await page.getByTestId('agent-update-codex-day-3').uncheck();
  await page.getByTestId('agent-update-codex-hour').selectOption('4');
  await page.getByTestId('agent-update-codex-enabled').click();
  await page.getByTestId('agent-updates-save').click();
  await expect(page.getByTestId('agent-update-codex-next')).toContainText('Not scheduled');
  await expect(page.getByTestId('agent-updates-save')).toBeDisabled();
});

test('Agent updates: a schedule with no day is refused on the page, not sent', async ({ page }) => {
  await open(page);
  await page.getByTestId('agent-update-hermes-enabled').click();
  await page.getByTestId('agent-update-hermes-day-0').uncheck();
  await expect(page.getByText('Choose at least one day.').first()).toBeVisible();
  await expect(page.getByTestId('agent-updates-save')).toBeDisabled();
  await page.getByTestId('agent-update-hermes-day-1').check();
  await expect(page.getByText('Choose at least one day.')).toHaveCount(0);
  await expect(page.getByTestId('agent-updates-save')).toBeEnabled();
  await page.reload(); // nothing was saved
  await expect(page.getByTestId('agent-update-hermes-enabled')).toHaveAttribute('aria-checked', 'false');
});

test('Agent updates: the updater box says whether an updater is set up, and a new key asks first and is shown once', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('agent-updater-status')).toBeVisible();
  await expect(page.getByTestId('agent-updater-badge')).toBeVisible();
  const button = page.getByTestId('agent-updater-key');
  if (((await button.textContent()) ?? '').includes('new key')) {
    // a key exists: the old one stops working, so the page asks, says when the current key was made, and Cancel changes nothing
    await expect(page.getByTestId('agent-updater-key-made')).toContainText('The current key was made');
    await button.click();
    const dialog = page.getByTestId('agent-updater-key-confirm');
    await expect(dialog).toContainText('stops working at once');
    await expect(page.getByTestId('agent-updater-key-confirm-made')).toContainText('UTC');
    await page.getByTestId('confirm-cancel').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId('agent-updater-key-shown')).toHaveCount(0);
    await button.click();
    await page.getByTestId('confirm-yes').click();
  } else {
    await button.click();
  }
  const shown = page.getByTestId('agent-updater-key-shown');
  await expect(shown).toContainText('not shown again');
  await expect(shown.locator('code.au-key')).toHaveText(/^mtu_[0-9a-f]{64}$/);
  await page.reload();
  await expect(page.getByTestId('agent-updater-key-shown')).toHaveCount(0);
});

test('Agent updates: when no agent is scheduled the page says automatic updates are off, and the lede does not promise overnight updates', async ({ page }) => {
  await open(page);
  const anyOn = (await page.locator('[data-testid$="-enabled"][aria-checked="true"]').count()) > 0;
  if (!anyOn) await expect(page.getByTestId('agent-updates-off')).toContainText('Automatic updates are off');
  else await expect(page.getByTestId('agent-updates-off')).toHaveCount(0);
  await expect(page.getByText('Updates Claude Code, Codex and Hermes overnight')).toHaveCount(0);
});

test('Agent updates: each agent has one badge that says whether an update is waiting, and the versions are named', async ({ page }) => {
  await open(page);
  for (const agent of ['claude', 'codex', 'hermes']) {
    await expect(page.getByTestId(`agent-update-${agent}-status`)).toContainText(/Up to date|Update available|not checked yet|Not checked yet|not known/);
    const versions = await page.getByTestId(`agent-update-${agent}-versions`).textContent();
    expect(versions).toContain('Pods');
    expect(versions).toContain('Build machine');
    expect(versions).not.toMatch(/This machine/);
    expect(versions).not.toMatch(/ v\d/); // no "v" prefix on a version
  }
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Agent updates: a check is queued and shown in the history', async ({ page }) => {
  await open(page);
  await expect(page.getByTestId('agent-updates-history')).toBeVisible();
  const check = page.getByTestId('agent-update-claude-check');
  // one open run per agent: an earlier check from this suite may still be waiting for an updater
  if (await check.isEnabled()) {
    await check.click();
    await expect(page.getByTestId('agent-update-claude-update')).toHaveText('Waiting…');
    const first = page.getByTestId('agent-update-run').first();
    await expect(first).toContainText('Claude Code');
    await expect(first).toContainText('Check');
  }
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('Settings navigation lists Agent updates under Operations', async ({ page }) => {
  await page.goto('/settings/workspace/jobs');
  await expect(page.locator('a[href="/settings/workspace/agent-updates"], option[value="/settings/workspace/agent-updates"]').first()).toBeAttached();
});
