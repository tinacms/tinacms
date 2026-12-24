import { toast } from '@tinacms/ui/components/toast';
import { QueryClient } from '@tanstack/react-query';
import {
  act,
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
import type { TinaDocument } from '../core/schema/types';
import { readDraft } from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';
import { awaitsFirstView, markJustCreated } from './created-document';

// The toast's action button captures the pointer, which happy-dom does not implement.
Element.prototype.setPointerCapture = () => undefined;
Element.prototype.releasePointerCapture = () => undefined;

const files = new Map<string, DocumentEntry>();
const create = vi.fn<NonNullable<ContentProvider['create']>>();
const update = vi.fn<ContentProvider['update']>();
let templateSaves = true;
let getGate: Promise<void> | null = null;
let getsDone = 0;
let getCalls = 0;
let getError: Error | null = null;
let stalledCall: { nth: number; until: Promise<void> } | null = null;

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
          const gate = getGate;
          getGate = null;
          await gate;
          getCalls += 1;
          if (getError) throw getError;
          if (stalledCall?.nth === getCalls) await stalledCall.until;
          getsDone += 1;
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
        name: 'note',
        label: 'Notes',
        path: 'content/notes',
        format: 'mdx',
        templates: [
          {
            name: 'only',
            label: 'Only',
            fields: [{ name: 'summary', label: 'Summary', type: 'string' }],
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

const renderAdmin = (
  hash: string,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) => {
  window.location.hash = hash;
  return render(<TinaAdmin config={config} queryClient={queryClient} />);
};

const documentStatus = (): HTMLElement => {
  const status = screen
    .getAllByRole('status')
    .find(
      (element) =>
        !element.hasAttribute('data-upload-status') &&
        !element.hasAttribute('data-save-all-status') &&
        !element.hasAttribute('data-created-status')
    );
  if (!status) throw new Error('The document status is not on screen.');
  return status;
};

beforeEach(() => {
  files.clear();
  templateSaves = true;
  getGate = null;
  getsDone = 0;
  getCalls = 0;
  getError = null;
  stalledCall = null;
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
  vi.restoreAllMocks();
  cleanup();
  useFormStore.setState({ forms: {} });
  window.localStorage.clear();
});

afterAll(() => {
  window.location.hash = '';
});

const spyOnDiscard = () =>
  vi.spyOn(useFormStore.getState(), 'discardStoredDraft');

const goTo = (hash: string) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

const startDialog = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'New' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Document/ }));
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
      'Enter a file name.'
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
    const discarded = spyOnDiscard();
    release();
    await waitFor(() =>
      expect(discarded).toHaveBeenCalledWith(toFormId('content/posts/late.mdx'))
    );
    expect(readDraft(toFormId('content/posts/late.mdx'))).toBeUndefined();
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
    const discarded = spyOnDiscard();
    release();
    await waitFor(() =>
      expect(discarded).toHaveBeenCalledWith(
        toFormId('content/posts/first.mdx')
      )
    );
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
    const discarded = spyOnDiscard();
    release();
    await waitFor(() =>
      expect(discarded).toHaveBeenCalledWith(
        toFormId('content/posts/first.mdx')
      )
    );
    expect(readDraft(toFormId('content/posts/first.mdx'))).toBeUndefined();
    expect(window.location.hash).toBe('#/collections/post?max');
  });
});

