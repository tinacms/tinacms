import { QueryClient } from '@tanstack/react-query';
import { toast } from '@tinacms/ui/components/toast';
import { configure } from '@testing-library/dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import { ContentError, type DocumentEntry } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import type { TinaDocument } from '../core/schema/types';
import { formStatus, toFormId, useFormStore } from '../form/form-store';
import { readDraft, writeDraft, writeWaitingDrafts } from '../form/drafts';
import { contentKeys } from '../editor/content-queries';
import { FormProvider, TinaProvider } from '../editor/provider';
import { Field, useFormSave } from '../editor';
import { required } from '../plugins/fields';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { guardConsole } from '../test/console-guard';
import { resetToastClocks } from './document-form';
import { TinaAdmin } from './admin';

// The toast's action button captures the pointer, which happy-dom does not implement.
Element.prototype.setPointerCapture = () => undefined;
Element.prototype.releasePointerCapture = () => undefined;

configure({ asyncUtilTimeout: 20_000 });

const consoleGuard = guardConsole();

const PAGE = 'content/posts/about.mdx';
const OTHER = 'content/posts/other.mdx';
const NEW_PATH = 'content/posts/fresh.mdx';

// A revision stands for the file's text: a formatting-only change moves it
// while the document stays equal.
let files: Record<string, { document: TinaDocument; revision: number }>;
let revisions: number;
let writes: string[];
let holdWrite: Promise<void> | undefined;
let holdGet: Promise<void> | undefined;
let failGet: boolean;

const write = (path: string, document: TinaDocument) => {
  revisions += 1;
  files[path] = { document, revision: revisions };
};

const entryOf = (path: string): DocumentEntry | null => {
  const file = files[path];
  return file
    ? { path, document: file.document, version: `v${file.revision}` }
    : null;
};

const contentPlugin = definePlugin({
  name: 'test:versioned-content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        local: true,
        templateSaves: true,
        list: async () => Object.keys(files).map((path) => ({ path })),
        get: async (_collection: string, path: string) => {
          if (failGet) throw new Error('offline');
          const entry = entryOf(path);
          const held = holdGet;
          holdGet = undefined;
          await held;
          return entry;
        },
        create: async (
          _collection: string,
          path: string,
          value: TinaDocument
        ) => {
          if (files[path]) throw new ContentError('name-taken');
          write(path, value);
          return entryOf(path);
        },
        update: async (
          _collection: string,
          path: string,
          value: TinaDocument,
          baseRef?: string
        ) => {
          await holdWrite;
          const current = entryOf(path);
          if (baseRef !== undefined) {
            if (!current) throw new ContentError('not-found');
            if (current.version !== baseRef) throw new ContentError('conflict');
          }
          writes.push(path);
          write(path, value);
          return entryOf(path);
        },
      }),
    },
  }),
});

const collection = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    { name: 'title', label: 'Title', type: 'string' },
    { name: 'tag', label: 'Tag', type: 'string' },
  ],
} as const;

const title = { name: 'title', label: 'Title', type: 'string' };

const guides = {
  name: 'guide',
  label: 'Guides',
  path: 'content/guides',
  format: 'mdx' as const,
  templates: [
    {
      name: 'guide',
      label: 'Guide',
      fields: [
        title,
        { name: 'summary', label: 'Summary', type: 'string' },
        {
          name: 'meta',
          label: 'Meta',
          type: 'object',
          fields: [{ name: 'note', label: 'Note', type: 'string' }],
        },
      ],
    },
    { name: 'reference', label: 'Reference', fields: [title] },
  ],
};

const config = asResolvedConfig({
  plugins: [contentPlugin, stringFieldPlugin, objectFieldPlugin],
  schema: {
    collections: [{ ...collection, fields: [...collection.fields] }, guides],
  },
});

const requiredTitle = asResolvedConfig({
  plugins: [contentPlugin, stringFieldPlugin, coreValidatorsPlugin],
  schema: {
    collections: [
      {
        ...collection,
        fields: [
          {
            name: 'title',
            label: 'Title',
            type: 'string',
            validators: [required()],
          },
          { name: 'tag', label: 'Tag', type: 'string' },
        ],
      },
    ],
  },
});

const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const GUIDE = 'content/guides/one.mdx';

const hashOf = (path: string) =>
  `#/collections/${path === GUIDE ? 'guide' : 'post'}/${encodeURIComponent(path)}`;

