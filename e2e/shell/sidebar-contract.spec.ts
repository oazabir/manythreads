import { expect, test } from '@playwright/test';
import { startStack, type Stack } from '../fixtures/stack.ts';
import { openOn } from '../support/stack-browser.ts';
import type { PersonaKey } from '../support/env.ts';

/**
 * PLAN phase 3 criterion 10, second half and the exit line "the sidebar matches the contract for every persona including Lena":
 * Summaries (2) · Threads (5) · Drafts (6, only with a draft) · Chat (8) · Approvals (10) · Channels (20) · Direct messages (25) · Files (30) · Schedule (33) · Boards (36) · Projects (40) · Bots (43) ·
 * Deliveries (46) · Org chart (50) · Jobs (53), most used first (clients/web/src/shell/nav.ts, test/shell-nav.test.ts; no Meetings entry since P37-07 and no Bookmarks entry since P37-08), in exactly that
 * order for each of the seven people (a guest sees the one entry that allows guests: the channels she was granted). The sections are
 * read from the page, in DOM order, on a stack with the seed's channels.
 */
test.use({ actionTimeout: 10_000 });
test.skip(({ isMobile }) => isMobile, 'desktop layout; the phone drawer holds the same rows (e2e/shell/shell.spec.ts)');

let stack: Stack;
test.beforeAll(async () => {
  stack = await startStack({ MANYTHREADS_STACK_SEED: 'content' });
});
test.afterAll(async () => {
  await stack?.stop();
});

// every page is listed (there is no "More" row, owner 2026-12-06); Drafts shows only while there is a draft
const BEFORE_CHANNELS = ['Summaries', 'Threads', 'Chat', 'Approvals'];
const PAGES = [...BEFORE_CHANNELS, 'Files', 'Schedule', 'Boards', 'Deliveries', 'Org chart', 'Jobs'];
const CONTRACT = [...BEFORE_CHANNELS, 'channel groups', 'Direct messages', 'Files', 'Schedule', 'Boards', 'Projects', 'Bots', 'Deliveries', 'Org chart', 'Jobs'];

const PEOPLE: ReadonlyArray<[PersonaKey, string[]]> = [
  ['omar', CONTRACT],
  ['nadia', CONTRACT],
  ['rafi', CONTRACT],
  ['priya', CONTRACT],
  ['sameera', CONTRACT],
  ['tariq', CONTRACT],
  ['lena', ['channel groups']],
];

for (const [key, expected] of PEOPLE) {
  test(`${key}: the sidebar is the contract, in order${key === 'lena' ? ' (guest: the granted channels only)' : ''}`, async ({ browser, playwright }) => {
    const { page, context } = await openOn(browser, playwright, stack, key, '/');
    try {
      const sidebar = page.locator('[data-landmark="sidebar"]');
      await expect(sidebar).toBeVisible();
      // the channel groups and, for a member, the team's sections have arrived
      await expect(sidebar.locator('.channel-groups .group').first()).toBeVisible();
      const sections = await sidebar.locator(':scope > *').evaluateAll((children) =>
        children.flatMap((el) => {
          if (el.classList.contains('channel-groups')) return ['channel groups'];
          if (el.classList.contains('sec-row')) return [(el.querySelector('.sec')?.textContent ?? '').trim().replace(/\s+/g, ' ').replace(/(No conversations yet|No projects yet|No bots yet)$/, '').trim()];
          if (el.classList.contains('it') && !el.classList.contains('dm-new-btn')) return [(el.querySelector('.it-label')?.textContent ?? '').trim()];
          return []; // the rows and the "New message" button that belong to Direct messages; the Bots rows
        }),
      );
      expect(sections).toEqual(expected);
      // the order is also the `order` of the contract entries (2, 5, 6, 8, 10, 20, 25, 30, 33, 36, 40, 43, 46, 50, 53), so a persona-specific reordering cannot hide here
      const channelGroupsAt = await sidebar.locator(':scope > *').evaluateAll((els) => els.findIndex((e) => e.classList.contains('channel-groups')));
      // a member's list has a dividing line (hr) above Channels, then the four entries above it
      expect(channelGroupsAt).toBe(key === 'lena' ? 0 : BEFORE_CHANNELS.length + 1);
    } finally {
      await context.close();
    }
  });
}

test('priya (two teams): the second team has the same contract', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'priya', '/t/marketing/threads');
  try {
    const sidebar = page.locator('[data-landmark="sidebar"]');
    await expect(sidebar.locator('.channel-groups .group').first()).toBeVisible();
    const labels = await sidebar.locator(':scope > .it').evaluateAll((els) => els.filter((e) => !e.classList.contains('dm-new-btn')).map((e) => ((e.querySelector('.it-label')?.textContent ?? '').trim())));
    expect(labels).toEqual(PAGES);
    await expect(sidebar.locator(':scope > .sec-row > .sec')).toHaveText([/^Direct messages/, /^Projects/, /^Bots/]);
    // this seed has no bot of its own: the Bots section lists the workspace Brain alone (the roster spec covers a team that has one of its own)
    await expect(sidebar.locator(':scope > .sec-row > .sec').nth(2)).not.toContainText('No bots yet');
    await expect(sidebar.getByTestId('sidebar-bot')).toHaveText(['Brain']);
  } finally {
    await context.close();
  }
});

test('there is no More row, and every top-level row (page or section) has an icon in one column and one text size', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'nadia', '/t/engineering/threads');
  try {
    const sidebar = page.locator('[data-landmark="sidebar"]');
    await expect(sidebar.locator('.channel-groups .group').first()).toBeVisible();
    await expect(sidebar.getByTestId('nav-more')).toHaveCount(0);
    for (const label of ['Org chart', 'Jobs', 'Deliveries']) await expect(sidebar.locator(':scope > a.it', { hasText: label })).toBeVisible();
    // the rows: pages and the four sections; each has an `.ic` and the same font size, and the icons share one x
    const rows = await sidebar.locator(':scope > a.it, :scope > .sec-row > .sec, :scope > .channel-groups > .sec-row > .sec').evaluateAll((els) =>
      els.map((e) => ({
        text: (e.querySelector('.it-label')?.textContent ?? '').trim(),
        size: getComputedStyle(e).fontSize,
        icon: e.querySelector('.ic svg') ? Math.round(e.querySelector('.ic')!.getBoundingClientRect().left) : null,
      })),
    );
    expect(rows.map((r) => r.text)).toEqual(expect.arrayContaining(['Summaries', 'Channels', 'Direct messages', 'Projects', 'Bots']));
    expect(new Set(rows.map((r) => r.size)).size).toBe(1);
    expect(rows.filter((r) => r.icon === null).map((r) => r.text)).toEqual([]);
    expect(new Set(rows.map((r) => r.icon)).size).toBe(1);
  } finally {
    await context.close();
  }
});

test('Direct messages lists the people already talked to, and "More" lists the rest of the team', async ({ browser, playwright }) => {
  const { page, context } = await openOn(browser, playwright, stack, 'nadia', '/t/engineering/threads');
  try {
    const sidebar = page.locator('[data-landmark="sidebar"]');
    const more = sidebar.getByTestId('dm-more');
    await expect(more).toBeVisible();
    const toggle = sidebar.getByTestId('dm-more-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sidebar.getByTestId('dm-contact')).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    // a colleague with no conversation yet is listed, and a click opens the conversation with them
    const first = sidebar.getByTestId('dm-contact').first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(page).toHaveURL(/\/t\/engineering\/dm\//);
  } finally {
    await context.close();
  }
});