describe('a dismissed create never wipes a later opening at the same path', () => {
  const openDialog = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'New document' }));
    return screen.findByRole('dialog', { name: 'New document in Posts' });
  };
  const submit = async (
    user: ReturnType<typeof userEvent.setup>,
    dialog: HTMLElement,
    name: string
  ) => {
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      name
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('keeps the live draft and its typing when the stale New document create resolves last', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await submit(user, await openDialog(user), 'first');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await submit(user, await openDialog(user), 'first');
    const title = await screen.findByLabelText(/^Title\b/);
    await user.type(title, '!');
    const opened = window.location.hash;
    release();
    await waitFor(() => expect(getsDone).toBe(2));
    await settle();
    expect(window.location.hash).toBe(opened);
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Untitled!');
    expect(readDraft(toFormId('content/posts/first.mdx'))?.new).toBe(true);
  });

  it('keeps the live draft after a reload when the stale create resolves last', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await submit(user, await openDialog(user), 'first');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await submit(user, await openDialog(user), 'first');
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    release();
    await waitFor(() => expect(getsDone).toBe(2));
    await settle();
    cleanup();
    useFormStore.setState({ forms: {} });
    renderAdmin(window.location.hash);
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Untitled!');
  });

  describe('Duplicate', () => {
    const startDuplicate = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(
        await screen.findByRole('button', { name: 'Actions for hello.mdx' })
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Duplicate' })
      );
      return screen.findByRole('dialog', { name: /Duplicate/ });
    };
    const duplicateAs = async (
      user: ReturnType<typeof userEvent.setup>,
      dialog: HTMLElement,
      name: string
    ) => {
      const box = within(dialog).getByRole('textbox', {
        name: 'File name for the copy',
      });
      await user.clear(box);
      await user.type(box, name);
      await user.click(
        within(dialog).getByRole('button', { name: 'Duplicate document' })
      );
    };
    beforeEach(() => {
      files.set('content/posts/hello.mdx', {
        path: 'content/posts/hello.mdx',
        document: { title: 'Hello' },
      });
    });

    it('keeps a value equal to the default of a copy when a file appears', async () => {
      const user = userEvent.setup();
      const path = 'content/posts/copy.mdx';
      renderAdmin('#/collections/post?max');
      await duplicateAs(user, await startDuplicate(user), 'copy');
      const field = await screen.findByRole('textbox', { name: /^Title\b/ });
      await user.clear(field);
      await user.type(field, 'Untitled');

      cleanup();
      act(() => toast.dismiss());
      useFormStore.setState(useFormStore.getInitialState(), true);
      files.set(path, { path, document: { title: 'Theirs' } });
      renderAdmin(`#/collections/post/${encodeURIComponent(path)}`);

      await user.click(await screen.findByRole('button', { name: 'Resume' }));
      await user.click(screen.getByRole('button', { name: /^Save$/ }));
      await waitFor(() =>
        expect(files.get(path)?.document).toEqual({ title: 'Untitled' })
      );
    });

    it('opens no copy and keeps no draft when the dialog is dismissed first', async () => {
      const user = userEvent.setup();
      let release: () => void = () => {};
      renderAdmin('#/collections/post?max');
      getGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await duplicateAs(user, await startDuplicate(user), 'copy');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const discarded = spyOnDiscard();
      release();
      await waitFor(() =>
        expect(discarded).toHaveBeenCalledWith(
          toFormId('content/posts/copy.mdx')
        )
      );
      expect(readDraft(toFormId('content/posts/copy.mdx'))).toBeUndefined();
      expect(window.location.hash).toBe('#/collections/post?max');
    });

    it('keeps the live copy when the stale dismissed Duplicate resolves last', async () => {
      const user = userEvent.setup();
      let release: () => void = () => {};
      renderAdmin('#/collections/post?max');
      getGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      await duplicateAs(user, await startDuplicate(user), 'copy');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await duplicateAs(user, await startDuplicate(user), 'copy');
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      release();
      await waitFor(() => expect(getsDone).toBe(4));
      await settle();
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
      expect(readDraft(toFormId('content/posts/copy.mdx'))?.new).toBe(true);
    });

    it('keeps the live copy when the stale Duplicate is stalled reading the original', async () => {
      const user = userEvent.setup();
      let release: () => void = () => {};
      renderAdmin('#/collections/post?max');
      stalledCall = {
        nth: 2,
        until: new Promise<void>((resolve) => {
          release = resolve;
        }),
      };
      await duplicateAs(user, await startDuplicate(user), 'copy');
      await waitFor(() => expect(getsDone).toBe(1));
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await duplicateAs(user, await startDuplicate(user), 'copy');
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      release();
      await waitFor(() => expect(getsDone).toBe(4));
      await settle();
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
      expect(readDraft(toFormId('content/posts/copy.mdx'))?.new).toBe(true);
    });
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
      'Enter a file name.',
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

  it('disables Template and File name while the name check is pending', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    await pickTemplate(user, dialog, 'Article');
    const input = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.type(input, 'news');
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    const select = within(dialog).getByRole('combobox', { name: 'Template' });
    expect(select).toBeDisabled();
    expect(input).toBeDisabled();
    release();
    expect(await screen.findByLabelText(/^Headline\b/)).toHaveValue('Big news');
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
    expect(documentStatus()).toBeEmptyDOMElement();
    await user.type(venue, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      'page',
      'content/pages/gala.mdx',
      { _template: 'event', venue: 'Town hall!' },
      undefined
    );
  });

  it('keeps a new document on its own template and on create when a file appears at its path', async () => {
    const user = userEvent.setup();
    const path = 'content/pages/launch.mdx';
    const client = new QueryClient();
    renderAdmin('#/collections/page?max', client);
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: 'event' }));
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'launch'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    await user.type(
      await screen.findByRole('textbox', { name: /^Venue\b/ }),
      'Town hall'
    );
    files.set(path, {
      path,
      document: { _template: 'article', headline: 'Theirs' },
    });
    const before = getsDone;
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(getsDone).toBeGreaterThan(before));
    expect(screen.queryByRole('textbox', { name: /^Headline\b/ })).toBeNull();
    expect(screen.getByRole('textbox', { name: /^Venue\b/ })).toHaveValue(
      'Town hall'
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]?.slice(0, 3)).toEqual([
      'page',
      path,
      { _template: 'event', venue: 'Town hall' },
    ]);
    expect(update).not.toHaveBeenCalled();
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

  it.each([
    ['an empty string', ''],
    ['a number', 3],
    ['yaml null', null],
  ])(
    'says the document names no template when _template is %s',
    async (_label, named) => {
      files.set('content/pages/odd.mdx', {
        path: 'content/pages/odd.mdx',
        document: { _template: named, venue: 'x' },
      });
      renderAdmin(open('content/pages/odd.mdx'));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'This document does not name a template of Pages. Set _template to one of: article (Article), event.'
      );
    }
  );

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

