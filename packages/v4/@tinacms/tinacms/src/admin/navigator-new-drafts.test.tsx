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
import { afterEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import { ContentError, type ContentProvider } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import type { TinaDocument } from '../core/schema/types';
import {
  readWaitingDrafts,
  writeDraft,
  writeWaitingDrafts,
} from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { connectionOf } from '../test/connection';
import { simulateReload } from '../test/simulate-reload';
import { TinaAdmin } from './admin';

const EXISTING = 'content/posts/hello.mdx';
const NEW_COPY = 'content/posts/hello-copy.mdx';
const GONE = 'content/posts/gone.mdx';

// Files that turn up after the admin has read their path as missing.
let added: Record<string, TinaDocument> = {};
let failGet = false;
let writes: { path: string; value: TinaDocument }[] = [];

const provider: ContentProvider = {
  list: async () => connectionOf([{ path: EXISTING }]),
  get: async (_collection, path) => {
    if (failGet) throw new Error('disk unreadable');
    if (path === EXISTING) return { path, document: { title: 'Hello' } };
    return added[path] ? { path, document: added[path] } : null;
  },
  create: async (_collection, path, value) => {
    if (added[path]) throw new ContentError('name-taken');
    writes.push({ path, value });
    return { path, document: value };
  },
  update: async (_collection, path, value) => {
    writes.push({ path, value });
    return { path, document: value };
  },
};

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({ default: { slice: () => ({ ...provider }) } }),
});

const renderAdmin = (
  outer = false,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) =>
  render(
    <TinaAdmin
      config={asResolvedConfig({
        plugins: [contentPlugin, stringFieldPlugin],
        schema: {
          collections: [
            {
              name: 'post',
              label: 'Posts',
              path: 'content/posts',
              format: 'mdx',
              fields: [
                { name: 'title', label: 'Title', type: 'string' },
                { name: 'note', label: 'Note', type: 'string' },
              ],
            },
            ...(outer
              ? [
                  {
                    name: 'site',
                    label: 'Site',
                    path: 'content',
                    format: 'md' as const,
                    fields: [
                      {
                        name: 'title',
                        label: 'Title',
                        type: 'string' as const,
                      },
                    ],
                  },
                ]
              : []),
          ],
        },
      })}
      queryClient={queryClient}
    />
  );

afterEach(() => {
  window.location.hash = '';
  useFormStore.setState({ forms: {} });
  added = {};
  failGet = false;
  writes = [];
});

describe('the unsaved-only navigator and documents with no file yet', () => {
  it('lists a new-document draft under its collection and keeps it out of the missing-file list', async () => {
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(NEW_COPY), { title: 'Copy' });
    writeDraft(toFormId(GONE), {
      values: { title: 'Edited' },
      baseline: { title: 'Was' },
    });
    window.location.hash = '#/collections?unsaved';
    renderAdmin();

    const unsaved = await screen.findByRole('list', {
      name: 'Posts unsaved documents',
    });
    expect(
      within(unsaved).getByRole('button', { name: /hello-copy\.mdx/ })
    ).toBeVisible();

    const missing = await screen.findByRole('list', {
      name: 'Edits for documents that are gone',
    });
    expect(within(missing).getByText('gone.mdx')).toBeVisible();
    expect(within(missing).queryByText('hello-copy.mdx')).toBeNull();
  });

  it('still reads a draft stored without the new marker as an edit to a missing file', async () => {
    writeDraft(toFormId(NEW_COPY), {
      values: { title: 'Copy' },
      baseline: {},
    });
    window.location.hash = '#/collections?unsaved';
    renderAdmin();

    const missing = await screen.findByRole('list', {
      name: 'Edits for documents that are gone',
    });
    expect(within(missing).getByText('hello-copy.mdx')).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole('list', { name: 'Posts unsaved documents' })
      ).toBeNull()
    );
  });

  it('lists a new document only under the collection whose folder is the longest match', async () => {
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(NEW_COPY), { title: 'Copy' });
    window.location.hash = '#/collections?unsaved';
    renderAdmin(true);
    await screen.findByRole('list', { name: 'Posts unsaved documents' });
    expect(
      screen.queryByRole('list', { name: 'Site unsaved documents' })
    ).toBeNull();
  });
});

