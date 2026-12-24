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

// Samples every frame, so a toast crossing the card while it enters is caught too.
const watchToastOverlap = (page: Page) =>
  page.evaluate(() => {
    const seen = window as unknown as { worstOverlap: number };
    seen.worstOverlap = Number.NEGATIVE_INFINITY;
    const sample = () => {
      const card = document.querySelector('[data-slot=save-progress]');
      const toast = document.querySelector('[data-sonner-toast]');
      if (card && toast) {
        seen.worstOverlap = Math.max(
          seen.worstOverlap,
          toast.getBoundingClientRect().bottom -
            card.getBoundingClientRect().top
        );
      }
      requestAnimationFrame(sample);
    };
    sample();
  });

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
    await watchToastOverlap(page);
    const toast = page.locator('[data-slot=toast]').first();
    await expect(toast).toContainText('cms/toast', { timeout: 6000 });
    await expect
      .poll(async () => (await rect(toast)).bottom - (await rect(card)).top)
      .toBeLessThanOrEqual(0);
    await page.waitForTimeout(600);
    expect(
      await page.evaluate(
        () => (window as unknown as { worstOverlap: number }).worstOverlap
      )
    ).toBeLessThanOrEqual(0);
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
  await expect(card).not.toContainText('Edited since this save');
  await expect(
    page.getByRole('contentinfo', { name: 'Status bar' })
  ).not.toContainText('Unsaved');
  await makeBranchFirst(page);
  const toast = page.locator('[data-slot=toast]').first();
  await expect(toast).toContainText('cms/toast', { timeout: 6000 });
  await expect
    .poll(async () => (await rect(toast)).bottom - (await rect(card)).top)
    .toBeLessThanOrEqual(0);
});

const TWO = (save: string, doc: string) =>
  `/branches.html?docs=2&protected=1&save=${save}#/collections/post/content%2Fposts%2F${doc}.mdx`;