const goTo = (path: string) =>
  act(() => {
    window.location.hash = hashOf(path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

type Label = 'Title' | 'Tag' | 'Summary' | 'Note';

const input = (label: Label) =>
  screen.findByRole('textbox', { name: new RegExp(`^${label}\\b`) });

const open = async (path = PAGE, appConfig = config) => {
  const user = userEvent.setup();
  const client = newQueryClient();
  window.location.hash = hashOf(path);
  const view = render(<TinaAdmin config={appConfig} queryClient={client} />);
  await input('Title');
  // A refetch, as a window focus runs one.
  const refetch = () =>
    act(() => client.invalidateQueries({ queryKey: contentKeys.all() }));
  return { user, client, refetch, unmount: view.unmount };
};

const type = async (
  user: ReturnType<typeof userEvent.setup>,
  label: Label,
  text: string
) => user.type(await input(label), text);

const saveButton = () => screen.getByRole('button', { name: /^Save$/ });
const phaseOf = (path = PAGE) =>
  useFormStore.getState().saves[toFormId(path)]?.phase;
const statusOf = (path = PAGE) =>
  formStatus(useFormStore.getState().forms[toFormId(path)]);

const save = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(saveButton());
  await waitFor(() => expect(phaseOf()).not.toBe('saving'));
};

const resume = () => screen.findByRole('button', { name: 'Resume' });

const expectRefused = async () => {
  expect(await resume()).toBeVisible();
  expect(phaseOf()).toBe('failed');
};

beforeEach(() => {
  act(() => toast.dismiss());
  resetToastClocks();
  revisions = 0;
  files = {};
  write(PAGE, { title: 'About', tag: 'a' });
  write(OTHER, { title: 'Other', tag: 'o' });
  write(GUIDE, { _template: 'guide', title: 'About', summary: 'Short' });
  localStorage.clear();
  useFormStore.setState(useFormStore.getInitialState(), true);
  writes = [];
  holdWrite = undefined;
  holdGet = undefined;
  failGet = false;
  window.location.hash = '';
});

describe('a save of a document that changed since it was opened', () => {
  it.each(['before', 'after'])(
    'is refused when the title was typed %s the outside edit, and Resume keeps both',
    async (order) => {
      const { user } = await open();
      if (order === 'before') await type(user, 'Title', ' mine');
      write(PAGE, { title: 'About', tag: 'theirs' });
      if (order === 'after') await type(user, 'Title', ' mine');
      await save(user);

      await expectRefused();
      expect(files[PAGE]?.document).toEqual({ title: 'About', tag: 'theirs' });
      expect(await input('Tag')).toHaveValue('theirs');

      await user.click(await resume());
      await save(user);
      expect(phaseOf()).toBe('saved');
      expect(files[PAGE]?.document).toEqual({
        title: 'About mine',
        tag: 'theirs',
      });
    }
  );

  it('is refused after a refetch, when the form has unsaved edits, even once reopened', async () => {
    const { user, refetch } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await refetch();
    await goTo(OTHER);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('Other')
    );
    await goTo(PAGE);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('About mine')
    );
    await save(user);

    await expectRefused();
    expect(writes).toEqual([]);
  });

  it('saves after Discard of the waiting copy', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await save(user);
    await expectRefused();

    await user.click(screen.getByRole('button', { name: /^Discard/ }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: /^Discard/ }));
    await type(user, 'Title', ' again');
    await save(user);
    expect(phaseOf()).toBe('saved');
  });

  it('shows the current document after Discard and a refetch, and then saves', async () => {
    const { user, refetch } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
    await refetch();
    await waitFor(async () => expect(await input('Tag')).toHaveValue('theirs'));
    await type(user, 'Title', ' next');
    await save(user);
    expect(phaseOf()).toBe('saved');
  });

  it('keeps the edits when the read after the refusal fails, and refuses again', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    failGet = true;
    consoleGuard.expect(/Could not take the saved version/);
    consoleGuard.expect(/Save failed/);
    await save(user);
    expect(await input('Title')).toHaveValue('About mine');
    await save(user);
    expect(writes).toEqual([]);
    expect(await input('Title')).toHaveValue('About mine');

    failGet = false;
    await save(user);
    expect(await resume()).toBeVisible();
    expect(writes).toEqual([]);
  });

  it('drops the failure after a later save, and keeps the Resume prompt', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    failGet = true;
    consoleGuard.expect(/Could not take the saved version/);
    consoleGuard.expect(/Save failed/);
    await save(user);
    await screen.findByText(
      "Couldn't save. Someone else saved this document first."
    );
    failGet = false;
    await save(user);
    await expectRefused();

    await type(user, 'Tag', '!');
    await save(user);
    expect(phaseOf()).toBe('saved');
    await waitFor(() =>
      expect(
        screen.queryByText(
          "Couldn't save. Someone else saved this document first."
        )
      ).toBeNull()
    );
    expect(await resume()).toBeVisible();
  });
});