describe('the New document dialog, as the prototype draws it', () => {
  it('names the box without a visible label, keeps the description under the title and closes with the ×', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    expect(
      within(dialog).getByText('The file name is part of the page’s address.')
    ).toHaveAttribute('data-slot', 'dialog-description');
    expect(within(dialog).queryByText('File name')).toBeNull();
    const create = within(dialog).getByRole('button', {
      name: 'Create document',
    });
    const close = within(dialog).getByRole('button', { name: 'Close dialog' });
    expect(
      create.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    await user.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'New' })).toHaveFocus();
  });

  it('leaves focus on the page when the × closes the dialog opened from the empty level', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    await screen.findByText(/No documents in Posts yet\./);
    await user.click(screen.getByRole('button', { name: 'New document' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close dialog' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.body).toHaveFocus());
  });

  it('puts the description under "File name" as help when a Template select shows', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    expect(
      within(dialog).getByRole('textbox', { name: 'File name' })
    ).toBeVisible();
    expect(within(dialog).getByText('File name')).toBeVisible();
    expect(
      within(dialog).getByText('The file name is part of the page’s address.')
    ).toHaveAttribute('data-slot', 'field-help');
  });

  it('announces a refusal again on every failed press, as a message the box points at', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    const press = () =>
      user.click(
        within(dialog).getByRole('button', { name: 'Create document' })
      );
    await press();
    const first = await within(dialog).findByRole('alert');
    expect(first).toHaveTextContent('Enter a file name.');
    expect(first).toHaveAttribute('data-slot', 'field-message');
    expect(
      within(dialog).getByRole('textbox', { name: 'File name' })
    ).toHaveAttribute('aria-describedby', first.id);
    await press();
    await waitFor(() =>
      expect(within(dialog).getByRole('alert')).not.toBe(first)
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Enter a file name.'
    );
  });

  it('shows no select for a collection with one template and creates the document from it', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/note?max');
    const dialog = await startDialog(user);
    expect(within(dialog).queryByRole('combobox')).toBeNull();
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'first'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(await screen.findByLabelText(/^Summary\b/)).toBeInTheDocument();
    expect(readDraft(toFormId('content/notes/first.mdx'))?.values).toEqual({
      _template: 'only',
      summary: '',
    });
  });
});

