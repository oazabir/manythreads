import type { Locator } from '@playwright/test';

/**
 * A runner's row on Workspace → Runners is a summary; its switch, Test, Teams, Sign-in, Network, Machine, Change and Delete are in the panel that the Manage button opens
 * (P56-01). Opens that panel on `row` if it is closed, and gives the row back. Safe to call twice: an open panel is left open.
 */
export async function openManage(row: Locator): Promise<Locator> {
  const button = row.getByTestId('runner-manage');
  if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
  return row;
}