describe('saves in a row', () => {
  it('raise no conflict, with typing while a save runs', async () => {
    const { user } = await open();
    await type(user, 'Title', ' 1');
    await save(user);
    await type(user, 'Title', ' 2');
    let release = () => {};
    holdWrite = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(saveButton());
    await type(user, 'Title', ' 3');
    holdWrite = undefined;
    await act(async () => release());
    await waitFor(() => expect(phaseOf()).toBe('saved'));
    await save(user);

    expect(writes).toEqual([PAGE, PAGE, PAGE]);
    expect(files[PAGE]?.document.title).toBe('About 1 2 3');
  });

  it('raise no conflict when a read that started first lands after the save', async () => {
    const { user, client } = await open();
    await type(user, 'Title', ' 1');
    let release = () => {};
    holdGet = new Promise<void>((resolve) => {
      release = resolve;
    });
    act(() => {
      void client.invalidateQueries({ queryKey: contentKeys.all() });
    });
    await save(user);
    await act(async () => release());
    await type(user, 'Title', ' 2');
    await save(user);

    expect(phaseOf()).toBe('saved');
    expect(files[PAGE]?.document.title).toBe('About 1 2');
  });
});

describe('a form with no unsaved edits', () => {
  it.each([
    ['changed fields', { title: 'About', tag: 'theirs' }],
    ['formatting only', { title: 'About', tag: 'a' }],
  ])('adopts a new version with %s', async (_, document) => {
    const { user, refetch } = await open();
    write(PAGE, document);
    await refetch();
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue(document.title)
    );
    await waitFor(async () =>
      expect(await input('Tag')).toHaveValue(document.tag)
    );
    await type(user, 'Title', ' mine');
    await save(user);
    expect(phaseOf()).toBe('saved');
    expect(files[PAGE]?.document.tag).toBe(document.tag);
  });

  it('is refused when it did not refetch before the edit', async () => {
    const { user } = await open();
    write(PAGE, { title: 'About', tag: 'theirs' });
    await type(user, 'Title', ' mine');
    await save(user);
    await expectRefused();
    expect(writes).toEqual([]);
  });
});

describe('a document whose file was deleted', () => {
  it('is not created again, and the failure offers no Retry', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    delete files[PAGE];
    consoleGuard.expect(/Save failed/);
    await save(user);

    expect(
      await screen.findByText("Couldn't save. This document no longer exists.")
    ).toBeVisible();
    expect(
      screen.getByText('Your edits are kept under Review unsaved.')
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(files[PAGE]).toBeUndefined();
    expect(statusOf()).toBe('dirty');
  });

  it('says the same in its Save All row', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    delete files[PAGE];
    consoleGuard.expect(/Save failed/);
    await user.click(screen.getByRole('button', { name: /^Save all/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Save results' })
    );
    expect(
      await screen.findByRole('dialog', { name: 'Save results' })
    ).toHaveTextContent(
      'This document no longer exists. Your edits are kept under Review unsaved.'
    );
  });
});

describe('Save All', () => {
  it('saves the unchanged document and keeps the changed one for Resume', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    await goTo(OTHER);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('Other')
    );
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await user.click(screen.getByRole('button', { name: /^Save all/ }));
    await waitFor(() =>
      expect(useFormStore.getState().saveAll.running).toBeNull()
    );

    const { results } = useFormStore.getState().saveAll;
    expect(results[toFormId(PAGE)]?.status).toBe('not-saved');
    expect(results[toFormId(OTHER)]?.status).toBe('saved');
    expect(files[PAGE]?.document).toEqual({ title: 'About', tag: 'theirs' });
    await goTo(PAGE);
    expect(await resume()).toBeVisible();
  });
});

