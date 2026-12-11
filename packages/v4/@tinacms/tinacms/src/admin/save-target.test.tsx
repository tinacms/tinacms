import { QueryClient } from '@tanstack/react-query';
import { configure } from '@testing-library/dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { asResolvedConfig } from '../config';
import type { DocumentEntry } from '../core/content/contract';
import { definePlugin } from '../core/plugin';
import type { TinaDocument } from '../core/schema/types';
import { formStatus, toFormId, useFormStore } from '../form/form-store';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { TinaAdmin } from './admin';

configure({ asyncUtilTimeout: 20_000 });

const POST_A = 'content/posts/a.mdx';
const POST_B = 'content/posts/b.mdx';
const hashOf = (path: string) =>
  `#/collections/post/${encodeURIComponent(path)}`;

let files: Record<string, TinaDocument>;
let writes: { path: string; value: TinaDocument }[];
let afterSaves: string[];
let hookGate: { wait: Promise<void>; open: () => void };

const gate = () => {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
};

const slowHookPlugin = definePlugin({
  name: 'test:slow-hook',
  provides: ['hooks'],
  hooks: ['slow'],
  client: async () => ({
    default: {
      hooks: {
        slow: () => ({
          beforeSave: async (document: TinaDocument) => {
            await hookGate.wait;
            return document;
          },
          afterSave: (_document: TinaDocument, scope: { path: string }) => {
            afterSaves.push(scope.path);
          },
        }),
      },
    },
  }),
});

const contentPlugin = definePlugin({
  name: 'test:content',
  provides: ['content'],
  client: async () => ({
    default: {
      slice: () => ({
        local: true,
        list: async () => Object.keys(files).map((path) => ({ path })),
        get: async (
          _collection: string,
          path: string
        ): Promise<DocumentEntry | null> => {
          const document = files[path];
          return document ? { path, document } : null;
        },
        update: async (
          _collection: string,
          path: string,
          value: TinaDocument
        ) => {
          writes.push({ path, value });
          files[path] = value;
          return { path, document: value };
        },
      }),
    },
  }),
});

const renderAdmin = () =>
  render(
    <TinaAdmin
      config={asResolvedConfig({
        plugins: [contentPlugin, slowHookPlugin, stringFieldPlugin],
        schema: {
          collections: [
            {
              name: 'post',
              label: 'Posts',
              path: 'content/posts',
              format: 'mdx',
              hooks: [{ name: 'slow' }],
              fields: [{ name: 'title', label: 'Title', type: 'string' }],
            },
          ],
        },
      })}
      queryClient={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    />
  );

const goTo = (path: string) =>
  act(() => {
    window.location.hash = hashOf(path);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });

const titleInput = () =>
  screen.findByLabelText(/^Title\b/, { selector: 'input' });

beforeEach(() => {
  files = {
    [POST_A]: { title: 'Post A' },
    [POST_B]: { title: 'Post B' },
  };
  writes = [];
  afterSaves = [];
  hookGate = gate();
  window.location.hash = '';
});

describe('a save started on one document', () => {
  it.each([
    [
      'the Save button',
      () => fireEvent.click(screen.getByRole('button', { name: 'Save' })),
    ],
    [
      'Cmd/Ctrl+S',
      () =>
        fireEvent.keyDown(document.body, {
          key: 's',
          code: 'KeyS',
          metaKey: true,
        }),
    ],
  ])(
    'writes to that document after %s, even when another document opens while a hook runs',
    async (_, pressSave) => {
      const user = userEvent.setup();
      window.location.hash = hashOf(POST_A);
      renderAdmin();
      await user.type(await titleInput(), ' edited');

      pressSave();
      await goTo(POST_B);
      await waitFor(async () =>
        expect(await titleInput()).toHaveValue('Post B')
      );
      await act(async () => hookGate.open());

      await waitFor(() => expect(afterSaves).toHaveLength(1));
      expect(formStatus(useFormStore.getState().forms[toFormId(POST_A)])).toBe(
        'clean'
      );
      expect(writes).toEqual([
        { path: POST_A, value: { title: 'Post A edited' } },
      ]);
      expect(files[POST_B]).toEqual({ title: 'Post B' });
      expect(afterSaves).toEqual([POST_A]);
      expect(await titleInput()).toHaveValue('Post B');
    }
  );
});
