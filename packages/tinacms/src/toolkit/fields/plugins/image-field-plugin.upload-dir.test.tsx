import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TinaMediaStore } from '@toolkit/core/media-store.default';
import { CMSContext } from '@toolkit/react-core/use-cms';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImageField } from './image-field-plugin';

const foldersFor = async (
  uploadDir: string | undefined,
  { isTinaStore = true, isLocalMode = true } = {}
) => {
  const open = vi.fn();
  const persist = vi.fn().mockResolvedValue([]);
  const store = isTinaStore ? Object.create(TinaMediaStore.prototype) : {};
  const cms = {
    media: { open, persist, accept: '*', store },
    api: { tina: { isLocalMode } },
    alerts: { error: vi.fn() },
    events: { subscribe: () => () => {}, dispatch: vi.fn() },
  };

  const { container } = render(
    <CMSContext.Provider value={{ cms, dispatch: vi.fn(), state: {} } as any}>
      <ImageField
        field={
          {
            name: 'picture',
            component: 'image',
            uploadDir: () => uploadDir,
          } as any
        }
        input={{ name: 'picture', value: '', onChange: vi.fn() } as any}
        meta={{} as any}
        form={{ getState: () => ({ values: {} }) } as any}
        tinaForm={{ id: 'page' } as any}
      />
    </CMSContext.Provider>
  );

  fireEvent.click(screen.getByText(/Drag 'n' drop a file here/));
  fireEvent.drop(container.querySelector('input[type="file"]')!, {
    target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
  });
  await waitFor(() => expect(persist).toHaveBeenCalled());

  return [
    open.mock.calls[0][0].directory,
    persist.mock.calls[0][0][0].directory,
  ];
};

describe('image field uploadDir', () => {
  it.each([
    ['album%20one', 'album one'],
    ['C%23%20notes', 'C# notes'],
    ['posts%2Fcats', 'posts/cats'],
    ['100%', '100%'],
    ['posts', 'posts'],
    ['', ''],
    [undefined, undefined],
  ])('means the folder "%s" names on the local store', async (dir, folder) => {
    expect(await foldersFor(dir)).toEqual([folder, folder]);
  });

  it.each([{ isTinaStore: false }, { isLocalMode: false }])(
    'is passed on untouched with %o',
    async (setup) => {
      expect(await foldersFor('album%20one', setup)).toEqual([
        'album%20one',
        'album%20one',
      ]);
    }
  );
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
    const { container } = render(
      <CMSContext.Provider value={{ cms, dispatch: vi.fn() } as any}>
        <ImageField
          field={{ name: 'picture', component: 'image', accept } as any}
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

    await waitFor(() => expect(info).toHaveBeenCalled());
    expect(info).toHaveBeenCalledWith(
      `"a.png" was saved under a new name: "${filename}".`,
      10000
    );
    await waitFor(() => expect(onChange.mock.calls).toEqual(changes));
  });
});
