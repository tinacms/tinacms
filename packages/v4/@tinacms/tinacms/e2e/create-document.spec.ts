import { promises as fs } from 'node:fs';
import path from 'node:path';
import { expect, type Page, test } from '@playwright/test';

const POSTS = path.resolve('playground/content/posts');
const TEMPLATES = path.resolve('playground/content/templates');

test.describe.configure({ mode: 'serial' });

const openNewDocument = async (page: Page, collection: string) => {
  await page.goto(`/#/collections/${collection}?max`);
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Document' }).click();
  return page.getByRole('dialog', { name: /^New document in/ });
};

test('creates a post: nothing on disk until Save, then the file survives a reload', async ({
  page,
}) => {
  const file = path.join(POSTS, 'e2e-created.mdx');
  try {
    const dialog = await openNewDocument(page, 'post');
    await dialog
      .getByRole('textbox', { name: 'File name' })
      .fill('e2e-created');
    await dialog.getByRole('button', { name: 'Create document' }).click();

    const title = page.getByLabel(/^Title\b/);
    await expect(title).toBeVisible();
    await expect(fs.access(file)).rejects.toThrow();
    await title.fill('Created in the browser');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(() =>
        fs.access(file).then(
          () => true,
          () => false
        )
      )
      .toBe(true);

    await page.reload();
    await expect(page.getByLabel(/^Title\b/)).toHaveValue(
      'Created in the browser'
    );
  } finally {
    await fs.rm(file, { force: true });
  }
});

