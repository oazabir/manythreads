import { expect, test, type Page } from '@playwright/test';
import { startStack, type Stack } from '../fixtures/stack.ts';
import { PHONE, apiOn, openOn, type StackApi } from '../support/stack-browser.ts';
import { mainComposer } from '../support/composer.ts';
import { TID } from '../pages/testids.ts';

/**
 * Message priority (PLAN P49-01), on a stack of its own (the spec posts messages). Omar opens the Message priority menu from the composer's formatting bar, chooses Urgent with
 * "Request acknowledgement", sends a message that mentions Nadia, and sees the URGENT label and the Acknowledge button on it. Nadia opens the channel, presses Acknowledge, and
 * the count on both pages moves without a reload. The menu is a dialog with a radio group and two switches; Escape closes it and gives the focus back to its button; persistent
 * notifications are off unless the choice is Urgent (the menu says why), and in a channel they need a mention (the menu says so). The choice applies to one message only.
 * At 390 px the menu fits the screen.
 *
 * This spec needs the server half of P49-01 (the `priority` field of a posted message, `POST /api/channels/:id/messages/:id/ack`, the `message.ack_changed` push).
 */
test.use({ actionTimeout: 10_000 });
test.skip(({ isMobile }) => isMobile, 'the desktop layout; the 390 px phone is opened with its own viewport below');
test.describe.configure({ mode: 'serial' });

let stack: Stack;
let omar: StackApi;

test.beforeAll(async ({ playwright }) => {
  stack = await startStack({ MANYTHREADS_STACK_SEED: 'work' });
  omar = await apiOn(playwright, stack, 'omar');
});
test.afterAll(async () => {
  await omar?.ctx.dispose();
  await stack?.stop();
});

const box = (page: Page) => page.getByRole('textbox', { name: 'Message #dev' });
const tool = (page: Page) => mainComposer(page).getByTestId(TID.priorityTool);
const menu = (page: Page) => page.getByTestId(TID.priorityMenu);

/** Opens the menu from the formatting bar (it shows while the cursor is in the box). */
async function openMenu(page: Page): Promise<void> {
  await box(page).click();
  await tool(page).click();
  await expect(menu(page)).toBeVisible();
}

test('Urgent with an acknowledgement request: the label and the Acknowledge button show, Nadia acknowledges, both pages count it', async ({ browser, playwright }) => {
  const omarPage = await openOn(browser, playwright, stack, 'omar', '/t/engineering/c/dev');
  const nadiaPage = await openOn(browser, playwright, stack, 'nadia', '/t/engineering/c/dev');
  try {
    const page = omarPage.page;
    await openMenu(page);
    await expect(menu(page)).toHaveAccessibleName('Message priority');
    const levels = menu(page).getByRole('radiogroup');
    await expect(levels.getByRole('radio')).toHaveCount(3);
    await expect(levels.getByRole('radio', { name: 'Standard' })).toBeChecked();

    await levels.getByRole('radio', { name: 'Urgent' }).click();
    await menu(page).getByRole('switch', { name: 'Request acknowledgement' }).click();
    await expect(menu(page).getByRole('switch', { name: 'Request acknowledgement' })).toBeChecked();
    await menu(page).getByTestId(TID.priorityApply).click();
    await expect(menu(page)).toBeHidden();
    // the button says what is chosen, and the focus is back on it
    await expect(tool(page)).toHaveAccessibleName('Message priority: Urgent, acknowledgement requested');
    await expect(tool(page)).toBeFocused();

    await box(page).fill('@nadia the staging deploy is blocked, please look now');
    await box(page).press('Enter');
    const sent = page.locator('[data-testid="message"]').filter({ hasText: 'the staging deploy is blocked' });
    await expect(sent.getByTestId(TID.priorityLabel)).toHaveText('URGENT');
    await expect(sent.getByTestId(TID.ack)).toBeVisible();
    // the author is told it is waiting, in plain words
    await expect(sent.getByTestId(TID.ackWaiting)).toHaveText('Waiting for acknowledgement');
    // the mark was for one message: the button is back to the plain state
    await expect(tool(page)).toHaveAccessibleName('Message priority');

    // Nadia sees the label and the button without reloading, and presses it
    const theirs = nadiaPage.page.locator('[data-testid="message"]').filter({ hasText: 'the staging deploy is blocked' });
    await expect(theirs.getByTestId(TID.priorityLabel)).toHaveText('URGENT');
    await theirs.getByTestId(TID.ackButton).click();
    await expect(theirs.getByTestId(TID.ackDone)).toContainText('Acknowledged');
    await expect(theirs.getByTestId(TID.ackCount)).toHaveText('1 acknowledged');
    // Omar's page counts it live, and the count opens the list of who acknowledged
    await expect(sent.getByTestId(TID.ackCount)).toHaveText('1 acknowledged');
    await sent.getByTestId(TID.ackCount).click();
    await expect(page.getByTestId(TID.ackList)).toContainText('Nadia');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(TID.ackList)).toBeHidden();

    // Undo takes it back on both pages
    await theirs.getByTestId(TID.ackUndo).click();
    await expect(theirs.getByTestId(TID.ackButton)).toBeVisible();
    await expect(sent.getByTestId(TID.ackWaiting)).toBeVisible();
  } finally {
    await omarPage.context.close();
    await nadiaPage.context.close();
  }
});

