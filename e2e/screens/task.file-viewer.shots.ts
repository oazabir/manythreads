import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * The file viewer on the live site (P41). Uploads a few files into the signed-in person's own Personal space (nobody else sees them), opens each
 * in the right panel, takes pictures, and deletes what it uploaded.
 * Credentials come from the environment only (OMAR_EMAIL / OMAR_PASSWORD; `source ~/manythreads.passwords.env`).
 * Run: pnpm -C e2e exec playwright test -c screens/task.config.ts task.file-viewer.shots.ts --retries=0 --workers=1
 * Output: <MANYTHREADS_TASK_SHOTS_DIR>/fv-*.png.
 */
const BASE = (process.env['MANYTHREADS_LIVE_URL'] ?? process.env['MANYTHREADS_URL'] ?? '').replace(/\/+$/, '');
if (!BASE) throw new Error('set MANYTHREADS_URL to the address of the site to check');
const OUT = process.env['MANYTHREADS_TASK_SHOTS_DIR'] ?? join(import.meta.dirname, '..', '..', 'temp', 'screenshots');
const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'files');
const T = { timeout: 30_000 };
const PREFIX = 'viewer-check-';
/** `FV_ONLY=sample.pdf` looks at one file. */
const ONLY = process.env['FV_ONLY'] ?? '';

const fixture = (name: string): Buffer => readFileSync(join(FIXTURES, name));
const FILES: ReadonlyArray<{ name: string; mimeType: string; buffer: () => Buffer; ready: string }> = [
  // the page links to a heading of its own and to a file beside it (P41-04)
  { name: 'notes.md', mimeType: 'text/markdown', buffer: () => Buffer.concat([fixture('page.md'), Buffer.from(`\n## Next steps\n\nSee [the code](${PREFIX}sample.ts) and [the top](#week-37).\n`)]), ready: '[data-testid="file-viewer"][data-viewer="markdown"]' },
  { name: 'sample.pdf', mimeType: 'application/pdf', buffer: () => fixture('sample.pdf'), ready: '[data-testid="pdf-canvas"][data-rendered="1"]' },
  // Office files are shown as the PDF the converter makes of them (P41-05)
  { name: 'report.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: () => fixture('report.docx'), ready: '[data-testid="pdf-canvas"][data-rendered="1"]' },
  { name: 'signups.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: () => fixture('signups.xlsx'), ready: '[data-testid="pdf-canvas"][data-rendered="1"]' },
  { name: 'release.pptx', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', buffer: () => fixture('release.pptx'), ready: '[data-testid="pdf-canvas"][data-rendered="1"]' },
  { name: 'sample.ts', mimeType: 'text/plain', buffer: () => fixture('sample.ts'), ready: '[data-testid="viewer-code"] .cl' },
  { name: 'LICENSE', mimeType: 'application/octet-stream', buffer: () => Buffer.from('Permission is hereby granted, free of charge, to any person obtaining a copy of this software.\n'.repeat(12)), ready: '[data-testid="viewer-code"] .cl' },
  { name: 'signups.csv', mimeType: 'text/csv', buffer: () => fixture('signups.csv'), ready: '[data-testid="file-viewer"][data-viewer="csv"]' },
];

async function signIn(browser: Browser): Promise<Page> {
  const email = process.env['OMAR_EMAIL'] ?? '';
  const password = process.env['OMAR_PASSWORD'] ?? '';
  if (!email || password.length < 8) throw new Error('OMAR_EMAIL / OMAR_PASSWORD are not set (source ~/manythreads.passwords.env)');
  // No trace, no video: the password is typed into the form.
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  // a press or a wait that cannot succeed must fail on its own, while there is still a page to clean up with
  page.setDefaultTimeout(T.timeout);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/\/sign-in/, T);
  return page;
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => console.log(`[fv] ${name}: a request was still open after 10 s`));
  await page.evaluate(() => document.fonts.ready);
  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: join(OUT, `${name}.png`), animations: 'disabled' });
}