describe('a new document whose file appears before its first save', () => {
  it('is refused as name-taken, and the outside file stays', async () => {
    const { user } = await open();
    act(() => {
      useFormStore
        .getState()
        .seedNewDocument(toFormId(NEW_PATH), { title: 'Mine' } as never);
    });
    await goTo(NEW_PATH);
    await waitFor(async () => expect(await input('Title')).toHaveValue('Mine'));
    write(NEW_PATH, { title: 'Theirs' });
    consoleGuard.expect(/Save failed/);
    await user.click(saveButton());

    expect(
      await screen.findByText(
        'Your copy is kept. Discard it from the … menu beside Save, then make it again with another name.'
      )
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(files[NEW_PATH]?.document).toEqual({ title: 'Theirs' });
    expect(await input('Title')).toHaveValue('Mine');
  });

  it('saves again after its first save creates it', async () => {
    const { user } = await open();
    act(() => {
      useFormStore
        .getState()
        .seedNewDocument(toFormId(NEW_PATH), { title: 'Mine' } as never);
    });
    await goTo(NEW_PATH);
    await waitFor(async () => expect(await input('Title')).toHaveValue('Mine'));
    await user.click(saveButton());
    await waitFor(() => expect(phaseOf(NEW_PATH)).toBe('saved'));
    await type(user, 'Title', '!');
    await user.click(saveButton());
    await waitFor(() => expect(files[NEW_PATH]?.document.title).toBe('Mine!'));
  });
});

describe('a custom FormProvider', () => {
  const SaveControl = () => {
    const save = useFormSave();
    return (
      <button type='button' onClick={() => void save()}>
        Custom save
      </button>
    );
  };

  it('ends the version check when an onSave that sends baseRef returns nothing', async () => {
    let version = 'v1';
    const sent: (string | undefined)[] = [];
    const written: TinaDocument[] = [];
    const user = userEvent.setup();
    render(
      <TinaProvider config={config} queryClient={newQueryClient()}>
        <FormProvider
          collection={config.schema.collections[0] as never}
          path={PAGE}
          document={{ title: 'About' }}
          version='v1'
          onSave={(document, baseRef) => {
            sent.push(baseRef);
            if (baseRef !== undefined && baseRef !== version) {
              throw new ContentError('conflict');
            }
            version = 'v2';
            written.push(document);
          }}
        >
          <Field address='title' />
          <SaveControl />
        </FormProvider>
      </TinaProvider>
    );
    await type(user, 'Title', '!');
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(written).toHaveLength(1));
    await type(user, 'Title', '?');
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(written.at(-1)?.title).toBe('About!?'));
    expect(sent).toEqual(['v1', undefined]);
  });

  it('works with an onSave that takes one argument and returns nothing', async () => {
    const saved: TinaDocument[] = [];
    const user = userEvent.setup();
    render(
      <TinaProvider config={config} queryClient={newQueryClient()}>
        <FormProvider
          collection={config.schema.collections[0] as never}
          path={PAGE}
          document={{ title: 'About' }}
          version='v1'
          onSave={(document) => {
            saved.push(document);
          }}
        >
          <Field address='title' />
          <SaveControl />
        </FormProvider>
      </TinaProvider>
    );
    await type(user, 'Title', '!');
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await type(user, 'Title', '?');
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(saved.at(-1)?.title).toBe('About!?'));
  });
  it('keeps the saved text when the host passes a new, unchanged document on each render', async () => {
    const saved: TinaDocument[] = [];
    const Host = ({ renders }: { renders: number }) => {
      // The React Compiler would memoise the document.
      'use no memo';
      return (
        <TinaProvider config={config} queryClient={client}>
          <FormProvider
            collection={config.schema.collections[0] as never}
            path={PAGE}
            document={{ title: 'About' }}
            onSave={(document) => {
              saved.push(document);
            }}
          >
            <span>{renders}</span>
            <Field address='title' />
            <SaveControl />
          </FormProvider>
        </TinaProvider>
      );
    };
    const client = newQueryClient();
    const user = userEvent.setup();
    const view = render(<Host renders={0} />);
    await type(user, 'Title', ' one');
    view.rerender(<Host renders={1} />);
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    view.rerender(<Host renders={2} />);
    await type(user, 'Title', '!');
    await user.click(screen.getByRole('button', { name: 'Custom save' }));
    await waitFor(() => expect(saved.at(-1)?.title).toBe('About one!'));
  });
});

const waitingCopies = () =>
  useFormStore.getState().waiting[toFormId(GUIDE)] ?? [];

const asReference = (title = 'About') =>
  write(GUIDE, { _template: 'reference', title });

const TEMPLATE_TEXT =
  'This document now uses the Reference template. Kept in this browser: Summary.';

// The most prompts the page held at one time. A closing toast still counts:
// the editor can see it and press it.
const watchPrompts = () => {
  let most = 0;
  const count = () => {
    most = Math.max(
      most,
      screen.queryAllByRole('button', { name: 'Discard' }).length
    );
  };
  const observer = new MutationObserver(count);
  observer.observe(document.body, { subtree: true, childList: true });
  count();
  return () => {
    observer.disconnect();
    return most;
  };
};

const discardPrompt = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Discard' }));
  const dialog = await screen.findByRole('alertdialog');
  await user.click(within(dialog).getByRole('button', { name: /^Discard/ }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
};

const copiedEdits = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Copy edits' }));
  expect(await screen.findByText('Edits copied')).toBeVisible();
  return JSON.parse(await navigator.clipboard.readText());
};

