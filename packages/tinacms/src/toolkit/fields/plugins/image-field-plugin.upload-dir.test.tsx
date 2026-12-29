import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { TinaMediaStore } from '@toolkit/core/media-store.default';
import { CMSContext } from '@toolkit/react-core/use-cms';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImageField } from './image-field-plugin';

const dropOnField = (
  cms: unknown,
  field: Record<string, unknown>,
  onChange = vi.fn()
) => {
  const { container } = render(
    <CMSContext.Provider value={{ cms, dispatch: vi.fn(), state: {} } as any}>
      <ImageField
        field={{ name: 'picture', component: 'image', ...field } as any}
        input={{ name: 'picture', value: '', onChange } as any}
        meta={{} as any}
        form={{ getState: () => ({ values: {} }) } as any}
        tinaForm={{ id: 'page' } as any}
      />
    </CMSContext.Provider>
  );
  fireEvent.drop(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
  });
};

const api = (options: object) => ({
  isLocalMode: false,
  contentApiUrl: 'https://content.tinajs.io/content/1/github/main',
  options: {},
  ...options,
});

const tinaStore = (tina: object, isStatic = false, Store = TinaMediaStore) =>
  new Store(
    { api: { tina }, events: { subscribe: () => () => {} } } as any,
    isStatic ? { '0': [] } : undefined
  );

class Subclass extends TinaMediaStore {}

const local = api({ isLocalMode: true });
const cloud = api({ clientId: 'id' });
const selfHosted = api({ isCustomContentApi: true });

const foldersFor = async (
  uploadDir: string | undefined,
  store: object = tinaStore(local),
  tina: object = local
) => {
  const open = vi.fn();
  const persist = vi.fn().mockResolvedValue([]);
  const cms = {
    media: { open, persist, accept: '*', store },
    api: { tina },
    alerts: { error: vi.fn() },
    events: { subscribe: () => () => {}, dispatch: vi.fn() },
  };

  dropOnField(cms, { uploadDir: () => uploadDir });
  fireEvent.click(screen.getByText(/Drag 'n' drop a file here/));
  await waitFor(() => expect(persist).toHaveBeenCalled());

  return [
    open.mock.calls[0][0].directory,
    persist.mock.calls[0][0][0].directory,
  ];
};

describe('image field uploadDir', () => {
  it.each([
    ['C%23%20notes', 'C# notes'],
    ['posts%2Fcats', 'posts/cats'],
    ['posts', 'posts'],
    ['', ''],
    [undefined, undefined],
  ])('means the folder "%s" names on the local store', async (dir, folder) => {
    expect(await foldersFor(dir)).toEqual([folder, folder]);
  });

  const custom = {};
  it.each<[string, object, object, 'both' | 'drop' | 'none']>([
    ['local', tinaStore(local), local, 'both'],
    ['a local subclass', tinaStore(local, false, Subclass), local, 'both'],
    ['static local', tinaStore(local, true), local, 'drop'],
    ['static TinaCloud', tinaStore(cloud, true), cloud, 'none'],
    ['TinaCloud', tinaStore(cloud), cloud, 'none'],
    ['self-hosted', tinaStore(selfHosted), selfHosted, 'none'],
    ['S3', custom, local, 'none'],
    ['DigitalOcean', custom, local, 'none'],
    ['Azure', custom, local, 'none'],
    ['Cloudinary', custom, local, 'none'],
    ['a custom store', custom, local, 'none'],
  ])('decodes where %s needs it', async (_name, store, tina, decodes) => {
    for (const [dir, decoded] of [
      ['album%20one', 'album one'],
      ['album one', 'album one'],
      ['100%', '100%'],
    ]) {
      expect(await foldersFor(dir, store, tina)).toEqual([
        decodes === 'both' ? decoded : dir,
        decodes === 'none' ? dir : decoded,
      ]);
      cleanup();
    }
  });

  it('opens the static folder of that exact name', async () => {
    const file = (filename: string) =>
      ({ type: 'file', filename, id: filename }) as any;
    const folder = (filename: string, name: string) => ({
      ...file(filename),
      type: 'dir',
      children: { '0': [file(name)] },
    });
    const store = new TinaMediaStore({ api: { tina: local } } as any, {
      '0': [folder('album%20one', 'a.png'), folder('album one', 'b.png')],
    });

    const [directory] = await foldersFor('album%20one', store);
    const { items } = await store.list({ directory, thumbnailSizes: [] });

    expect(items.map((item) => item.filename)).toEqual(['a.png']);
  });
});

describe('image field drop of a taken name', () => {
  it.each([
    ['takes the new file', undefined, [['/a-1.png']]],
    ['refuses the type', 'image', []],
  ])('says the new name when the field %s', async (_, accept, changes) => {
    const info = vi.fn();
    const error = vi.fn();
    const onChange = vi.fn();
    // A saved file with no extension is one the narrowed field refuses.
    const filename = accept ? 'a-1' : 'a-1.png';
    const persist = vi
      .fn()
      .mockResolvedValue([{ filename, src: `/${filename}` }]);
    const cms = {
      media: { open: vi.fn(), persist, accept: '*', store: {} },
      api: { tina: {} },
      alerts: { info, error },
      events: { subscribe: () => () => {}, dispatch: vi.fn() },
    };
    dropOnField(cms, { accept }, onChange);

    await waitFor(() => expect(info).toHaveBeenCalled());
    expect(info).toHaveBeenCalledWith(
      `"a.png" was saved under a new name: "${filename}".`,
      10000
    );
    await waitFor(() => expect(onChange.mock.calls).toEqual(changes));
  });
});
