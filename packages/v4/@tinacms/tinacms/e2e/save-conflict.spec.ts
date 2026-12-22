import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import { formColumn } from './form-column';

// No other spec writes this document.
const PATH = 'content/global/site.json';
const FILE = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../playground',
  PATH
);

let original: string;

test.beforeAll(async () => {
  original = await fs.readFile(FILE, 'utf8');
});

test.afterAll(async () => {
  await fs.writeFile(FILE, original);
});

test('a save is refused when the file changed since the document opened', async ({
  page,
}) => {
  await page.goto(`/#/collections/global/${encodeURIComponent(PATH)}`);
  const siteName = formColumn(page).getByRole('textbox', { name: 'Site name' });
  await expect(siteName).toHaveValue('Playground Blog');
  await siteName.fill('My title');

  const outside = original.replace('Playground Blog', 'Outside title');
  await fs.writeFile(FILE, outside);
  await formColumn(page)
    .getByRole('button', { name: 'Save', exact: true })
    .click();

  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(siteName).toHaveValue('Outside title');
  expect(await fs.readFile(FILE, 'utf8')).toBe(outside);
});
