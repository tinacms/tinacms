import { QueryClient } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { afterEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import { ContentError } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { contentKeys } from '../editor/content-queries';
import { TinaProvider } from '../editor/index';
import { formStatus, toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { connectionOf } from '../test/connection';
import { DocumentForm } from './document-form';
import { DocumentScope } from './document-scope';

const path = 'content/posts/hello.mdx';
const formId = toFormId(path);
const collection: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    { name: 'mine', label: 'Mine', type: 'string' },
    { name: 'theirs', label: 'Theirs', type: 'string' },
  ],
};

let stored: { document: TinaDocument; version: number };
let rewrites: boolean;
let count: number;
let queryClient: QueryClient;

const write = (document: TinaDocument) => {
  stored = { document, version: stored.version + 1 };
};
const entry = () => ({
  path,
  document: stored.document,
  revision: `r${stored.version}`,
});
const config = asResolvedConfig({
  plugins: [
    definePlugin({
      name: 'test:content',
      provides: ['content'],
      client: async () => ({
        default: {
          slice: () => ({
            list: async () => connectionOf([{ path }]),
            get: async () => entry(),
            update: async (
              _collection: string,
              _path: string,
              value: TinaDocument,
              baseRef?: string
            ) => {
              if (baseRef !== `r${stored.version}`) {
                throw new ContentError('conflict');
              }
              write(rewrites ? { ...value, mine: `${value.mine}~` } : value);
              return entry();
            },
          }),
        },
      }),
    }),
    stringFieldPlugin,
  ],
  schema: { collections: [collection] },
});

const input = (name: string) =>
  screen.findByRole<HTMLInputElement>('textbox', { name: new RegExp(name) });
const press = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));
const open = async () => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <TinaProvider config={config} queryClient={queryClient}>
      <DocumentScope collection={collection} path={path}>
        <DocumentForm />
      </DocumentScope>
      <Toaster />
    </TinaProvider>
  );
  await input('Mine');
};
const isDirty = () =>
  formStatus(useFormStore.getState().forms[formId]) === 'dirty';
const edit = async (name: 'Mine' | 'Theirs' = 'Mine') => {
  count += 1;
  fireEvent.change(await input(name), {
    target: { value: `${name.toLowerCase()} ${count}` },
  });
  await waitFor(() => expect(isDirty()).toBe(true));
};
const teammateSaves = () => {
  count += 1;
  write({ ...stored.document, theirs: `theirs ${count}` });
};

const refetch = () =>
  act(async () => {
    await queryClient.invalidateQueries({ queryKey: contentKeys.all() });
  });

const saveOnce = async (): Promise<'saved' | 'conflict'> => {
  const from = stored.version;
  await press('Save');
  return waitFor(() => {
    const { saves, waiting, forms } = useFormStore.getState();
    if (
      stored.version > from &&
      saves[formId]?.phase === 'saved' &&
      forms[formId]?.revision === `r${stored.version}`
    ) {
      return 'saved';
    }
    if (waiting[formId]?.some(({ cause }) => cause === 'conflict')) {
      return 'conflict';
    }
    throw new Error('The save still runs.');
  });
};
const resume = async () => {
  await press('Resume');
  await waitFor(() => expect(isDirty()).toBe(true));
};
const save = async () => {
  if ((await saveOnce()) === 'saved') return;
  await resume();
  expect(await saveOnce()).toBe('saved');
};
const conflict = async () => {
  if (!isDirty()) await edit();
  teammateSaves();
  expect(await saveOnce()).toBe('conflict');
};
const discardWaiting = async () => {
  await press('Discard');
  await act(async () => {
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /Discard/,
      })
    );
  });
  await waitFor(() =>
    expect(useFormStore.getState().waiting[formId] ?? []).toEqual([])
  );
};
const reopen = async () => {
  cleanup();
  await open();
};

const EVENTS = {
  'a reopen': reopen,
  'a save': async () => {
    if (!isDirty()) await edit();
    await save();
  },
  'a save that the server rewrites': async () => {
    if (!isDirty()) await edit();
    rewrites = true;
    await save();
    rewrites = false;
  },
  'a conflict and Resume': async () => {
    await conflict();
    await resume();
  },
  'a conflict and Discard': async () => {
    await conflict();
    await discardWaiting();
  },
  'a Discard of the edits': async () => {
    if (!isDirty()) await edit();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Document actions' })
    );
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await act(async () => {
      fireEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: /Discard/,
        })
      );
    });
    await waitFor(() => expect(isDirty()).toBe(false));
  },
  'a new version from a teammate': async () => {
    teammateSaves();
    await refetch();
  },
  'a save that a teammate undoes': async () => {
    if (isDirty()) await save();
    const before = stored.document;
    await edit();
    await save();
    write(before);
    await refetch();
  },
  'a conflict with a version that reads the same, and Discard': async () => {
    if (isDirty()) await save();
    await edit();
    write(stored.document);
    expect(await saveOnce()).toBe('conflict');
    await discardWaiting();
  },
  'a page reload and Resume': async () => {
    if (!isDirty()) await edit();
    cleanup();
    useFormStore.setState({ forms: {}, saves: {} });
    await open();
    await resume();
  },
} satisfies Record<string, () => Promise<void>>;

const STARTS = {
  'opened once': async () => {},
  'reopened with unsaved edits': async () => {
    await edit();
    await reopen();
  },
  'reopened after a save': async () => {
    await edit();
    await save();
    await reopen();
  },
  'reopened with edits that a conflict replaced': async () => {
    await edit();
    await reopen();
    await conflict();
    await resume();
  },
} satisfies Record<string, () => Promise<void>>;

const shown = async () => ({
  mine: (await input('Mine')).value,
  theirs: (await input('Theirs')).value,
});

afterEach(() => {
  cleanup();
  useFormStore.getState().removeForm(formId);
  useFormStore.setState({ forms: {}, saves: {}, waiting: {} });
  localStorage.clear();
});

describe.each(Object.entries(STARTS))('A form that was %s', (_start, start) => {
  it.each(Object.entries(EVENTS))(
    'holds the saved document after %s',
    async (_event, run) => {
      count = 0;
      rewrites = false;
      stored = { document: { mine: 'mine', theirs: 'theirs' }, version: 1 };
      localStorage.clear();
      await open();
      await start();
      await run();
      const { mine } = await shown();
      expect(useFormStore.getState().forms[formId]?.values).toMatchObject(
        await shown()
      );
      if (!isDirty()) expect(await shown()).toEqual(stored.document);
      await edit('Theirs');
      const theirsNow = `theirs ${count}`;
      await save();
      expect(stored.document).toEqual({ mine, theirs: theirsNow });
      for (const _round of [1, 2]) {
        const { theirs } = stored.document;
        await edit();
        const mine = `mine ${count}`;
        await save();
        expect(stored.document).toEqual({ mine, theirs });
        await waitFor(async () =>
          expect(await shown()).toEqual({ mine, theirs })
        );
        expect(isDirty()).toBe(false);
      }
    }
  );
});