describe('opening the edits of a document with no file', () => {
  const title = () => screen.getByLabelText(/^Title\b/);
  const gone = () =>
    screen.queryByRole('list', { name: 'Edits for documents that are gone' });
  const stored = {
    values: { title: 'Edited', note: 'Old note' },
    baseline: { title: 'Was', note: 'Old note' },
  };
  const openRow = async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    window.location.hash = '#/collections?unsaved';
    renderAdmin(false, queryClient);
    await user.click(
      await screen.findByRole('button', { name: 'Open gone.mdx' })
    );
    const fileAppears = async () => {
      added[GONE] = { title: 'Theirs', note: 'Newer note' };
      await act(() => queryClient.invalidateQueries());
    };
    return { user, fileAppears };
  };
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.keyboard('{Meta>}s{/Meta}');

  it('offers no Open for a path that no collection owns', async () => {
    writeDraft(toFormId('elsewhere/gone.mdx'), stored);
    window.location.hash = '#/collections?unsaved';
    renderAdmin();
    await screen.findByRole('button', { name: 'Discard edits to gone.mdx' });
    expect(screen.queryByRole('button', { name: 'Open gone.mdx' })).toBeNull();
  });

  it('opens edits held only as a waiting copy, and Save clears them', async () => {
    writeWaitingDrafts(toFormId(GONE), [stored]);
    const { user } = await openRow();
    await waitFor(() => expect(title()).toHaveValue('Edited'));
    expect(gone()).toBeNull();
    expect(writes).toHaveLength(0);
    await save(user);
    await waitFor(() => expect(writes).toHaveLength(1));
    await waitFor(() =>
      expect(readWaitingDrafts(toFormId(GONE))).toHaveLength(0)
    );
    expect(screen.queryByText('Resume your unsaved edits?')).toBeNull();
  });

  it('converts nothing when the file cannot be read', async () => {
    writeDraft(toFormId(GONE), stored);
    failGet = true;
    await openRow();
    expect(
      await screen.findByRole('heading', { name: 'Cannot open document' })
    ).toBeVisible();
    expect(useFormStore.getState().forms[toFormId(GONE)]).toBeUndefined();
  });

  it('writes nothing over a file that appears, and Resume puts back only what changed', async () => {
    writeDraft(toFormId(GONE), stored);
    const { user, fileAppears } = await openRow();
    await waitFor(() => expect(title()).toHaveValue('Edited'));
    await fileAppears();
    expect(title()).toHaveValue('Edited');
    await save(user);
    await screen.findAllByText(/already exists|name/i);
    expect(writes).toHaveLength(0);
    expect(title()).toHaveValue('Edited');

    // Opening the file afresh offers the edits.
    cleanup();
    simulateReload();
    renderAdmin();
    await waitFor(() => expect(title()).toHaveValue('Theirs'));
    const prompt = (
      await screen.findByText('Resume your unsaved edits?')
    ).closest('[data-slot=toast]') as HTMLElement;
    await user.click(within(prompt).getByRole('button', { name: 'Resume' }));
    await waitFor(() => expect(title()).toHaveValue('Edited'));
    expect(screen.getByLabelText(/^Note\b/)).toHaveValue('Newer note');
  });

  it('leaves the document on Discard although a file has appeared, then shows the file', async () => {
    writeDraft(toFormId(GONE), stored);
    const { user, fileAppears } = await openRow();
    await waitFor(() => expect(title()).toHaveValue('Edited'));
    await fileAppears();
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: /Discard/,
      })
    );
    await waitFor(() => expect(screen.queryByLabelText(/^Title\b/)).toBeNull());
    act(() => {
      window.location.hash = `#/collections/post/${encodeURIComponent(GONE)}`;
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(title()).toHaveValue('Theirs'));
  });
});