describe('after Create document', () => {
  it('focuses the first field of the new document and announces it once', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'hello'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    const title = await screen.findByLabelText(/^Title\b/);
    await waitFor(() => expect(title).toHaveFocus());
    const status = document.querySelectorAll('[data-created-status]');
    expect(status).toHaveLength(1);
    expect(status[0]).toHaveTextContent('Created “hello.mdx”.');
  });

  it('focuses the first field of the chosen template', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: 'Article' }));
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'news'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    const headline = await screen.findByLabelText(/^Headline\b/);
    await waitFor(() => expect(headline).toHaveFocus());
  });

  it('opens an existing document without moving focus or announcing anything', async () => {
    files.set('content/posts/old.mdx', {
      path: 'content/posts/old.mdx',
      document: { title: 'Old' },
    });
    renderAdmin(
      `#/collections/post/${encodeURIComponent('content/posts/old.mdx')}`
    );
    const title = await screen.findByLabelText(/^Title\b/);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(title).not.toHaveFocus();
    expect(document.querySelector('[data-created-status]')).toHaveTextContent(
      ''
    );
  });

  it('focuses the heading and announces nothing when the document shows a notice', async () => {
    const id = toFormId('content/pages/old.mdx');
    useFormStore
      .getState()
      .storeNewDocumentDraft(id, { _template: 'retired', headline: 'x' });
    markJustCreated(id);
    renderAdmin(
      `#/collections/page/${encodeURIComponent('content/pages/old.mdx')}`
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'which Pages no longer has.'
    );
    await waitFor(() =>
      expect(document.querySelector('[data-form-part="head"] h2')).toHaveFocus()
    );
    expect(document.querySelector('[data-created-status]')).toBeNull();
  });

  it('focuses the heading and announces nothing when the new document fails to load', async () => {
    const id = toFormId('content/posts/broken.mdx');
    useFormStore.getState().storeNewDocumentDraft(id, { title: 'x' });
    markJustCreated(id);
    getError = new Error('disk gone');
    renderAdmin(
      `#/collections/post/${encodeURIComponent('content/posts/broken.mdx')}`
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('disk gone');
    await waitFor(() =>
      expect(document.querySelector('[data-missing-panel] h2')).toHaveFocus()
    );
    expect(document.querySelector('[data-created-status]')).toHaveTextContent(
      ''
    );
  });

  it('drops the mark when the editor leaves before the document settles', async () => {
    const id = toFormId('content/posts/slow.mdx');
    useFormStore.getState().storeNewDocumentDraft(id, { title: 'x' });
    markJustCreated(id);
    let release = () => {};
    getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderAdmin(
      `#/collections/post/${encodeURIComponent('content/posts/slow.mdx')}`
    );
    await waitFor(() => expect(getGate).toBeNull());
    goTo('#/collections/post?max');
    await screen.findByRole('button', { name: 'New' });
    release();
    await waitFor(() => expect(awaitsFirstView(id)).toBe(false));
  });

  it('clears the Created status when another document opens', async () => {
    files.set('content/posts/old.mdx', {
      path: 'content/posts/old.mdx',
      document: { title: 'Old' },
    });
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'hello'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    await waitFor(() =>
      expect(document.querySelector('[data-created-status]')).toHaveTextContent(
        'Created “hello.mdx”.'
      )
    );
    goTo(`#/collections/post/${encodeURIComponent('content/posts/old.mdx')}`);
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Old')
    );
    expect(document.querySelector('[data-created-status]')).toHaveTextContent(
      ''
    );
  });

  it('keeps a long unbroken title clear of the close button', async () => {
    const user = userEvent.setup();
    renderAdmin('#/collections/post?max');
    const dialog = await startDialog(user);
    const title = within(dialog).getByRole('heading');
    expect(title).toHaveClass('pr-10');
    expect(title.className).toContain('overflow-wrap:anywhere');
  });

  it('focuses the fallback heading without throwing when a filename contains a double quote', async () => {
    const quotedPath = 'content/pages/say-"hi".mdx';
    const id = toFormId(quotedPath);
    useFormStore
      .getState()
      .storeNewDocumentDraft(id, { _template: 'retired', headline: 'x' });
    markJustCreated(id);
    renderAdmin(`#/collections/page/${encodeURIComponent(quotedPath)}`);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'which Pages no longer has.'
    );
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'say-"hi"' })).toHaveFocus()
    );
  });
});

