import { expect, test, type Locator, type Page, type PlaywrightWorkerArgs } from '@playwright/test';
import type { FakeOidc } from '@manythreads/test-utils';
import { SEED_EMAILS } from '../fixtures/seed.ts';
import { signedInContext, startStack, type Stack } from '../fixtures/stack.ts';
import { expectInApp, OIDC_CLIENT, sessionOf, startIssuer } from '../fixtures/oidc.ts';

/**
 * Any-OIDC provider (Okta, Keycloak, ...) set up by an admin in Workspace settings > Sign-in (PLAN phase 2, acceptance 3):
 * an issuer URL whose discovery passes enables the provider and people can use it; a bad issuer is saved switched off with
 * the reason shown, and offers no sign-in button. The admin drives the real settings screen.
 */
test.describe.configure({ mode: 'serial' });
test.skip(({ isMobile }) => isMobile, 'OIDC flows run on the desktop project');

let stack: Stack;
let fake: FakeOidc;

const count = async (sql: string): Promise<number> => Number((await stack.sql<{ n: string }>(sql))[0]?.n);

test.beforeAll(async () => {
  fake = await startIssuer(['any', 'down']);
  fake.failDiscovery('down');
  stack = await startStack();
});

test.afterAll(async () => {
  await fake?.close();
  await stack?.stop();
});

async function openProviderSettings(page: Page, playwright: PlaywrightWorkerArgs['playwright']) {
  const omar = await signedInContext(playwright, stack, SEED_EMAILS.omar);
  await page.context().addCookies((await omar.storageState()).cookies);
  await omar.dispose();
  await page.goto(`${stack.origin}/settings/workspace/sign-in`);
  await expect(page.getByTestId('add-provider')).toBeVisible();
}

/** Add provider > Any other OIDC provider > fill > Save and turn on. The dialog is returned (it closes itself when discovery passes). */
async function addProvider(page: Page, issuer: string): Promise<Locator> {
  await page.getByTestId('add-provider').click();
  const dialog = page.getByTestId('provider-dialog');
  await dialog.getByRole('radio', { name: /Any other OIDC provider/ }).check();
  // the redirect URL to register is shown before anything is saved, with a copy button
  await expect(dialog.getByTestId('callback-url')).toContainText('/api/auth/oidc/callback');
  await dialog.getByLabel('Issuer URL').fill(issuer);
  await dialog.getByLabel('Client ID').fill(OIDC_CLIENT.clientId);
  await dialog.getByLabel('Client secret').fill(OIDC_CLIENT.clientSecret);
  await dialog.getByRole('button', { name: 'Save and turn on' }).click();
  return dialog;
}

test('an issuer URL whose discovery passes is enabled, and people sign in through it', async ({ page, playwright, browser }) => {
  await openProviderSettings(page, playwright);
  const dialog = await addProvider(page, fake.issuer('any'));
  await expect(dialog).toBeHidden();
  const row = page.getByTestId('provider-row');
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId('provider-status')).toHaveText('On');
  // the secret never comes back: editing shows an empty field that says one is stored
  await row.getByRole('button', { name: /^Edit/ }).click();
  const edit = page.getByRole('dialog', { name: /^Edit/ });
  await expect(edit.getByLabel('Client secret')).toHaveValue('');
  expect(await page.content()).not.toContain(OIDC_CLIENT.clientSecret);
  await edit.getByRole('button', { name: 'Cancel' }).click();

  const people = await count('SELECT count(*) AS n FROM app.people');
  const priya = await await browser.newPage();
  await priya.goto(`${stack.origin}/sign-in`);
  fake.nextLogin('any', { email: SEED_EMAILS.priya, name: 'Priya' });
  await priya.getByRole('link', { name: 'Continue with Single sign-on' }).click();
  await expectInApp(priya);
  expect(await sessionOf(priya)).toMatchObject({ authenticated: true, person: { name: 'Priya', email: SEED_EMAILS.priya } });
  expect(await count('SELECT count(*) AS n FROM app.people')).toBe(people);
  expect(await count("SELECT count(*) AS n FROM app.identities i JOIN app.auth_providers p ON p.id = i.provider_id WHERE p.kind = 'oidc'")).toBe(1);
  await priya.close();
});

test('a bad issuer leaves the provider disabled with the reason, and no sign-in button', async ({ page, playwright, browser }) => {
  await openProviderSettings(page, playwright);
  await page.getByTestId('provider-row').getByRole('button', { name: /^Remove/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove provider' }).click();
  await expect(page.getByText('No single sign-on providers yet')).toBeVisible();
  const dialog = await addProvider(page, fake.issuer('down'));

  // the dialog stays open and says the provider was saved switched off, with the reason
  await expect(dialog.getByRole('alert').first()).toContainText(/discovery/i);
  await expect(dialog.getByRole('alert').first()).toContainText('Saved, but switched off');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('provider-row').getByTestId('provider-status')).toHaveText('Discovery failed');

  const rows = await stack.sql<{ enabled: boolean; disabled_reason: string | null }>("SELECT enabled, disabled_reason FROM app.auth_providers WHERE kind = 'oidc'");
  expect(rows).toHaveLength(1);
  expect(rows[0]?.enabled).toBe(false);
  expect(rows[0]?.disabled_reason).toMatch(/discovery/i);

  const anon = await await browser.newPage();
  await anon.goto(`${stack.origin}/sign-in`);
  await expect(anon.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(anon.getByRole('link', { name: /Continue with/ })).toHaveCount(0);
  await anon.close();
});
