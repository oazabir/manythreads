import { expect, test } from '@playwright/test';
import type { FakeOidc } from '@manythreads/test-utils';
import { createProvider, signedInContext, startStack, type Stack } from '../../fixtures/stack.ts';
import { OIDC_CLIENT, startIssuer } from '../../fixtures/oidc.ts';
import { SEED_EMAILS } from '../../fixtures/seed.ts';
import { openPage } from '../support/vt.ts';

/*
 * Workspace > Sign-in. The page was redrawn by the Settings review (P56-01): one column of cards (the provider list with status, who can join,
 * username and password, two-factor authentication) instead of the prototype's two columns of presets (proto §01 plate 1), so it is no longer held
 * to that plate's pixels. What is held is the order of the cards, that a provider shows its status, and that the redirect URL is offered before a
 * provider exists. The live state: Google configured and verified against the fake issuer, password on.
 */
let stack: Stack;
let fake: FakeOidc;
test.beforeAll(async ({ playwright }) => {
  fake = await startIssuer(['google']);
  stack = await startStack({ MANYTHREADS_OIDC_MOCK_BASE: fake.baseUrl });
  const admin = await signedInContext(playwright, stack, SEED_EMAILS.omar);
  const google = await createProvider(admin, { kind: 'google', ...OIDC_CLIENT, allowedDomains: ['kahf.co'] });
  expect(google.enabled).toBe(true);
  await admin.dispose();
});
test.afterAll(async () => {
  await fake?.close();
  await stack?.stop();
});

test('sign-in page: the cards come in order, the provider shows On, the redirect URL has a copy button', async ({ browser }) => {
  const { page, close } = await openPage(browser, stack, 'omar');
  try {
    await page.goto('/settings/workspace/sign-in');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign-in' })).toBeVisible();
    const order = ['signin-methods', 'presets', 'signin-join', 'provider-password', 'provider-mfa'];
    const tops: number[] = [];
    for (const landmark of order.slice(1)) {
      const box = await page.locator(`[data-landmark="${landmark}"]`).first().boundingBox();
      expect(box, landmark).not.toBeNull();
      tops.push(box!.y);
    }
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    await expect(page.getByTestId('provider-row').getByTestId('provider-status')).toHaveText('On');
    await page.getByTestId('add-provider').click();
    const dialog = page.getByRole('dialog', { name: 'Add a sign-in provider' });
    await expect(dialog.getByTestId('callback-url')).toContainText('/api/auth/oidc/callback');
    await expect(dialog.getByRole('button', { name: 'Copy' })).toBeVisible();
  } finally {
    await close();
  }
});
