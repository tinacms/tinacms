import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type { Media } from '@toolkit/core/media';
import { CMSContext } from '@toolkit/react-core/use-cms';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ImageField } from './image-field-plugin';

const media = (filename: string): Media => ({
  type: 'file',
  id: filename,
  filename,
  directory: '',
  src: `/uploads/${filename}`,
});

const setup = () => {
  const onChange = vi.fn();
  const open = vi.fn();
  const uploads: Array<{
    resolve: (m: Media[]) => void;
    reject: (e: Error) => void;
  }> = [];
  const cms = {
    media: {
      open,
      accept: '*',
      store: {},
      persist: () =>
        new Promise<Media[]>((resolve, reject) =>
          uploads.push({ resolve, reject })
        ),
    },
    alerts: { error: vi.fn() },
    events: { subscribe: () => () => {}, dispatch: vi.fn() },
  };
  const form = { getState: () => ({ values: {} }) };

  const mount = (value = '') => {
    // Only what the image field reads.
    const props = {
      field: { name: 'hero', accept: 'png', clearable: true },
      input: { name: 'group.hero', value, onChange },
      meta: {},
      form,
      tinaForm: { id: 'page' },
    } as unknown as React.ComponentProps<typeof ImageField>;
    return render(
      <CMSContext.Provider value={{ cms, dispatch: vi.fn(), state: {} } as any}>
        <ImageField {...props} />
      </CMSContext.Provider>
    );
  };

  const drop = async (view: ReturnType<typeof mount>, name: string) => {
    const before = uploads.length;
    fireEvent.change(view.container.querySelector('input[type="file"]')!, {
      target: { files: [new File(['x'], name, { type: 'image/png' })] },
    });
    await waitFor(() => expect(uploads).toHaveLength(before + 1));
    return uploads[before];
  };

  const pick = (view: ReturnType<typeof mount>, name: string) => {
    // The empty field's button shows a spinner while an upload runs.
    fireEvent.click(view.container.querySelector('button')!);
    return act(async () => open.mock.calls.at(-1)![0].onSelect(media(name)));
  };

  const finish = (upload: (typeof uploads)[number], name: string) =>
    act(async () => upload.resolve([media(name)]));

  return { mount, drop, pick, finish, onChange };
};

const written = (onChange: ReturnType<typeof vi.fn>) =>
  onChange.mock.calls.map(([value]) => value);

describe('image field: the newest choice wins', () => {
  it('fills the field when there is no newer choice', async () => {
    const { mount, drop, finish, onChange } = setup();
    const view = mount();
    await finish(await drop(view, 'z.png'), 'z.png');

    expect(written(onChange)).toEqual(['/uploads/z.png']);
  });

  it('keeps a file picked while the upload ran', async () => {
    const { mount, drop, pick, finish, onChange } = setup();
    const view = mount();
    const upload = await drop(view, 'z.png');
    await pick(view, 'new.png');
    await finish(upload, 'z.png');

    expect(written(onChange)).toEqual(['/uploads/new.png']);
  });

  it('keeps it when the field was closed and reopened in between', async () => {
    const { mount, drop, pick, finish, onChange } = setup();
    const first = mount();
    const upload = await drop(first, 'z.png');
    first.unmount();
    await pick(mount(), 'new.png');
    await finish(upload, 'z.png');

    expect(written(onChange)).toEqual(['/uploads/new.png']);
  });

  it('stays empty when cleared while an earlier upload runs', async () => {
    const { mount, drop, finish, onChange } = setup();
    const first = mount();
    const upload = await drop(first, 'z.png');
    first.unmount();
    const reopened = mount('/uploads/old.png');
    fireEvent.click(reopened.container.querySelectorAll('button')[1]);
    await finish(upload, 'z.png');

    expect(written(onChange)).toEqual(['']);
  });

  it.each([
    ['earlier', [0, 1], ['/uploads/a.png', '/uploads/b.png']],
    ['later', [1, 0], ['/uploads/b.png']],
  ])(
    'ends with the later drop when the %s one finishes first',
    async (_, order, expected) => {
      const { mount, drop, finish, onChange } = setup();
      const view = mount();
      const drops = [await drop(view, 'a.png'), await drop(view, 'b.png')];
      for (const index of order) {
        await finish(drops[index], ['a.png', 'b.png'][index]);
      }

      expect(written(onChange)).toEqual(expected);
    }
  );

  it('uses the earlier file when the later drop fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { mount, drop, finish, onChange } = setup();
    const view = mount();
    const earlier = await drop(view, 'a.png');
    const later = await drop(view, 'b.png');
    await act(async () => later.reject(new Error('nope')));
    await finish(earlier, 'a.png');

    expect(written(onChange)).toEqual(['/uploads/a.png']);
    vi.restoreAllMocks();
  });

  it('uses the earlier file when the later choice is refused', async () => {
    const { mount, drop, pick, finish, onChange } = setup();
    const view = mount();
    const upload = await drop(view, 'a.png');
    await pick(view, 'notes.txt');
    await finish(upload, 'a.png');

    expect(written(onChange)).toEqual(['/uploads/a.png']);
  });
});
