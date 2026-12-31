import { expect, type Page, test } from '@playwright/test';
import {
  ADMIN_INDEX,
  enterEditMode,
  waitForAdminShell,
} from './utils/admin-helpers';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (
      window as unknown as { __TINA_FIXTURE_MEDIA_ERRORS__: boolean }
    ).__TINA_FIXTURE_MEDIA_ERRORS__ = true;
  });
  await page.goto(`${ADMIN_INDEX}#/screens/media_manager`);
  await waitForAdminShell(page);
  await enterEditMode(page);
  await expect(page.getByText('prebuilt-fixture-media.png')).toBeVisible();
});

async function showUploadErrors(page: Page) {
  await page.locator('input[type=file]').setInputFiles([
    {
      name: 'example.png',
      mimeType: 'image/png',
      buffer: Buffer.from('image'),
    },
    { name: 'bad.txt', mimeType: 'text/plain', buffer: Buffer.from('text') },
  ]);
  await expect(
    page.getByRole('dialog', { name: 'Upload Failed' })
  ).toBeVisible();
}

test('keyboard focus stays in the top dialog and the other message remains', async ({
  page,
}, testInfo) => {
  await showUploadErrors(page);
  const topScreenshot = testInfo.outputPath('upload-failed.png');
  await page.screenshot({ animations: 'disabled', path: topScreenshot });
  await testInfo.attach('upload-failed', {
    path: topScreenshot,
    contentType: 'image/png',
  });
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('dialog', { name: 'Upload Failed' }).locator(':focus')
    ).toHaveCount(1);
  }
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Uploaded but not shown' })
  ).toContainText('Saved file: example.png');
  const lowerScreenshot = testInfo.outputPath('uploaded-but-not-shown.png');
  await page.screenshot({ animations: 'disabled', path: lowerScreenshot });
  await testInfo.attach('uploaded-but-not-shown', {
    path: lowerScreenshot,
    contentType: 'image/png',
  });
});

test('double clicking the top close button leaves the covered message', async ({
  page,
}) => {
  await showUploadErrors(page);
  await page
    .getByRole('dialog', { name: 'Upload Failed' })
    .getByRole('button', { name: 'Close dialog' })
    .dblclick({ delay: 100 });
  await expect(
    page.getByRole('dialog', { name: 'Uploaded but not shown' })
  ).toContainText('Saved file: example.png');
});

test('a branch creation error can be closed with the keyboard', async ({
  page,
}) => {
  await page.locator('input[type=file]').setInputFiles({
    name: 'branch.png',
    mimeType: 'image/png',
    buffer: Buffer.from('image'),
  });
  const dialog = page.getByRole('dialog', { name: 'Branch creation failed' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
});
