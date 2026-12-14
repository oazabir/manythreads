import { expect, test } from '@playwright/test';
import { apiAs, createChannel, messages, openAs, postMessage } from './support.ts';

test.skip(({ isMobile }) => isMobile, 'desktop layout');

// Owner request, 2026-12-14: a copied link to a message or a thread is pasted into the message box, sent, stored without the site's address and drawn as where it leads.
test('a pasted link to a message and to a thread is sent as a relative link and opens it', async ({ browser }) => {
  const omarApi = await apiAs('omar');
  const nadiaApi = await apiAs('nadia');
  const { id, name } = await createChannel(omarApi, 'msglink');
  const target = await postMessage(nadiaApi, id, 'The decision was made here.');
  await postMessage(nadiaApi, id, 'And confirmed in the thread.', target.id);

  const { page, context } = await openAs(browser, 'omar', `/t/engineering/c/${name}`);
  try {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const first = messages(page).filter({ hasText: 'The decision was made here.' }).first();
    await first.hover();
    await first.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: /Copy link/ }).click();
    const box = page.locator('[data-landmark="composer"] textarea');
    await box.click();
    await page.keyboard.press('ControlOrMeta+V');
    await expect(box).toHaveValue(new RegExp(`^https?://[^/]+/open\\?channel=${id}&message=${target.id}`));
    await page.keyboard.press('Enter');
    const link = messages(page).last().getByTestId('message-ref');
    await expect(link).toHaveText(`message in #${name}`);
    const stored = (await nadiaApi.get(`/api/channels/${id}/messages?limit=5`)) as { items: Array<{ body: string }> };
    expect(stored.items.map((m) => m.body)).toContain(`/open?channel=${id}&message=${target.id}`);

    // the thread's own link, from the thread's More menu
    await first.hover();
    await first.getByRole('button', { name: 'Reply in thread' }).click();
    const thread = page.getByTestId('thread-view');
    await page.getByTestId('thread-more').click();
    await page.getByTestId('thread-copy-link').click();
    await expect(page.getByTestId('thread-copy-link')).toHaveText('Link copied');
    await page.keyboard.press('Escape');
    await box.click();
    await page.keyboard.press('ControlOrMeta+V');
    await page.keyboard.press('Enter');
    const threadLink = messages(page).filter({ hasText: `thread in #${name}` }).last().getByTestId('message-ref');
    await expect(threadLink).toHaveText(`thread in #${name}`);
    await page.goto(`/t/engineering/c/${name}`);
    await messages(page).getByRole('button', { name: `thread in #${name}` }).click();
    await expect(thread.getByText('And confirmed in the thread.')).toBeVisible();
  } finally {
    await context.close();
  }
});
