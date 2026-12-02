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
  await expect(statusBar(page)).toContainText('Unsaved');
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

// Holds each update until `release` runs, so a test can act mid-save.
const holdWrites = async (page: Page) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/tina/content', async (route) => {
    const body = route.request().postDataJSON() as {
      op?: string;
      path?: string;
      value?: unknown;
    } | null;
    if (body?.op !== 'update') return route.continue();
    await gate;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ path: body.path, document: body.value }),
    });
  });
  return () => release();
};

test('at 390px a hardware Ctrl/Cmd+S saves, Save reads Saving inside the form bar, and the note fits above it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await holdWrites(page);
  await typeTitle(page);
  await page.keyboard.press('ControlOrMeta+s');
  const bar = page.locator('[data-slot=form-bar]');
  const saving = bar.getByRole('button', { name: 'Saving' });
  await expect(saving).toBeVisible();
  const [button, barBox] = [
    await saving.boundingBox(),
    await bar.boundingBox(),
  ];
  expect(button && barBox).toBeTruthy();
  if (button && barBox) {
    expect(button.x + button.width).toBeLessThanOrEqual(
      barBox.x + barBox.width
    );
  }
  await title(page).focus();
  await page.keyboard.type('?');
  release();
  const note = page
    .locator('[data-slot=toast]')
    .filter({ hasText: 'Changes made while saving' });
  await expect(note).toBeVisible();
  // Sonner slides the toast in from below; measure once it has settled.
  await expect
    .poll(async () => {
      const [noteBox, barBox] = [
        await note.boundingBox(),
        await bar.boundingBox(),
      ];
      return noteBox && barBox ? barBox.y - (noteBox.y + noteBox.height) : -1;
    })
    .toBeGreaterThanOrEqual(-1);
  const [noteBox, barAfter] = [
    await note.boundingBox(),
    await bar.boundingBox(),
  ];
  if (noteBox && barAfter) {
    expect(noteBox.y + noteBox.height).toBeLessThanOrEqual(barAfter.y + 1);
    expect(noteBox.x).toBeGreaterThanOrEqual(0);
    expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(390);
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390);
});

test('Cmd/Ctrl+S inside the preview iframe stays the browser’s and saves nothing (preview keys are out of scope)', async ({
  page,
}) => {
  const sent = await fakeWrites(page);
  await typeTitle(page);
  const preview = page.frameLocator('iframe[title="Preview"]');
  await preview.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(0);
  await expect(statusBar(page)).toContainText('Unsaved changes');
  await expect(title(page)).toHaveValue(/!$/);
});

test('Cmd/Ctrl+S saves from inside the rich-text field', async ({ page }) => {
  const sent = await fakeWrites(page);
  await page.goto(DOCUMENT);
  const body = page.getByRole('textbox', { name: /^Body/ });
  await body.click();
  await body.pressSequentially('More. ');
  await expect(statusBar(page)).toContainText('Unsaved');
  await watchSaveKey(page);
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => sent.length).toBe(1);
  expect(await savePrevented(page)).toBe(true);
});

test('Cmd/Ctrl+S saves with nothing focused after drilling into a block', async ({
  page,
}) => {
  const sent = await fakeWrites(page);
  await typeTitle(page);
  await page.getByText('Hero', { exact: true }).click();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  });
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => sent.length).toBe(1);
  expect(await savePrevented(page)).toBe(true);
});

// Holds only the first update, so "Save again" lands at once.
const holdFirstWrite = async (page: Page) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let seen = 0;
  await page.route('**/api/tina/content', async (route) => {
    const body = route.request().postDataJSON() as {
      op?: string;
      path?: string;
      value?: unknown;
    } | null;
    if (body?.op !== 'update') return route.continue();
    seen += 1;
    if (seen === 1) await gate;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ path: body.path, document: body.value }),
    });
  });
  return () => release();
};

