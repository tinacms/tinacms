import { QueryClient } from '@tanstack/react-query';
import { toast } from '@tinacms/ui/components/toast';
import { configure } from '@testing-library/dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import { ContentError, type DocumentEntry } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import type { TinaDocument } from '../core/schema/types';
import { formStatus, toFormId, useFormStore } from '../form/form-store';
import { contentKeys } from '../editor/content-queries';
import { FormProvider, TinaProvider } from '../editor/provider';
import { Field, useFormSave } from '../editor';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { guardConsole } from '../test/console-guard';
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

const config = asResolvedConfig({
  plugins: [contentPlugin, stringFieldPlugin],
  schema: { collections: [{ ...collection, fields: [...collection.fields] }] },
});

const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

const goTo = (path: string) =>
  act(() => {
    window.location.hash = `#/collections/post/${encodeURIComponent(path)}`;
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

const input = (label: 'Title' | 'Tag') =>
  screen.findByLabelText(new RegExp(`^${label}\\b`), { selector: 'input' });

const open = async (path = PAGE) => {
  const user = userEvent.setup();
  const client = newQueryClient();
  window.location.hash = `#/collections/post/${encodeURIComponent(path)}`;
  render(<TinaAdmin config={config} queryClient={client} />);
  await input('Title');
  // A refetch, as a window focus runs one.
  const refetch = () =>
    act(() => client.invalidateQueries({ queryKey: contentKeys.all() }));
  return { user, client, refetch };
};

const type = async (
  user: ReturnType<typeof userEvent.setup>,
  label: 'Title' | 'Tag',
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
  revisions = 0;
  files = {};
  write(PAGE, { title: 'About', tag: 'a' });
  write(OTHER, { title: 'Other', tag: 'o' });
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
    expect(screen.getByText('Refresh and try again.')).toBeVisible();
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
      'This document no longer exists. Refresh and try again.'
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
});