describe('waiting edits the new template cannot hold', () => {
  const refusedGuide = async (typed: ('Title' | 'Summary' | 'Note')[]) => {
    const opened = await open(GUIDE);
    for (const label of typed) await type(opened.user, label, ' mine');
    asReference();
    await opened.user.click(saveButton());
    await waitFor(() => expect(waitingCopies()).toHaveLength(1));
    return opened;
  };

  it('keeps an edit the new template has no field for through Resume and a second save', async () => {
    const { user, unmount } = await refusedGuide(['Title', 'Summary']);
    await user.click(await resume());
    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(
      screen.getByText('Some edits don’t fit this template')
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Save again' })).toBeNull();
    await user.click(saveButton());
    await waitFor(() => expect(phaseOf(GUIDE)).toBe('saved'));

    expect(files[GUIDE]?.document).toEqual({
      _template: 'reference',
      title: 'About mine',
    });
    expect(statusOf(GUIDE)).not.toBe('dirty');
    expect(waitingCopies()).toMatchObject([
      { values: { summary: 'Short mine' } },
    ]);

    unmount();
    act(() => toast.dismiss());
    useFormStore.setState(useFormStore.getInitialState(), true);
    const again = await open(GUIDE);
    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();

    write(GUIDE, { _template: 'guide', title: 'About mine', summary: 'Short' });
    await again.refetch();
    await again.user.click(await resume());
    await waitFor(async () =>
      expect(await input('Summary')).toHaveValue('Short mine')
    );
  });

  it('says the save failed when no edit applies, and copies the kept values', async () => {
    const { user } = await refusedGuide(['Summary']);
    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(screen.getByText('Couldn’t save your changes')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    expect(await copiedEdits(user)).toEqual({ summary: 'Short mine' });
    expect(screen.getByText(TEMPLATE_TEXT)).toBeVisible();

    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(
      new Error('denied')
    );
    await user.click(screen.getByRole('button', { name: 'Copy edits' }));
    expect(await screen.findByText('Couldn’t copy your edits')).toBeVisible();

    act(() => screen.getByRole('button', { name: 'Discard' }).focus());
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    );
    await discardPrompt(user);
    expect(waitingCopies()).toEqual([]);
  });

  it('copies an object the file did not have without its form marker', async () => {
    const { user } = await refusedGuide(['Note']);
    expect(await copiedEdits(user)).toEqual({ meta: { note: ' mine' } });
  });

  it('Discard on a Resume prompt leaves the copy that only holds an unfit edit', async () => {
    writeWaitingDrafts(toFormId(GUIDE), [
      {
        values: { _template: 'guide', title: 'Older', summary: 'Short' },
        baseline: { _template: 'guide', title: 'About', summary: 'Short' },
      },
    ]);
    const { user } = await open(GUIDE);
    await type(user, 'Summary', ' mine');
    asReference();
    const mostPrompts = watchPrompts();
    await user.click(saveButton());
    await waitFor(() => expect(waitingCopies()).toHaveLength(2));
    await resume();
    expect(mostPrompts()).toBe(1);
    await discardPrompt(user);

    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(screen.getByText('Couldn’t save your changes')).toBeVisible();
    expect(await copiedEdits(user)).toEqual({ summary: 'Short mine' });
  });

  it('Discard on the leftover prompt leaves the unfit edit of a mixed copy', async () => {
    const { user } = await refusedGuide(['Title', 'Summary']);
    await type(user, 'Title', ' newer');
    await user.click(await resume());
    expect(
      await screen.findByText('Your earlier edit to Title is still kept.')
    ).toBeVisible();
    await discardPrompt(user);

    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(await copiedEdits(user)).toEqual({ summary: 'Short mine' });
  });
});

describe('a Save All conflict', () => {
  const announced = () =>
    document.querySelector('[data-save-all-status]')?.textContent;
  const saveAll = () => screen.getByRole('button', { name: /^Save all/ });

  it('counts as failed, in this run and the next, until Discard', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    await goTo(OTHER);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('Other')
    );
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await user.click(saveAll());

    await waitFor(() =>
      expect(announced()).toBe('Save failed: 1 of 2 documents')
    );
    expect(saveAll()).toHaveAccessibleName('Save all, 1 failed');
    expect(
      await screen.findByText('Save All: 1 document not saved')
    ).toBeVisible();

    await type(user, 'Title', ' again');
    await user.click(saveAll());
    await waitFor(() =>
      expect(useFormStore.getState().saveAll.running).toBeNull()
    );
    await waitFor(() =>
      expect(announced()).toBe('Save failed: 1 of 2 documents')
    );
    expect(saveAll()).toHaveAccessibleName('Save all, 1 failed');
    expect(
      await screen.findByText('Save All: 1 document not saved')
    ).toBeVisible();

    await goTo(PAGE);
    await resume();
    await discardPrompt(user);
    await waitFor(() => expect(saveAll()).toHaveAccessibleName('Save all'));
    expect(
      useFormStore.getState().saveAll.results[toFormId(PAGE)]
    ).toBeUndefined();
  });
});