const confirmBranch = async (page: Page, name?: string) => {
  await page
    .locator('[data-slot=form-bar]')
    .getByRole('button', { name: /^Save to (new )?branch/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Save to a new branch' });
  if (name) {
    await dialog.getByRole('textbox', { name: /New branch name/ }).fill(name);
  }
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
};

test('locks Save on another document and Save all while it runs, leaves that document’s Discard on, and moves its edits to the new branch', async ({
  page,
}) => {
  await page.goto(TWO('slow', 'post-02'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('?');
  await page.evaluate(() => {
    location.hash = '#/collections/post/content%2Fposts%2Fpost-01.mdx';
  });
  await expect(title).toHaveValue(/post-01/);
  await title.click();
  await title.pressSequentially('!');
  await confirmBranch(page);
  await page.evaluate(() => {
    location.hash = '#/collections/post/content%2Fposts%2Fpost-02.mdx';
  });
  await expect(title).toHaveValue(/post-02.*\?|\?.*post-02/);
  await expect(
    page
      .locator('[data-slot=form-bar]')
      .getByRole('button', { name: /^Save to (new )?branch/ })
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Save all' })).toBeDisabled();
  await page.getByRole('button', { name: 'Document actions' }).click();
  await expect(
    page.getByRole('menuitem', { name: /Discard unsaved edits/ })
  ).toBeEnabled();
  await page.keyboard.press('Escape');
  const card = page.getByRole('region', { name: 'Save progress' });
  await expect(card).toContainText('Saved to a new branch', { timeout: 12000 });
  await page.getByRole('button', { name: /^Branch:/ }).click();
  const branches = page.getByRole('dialog', { name: 'Branches' });
  await expect(branches.getByRole('button', { name: /^docs\// })).toContainText(
    '1 unsaved'
  );
  await expect(
    branches.getByRole('button', { name: /^feature\/news/ })
  ).not.toContainText('unsaved');
});

test('fits a 60+ character branch name at 390px, with the Status bar cut short', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(TWO('slow', 'post-01'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  const name = `docs/${'a-really-long-branch-name-'.repeat(3)}end`;
  await confirmBranch(page, name);
  const card = page.getByRole('region', { name: 'Save progress' });
  await card.getByRole('button', { name: 'Save progress details' }).click();
  await expect(card.getByRole('listitem')).toHaveCount(3);
  const box = await rect(card);
  expect(box.left).toBeGreaterThanOrEqual(16);
  expect(390 - box.right).toBeGreaterThanOrEqual(16);
  const bar = page.getByRole('contentinfo', { name: 'Status bar' });
  expect(box.bottom).toBeLessThanOrEqual((await rect(bar)).top);
  await expect(bar).toContainText(`Saving to ${name}…`);
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth - window.innerWidth,
    card: (() => {
      const c = document.querySelector('[data-slot=save-progress]');
      return c ? c.scrollWidth - c.clientWidth : 0;
    })(),
  }));
  expect(overflow.page).toBeLessThanOrEqual(0);
  expect(overflow.card).toBeLessThanOrEqual(0);
});

test('warns on reload mid-save, and after it shows no card and keeps the edits unsaved on the source branch', async ({
  page,
}) => {
  await page.goto(TWO('slow', 'post-01'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  await confirmBranch(page);
  const card = page.getByRole('region', { name: 'Save progress' });
  await expect(card).toBeVisible();
  let warned = false;
  page.once('dialog', (dialog) => {
    warned = dialog.type() === 'beforeunload';
    void dialog.accept();
  });
  await page.reload();
  expect(warned).toBe(true);
  await expect(title).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^Branch: feature\/news/ })
  ).toBeVisible();
  await page
    .locator('[data-slot=toast]')
    .getByRole('button', { name: 'Resume' })
    .click();
  await expect(title).toHaveValue(/!/);
  await expect(
    page.getByRole('contentinfo', { name: 'Status bar' })
  ).toContainText('Unsaved');
});

const NOTICE = 'Your save to docs/post-01-edits may have finished';

const noticeOn = (page: Page) =>
  page.locator('[data-slot=toast]', { hasText: NOTICE });

// Types an edit, starts the save to docs/post-01-edits and reloads once the write step runs.
const reloadDuringWrite = async (page: Page, save: string) => {
  await page.goto(TWO(save, 'post-01'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  await confirmBranch(page);
  const card = page.getByRole('region', { name: 'Save progress' });
  await expect(card.getByRole('listitem').nth(1)).toHaveAttribute(
    'data-state',
    'running',
    { timeout: 5000 }
  );
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(title).toBeVisible();
  await expect(card).toHaveCount(0);
  return { title, card };
};

test('after a reload during the write that the server finished anyway, says the save may have finished, keeps the edits unsaved and refuses the made branch name', async ({
  page,
}) => {
  const { title } = await reloadDuringWrite(page, 'landed');
  await expect(
    page.getByRole('button', { name: /^Branch: feature\/news/ })
  ).toBeVisible();
  const notice = noticeOn(page);
  await expect(notice).toBeVisible();
  await expect(notice).not.toContainText(/saved to|succeeded/i);
  await page
    .locator('[data-slot=toast]')
    .getByRole('button', { name: 'Resume' })
    .click();
  await expect(title).toHaveValue(/!/);
  await expect(
    page.getByRole('contentinfo', { name: 'Status bar' })
  ).toContainText('Unsaved');
  await notice.getByRole('button', { name: 'Switch' }).click();
  await expect(
    page
      .locator('[data-slot=toast]')
      .filter({ hasText: 'Save or discard your changes first' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Branch: feature\/news/ })
  ).toBeVisible();
  await page
    .locator('[data-slot=form-bar]')
    .getByRole('button', { name: /^Save to (new )?branch/ })
    .click();
  const dialog = page.getByRole('dialog', { name: 'Save to a new branch' });
  const name = dialog.getByRole('textbox', { name: /New branch name/ });
  await expect(name).not.toHaveValue('docs/post-01-edits');
  await name.fill('docs/post-01-edits');
  await expect(dialog).toContainText('already exists');
});

test('after a reload during the write that the server finished anyway, Switch lands on the new branch with the saved content', async ({
  page,
}) => {
  const { title } = await reloadDuringWrite(page, 'landed');
  const notice = noticeOn(page);
  await notice.getByRole('button', { name: 'Switch' }).click();
  await expect(
    page.getByRole('button', { name: /^Branch: docs\/post-01-edits/ })
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(title).toHaveValue(/!/);
  await page.reload();
  await expect(title).toBeVisible();
  await expect(noticeOn(page)).toHaveCount(0);
});

test('after a reload during a write the server never finished, shows no notice', async ({
  page,
}) => {
  await reloadDuringWrite(page, 'slow');
  await expect(
    page.getByRole('button', { name: /^Branch: feature\/news/ })
  ).toBeVisible();
  await expect(
    page.locator('[data-slot=toast]').getByRole('button', { name: 'Resume' })
  ).toBeVisible();
  // The notice, when due, comes as soon as the branch list is read.
  await page.waitForTimeout(1000);
  await expect(noticeOn(page)).toHaveCount(0);
});

test('after a reload once the request failed, shows no notice', async ({
  page,
}) => {
  await page.goto(TWO('fail', 'post-01'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.click();
  await title.pressSequentially('!');
  await confirmBranch(page);
  await expect(
    page.getByRole('region', { name: 'Save progress' })
  ).toContainText('Couldn’t finish saving', { timeout: 5000 });
  await page.reload();
  await expect(title).toBeVisible();
  await expect(
    page.getByRole('button', { name: /^Branch: feature\/news/ })
  ).toBeVisible();
  // The notice, when due, comes as soon as the branch list is read.
  await page.waitForTimeout(1000);
  await expect(noticeOn(page)).toHaveCount(0);
});

test('after a reload during the last step, lands on the new branch with the saved content and the edits typed during the save unsaved', async ({
  page,
}) => {
  await page.goto(TWO('slowafter', 'post-01'));
  const title = page.getByRole('textbox', { name: /^Title/ });
  await title.fill('Saved title!');
  await confirmBranch(page);
  const card = page.getByRole('region', { name: 'Save progress' });
  await expect(card.getByRole('listitem').nth(2)).toHaveAttribute(
    'data-state',
    'running',
    { timeout: 5000 }
  );
  await title.fill('Saved title!?');
  let warned = false;
  page.once('dialog', (dialog) => {
    warned = dialog.type() === 'beforeunload';
    void dialog.accept();
  });
  await page.reload();
  expect(warned).toBe(true);
  await expect(card).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /^Branch: docs\/post-01-edits/ })
  ).toBeVisible();
  await expect(title).toHaveValue('Saved title!');
  await page
    .locator('[data-slot=toast]')
    .getByRole('button', { name: 'Resume' })
    .click();
  await expect(title).toHaveValue('Saved title!?');
  await expect(
    page.getByRole('contentinfo', { name: 'Status bar' })
  ).toContainText('Unsaved');
});

for (const viewport of [
  { width: 375, height: 812 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  test(`scrolls the last field of a long form clear of the card at ${viewport.width}px, collapsed and expanded`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto(TWO('slow', 'post-01'));
    const body = page.locator('[data-form-part=fields] [contenteditable=true]');
    await body.last().click();
    for (let line = 0; line < 45; line += 1) await page.keyboard.press('Enter');
    await page.keyboard.type('The end');
    const title = page.getByRole('textbox', { name: /^Title/ });
    await title.fill('Saved title!');
    await confirmBranch(page);
    const card = page.getByRole('region', { name: 'Save progress' });
    const toggle = card.getByRole('button', { name: 'Save progress details' });
    const fields = page.locator('[data-form-part=fields]');
    // How far the last field ends below the card's top, scrolled to the bottom.
    const covered = () =>
      fields.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
        const editables = element.querySelectorAll('[contenteditable=true]');
        const last = editables[editables.length - 1];
        const shown = document.querySelector('[data-slot=save-progress]');
        if (!last || !shown) return Number.POSITIVE_INFINITY;
        return (
          last.getBoundingClientRect().bottom -
          shown.getBoundingClientRect().top
        );
      });
    for (const _state of ['first', 'toggled']) {
      await expect.poll(covered).toBeLessThanOrEqual(0);
      expect(
        await fields.evaluate((element) => element.scrollTop)
      ).toBeGreaterThan(0);
      await toggle.click();
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      )
    ).toBeLessThanOrEqual(0);
  });
}
