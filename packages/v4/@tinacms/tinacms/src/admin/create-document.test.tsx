import { QueryClient } from '@tanstack/react-query';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider, DocumentEntry } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import { readDraft } from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';

const files = new Map<string, DocumentEntry>();
const create = vi.fn<NonNullable<ContentProvider['create']>>();
const update = vi.fn<ContentProvider['update']>();
let templateSaves = true;
let getGate: Promise<void> | null = null;

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        list: async () =>
          connectionOf(
            [...files.values()].map(
              ({ document: _document, ...summary }) => summary
            )
          ),
        get: async (_collection: string, path: string) => {
          await getGate;
          return files.get(path) ?? null;
        },
        update,
        create,
        ...(templateSaves ? { templateSaves: true as const } : {}),
      }),
    },
  }),
});

const config = asResolvedConfig({
  plugins: [contentPlugin, stringFieldPlugin, coreValidatorsPlugin],
  schema: {
    collections: [
      {
        name: 'post',
        label: 'Posts',
        path: 'content/posts',
        format: 'mdx',
        fields: [
          {
            name: 'title',
            label: 'Title',
            type: 'string',
            defaultValue: 'Untitled',
          },
        ],
      },
      {
        name: 'page',
        label: 'Pages',
        path: 'content/pages',
        format: 'mdx',
        templates: [
          {
            name: 'article',
            label: 'Article',
            fields: [{ name: 'headline', label: 'Headline', type: 'string' }],
            defaultItem: { headline: 'Big news' },
          },
          {
            name: 'event',
            fields: [{ name: 'venue', label: 'Venue', type: 'string' }],
          },
        ],
      },
    ],
  },
});

const renderAdmin = (hash: string) => {
  window.location.hash = hash;
  return render(
    <TinaAdmin
      config={config}
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />
  );
};

const documentStatus = (): HTMLElement => {
  const status = screen
    .getAllByRole('status')
    .find(
      (element) =>
        !element.hasAttribute('data-upload-status') &&
        !element.hasAttribute('data-save-all-status')
    );
  if (!status) throw new Error('The document status is not on screen.');
  return status;
};

beforeEach(() => {
  files.clear();
  templateSaves = true;
  getGate = null;
  create.mockReset();
  update.mockReset();
  create.mockImplementation(async (_collection, path, value) => {
    const entry = { path, document: value };
    files.set(path, entry);
    return entry;
  });
  update.mockImplementation(async (_collection, path, value) => {
    const entry = { path, document: value };
    files.set(path, entry);
    return entry;
  });
});

afterEach(() => {
  cleanup();
  useFormStore.setState({ forms: {} });
  window.localStorage.clear();
});

afterAll(() => {
  window.location.hash = '';
});

const startDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'New' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Document' }));
  return screen.findByRole('dialog', { name: /^New document in/ });
};

describe('New document in a collection with fields', () => {
  it('offers New document in an empty table and creates the document on Save', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    await user.click(screen.getByRole('button', { name: 'New document' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'hello'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Untitled');
    expect(documentStatus()).toHaveTextContent('Unsaved');
    expect(readDraft(toFormId('content/posts/hello.mdx'))?.new).toBe(true);
    expect(create).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith('post', 'content/posts/hello.mdx', {
      title: 'Untitled',
    });
    await waitFor(() => expect(documentStatus()).toHaveTextContent('Saved'));
  });

  it('refuses an empty name and a name a file holds, with the box kept', async () => {
    const user = userEvent.setup();
    files.set('content/posts/taken.mdx', {
      path: 'content/posts/taken.mdx',
      document: { title: 'Taken' },
    });
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Enter a name.'
    );
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.type(box, 'taken');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /already exists/
    );
    expect(box).toHaveValue('taken');
    expect(readDraft(toFormId('content/posts/taken.mdx'))).toBeUndefined();
  });
});

describe('closing the New document dialog while it creates', () => {
  it('opens no draft and keeps no draft when the dialog is dismissed before the check ends', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    await user.click(screen.getByRole('button', { name: 'New document' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'late'
    );
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' })
    ).toBeDisabled();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    await waitFor(() =>
      expect(readDraft(toFormId('content/posts/late.mdx'))).toBeUndefined()
    );
    expect(window.location.hash).toBe('#/collections/post?max');
  });

  it('does not navigate a reopened dialog when the first create resolves later', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    await user.click(screen.getByRole('button', { name: 'New document' }));
    let dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'first'
    );
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'New document' }));
    dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readDraft(toFormId('content/posts/first.mdx'))).toBeUndefined();
    expect(window.location.hash).toBe('#/collections/post?max');
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('still discards the first create after the reopened dialog is dismissed too', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    await user.click(screen.getByRole('button', { name: 'New document' }));
    const dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'first'
    );
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'New document' }));
    await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    release();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readDraft(toFormId('content/posts/first.mdx'))).toBeUndefined();
    expect(window.location.hash).toBe('#/collections/post?max');
  });
});