describe('the copied edits and Discard of waiting copies', () => {
  const meta = { _template: 'guide', title: 'About', summary: 'Short' };

  it('copies every distinct value, a cleared field as "" and no unfilled key', async () => {
    writeWaitingDrafts(toFormId(GUIDE), [
      { values: { ...meta, summary: '' }, baseline: meta },
      {
        values: {
          ...meta,
          summary: 'Second',
          meta: { note: 'n', other: null, deep: { x: null } },
        },
        baseline: meta,
      },
    ]);
    asReference();
    const { user } = await open(GUIDE);
    expect(await copiedEdits(user)).toEqual([
      { summary: '' },
      { summary: 'Second', meta: { note: 'n' } },
    ]);
  });

  it('keeps the unfit edit of a draft in its live slot through Discard', async () => {
    const draft = {
      values: { ...meta, title: 'Mine', summary: 'Short mine' },
      baseline: meta,
    };
    writeDraft(toFormId(GUIDE), draft);
    asReference();
    const real = localStorage.setItem.bind(localStorage);
    let full = true;
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (full && key.endsWith('#waiting')) throw new Error('full');
      real(key, value);
    });
    consoleGuard.expect(/could not store the draft/);
    const { user } = await open(GUIDE);
    await resume();
    await discardPrompt(user);

    // The browser stores nothing, so the draft stays whole.
    expect(readDraft(toFormId(GUIDE))).toEqual(draft);
    expect(await resume()).toBeVisible();

    full = false;
    await discardPrompt(user);
    expect(await screen.findByText(TEMPLATE_TEXT)).toBeVisible();
    expect(readDraft(toFormId(GUIDE))).toBeUndefined();
    expect(await copiedEdits(user)).toEqual({ summary: 'Short mine' });
  });

  it('says the save failed when an older copy decides the prompt', async () => {
    writeWaitingDrafts(toFormId(GUIDE), [
      { values: { ...meta, title: 'Older' }, baseline: meta },
    ]);
    const { user } = await open(GUIDE);
    await type(user, 'Summary', ' mine');
    asReference();
    await user.click(saveButton());

    expect(await screen.findByText('Couldn’t save your changes')).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByText('Resume your unsaved edits?')).toBeNull()
    );
  });

  it('raises the prompt again for a second refusal right after Resume', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'b' });
    await user.click(saveButton());
    await user.click(await resume());
    write(PAGE, { title: 'About', tag: 'c' });
    await user.click(screen.getByRole('button', { name: /^Save all/ }));

    await waitFor(() =>
      expect(screen.getByText('Couldn’t save your changes')).toBeVisible()
    );
    expect(await resume()).toBeVisible();
  });

  it('asks for no save after a Resume that leaves nothing to save', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    await goTo(OTHER);
    write(PAGE, { title: 'About mine', tag: 'a' });
    await user.click(screen.getByRole('button', { name: /^Save all/ }));
    await waitFor(() =>
      expect(useFormStore.getState().saveAll.running).toBeNull()
    );
    await goTo(PAGE);
    await user.click(await resume());

    await waitFor(() =>
      expect(useFormStore.getState().saveAll.results).toEqual({})
    );
    expect(
      screen.queryByText('Your changes are back on top of the saved version.')
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save again' })).toBeNull();
  });
});

