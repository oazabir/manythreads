import { expect, test } from '@playwright/test';
import { apiAs, createChannel, messages, openAs, postMessage } from './support.ts';

test.skip(({ isMobile }) => isMobile, 'desktop layout');

// P42-05: a message named by its id is a link to it, and says so in words when the reader may not open it.
test('"message <id>" in a message is a link to that message, or "a message you cannot open"', async ({ browser }) => {
  const omarApi = await apiAs('omar');
  const nadiaApi = await apiAs('nadia');
  const { id, name } = await createChannel(omarApi, 'msgref');
  const target = await postMessage(nadiaApi, id, 'The decision was made here.');
  const missing = '01900000-0000-7000-8000-00000000abcd';
  await postMessage(omarApi, id, `Sources: message ${target.id} and message ${missing}.`);

  const { page, context } = await openAs(browser, 'omar', `/t/engineering/c/${name}`);
  try {
    const last = messages(page).last();
    const link = last.getByTestId('message-ref');
    await expect(link).toHaveText(`message in #${name}`);
    await expect(last.getByTestId('message-ref-gone')).toHaveText('a message you cannot open');
    // no raw id is left in the text
    await expect(last).not.toContainText(target.id.slice(0, 8));
    await link.click();
    await expect(page).toHaveURL(new RegExp(`message=${target.id}`));
  } finally {
    await context.close();
  }
});