describe('New document in a collection with templates', () => {
  const pickTemplate = async (
    user: ReturnType<typeof userEvent.setup>,
    dialog: HTMLElement,
    label: string
  ) => {
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: label }));
  };

  it('asks for a template and shows its message at once with a bad name', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    const select = within(dialog).getByRole('combobox', { name: 'Template' });
    expect(select).toHaveTextContent('Choose a template');
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    const alerts = await within(dialog).findAllByRole('alert');
    expect(alerts.map((alert) => alert.textContent)).toEqual([
      'Choose a template.',
      'Enter a name.',
    ]);
    expect(select).toHaveAttribute('aria-invalid', 'true');
    await pickTemplate(user, dialog, 'Article');
    expect(within(dialog).queryByText('Choose a template.')).toBeNull();
  });

  it('lists labels with the name as the fallback, in schema order', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Article',
      'event',
    ]);
  });

  it('opens the chosen template and saves it with _template first', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    await pickTemplate(user, dialog, 'Article');
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'news'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(await screen.findByLabelText(/^Headline\b/)).toHaveValue('Big news');
    expect(screen.queryByLabelText(/^Venue\b/)).toBeNull();
    expect(documentStatus()).toHaveTextContent('Unsaved');
    const stored = readDraft(toFormId('content/pages/news.mdx'));
    expect(Object.keys(stored?.values ?? {})).toEqual([
      '_template',
      'headline',
    ]);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      'page',
      'content/pages/news.mdx',
      { _template: 'article', headline: 'Big news' },
      'article'
    );
  });
});

describe('a document of a collection with templates', () => {
  const open = (path: string) =>
    `#/collections/page/${encodeURIComponent(path)}`;

  it('opens with the fields of its own template and keeps _template on Save', async () => {
    const user = userEvent.setup();
    files.set('content/pages/gala.mdx', {
      path: 'content/pages/gala.mdx',
      document: { _template: 'event', venue: 'Town hall', other: 'kept' },
    });
    renderAdmin(open('content/pages/gala.mdx'));
    const venue = await screen.findByLabelText(/^Venue\b/);
    expect(venue).toHaveValue('Town hall');
    expect(screen.queryByLabelText(/^Headline\b/)).toBeNull();
    expect(documentStatus()).toHaveTextContent('No changes');
    await user.type(venue, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith('page', 'content/pages/gala.mdx', {
      _template: 'event',
      venue: 'Town hall!',
    });
  });

  it('names the templates when the file has none, and shows no form', async () => {
    files.set('content/pages/bare.mdx', {
      path: 'content/pages/bare.mdx',
      document: { venue: 'x' },
    });
    renderAdmin(open('content/pages/bare.mdx'));
    const notice = await screen.findByRole('alert');
    expect(notice).toHaveTextContent(
      'This document does not name a template of Pages. Set _template to one of: article (Article), event.'
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('names a template the collection does not have', async () => {
    files.set('content/pages/old.mdx', {
      path: 'content/pages/old.mdx',
      document: { _template: 'legacyPromo', venue: 'x' },
    });
    renderAdmin(open('content/pages/old.mdx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This document names the template legacyPromo, which Pages does not have. Set _template to one of: article (Article), event.'
    );
  });

  it('offers Discard for an unsaved document where the provider cannot save templates', async () => {
    templateSaves = false;
    const user = userEvent.setup();
    const id = toFormId('content/pages/new.mdx');
    useFormStore
      .getState()
      .storeNewDocumentDraft(id, { _template: 'event', venue: 'x' });
    renderAdmin(open('content/pages/new.mdx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Documents that use a template can’t be edited here yet.'
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      })
    );
    await waitFor(() => expect(readDraft(id)).toBeUndefined());
  });

  it('lists a draft whose template is gone as failed when Save all runs', async () => {
    const user = userEvent.setup();
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId('content/pages/ghost.mdx'), {
        _template: 'retired',
        headline: 'x',
      });
    renderAdmin(open('content/pages/ghost.mdx'));
    await screen.findByRole('alert');
    await user.click(await screen.findByRole('button', { name: 'Save all' }));
    await user.click(
      await screen.findByRole('button', { name: 'Save results' })
    );
    expect(await screen.findByText(/Failed/)).toBeVisible();
    expect(
      await screen.findByText(
        /This document uses a template that Pages no longer has\./
      )
    ).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });

  it('shows the not-yet notice where the provider cannot save templates', async () => {
    templateSaves = false;
    files.set('content/pages/gala.mdx', {
      path: 'content/pages/gala.mdx',
      document: { _template: 'event', venue: 'Town hall' },
    });
    renderAdmin(open('content/pages/gala.mdx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Documents that use a template can’t be edited here yet.'
    );
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('says the draft names no template when it holds none', async () => {
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId('content/pages/bare.mdx'), {
        headline: 'x',
      });
    renderAdmin(open('content/pages/bare.mdx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This unsaved document names no template of Pages.'
    );
  });

  it('offers Discard for an unsaved document whose template is gone', async () => {
    const user = userEvent.setup();
    const id = toFormId('content/pages/old.mdx');
    useFormStore
      .getState()
      .storeNewDocumentDraft(id, { _template: 'retired', headline: 'x' });
    renderAdmin(open('content/pages/old.mdx'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This unsaved document uses the template retired, which Pages no longer has.'
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    );
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      })
    );
    await waitFor(() => expect(readDraft(id)).toBeUndefined());
    expect(files.size).toBe(0);
  });
});