test('Important without an acknowledgement request: the label shows, there is no Acknowledge button, and the next message carries no mark', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'omar', '/t/engineering/c/dev');
  try {
    await openMenu(page);
    await menu(page).getByRole('radio', { name: 'Important' }).click();
    await menu(page).getByTestId(TID.priorityApply).click();
    await box(page).fill('the retro moves to Thursday');
    await box(page).press('Enter');
    const sent = page.locator('[data-testid="message"]').filter({ hasText: 'the retro moves to Thursday' });
    await expect(sent.getByTestId(TID.priorityLabel)).toHaveText('IMPORTANT');
    await expect(sent.getByTestId(TID.ack)).toHaveCount(0);
    // an ordinary message after it carries nothing
    await box(page).fill('thanks everyone');
    await box(page).press('Enter');
    const plain = page.locator('[data-testid="message"]').filter({ hasText: 'thanks everyone' });
    await expect(plain).toBeVisible();
    await expect(plain.getByTestId(TID.priorityLabel)).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('the menu: Escape closes it and returns the focus; Cancel drops the changes; persistent notifications say why they are off, and what a channel message needs', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'omar', '/t/engineering/c/dev');
  try {
    await openMenu(page);
    // the focus moved into the menu, onto the chosen level
    await expect(menu(page).getByRole('radio', { name: 'Standard' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    await expect(tool(page)).toBeFocused();

    await tool(page).click();
    const persistent = menu(page).getByRole('switch', { name: 'Send persistent notifications' });
    // off for Standard and Important, and the menu says why
    await expect(persistent).toHaveAttribute('aria-disabled', 'true');
    await menu(page).getByRole('radio', { name: 'Important' }).click();
    await expect(menu(page)).toContainText('Only an Urgent message can send persistent notifications');
    // the arrow keys move along the levels
    await menu(page).getByRole('radio', { name: 'Important' }).press('ArrowDown');
    await expect(menu(page).getByRole('radio', { name: 'Urgent' })).toBeChecked();
    await persistent.click();
    await expect(persistent).toBeChecked();
    // a channel message needs someone mentioned: the sentence shows under the switch and Apply waits
    await expect(menu(page).getByTestId(TID.priorityRefusal)).toContainText('Mention at least one person');
    await expect(menu(page).getByTestId(TID.priorityApply)).toHaveAttribute('aria-disabled', 'true');
    // Cancel drops what was changed in the menu
    await menu(page).getByTestId(TID.priorityCancel).click();
    await expect(menu(page)).toBeHidden();
    await expect(tool(page)).toHaveAccessibleName('Message priority');

    // with a mention in the box the same choice is allowed
    await box(page).fill('@nadia please read this');
    await tool(page).click();
    await menu(page).getByRole('radio', { name: 'Urgent' }).click();
    await menu(page).getByRole('switch', { name: 'Send persistent notifications' }).click();
    await expect(menu(page).getByTestId(TID.priorityRefusal)).toHaveCount(0);
    await menu(page).getByTestId(TID.priorityApply).click();
    await expect(tool(page)).toHaveAccessibleName('Message priority: Urgent, persistent notifications');
    // Send later does not carry a mark: the Attach menu says so
    await mainComposer(page).getByTestId('composer-attach').click();
    await expect(mainComposer(page).getByTestId('send-later')).toHaveAttribute('aria-disabled', 'true');
  } finally {
    await context.close();
  }
});

test('at 390 px the menu fits the screen and its buttons can be pressed', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'omar', '/t/engineering/c/dev', { viewport: PHONE, mobile: true });
  try {
    await box(page).tap();
    await tool(page).tap();
    await expect(menu(page)).toBeVisible();
    const at = await menu(page).boundingBox();
    expect(at).not.toBeNull();
    expect(at!.x).toBeGreaterThanOrEqual(0);
    expect(at!.x + at!.width).toBeLessThanOrEqual(PHONE.width);
    expect(at!.y).toBeGreaterThanOrEqual(0);
    await menu(page).getByRole('radio', { name: 'Urgent' }).tap();
    await menu(page).getByTestId(TID.priorityApply).tap();
    await expect(menu(page)).toBeHidden();
    await expect(tool(page)).toHaveAccessibleName('Message priority: Urgent');
  } finally {
    await context.close();
  }
});
