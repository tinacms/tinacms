import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { asResolvedConfig } from '../config';
import type { ContentProvider } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import {
  listStoredDraftIds,
  writeDraft,
  writeWaitingDrafts,
} from '../form/drafts';
import { toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';

const EXISTING = 'content/posts/hello.mdx';
const NEW_COPY = 'content/posts/hello-copy.mdx';
const GONE = 'content/posts/gone.mdx';

const provider: ContentProvider = {
  list: async () => connectionOf([{ path: EXISTING }]),
  get: async (_collection, path) =>
    path === EXISTING ? { path, document: { title: 'Hello' } } : null,
  update: async (_collection, path, document) => ({ path, document }),
};

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({ default: { slice: () => ({ ...provider }) } }),
});

const renderAdmin = (outer = false) =>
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
              fields: [{ name: 'title', label: 'Title', type: 'string' }],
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
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />
  );

afterEach(() => {
  window.location.hash = '';
  useFormStore.setState({ forms: {} });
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

describe('discarding a kept draft while another collection fails to load', () => {
  type Format = 'md' | 'mdx' | 'json' | 'yaml';
  const collection = (name: string, path: string, format: Format) => ({
    name,
    label: name,
    path,
    format,
    fields: [{ name: 'title', label: 'Title', type: 'string' as const }],
  });
  const SITE = collection('site', 'content', 'mdx');
  const JSON_SITE = collection('site', 'content', 'json');
  const POSTS = collection('post', 'content/posts', 'mdx');
  const PAGES = collection('page', 'content/pages', 'mdx');

  // A failed draft move leaves the waiting copy behind.
  const keepThroughFailedMove = (kept: string) => {
    writeWaitingDrafts(toFormId(kept), [
      { values: { title: 'Kept' }, baseline: { title: 'Was' } },
    ]);
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    useFormStore
      .getState()
      .moveForm(toFormId(kept), toFormId(kept.replace('/a/', '/b/')));
    write.mockRestore();
    warn.mockRestore();
  };

  const renderWithFailing = (
    failing: string,
    collections: ReturnType<typeof collection>[],
    kept: string
  ) => {
    keepThroughFailedMove(kept);
    const broken = definePlugin({
      name: 'test:content',
      provides: ['content'],
      client: async () => ({
        default: {
          slice: () => ({
            ...provider,
            list: async (name: string) => {
              if (name === failing) throw new Error('Server error.');
              return connectionOf([{ path: EXISTING }]);
            },
          }),
        },
      }),
    });
    onTestFinished(() => localStorage.clear());
    window.location.hash = '#/collections?unsaved';
    render(
      <TinaAdmin
        config={asResolvedConfig({
          plugins: [broken, stringFieldPlugin],
          schema: { collections },
        })}
        queryClient={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      />
    );
  };

  it.each([
    ['an unrelated collection', 'page', [SITE, POSTS, PAGES], 'mdx'],
    [
      'an outer collection that cannot read the file',
      'site',
      [JSON_SITE, POSTS, PAGES],
      'mdx',
    ],
  ])(
    'offers Discard while %s fails to load',
    async (_, failing, collections, extension) => {
      const user = userEvent.setup();
      const kept = `content/posts/a/gone.${extension}`;
      renderWithFailing(failing, collections, kept);

      await screen.findByText(new RegExp(`Could not load ${failing}`));
      await user.click(
        await screen.findByRole('button', {
          name: `Discard edits to gone.${extension}`,
        })
      );
      const dialog = await screen.findByRole('alertdialog');
      await user.click(
        within(dialog).getByRole('button', { name: /^Discard/ })
      );

      await waitFor(() => expect(listStoredDraftIds()).toEqual([]));
    }
  );

  it.each([
    ['its own collection', 'post', [SITE, POSTS, PAGES], 'mdx'],
    ['an outer collection that reads it', 'site', [SITE, POSTS, PAGES], 'mdx'],
    [
      'its own collection, spelled with ./,',
      'post',
      [SITE, collection('post', './content/posts', 'mdx'), PAGES],
      'mdx',
    ],
    [
      'its own collection, with a path outside the project,',
      'post',
      [SITE, collection('post', '../site/content/posts', 'mdx'), PAGES],
      'mdx',
    ],
    [
      'an outer collection, with a custom extension,',
      'site',
      [JSON_SITE, POSTS, PAGES],
      'yml',
    ],
    [
      'the only collection that reads it',
      'site',
      [SITE, collection('post', 'content/posts', 'json'), PAGES],
      'mdx',
    ],
    [
      'any collection, when none reads the file,',
      'page',
      [SITE, POSTS, PAGES],
      'yaml',
    ],
  ])(
    'offers no Discard while %s fails to load',
    async (_, failing, collections, extension) => {
      const kept = `content/posts/a/gone.${extension}`;
      renderWithFailing(failing, collections, kept);

      await screen.findByText(new RegExp(`Could not load ${failing}`));
      expect(
        screen.queryByRole('button', {
          name: `Discard edits to gone.${extension}`,
        })
      ).toBeNull();
      expect(listStoredDraftIds()).toContain(kept);
    }
  );
});
