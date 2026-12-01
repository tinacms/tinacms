import { expect, type Page, test } from '@playwright/test';

const DOCUMENT = '/#/collections/post/content%2Fposts%2Fhello-world.mdx';

const title = (page: Page) => page.getByRole('textbox', { name: /^Title/ });
const statusBar = (page: Page) => page.locator('[data-slot=status-bar]');

// Answers every update itself, so no file on disk changes. Returns the bodies sent.
const fakeWrites = async (page: Page) => {
  const sent: unknown[] = [];
  await page.route('**/api/tina/content', async (route) => {
    const body = route.request().postDataJSON() as {
      op?: string;
      path?: string;
      value?: unknown;
    } | null;
    if (body?.op !== 'update') return route.continue();
    sent.push(body.value);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ path: body.path, document: body.value }),
    });
  });
  return sent;
};

// Records, after the Admin's own handler, whether the last Cmd/Ctrl+S keydown was
// default-prevented: the browser's Save page dialog opens only when it was not.
const watchSaveKey = (page: Page) =>
  page.evaluate(() => {
    const record = window as unknown as { savePrevented?: boolean };
    window.addEventListener('keydown', (event) => {
      if (event.key.toLowerCase() === 's') {
        record.savePrevented = event.defaultPrevented;
      }
    });
  });
const savePrevented = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { savePrevented?: boolean }).savePrevented
  );

const typeTitle = async (page: Page) => {
  await page.goto(DOCUMENT);
  await title(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(statusBar(page)).toContainText('Unsaved changes');
  await watchSaveKey(page);
};

test('Cmd/Ctrl+S saves the open document from a field, with the browser dialog kept shut', async ({
  page,
}) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const sent = await fakeWrites(page);
  await typeTitle(page);

  await page.keyboard.press('ControlOrMeta+s');

  await expect(statusBar(page)).toContainText('Saved');
  expect(await savePrevented(page)).toBe(true);
  expect(sent).toHaveLength(1);
  expect(problems).toEqual([]);
});

test('Cmd/Ctrl+S with the search dialog open saves nothing, and the browser dialog stays shut', async ({
  page,
}) => {
  const sent = await fakeWrites(page);
  await typeTitle(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+s');

  expect(await savePrevented(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(statusBar(page)).toContainText('Unsaved changes');
  expect(sent).toHaveLength(0);
});