for (const how of ['a click', 'Tab and Enter'] as const) {
  test(`after a fast "Save again" by ${how}, focus ends on Save once the note has gone`, async ({
    page,
  }) => {
    const release = await holdFirstWrite(page);
    await typeTitle(page);
    await page.keyboard.press('ControlOrMeta+s');
    const bar = page.locator('[data-slot=form-bar]');
    await expect(bar.getByRole('button', { name: 'Saving' })).toBeVisible();
    await title(page).focus();
    await page.keyboard.type('?');
    release();
    const again = page.getByRole('button', { name: 'Save again' });
    await expect(again).toBeVisible();
    if (how === 'a click') {
      await again.click();
    } else {
      await again.focus();
      await page.keyboard.press('Enter');
    }
    await expect(again).toHaveCount(0);
    await expect(statusBar(page)).toContainText('Saved');
    await page.waitForTimeout(1500);
    const save = bar.getByRole('button', { name: 'Save' });
    await expect(save).toBeFocused();
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toHaveCSS('opacity', '1');
    await expect(save).toHaveCSS('background-color', /\/ 0?\.45\)|0\.45\)/);
    if (how === 'Tab and Enter') {
      expect(
        await save.evaluate((node) => node.matches(':focus-visible'))
      ).toBe(true);
      await expect(save).toHaveCSS('box-shadow', /0px 0px 0px [1-9]\d*px/);
    }
    await page.keyboard.press('Tab');
    await expect(save).not.toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(save).not.toBeFocused();
  });
}

test('during Save All the open document’s Save reads Saving at full strength', async ({
  page,
}) => {
  const release = await holdWrites(page);
  await typeTitle(page);
  await page.getByRole('button', { name: /^Save all/ }).click();
  const saving = page
    .locator('[data-slot=form-bar]')
    .getByRole('button', { name: 'Saving' });
  await expect(saving).toBeVisible();
  await expect(saving).toHaveCSS('opacity', '1');
  release();
});

test('double-clicking "Save again" ends with focus on Save', async ({
  page,
}) => {
  const release = await holdFirstWrite(page);
  await typeTitle(page);
  await page.keyboard.press('ControlOrMeta+s');
  const bar = page.locator('[data-slot=form-bar]');
  await expect(bar.getByRole('button', { name: 'Saving' })).toBeVisible();
  await title(page).focus();
  await page.keyboard.type('?');
  release();
  await page.getByRole('button', { name: 'Save again' }).dblclick();
  await expect(statusBar(page)).toContainText('Saved');
  await page.waitForTimeout(1500);
  await expect(bar.getByRole('button', { name: 'Save' })).toBeFocused();
});

test('two quick Enter presses on "Save again" end with focus on Save', async ({
  page,
}) => {
  const release = await holdFirstWrite(page);
  await typeTitle(page);
  await page.keyboard.press('ControlOrMeta+s');
  const bar = page.locator('[data-slot=form-bar]');
  await expect(bar.getByRole('button', { name: 'Saving' })).toBeVisible();
  await title(page).focus();
  await page.keyboard.type('?');
  release();
  const again = page.getByRole('button', { name: 'Save again' });
  await again.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(statusBar(page)).toContainText('Saved');
  await page.waitForTimeout(1500);
  await expect(bar.getByRole('button', { name: 'Save' })).toBeFocused();
});

test('Tab from Title to "Save again" and Enter: focus ends on Save after an instant second save', async ({
  page,
}) => {
  const release = await holdFirstWrite(page);
  await typeTitle(page);
  await page.keyboard.press('ControlOrMeta+s');
  const bar = page.locator('[data-slot=form-bar]');
  await expect(bar.getByRole('button', { name: 'Saving' })).toBeVisible();
  await title(page).focus();
  await page.keyboard.type('?');
  release();
  const again = page.getByRole('button', { name: 'Save again' });
  await expect(again).toBeVisible();
  await title(page).focus();
  for (let presses = 0; presses < 80; presses += 1) {
    if (await again.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press('Tab');
  }
  await expect(again).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(statusBar(page)).toContainText('Saved');
  await page.waitForTimeout(1500);
  await expect(bar.getByRole('button', { name: 'Save' })).toBeFocused();
});