test('a saved new post appears in the table, the navigator and Recent documents without a reload', async ({
  page,
}) => {
  const file = path.join(POSTS, 'e2e-listed.mdx');
  try {
    // Visit Home first so the collection lists are already cached before the create.
    await page.goto('/#/');
    const collections = page
      .getByRole('main')
      .getByRole('region', { name: /^Collections/ });
    await collections
      .getByRole('button', { name: 'Posts', exact: true })
      .click();
    await expect(page).toHaveURL(/#\/collections\/post\?max$/);

    await page.getByRole('button', { name: 'New', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Document' }).click();
    const dialog = page.getByRole('dialog', { name: /^New document in/ });
    await dialog.getByRole('textbox', { name: 'File name' }).fill('e2e-listed');
    await dialog.getByRole('button', { name: 'Create document' }).click();

    await page
      .getByRole('textbox', { name: /^Title\b/ })
      .fill('Listed everywhere');
    const save = page.getByRole('button', { name: 'Save', exact: true });
    await save.click();
    await expect
      .poll(async () => {
        try {
          await fs.access(file);
          return true;
        } catch {
          return false;
        }
      })
      .toBe(true);
    await expect(save).toBeDisabled();

    await page
      .getByRole('navigation', { name: 'Location' })
      .getByRole('button', { name: 'Posts' })
      .click();
    const tableRow = page
      .getByRole('region', { name: 'Posts documents' })
      .getByRole('row', { name: /Listed everywhere/ });
    await expect(tableRow).toBeVisible();
    await expect(tableRow).not.toContainText('Unsaved');

    await page.getByRole('button', { name: 'Restore' }).click();
    const navigatorList = page
      .getByRole('complementary', { name: 'Navigator' })
      .getByRole('list', { name: 'Posts documents' });
    await expect(
      navigatorList.getByRole('button', {
        name: 'e2e-listed.mdx',
        exact: true,
      })
    ).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Content' })
      .getByRole('button', { name: 'Home' })
      .click();
    const recentRow = page
      .getByRole('main')
      .getByRole('region', { name: 'Recent documents' })
      .getByRole('list', { name: 'Recent documents' })
      .getByRole('button', { name: /^Listed everywhere/ });
    await expect(recentRow).toBeVisible();
    await expect(recentRow).not.toContainText('Unsaved');
  } finally {
    await fs.rm(file, { force: true });
  }
});

test('creates a document from a template: _template is the first key on disk and the fields reload', async ({
  page,
}) => {
  const file = path.join(TEMPLATES, 'e2e-notice.mdx');
  try {
    const dialog = await openNewDocument(page, 'templates');
    await dialog.getByRole('combobox', { name: 'Template' }).click();
    await page.getByRole('option', { name: 'Announcement' }).click();
    await dialog.getByRole('textbox', { name: 'File name' }).fill('e2e-notice');
    await dialog.getByRole('button', { name: 'Create document' }).click();

    const headline = page.getByLabel(/^Headline\b/);
    await headline.fill('Hello from e2e');
    await expect(page.getByLabel(/^Title\b/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect
      .poll(() =>
        fs.access(file).then(
          () => true,
          () => false
        )
      )
      .toBe(true);

    const [firstKey] = (await fs.readFile(file, 'utf8'))
      .split('\n')
      .slice(1, 2);
    expect(firstKey).toBe('_template: announcement');

    await page.reload();
    await expect(page.getByLabel(/^Headline\b/)).toHaveValue('Hello from e2e');
  } finally {
    await fs.rm(file, { force: true });
  }
});

test('on a phone the dialog, the Template list and the name box fit the screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto('/#/collections/templates?max');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Document' }).click();
  const dialog = page.getByRole('dialog', { name: /^New document in/ });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('combobox', { name: 'Template' }).click();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  const box = await list.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
  }
  await page.getByRole('option', { name: 'Article' }).click();

  const name = dialog.getByRole('textbox', { name: 'File name' });
  await name.fill('phone');
  const [nameBox, extensionBox] = await Promise.all([
    name.boundingBox(),
    dialog.getByText('.mdx').boundingBox(),
  ]);
  expect(
    nameBox && extensionBox ? Math.abs(nameBox.y - extensionBox.y) : 99
  ).toBeLessThan(nameBox ? nameBox.height : 99);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('on a phone a list of twelve templates scrolls inside the screen and reaches the last one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await page.goto('/#/collections/variants?max');
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Document' }).click();
  const dialog = page.getByRole('dialog', { name: /^New document in/ });
  await dialog.getByRole('combobox', { name: 'Template' }).click();

  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  const box = await list.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
  }
  const scrolls = await page
    .locator('[data-slot="select-content"], [role="listbox"]')
    .evaluateAll((nodes) =>
      nodes.some((node) => node.scrollHeight > node.clientHeight + 1)
    );
  expect(scrolls).toBe(true);

  await page
    .getByRole('option', { name: 'Variant 12' })
    .scrollIntoViewIfNeeded();
  await page.getByRole('option', { name: 'Variant 12' }).click();
  await expect(
    dialog.getByRole('combobox', { name: 'Template' })
  ).toContainText('Variant 12');
});

test('inside a folder with a long name the New menu keeps "Document" and "Folder" whole and truncates the hint', async ({
  page,
}) => {
  const name = 'engineering-onboarding-guides-for-new-starters';
  const folder = path.join(POSTS, name);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(
    path.join(folder, 'welcome.mdx'),
    '---\ntitle: Welcome\n---\n\nBody.\n'
  );
  try {
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/#/collections/post/folder/${name}?max`);
      await page.getByRole('button', { name: 'New', exact: true }).click();
      for (const label of ['Document', 'Folder']) {
        const item = page.getByRole('menuitem', { name: new RegExp(label) });
        await expect(item).toBeVisible();
        const text = item.getByText(label, { exact: true });
        const { clipped, hintClipped } = await text.evaluate((node) => {
          const hint = node.nextElementSibling;
          return {
            clipped: node.scrollWidth > node.clientWidth,
            hintClipped: hint ? hint.scrollWidth > hint.clientWidth : false,
          };
        });
        expect(clipped, `${label} at ${width}px`).toBe(false);
        expect(hintClipped, `hint of ${label} at ${width}px`).toBe(true);
      }
      await page.keyboard.press('Escape');
    }
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