/** Removes every file this spec put into `Notes`, now or in an earlier run. */
async function cleanUp(page: Page): Promise<number> {
  const cookies = await page.context().cookies();
  // over https the cookie carries the `__Host-` prefix
  const csrf = (cookies.find((c) => c.name === '__Host-manythreads_csrf') ?? cookies.find((c) => c.name === 'manythreads_csrf'))?.value ?? '';
  const res = await page.request.get('/api/me/files/tree?path=Notes');
  const { entries } = (await res.json()) as { entries: Array<{ name: string; fileId: string | null }> };
  const mine = entries.filter((e) => e.name.startsWith(PREFIX) && e.fileId);
  let removed = 0;
  for (const e of mine) {
    const gone = await page.request.delete(`/api/me/files/${e.fileId ?? ''}`, { headers: { 'x-csrf-token': csrf, origin: new URL(BASE).origin } });
    // report and go on: a failed removal must not hide what the test itself found
    if (!gone.ok()) console.log(`[fv] could not delete ${e.name}: ${gone.status()} ${(await gone.text()).slice(0, 300)}`);
    else removed += 1;
  }
  return removed;
}

test('the file viewer on the live site', async ({ browser }) => {
  test.setTimeout(300_000);
  const page = await signIn(browser);
  // what the browser itself complains about, with addresses cut to their path
  const say = (text: string): void => console.log(`[fv] browser: ${text.replaceAll(BASE, '').slice(0, 300)}`);
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') say(m.text()); });
  page.on('pageerror', (e) => say(e.message));
  page.on('response', (r) => { if (r.status() >= 400 || /pdf/i.test(r.url())) say(`${r.status()} ${r.headers()['content-type'] ?? ''} ${r.url()}`); });
  page.on('requestfailed', (r) => say(`failed ${r.url()} ${r.failure()?.errorText ?? ''}`));
  try {
    await page.goto('/files?path=Notes');
    // what an earlier run left behind would be opened in place of this run's files
    console.log(`[fv] removed ${await cleanUp(page)} leftover files`);
    await page.reload();
    await expect(page.getByTestId('upload')).toBeEnabled(T);
    await page.getByTestId('upload-input').setInputFiles(FILES.map((f) => ({ name: PREFIX + f.name, mimeType: f.mimeType, buffer: f.buffer() })));
    try {
      for (const f of FILES) await expect(page.getByTestId('file-row').filter({ hasText: PREFIX + f.name }).first()).toBeVisible(T);
    } catch (err) {
      await shoot(page, 'fv-upload-failed');
      console.log(`[fv] screen says: ${(await page.getByTestId('files-screen').innerText()).slice(0, 1500)}`);
      throw err;
    }
    for (const f of FILES.filter((x) => !ONLY || x.name === ONLY)) {
      await page.goto(`/files?path=Notes&panel=${encodeURIComponent(`file:~me/Notes/${PREFIX}${f.name}`)}`);
      const panel = page.getByTestId('file-preview');
      await expect(panel).toBeVisible(T);
      await expect(panel.locator(f.ready).first()).toBeVisible(T);
      await page.getByTestId('panel-expand').click();
      await expect(panel.locator(f.ready).first()).toBeVisible(T);
      await shoot(page, `fv-${f.name.replace(/\W+/g, '-')}`);
      console.log(`[fv] ${f.name}: ${await panel.getByTestId('file-viewer').getAttribute('data-viewer')}`);
      if (f.name === 'notes.md') {
        await panel.getByRole('link', { name: 'the code' }).click();
        await expect(page.getByTestId('file-preview').locator('[data-testid="viewer-code"] .cl').first()).toBeVisible(T);
        await shoot(page, 'fv-markdown-link');
        console.log('[fv] the link in notes.md opened the other file');
      }
    }
  } finally {
    console.log(`[fv] removed ${await cleanUp(page)} test files`);
    await page.context().close();
  }
});
