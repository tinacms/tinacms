import { expect, type Page, test } from '@playwright/test';

const DOCUMENT =
  '/branches.html?docs=1&fail=branch-gone#/collections/post/content%2Fposts%2Fpost-01.mdx';

// The save fails with `branch-not-found`: the deleted dialog opens over a toast
// whose action reopens it. Escape closes the first one, so focus is back on Save.
const failSaveThenClose = async (page: Page) => {
  await page.goto(DOCUMENT);
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  await page
    .locator('[data-slot=form-bar]')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await expect(
    page.getByRole('dialog', { name: 'feature/news was deleted' })
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  return page
    .locator('[data-slot=toast]')
    .getByRole('button', { name: 'Save to new branch' });
};

for (const how of ['a click', 'Enter'] as const) {
  test(`the toast action opens the deleted dialog with focus in the name field and Tab kept inside, by ${how}`, async ({
    page,
  }) => {
    const action = await failSaveThenClose(page);
    if (how === 'Enter') {
      await action.focus();
      await page.keyboard.press('Enter');
    } else {
      await action.click();
    }
    const dialog = page.getByRole('dialog', {
      name: 'feature/news was deleted',
    });
    const field = dialog.getByRole('textbox', { name: /New branch name/ });
    await expect(field).toBeFocused();
    await page.waitForTimeout(300);
    await expect(field).toBeFocused();
    for (let step = 0; step < 4; step += 1) {
      await page.keyboard.press('Tab');
      await expect
        .poll(() =>
          page.evaluate(() => {
            const active = document.activeElement;
            return `${active?.tagName} ${active?.closest('[role=dialog]') ? 'in' : 'out'}`;
          })
        )
        .toMatch(/ in$/);
    }
  });
}

const PROTECTED =
  '/branches.html?docs=1&protected=1&create=slow#/collections/post/content%2Fposts%2Fpost-01.mdx';

const startBranchSave = async (page: Page, save?: string) => {
  if (save)
    await page.goto(PROTECTED.replace('&create', `&save=${save}&create`));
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

// A branch made from the switcher gets ready 2.5s later, and its toast shows while the save runs.
const makeBranchFirst = async (page: Page) => {
  await page.getByRole('button', { name: /^Branch:/ }).click();
  await page.getByRole('button', { name: 'New branch', exact: true }).click();
  await page
    .getByRole('searchbox', { name: 'New branch name' })
    .fill('cms/toast');
  await page.getByRole('button', { name: 'Create branch' }).click();
  await page.keyboard.press('Escape');
};

const rect = (locator: ReturnType<Page['locator']>) =>
  locator.evaluate((element) => {
    const { top, bottom, left, right } = element.getBoundingClientRect();
    return { top, bottom, left, right };
  });

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]) {
  test(`shows the card in the corner at ${viewport.width}px, clear of the Status bar and under every toast`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(PROTECTED.replace('&create', '&save=slow&create'));
    await makeBranchFirst(page);
    const card = await startBranchSave(page);
    await expect(card).toBeVisible();
    const toggle = card.getByRole('button', { name: 'Save progress details' });
    await expect(toggle).toHaveAttribute(
      'aria-expanded',
      viewport.width < 768 ? 'false' : 'true'
    );
    if (viewport.width < 768) await toggle.click();
    await expect(card.getByRole('listitem')).toHaveCount(3);
    const box = await rect(card);
    const bar = await rect(
      page.getByRole('contentinfo', { name: 'Status bar' })
    );
    expect(box.bottom).toBeLessThanOrEqual(bar.top);
    expect(box.left).toBeGreaterThanOrEqual(16);
    expect(viewport.width - box.right).toBeGreaterThanOrEqual(16);
    const toast = page.locator('[data-slot=toast]').first();
    await expect(toast).toContainText('cms/toast', { timeout: 6000 });
    await expect
      .poll(async () => (await rect(toast)).bottom - (await rect(card)).top)
      .toBeLessThanOrEqual(0);
    const scroll = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(scroll).toBeLessThanOrEqual(0);
  });
}

test('keeps the card and its step while the editor moves to Home and back', async ({
  page,
}) => {
  const card = await startBranchSave(page, 'slow');
  await expect(card.getByRole('listitem').nth(1)).toHaveAttribute(
    'data-state',
    'running'
  );
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveCount(0);
  await expect(card.getByRole('listitem').nth(1)).toHaveAttribute(
    'data-state',
    'running'
  );
  await page.goBack();
  await expect(page.getByRole('textbox', { name: /^Title/ })).toBeVisible();
  await expect(card).toContainText('Saved to a new branch', { timeout: 12000 });
});

test('retries a failed write from the card and lands on the new branch', async ({
  page,
}) => {
  const card = await startBranchSave(page, 'failonce');
  await expect(card).toContainText('Couldn’t finish saving');
  await card.getByRole('button', { name: 'Retry save' }).click();
  await expect(card).toContainText('You’re now on', { timeout: 8000 });
  await expect(page.getByRole('button', { name: /^Branch: / })).not.toHaveText(
    /feature\/news/
  );
});

test('keeps toasts above the held card once it moves back over the form bar', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(PROTECTED.replace('&create', '&save=slow&create'));
  const card = await startBranchSave(page);
  await page.evaluate(() => {
    location.hash = '#/';
  });
  await expect(card).toContainText('Saved to a new branch', { timeout: 12000 });
  await page.goBack();
  await expect(page.getByRole('textbox', { name: /^Title/ })).toBeVisible();
  await expect(card).toContainText('Saved to a new branch');
  if ((await card.getByText('Edited since this save').count()) > 0) {
    await page.getByRole('button', { name: 'Document actions' }).click();
    await page.getByRole('menuitem', { name: /Discard unsaved edits/ }).click();
    await page.getByRole('button', { name: 'Discard', exact: true }).click();
  }
  await makeBranchFirst(page);
  const toast = page.locator('[data-slot=toast]').first();
  await expect(toast).toContainText('cms/toast', { timeout: 6000 });
  await expect
    .poll(async () => (await rect(toast)).bottom - (await rect(card)).top)
    .toBeLessThanOrEqual(0);
});
