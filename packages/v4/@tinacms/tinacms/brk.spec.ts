import { expect, type Page, test } from '@playwright/test';
const PROTECTED =
  '/branches.html?docs=1&protected=1&save=slow&create=slow#/collections/post/content%2Fposts%2Fpost-01.mdx';
const startBranchSave = async (page: Page) => {
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  await page
    .locator('[data-slot=form-bar]')
    .getByRole('button', { name: /^Save to (new )?branch/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Save to a new branch' });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  return page.getByRole('region', { name: 'Save progress' });
};
const discard = async (page: Page) => {
  await page.getByRole('button', { name: 'Document actions' }).click();
  await page.getByRole('menuitem', { name: /Discard unsaved edits/ }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
};
const makeBranch = async (page: Page, name: string) => {
  await page.getByRole('button', { name: /^Branch:/ }).click();
  await page.getByRole('button', { name: 'New branch', exact: true }).click();
  await page.getByRole('searchbox', { name: 'New branch name' }).fill(name);
  await page
    .getByRole('button', { name: 'Create branch' })
    .click({ timeout: 5000 });
  await page.keyboard.press('Escape');
};
const rect = (l: ReturnType<Page['locator']>) =>
  l.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom) };
  });
const gap = async (
  toast: ReturnType<Page['locator']>,
  card: ReturnType<Page['locator']>
) => (await rect(toast)).bottom - (await rect(card)).top;

for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
  { width: 900, height: 700 },
]) {
  test(`A ${vp.width}: toast showing on Home, then back to the document (card moves up)`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    await page.goto(PROTECTED);
    const card = await startBranchSave(page);
    await expect(card).toContainText('Saved to a new branch', {
      timeout: 12000,
    });
    await discard(page);
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
    await makeBranch(page, 'cms/a');
    const toast = page.locator('[data-slot=toast]').first();
    await expect(toast).toContainText('cms/a', { timeout: 6000 });
    console.log(
      vp.width,
      'A home card',
      await rect(card),
      'cls',
      await card.getAttribute('class'),
      'gap',
      await gap(toast, card)
    );
    await page.goBack();
    await expect(page.getByRole('textbox', { name: /^Title/ })).toBeVisible();
    await expect(toast).toBeVisible();
    await page.waitForTimeout(600);
    console.log(
      vp.width,
      'A doc card',
      await rect(card),
      'cls',
      await card.getAttribute('class'),
      'gap',
      await gap(toast, card)
    );
    expect(await gap(toast, card)).toBeLessThanOrEqual(0);
  });
  test(`B ${vp.width}: toast above card on the document, then Home (card moves down)`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    await page.goto(PROTECTED);
    const card = await startBranchSave(page);
    await expect(card).toContainText('Saved to a new branch', {
      timeout: 12000,
    });
    await discard(page);
    await makeBranch(page, 'cms/b');
    const toast = page.locator('[data-slot=toast]').first();
    await expect(toast).toContainText('cms/b', { timeout: 6000 });
    await page.waitForTimeout(400);
    console.log(
      vp.width,
      'B doc card',
      await rect(card),
      'cls',
      await card.getAttribute('class'),
      'gap',
      await gap(toast, card)
    );
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
    await page.waitForTimeout(600);
    const g = await gap(toast, card);
    console.log(
      vp.width,
      'B home card',
      await rect(card),
      'cls',
      await card.getAttribute('class'),
      'gap',
      g
    );
    expect(g).toBeLessThanOrEqual(0);
    expect(g).toBeGreaterThan(-40);
  });
}
