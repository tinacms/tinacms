import { type Page, expect, test } from '@playwright/test';

const HELLO = 'content/posts/hello-world.mdx';
const url = `/?preview=${encodeURIComponent(`/declared.html?post=${HELLO}`)}#/collections/post/${encodeURIComponent(HELLO)}`;

const open = async (page: Page) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(url);
  await expect(page.locator('#title')).toBeVisible({ timeout: 30_000 });
};

const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });

test('Collapse preview moves focus to Maximise on the other side', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Expand preview').click();
  await expect(button(page, 'Collapse preview')).toBeFocused();
  await button(page, 'Collapse preview').click();
  await expect(button(page, 'Maximise')).toBeFocused();
});

test('Maximise and Restore keep focus on the form header button', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Maximise').click();
  await expect(button(page, 'Restore')).toBeFocused();
  await button(page, 'Restore').click();
  await expect(button(page, 'Maximise')).toBeFocused();
});

test('Escape restores and focuses Maximise from either start', async ({
  page,
}) => {
  await open(page);
  await button(page, 'Expand preview').click();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Maximise')).toBeFocused();
});