describe('a new document whose file appears before it is saved', () => {
  const path = 'content/pages/launch.mdx';

  const createPage = async (template: string, typed?: [RegExp, string]) => {
    const user = userEvent.setup();
    const view = renderAdmin('#/collections/page?max');
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: template }));
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'launch'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    const [label, text] = typed ?? [];
    const field = await screen.findByRole('textbox', {
      name: label ?? /^(Headline|Venue)\b/,
    });
    if (text) await user.type(field, text);
    return view;
  };

  const reload = (document: TinaDocument) => {
    cleanup();
    act(() => toast.dismiss());
    useFormStore.setState(useFormStore.getInitialState(), true);
    files.set(path, { path, document });
    renderAdmin(`#/collections/page/${encodeURIComponent(path)}`);
  };

  const waiting = () => useFormStore.getState().waiting[toFormId(path)] ?? [];

  it('keeps a copy with no edits, and Resume leaves the file as it is', async () => {
    const user = userEvent.setup();
    await createPage('event');
    reload({ _template: 'event', venue: 'Theirs' });

    await user.click(await screen.findByRole('button', { name: 'Resume' }));
    expect(
      await screen.findByRole('textbox', { name: /^Venue\b/ })
    ).toHaveValue('Theirs');
    await waitFor(() => expect(waiting()).toEqual([]));
  });

  it('keeps a copy with a typed value and offers it', async () => {
    await createPage('event', [/^Venue\b/, 'Town hall']);
    reload({ _template: 'event', venue: 'Theirs' });

    expect(await screen.findByRole('button', { name: 'Resume' })).toBeVisible();
    expect(waiting()).toHaveLength(1);
  });

  it('names neither _template nor a blank field on another template', async () => {
    await createPage('event', [/^Venue\b/, 'Town hall']);
    reload({ _template: 'article', headline: 'Theirs' });

    expect(
      await screen.findByText(
        'This document now uses the Article template. Kept in this browser: Venue.'
      )
    ).toBeVisible();
  });
});

describe('a new document at the path of a file deleted outside', () => {
  it('opens as new, not as the cached read of the old file', async () => {
    const user = userEvent.setup();
    const path = 'content/pages/launch.mdx';
    files.set(path, {
      path,
      document: { _template: 'article', headline: 'Old' },
    });
    renderAdmin(`#/collections/page/${encodeURIComponent(path)}`);
    await screen.findByRole('textbox', { name: /^Headline\b/ });
    goTo('#/collections/page?max');
    files.delete(path);
    const dialog = await startDialog(user);
    await user.click(
      within(dialog).getByRole('combobox', { name: 'Template' })
    );
    await user.click(await screen.findByRole('option', { name: 'event' }));
    await user.type(
      within(dialog).getByRole('textbox', { name: 'File name' }),
      'launch'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );

    expect(
      await screen.findByRole('textbox', { name: /^Venue\b/ })
    ).toHaveValue('');
    expect(screen.queryByRole('textbox', { name: /^Headline\b/ })).toBeNull();
    expect(readDraft(toFormId(path))?.new).toBe(true);
  });
});