describe('the toast after Resume', () => {
  const back = 'Your changes are back on top of the saved version.';
  // The toast also times out by itself, so these look for the call that closes it.
  const resumedToast = expect.stringMatching(/^resumed:/);
  const gone = async () => {
    await waitFor(() =>
      expect(toast.dismiss).toHaveBeenCalledWith(resumedToast)
    );
    await waitFor(() => expect(screen.queryByText(back)).toBeNull());
  };
  const saveAll = () => screen.getByRole('button', { name: /^Save all/ });
  const openOther = async () => {
    await goTo(OTHER);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('Other')
    );
  };

  const resumed = async (appConfig?: typeof requiredTitle) => {
    const opened = await open(PAGE, appConfig);
    await type(opened.user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await save(opened.user);
    await opened.user.click(await resume());
    expect(await screen.findByText(back)).toBeVisible();
    vi.spyOn(toast, 'dismiss');
    return opened;
  };

  it('closes when the next save succeeds', async () => {
    const { user } = await resumed();
    await save(user);
    expect(phaseOf()).toBe('saved');
    await gone();
  });

  it('closes when the next save is refused, and only the prompt shows', async () => {
    const { user } = await resumed();
    write(PAGE, { title: 'About', tag: 'again' });
    await save(user);
    expect(phaseOf()).toBe('failed');
    await gone();
    // The earlier prompt can still be fading out.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Resume' })).toBeVisible()
    );
  });

  it('does not show when Resume is pressed while a save runs', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await save(user);
    const prompt = await resume();
    await type(user, 'Tag', ' more');
    let release = () => {};
    holdWrite = new Promise((resolve) => {
      release = resolve;
    });
    await user.click(saveButton());
    await user.click(prompt);
    act(release);
    await waitFor(() => expect(phaseOf()).not.toBe('saving'));
    expect(screen.queryByText(back)).toBeNull();
  });

  it('closes when a save is stopped by validation', async () => {
    const { user } = await resumed(requiredTitle);
    await user.clear(await input('Title'));
    await user.click(saveButton());
    await gone();
    expect(files[PAGE]?.document).toMatchObject({ title: 'About' });
  });

  it('closes when Save All saves the document after the editor left it', async () => {
    const { user } = await resumed();
    await openOther();
    await user.click(saveAll());
    await waitFor(() => expect(phaseOf()).toBe('saved'));
    await gone();
  });

  it('stays up through a save of another document', async () => {
    const { user } = await resumed();
    await openOther();
    await type(user, 'Title', ' mine');
    await user.click(saveButton());
    await waitFor(() => expect(phaseOf(OTHER)).toBe('saved'));
    expect(toast.dismiss).not.toHaveBeenCalledWith(resumedToast);
  });

  it('gives focus back when Cmd+S is pressed from its button', async () => {
    const { user } = await resumed();
    const title = await input('Title');
    act(() => title.focus());
    act(() => screen.getByRole('button', { name: 'Save again' }).focus());
    await user.keyboard('{Meta>}s{/Meta}');
    await waitFor(() => expect(phaseOf()).toBe('saved'));
    await gone();
    await waitFor(async () => expect(await input('Title')).toHaveFocus());
  });
});

describe('a Save results row of a refused document', () => {
  const saveAll = () => screen.getByRole('button', { name: /^Save all/ });
  const results = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(
      await screen.findByRole('button', { name: 'Save results' })
    );
    return screen.findByRole('dialog', { name: 'Save results' });
  };

  it('has no Resume, and says that a reload brings the prompt back', async () => {
    const { user, unmount } = await open();
    await type(user, 'Title', ' mine');
    await goTo(OTHER);
    await input('Title');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await user.click(saveAll());
    await screen.findByText('Save All: 1 document not saved');

    const dialog = await results(user);
    expect(dialog).toHaveTextContent(
      "Not saved: Couldn't save. Someone else saved this document first."
    );
    expect(
      within(dialog).queryByRole('button', { name: /^Resume/ })
    ).toBeNull();
    await user.keyboard('{Escape}');
    await goTo(PAGE);
    await resume();
    await goTo(OTHER);
    expect(await results(user)).toHaveTextContent(
      'Not saved: Your edits are kept. Reload, then open the document to get them back.'
    );

    unmount();
    act(() => toast.dismiss());
    useFormStore.setState(useFormStore.getInitialState(), true);
    await open();
    expect(await resume()).toBeVisible();
  });

  it('moves focus off the list when its last row goes, and stays closed', async () => {
    consoleGuard.expect(/Save failed/);
    const { user } = await open();
    await type(user, 'Title', ' mine');
    delete files[PAGE];
    await user.click(saveAll());
    await results(user);
    act(() => useFormStore.getState().clearFailedResult(toFormId(PAGE)));

    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
    expect(document.activeElement).toBe(saveAll());
    await user.click(saveAll());
    await screen.findByRole('button', { name: 'Save results' });
    expect(screen.queryByRole('dialog', { name: 'Save results' })).toBeNull();
  });
});

describe('a form left and opened again', () => {
  const leaveAndReturn = async (want: string) => {
    await goTo(OTHER);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('Other')
    );
    await goTo(PAGE);
    await waitFor(async () => expect(await input('Title')).toHaveValue(want));
  };
  const discardUnsaved = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
  };
  const holdNextWrite = () => {
    let release = () => {};
    holdWrite = new Promise((resolve) => {
      release = resolve;
    });
    return async () => {
      await act(async () => release());
      holdWrite = undefined;
      await waitFor(() => expect(phaseOf()).not.toBe('saving'));
    };
  };

  it('keeps their change through a refusal, Resume and two saves', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    await leaveAndReturn('About mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await save(user);
    await expectRefused();
    await user.click(await resume());
    await save(user);
    expect(await input('Tag')).toHaveValue('theirs');
    await type(user, 'Title', '!');
    await save(user);
    expect(await input('Tag')).toHaveValue('theirs');
    expect(files[PAGE]?.document).toEqual({
      title: 'About mine!',
      tag: 'theirs',
    });
  });

  it('keeps their change through a save, a refetch and two saves', async () => {
    const { user, refetch } = await open();
    await type(user, 'Title', ' mine');
    await leaveAndReturn('About mine');
    await save(user);
    write(PAGE, { title: 'About mine', tag: 'theirs' });
    await refetch();
    await waitFor(async () => expect(await input('Tag')).toHaveValue('theirs'));
    await type(user, 'Title', '1');
    await save(user);
    expect(await input('Tag')).toHaveValue('theirs');
    await type(user, 'Title', '2');
    await save(user);
    expect(files[PAGE]?.document).toEqual({
      title: 'About mine12',
      tag: 'theirs',
    });
  });

  it('shows the current document at once after Discard, with no prompt', async () => {
    const { user, refetch } = await open();
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await refetch();
    await leaveAndReturn('About mine');
    await discardUnsaved(user);
    await waitFor(async () => expect(await input('Tag')).toHaveValue('theirs'));
    expect(await input('Title')).toHaveValue('About');
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    await type(user, 'Title', ' next');
    await save(user);
    expect(files[PAGE]?.document).toEqual({
      title: 'About next',
      tag: 'theirs',
    });
  });

  it('shows the saved document after Discard of text typed during a save', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    const release = holdNextWrite();
    await user.click(saveButton());
    await type(user, 'Title', ' more');
    await release();
    await leaveAndReturn('About mine more');
    await discardUnsaved(user);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('About mine')
    );
    await type(user, 'Title', '!');
    await save(user);
    expect(files[PAGE]?.document).toEqual({ title: 'About mine!', tag: 'a' });
  });

  it('keeps text typed during a save, and saves it next', async () => {
    const { user } = await open();
    await type(user, 'Title', ' mine');
    await leaveAndReturn('About mine');
    const release = holdNextWrite();
    await user.click(saveButton());
    await type(user, 'Title', ' more');
    await release();
    expect(await input('Title')).toHaveValue('About mine more');
    await save(user);
    expect(files[PAGE]?.document).toEqual({
      title: 'About mine more',
      tag: 'a',
    });
  });

  it('takes a later save that equals the discarded text', async () => {
    const { user, refetch } = await open();
    await type(user, 'Title', ' mine');
    await leaveAndReturn('About mine');
    await discardUnsaved(user);
    await waitFor(async () =>
      expect(await input('Title')).toHaveValue('About')
    );
    write(PAGE, { title: 'About mine', tag: 'a' });
    await refetch();
    await waitFor(() =>
      expect(useFormStore.getState().forms[toFormId(PAGE)]).toHaveProperty(
        'received',
        entryOf(PAGE)?.version
      )
    );
    await type(user, 'Tag', '!');
    await save(user);
    expect(files[PAGE]?.document).toEqual({ title: 'About mine', tag: 'a!' });
  });
});

describe('a waiting-draft prompt on a phone', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives the form room to scroll past it, until it goes', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: 375 >= Number(/min-width: (\d+)px/.exec(query)?.[1] ?? Infinity),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { user } = await open();
    const scroller = () => document.querySelector('[data-form-part="fields"]');
    await type(user, 'Title', ' mine');
    write(PAGE, { title: 'About', tag: 'theirs' });
    await save(user);
    await resume();
    expect(scroller()).toHaveClass('pb-72');

    await discardPrompt(user);
    await waitFor(() => expect(scroller()).not.toHaveClass('pb-72'));
  });
});

describe('a conflict the saved version already answers', () => {
  it.each(['on screen', 'left'])(
    'drops the Save results row of a document %s',
    async (where) => {
      const { user } = await open();
      await type(user, 'Title', ' mine');
      if (where === 'left') await goTo(OTHER);
      write(PAGE, { title: 'About mine', tag: 'a' });
      await user.click(screen.getByRole('button', { name: /^Save all/ }));
      await waitFor(() =>
        expect(useFormStore.getState().saveAll.running).toBeNull()
      );
      if (where === 'left') await goTo(PAGE);

      await waitFor(() =>
        expect(useFormStore.getState().saveAll.results).toEqual({})
      );
      expect(useFormStore.getState().saves[toFormId(PAGE)]).toBeUndefined();
    }
  );
});
