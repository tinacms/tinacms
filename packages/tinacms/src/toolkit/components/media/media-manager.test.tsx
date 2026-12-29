import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EventBus } from '@toolkit/core/event';
import { MediaManager as MediaManagerCore } from '@toolkit/core/media';
import type { Media, MediaStore } from '@toolkit/core/media';
import { CMSContext } from '@toolkit/react-core/use-cms';
import { ModalProvider } from '@toolkit/react-modals';
import React from 'react';
import { MediaManager, MediaPicker } from './media-manager';

vi.mock('../../../lib/posthog/posthogProvider', () => ({
  captureEvent: vi.fn(),
}));

const file = (filename: string, directory = ''): Media => ({
  type: 'file',
  id: filename,
  filename,
  directory,
  src: `/uploads/${directory ? `${directory}/` : ''}${filename}`,
  thumbnails: {
    '75x75': `/uploads/${filename}`,
    '400x400': `/uploads/${filename}`,
    '1000x1000': `/uploads/${filename}`,
  },
});

const buildCms = (
  storeOverrides: Partial<MediaStore> = {},
  items = [file('photo.jpg')]
) => {
  const events = new EventBus();
  const store: MediaStore = {
    accept: '*',
    async persist() {
      return [];
    },
    async delete() {},
    async list() {
      return { items, nextOffset: undefined };
    },
    ...storeOverrides,
  };
  const media = new MediaManagerCore(store, events);
  const cms = {
    media,
    events,
    alerts: { error: vi.fn(), success: vi.fn(), warn: vi.fn(), info: vi.fn() },
    api: {
      tina: {
        isLocalMode: true,
        schema: { schema: { config: { media: { tina: {} } } } },
        getProject: vi.fn().mockResolvedValue({ mediaBranch: 'main' }),
        appDashboardLink: 'https://app.tina.io',
      },
    },
  };
  return { cms, events, store, media };
};

const withCms = (cms: any, children: React.ReactNode) => (
  <ModalProvider>
    <CMSContext.Provider value={{ cms, dispatch: vi.fn(), state: {} } as any}>
      {children}
    </CMSContext.Provider>
  </ModalProvider>
);

const renderPicker = (cms: any, props: any = {}) =>
  render(withCms(cms, <MediaPicker allowDelete={true} {...props} />));

const openPreview = async (filename: string) => {
  const item = await screen.findByTitle(filename);
  fireEvent.click(item);
};

// The picker and the open modal both render a "Rename" label; modals portal
// into #modal-root, so scope to it to tell them apart.
const modal = () => within(document.getElementById('modal-root'));

const submitRename = async (newBase: string) => {
  fireEvent.click(await screen.findByText('Rename'));
  fireEvent.change(screen.getByPlaceholderText('File name'), {
    target: { value: newBase },
  });
  fireEvent.click(modal().getByText('Rename').closest('button'));
};

const isHighlighted = (row: HTMLElement) =>
  row.classList.contains('text-tina-orange') ||
  row.querySelector('button.ring-2') !== null;

const highlighted = () =>
  screen.queryAllByRole('listitem').filter(isHighlighted);

describe('MediaPicker highlighted tile', () => {
  const of = (kind: string): Media => ({
    ...file('clip'),
    src: `/${kind}/upload/clip`,
    thumbnails: undefined,
  });

  it.each(['Grid view', 'List view'])(
    'is only the selected file of two with one id (%s)',
    async (view) => {
      const folder: Media = {
        type: 'dir',
        id: 'clip',
        filename: 'clip',
        directory: '',
      };
      const { cms } = buildCms({}, [folder, of('image'), of('video')]);
      const consoleError = vi.spyOn(console, 'error');
      renderPicker(cms);
      const user = userEvent.setup();
      await screen.findAllByTitle('clip');
      await user.click(screen.getByRole('button', { name: view }));
      const rows = () => screen.getAllByRole('listitem').slice(-2);
      const lit = () => rows().map(isHighlighted);
      const click = (index: number) =>
        user.click(rows()[index].querySelector('button') ?? rows()[index]);
      const previewed = (src: string) => document.body.innerHTML.includes(src);

      await click(1);
      expect(lit()).toEqual([false, true]);
      expect(highlighted()).toHaveLength(1);

      await click(0);
      expect(lit()).toEqual([true, false]);
      expect(highlighted()).toHaveLength(1);
      expect(previewed('/image/upload/clip')).toBe(true);
      expect(previewed('/video/upload/clip')).toBe(false);

      await click(0);
      expect(highlighted()).toHaveLength(0);
      expect(consoleError.mock.calls.flat().join(' ')).not.toContain(
        'same key'
      );
      consoleError.mockRestore();
    }
  );
});

describe('MediaPicker selection on a later page', () => {
  it.each([
    ['Grid view', 'demo', 'video/upload'],
    ['List view', 'demo', 'video/upload'],
    ['Grid view', 'raw', 'image/private'],
    ['List view', 'raw', 'image/private'],
  ])(
    'never highlights another kind or type of file with its id (%s, %s, %s)',
    async (view, cloud, other) => {
      const of = (path: string): Media => ({
        ...file('clip'),
        src: `https://res.cloudinary.com/${cloud}/${path}/v1/clip`,
        thumbnails: undefined,
      });
      const remove = vi.fn(async () => {});
      const { cms, media } = buildCms({
        delete: remove,
        async list({ offset }) {
          return offset
            ? { items: [of(other)], nextOffset: undefined }
            : { items: [of('image/upload')], nextOffset: 'next' };
        },
      });
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(private seen: IntersectionObserverCallback) {}
          observe() {
            this.seen([{ isIntersecting: true } as any], this as any);
          }
          disconnect() {}
          unobserve() {}
        }
      );
      renderPicker(cms);
      const user = userEvent.setup();
      await waitFor(() => expect(screen.getAllByTitle('clip')).toHaveLength(2));
      await user.click(screen.getByRole('button', { name: view }));
      const last = screen.getAllByRole('listitem').at(-1);
      await user.click(last.querySelector('button') ?? last);
      expect(highlighted()).toHaveLength(1);

      // The new listing stops at page one, where only the image is.
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          observe() {}
          disconnect() {}
          unobserve() {}
        }
      );
      await act(async () => {
        media.pageSize = 1;
      });
      await waitFor(() =>
        expect(screen.getAllByRole('listitem')).toHaveLength(1)
      );

      expect(highlighted()).toHaveLength(0);
      fireEvent.click(screen.getByText('Delete').closest('button'));
      await act(async () => {
        fireEvent.click(modal().getByText('Delete').closest('button'));
      });
      expect(remove).toHaveBeenCalledWith(of(other));
      vi.unstubAllGlobals();
    }
  );
});

describe('MediaPicker rename action', () => {
  it('shows Rename when the store implements it', async () => {
    const { cms } = buildCms({ rename: vi.fn() });
    renderPicker(cms);

    await openPreview('photo.jpg');
    expect(await screen.findByText('Rename')).toBeDefined();
  });

  it('hides Rename when the store does not implement it', async () => {
    const { cms } = buildCms();
    renderPicker(cms);

    await openPreview('photo.jpg');
    await screen.findByText('Delete');
    expect(screen.queryByText('Rename')).toBeNull();
  });

  it('hides Rename for a static store', async () => {
    const { cms } = buildCms({ rename: vi.fn(), isStatic: true });
    renderPicker(cms);

    await openPreview('photo.jpg');
    expect(screen.queryByText('Rename')).toBeNull();
  });

  it('hides Rename when the caller disallows destructive actions', async () => {
    const { cms } = buildCms({ rename: vi.fn() });
    renderPicker(cms, { allowDelete: false });

    await openPreview('photo.jpg');
    expect(screen.queryByText('Rename')).toBeNull();
  });

  it('sends media-root-relative from/to paths for a nested file', async () => {
    const renamed = file('new.jpg', 'products');
    const rename = vi.fn().mockResolvedValue(renamed);
    const { cms } = buildCms({ rename }, [file('old.jpg', 'products')]);
    renderPicker(cms);

    await openPreview('old.jpg');
    await submitRename('new');

    await waitFor(() =>
      expect(rename).toHaveBeenCalledWith(
        'products/old.jpg',
        'products/new.jpg'
      )
    );
  });

  // A search hit reports its folder inside `filename` and leaves `directory`
  // empty, unlike a file reached by browsing into that folder.
  it('keeps a searched file in its folder when renamed', async () => {
    const rename = vi.fn().mockResolvedValue(file('new.jpg', 'nested'));
    const { cms } = buildCms({ rename }, [file('nested/old.jpg')]);
    renderPicker(cms);

    await openPreview('nested/old.jpg');
    await submitRename('new');

    await waitFor(() =>
      expect(rename).toHaveBeenCalledWith('nested/old.jpg', 'nested/new.jpg')
    );
  });

  it('offers only the base name of a searched file for editing', async () => {
    const rename = vi.fn();
    const { cms } = buildCms({ rename }, [file('nested/old.jpg')]);
    renderPicker(cms);

    await openPreview('nested/old.jpg');
    fireEvent.click(await screen.findByText('Rename'));

    const input = screen.getByPlaceholderText('File name') as HTMLInputElement;
    expect(input.value).toBe('old');

    // Submitting an untouched name is not a rename, so the folder cannot be
    // dropped just by opening the modal and confirming.
    fireEvent.click(modal().getByText('Rename').closest('button'));
    expect(rename).not.toHaveBeenCalled();
  });

  it('reloads the list and re-points the preview at the renamed file', async () => {
    const renamed = file('new.jpg');
    let current = [file('old.jpg')];
    const rename = vi.fn().mockImplementation(async () => {
      current = [{ ...renamed, src: '/listed/new.jpg' }];
      return renamed;
    });
    const list = vi.fn().mockImplementation(async () => ({ items: current }));
    const { cms } = buildCms({ rename, list });
    renderPicker(cms);

    await openPreview('old.jpg');
    const callsBefore = list.mock.calls.length;
    await submitRename('new');

    // the preview heading follows the renamed file
    expect(
      await screen.findByRole('heading', { name: 'new.jpg' })
    ).toBeDefined();
    await waitFor(() =>
      expect(list.mock.calls.length).toBeGreaterThan(callsBefore)
    );
    await waitFor(() => expect(screen.queryByTitle('old.jpg')).toBeNull());
    expect(highlighted()).toHaveLength(1);
  });

  it('keeps a second picker in sync through the event bus', async () => {
    const renamed = file('new.jpg');
    let current = [file('old.jpg')];
    const rename = vi.fn().mockImplementation(async () => {
      current = [renamed];
      return renamed;
    });
    const list = vi.fn().mockImplementation(async () => ({ items: current }));
    const { cms } = buildCms({ rename, list });

    render(
      withCms(
        cms,
        <>
          <MediaPicker allowDelete={true} />
          <MediaPicker allowDelete={true} />
        </>
      )
    );

    expect(await screen.findAllByTitle('old.jpg')).toHaveLength(2);

    await cms.media.rename('old.jpg', 'new.jpg');

    await waitFor(() =>
      expect(screen.getAllByTitle('new.jpg')).toHaveLength(2)
    );
  });
});

describe('MediaPicker type filter', () => {
  const listSpy = () =>
    vi.fn().mockResolvedValue({ items: [file('photo.jpg')] });

  const extOf = (list: ReturnType<typeof listSpy>) =>
    list.mock.calls.at(-1)?.[0]?.ext;

  it('sends nothing when neither the field nor the toolbar narrows', async () => {
    const list = listSpy();
    const { cms } = buildCms({ extensionFilterable: true, list });
    renderPicker(cms);

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(extOf(list)).toBeUndefined();
  });

  it("sends the field's accept, expanded from a category", async () => {
    const list = listSpy();
    const { cms } = buildCms({ extensionFilterable: true, list });
    renderPicker(cms, { accept: 'audio' });

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(extOf(list)).toEqual(['mp3', 'wav', 'ogg']);
  });

  it('sends both jpeg spellings when the field names one', async () => {
    const list = listSpy();
    const { cms } = buildCms({ extensionFilterable: true, list });
    renderPicker(cms, { accept: 'jpeg' });

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect([...extOf(list)].sort()).toEqual(['jpeg', 'jpg']);
  });

  it('sends nothing when the store does not filter, whatever the field says', async () => {
    const list = listSpy();
    const { cms } = buildCms({ list });
    renderPicker(cms, { accept: 'pdf' });

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(extOf(list)).toBeUndefined();
  });

  it('shows a locked chip instead of a dropdown for a constrained field', async () => {
    const { cms } = buildCms({ extensionFilterable: true, list: listSpy() });
    renderPicker(cms, { accept: 'pdf' });

    expect(await screen.findByText('PDF only')).toBeTruthy();
    expect(screen.queryByText('Any type')).toBeNull();
  });

  it('names the category on the chip rather than counting its extensions', async () => {
    const { cms } = buildCms({ extensionFilterable: true, list: listSpy() });
    renderPicker(cms, { accept: 'image' });

    expect(await screen.findByText('Images only')).toBeTruthy();
  });

  it('spells out the concrete types for assistive tech', async () => {
    const { cms } = buildCms({ extensionFilterable: true, list: listSpy() });
    renderPicker(cms, { accept: 'jpg' });

    // the visible chip stays short; the full list is not left to `title`
    expect(await screen.findByText('JPG only')).toBeTruthy();
    expect(screen.getByText('This field accepts jpg, jpeg')).toBeTruthy();
  });

  it('offers the dropdown when the field is unconstrained', async () => {
    const { cms } = buildCms({ extensionFilterable: true, list: listSpy() });
    renderPicker(cms);

    expect(await screen.findByText('Any type')).toBeTruthy();
  });

  it('hides the control entirely when the store cannot filter', async () => {
    const { cms } = buildCms({ list: listSpy() });
    renderPicker(cms);

    await waitFor(() => expect(screen.queryByText('Any type')).toBeNull());
  });

  it('re-lists with the chosen category when the toolbar narrows', async () => {
    const list = listSpy();
    const { cms } = buildCms({ extensionFilterable: true, list });
    renderPicker(cms);

    const user = userEvent.setup();
    await user.click(await screen.findByText('Any type'));
    await user.click(await screen.findByText('Documents'));

    await waitFor(() =>
      expect(extOf(list)).toEqual(['pdf', 'json', 'csv', 'txt'])
    );
  });
});

// The field plugin reaches the picker through `cms.media.open()`, not by
// rendering it, so the option has to survive the event round-trip.
describe('cms.media.open accept plumbing', () => {
  it('carries a field accept from open() through to the listing', async () => {
    const list = vi.fn().mockResolvedValue({ items: [file('photo.jpg')] });
    const { cms } = buildCms({ extensionFilterable: true, list });

    render(withCms(cms, <MediaManager />));
    cms.media.open({ accept: 'pdf' });

    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(list.mock.calls.at(-1)?.[0]?.ext).toEqual(['pdf']);
    expect(await screen.findByText('PDF only')).toBeTruthy();
  });
});

// Paging is driven by an IntersectionObserver, which jsdom does not implement.
const withInfiniteScroll = () => {
  const observers: Array<(entries: unknown[]) => void> = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: unknown[]) => void) {
        observers.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  return () => observers.at(-1)?.([{ isIntersecting: true }]);
};

describe('MediaPicker type filter after paging', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('replaces the listing rather than appending to the previous page', async () => {
    const scrollToBottom = withInfiniteScroll();
    const pages: Record<string, Media[]> = {
      'page-1': [file('photo.png')],
      'page-2': [file('diagram.svg')],
      video: [file('clip.mp4')],
    };
    const list = vi.fn(async (opts: any) => {
      if (opts.ext?.length)
        return { items: pages.video, nextOffset: undefined };
      return opts.offset
        ? { items: pages['page-2'], nextOffset: undefined }
        : { items: pages['page-1'], nextOffset: 20 };
    });
    const { cms } = buildCms({ extensionFilterable: true, list });
    renderPicker(cms);

    expect(await screen.findByTitle('photo.png')).toBeTruthy();
    scrollToBottom();
    expect(await screen.findByTitle('diagram.svg')).toBeTruthy();

    const user = userEvent.setup();
    await user.click(await screen.findByText('Any type'));
    await user.click(await screen.findByText('Video'));

    expect(await screen.findByTitle('clip.mp4')).toBeTruthy();
    expect(screen.queryByTitle('photo.png')).toBeNull();
    expect(screen.queryByTitle('diagram.svg')).toBeNull();
  });
});

describe('MediaPicker refresh subscription after paging', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps refreshing on rename events after paging past page one', async () => {
    const scrollToBottom = withInfiniteScroll();
    const list = vi
      .fn()
      .mockImplementation(async ({ offset }) =>
        offset
          ? { items: [file('page-two.jpg')], nextOffset: undefined }
          : { items: [file('page-one.jpg')], nextOffset: 'page-2' }
      );
    const rename = vi.fn().mockResolvedValue(file('renamed.jpg'));
    const { cms } = buildCms({ rename, list });
    renderPicker(cms);

    await screen.findByTitle('page-one.jpg');
    act(() => scrollToBottom());
    await screen.findByTitle('page-two.jpg');

    await cms.media.rename('page-one.jpg', 'renamed.jpg');
    await waitFor(() => expect(screen.queryByTitle('page-two.jpg')).toBeNull());
    await screen.findByTitle('page-one.jpg');

    const callsBefore = list.mock.calls.length;
    await cms.media.rename('page-one.jpg', 'renamed.jpg');
    await waitFor(() =>
      expect(list.mock.calls.length).toBeGreaterThan(callsBefore)
    );
  });
});

describe('MediaPicker upload of a taken name', () => {
  const upload = async (names: string[]) => {
    const persist = vi.fn(async (uploads: { file: File }[]) =>
      uploads.map((u) => file(u.file.name))
    );
    const { cms } = buildCms({ persist });
    renderPicker(cms);
    await screen.findByTitle('photo.jpg');
    await act(async () => {
      fireEvent.change(document.querySelector('input[type=file]'), {
        target: {
          files: names.map(
            (name) => new File(['x'], name, { type: 'image/jpeg' })
          ),
        },
      });
    });
    return cms;
  };

  it('saves it under a number, selects it and says so', async () => {
    const cms = await upload(['photo.jpg']);

    expect(await screen.findByTitle('photo-1.jpg')).toBeTruthy();
    expect(cms.alerts.info).toHaveBeenCalledWith(
      '"photo.jpg" was saved under a new name: "photo-1.jpg".',
      10000
    );
    expect(cms.alerts.error).not.toHaveBeenCalled();
  });

  it('lists several new names in a dialog', async () => {
    const cms = await upload(['photo.jpg', 'Photo.jpg']);

    await waitFor(() =>
      expect(cms.alerts.error).toHaveBeenCalledWith(
        'Saved under a new name: "photo-1.jpg", "Photo-2.jpg".',
        { title: 'Saved under new names' }
      )
    );
    expect(cms.alerts.info).not.toHaveBeenCalled();
  });

  it('says nothing when the name is free', async () => {
    const cms = await upload(['other.jpg']);

    expect(await screen.findByTitle('other.jpg')).toBeTruthy();
    expect(cms.alerts.info).not.toHaveBeenCalled();
  });
});

describe('MediaPicker after a failed upload of several files', () => {
  afterEach(() => vi.unstubAllGlobals());

  const folder: Media = {
    type: 'dir',
    id: 'trips',
    filename: 'trips',
    directory: '',
  };

  const pagingStore = () => {
    const names = ['old1.png', 'old2.png', 'old3.png'];
    let listFails = false;
    let listsAtUpload = 0;
    let afterUpload = () => {};
    const list = vi.fn(async (opts: any) => {
      if (listFails) throw new Error('offline');
      const found = [...names]
        .sort()
        .filter((name) => !opts.search || name.includes(opts.search));
      const start = Number(opts.offset ?? 0);
      return {
        items: [
          ...(opts.filesOnly || start ? [] : [folder]),
          ...found.slice(start, start + 2).map((name) => file(name)),
        ],
        nextOffset: found.length > start + 2 ? start + 2 : undefined,
      };
    });
    const persist = vi.fn(async (uploads: { file: File }[]) => {
      // The manager lists the folder before it uploads, to check the names.
      listsAtUpload = list.mock.calls.length;
      afterUpload();
      names.push(
        ...uploads.map((u) => u.file.name).filter((name) => name !== 'b.png')
      );
      throw new Error("b.png: File already exists: 'b.png'");
    });
    return {
      store: { list, persist, searchable: true, extensionFilterable: true },
      list,
      remove: (name: string) => names.splice(names.indexOf(name), 1),
      breakListing: () => {
        listFails = true;
      },
      listsAtUpload: () => listsAtUpload,
      onUpload: (run: () => void) => {
        afterUpload = run;
      },
    };
  };

  const drop = (names: string[], type = 'image/png') =>
    act(async () => {
      fireEvent.change(document.querySelector('input[type=file]'), {
        target: {
          files: names.map((name) => new File(['x'], name, { type })),
        },
      });
    });

  const narrow = async () => {
    const user = userEvent.setup();
    await user.click(await screen.findByText('Any type'));
    await user.click(await screen.findByText('Images'));
    await user.type(screen.getByPlaceholderText(/search/i), 'old');
    await user.click(screen.getByRole('button', { name: /folders/i }));
  };

  it('lists again from page one with the search and filters cleared', async () => {
    const scrollToBottom = withInfiniteScroll();
    const { store, list, listsAtUpload } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms);

    await screen.findByTitle('old1.png');
    act(() => scrollToBottom());
    await screen.findByTitle('old3.png');
    await narrow();
    await waitFor(() => expect(list.mock.calls.at(-1)[0].search).toBe('old'));

    await drop(['a.png', 'b.png', 'c.png']);

    expect(await screen.findByTitle('a.png')).toBeTruthy();
    expect(list.mock.calls.length).toBe(listsAtUpload() + 1);
    expect(screen.getAllByTitle('trips')).toHaveLength(1);
    expect(screen.queryByTitle('old3.png')).toBeNull();
    expect(screen.getByText('Any type')).toBeTruthy();
    expect(
      (screen.getByPlaceholderText(/search/i) as HTMLInputElement).value
    ).toBe('');
    expect(list.mock.calls.at(-1)[0]).toMatchObject({
      offset: undefined,
      search: undefined,
      ext: undefined,
      filesOnly: false,
    });
  });

  it('leaves the files, search and filters when listing fails', async () => {
    const { store, list, breakListing, listsAtUpload, onUpload } =
      pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms);

    await screen.findByTitle('old1.png');
    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/search/i), 'old1');
    await waitFor(() => expect(screen.queryByTitle('old2.png')).toBeNull());

    onUpload(breakListing);
    await drop(['a.png', 'b.png']);

    await waitFor(() =>
      expect(list.mock.calls.length).toBe(listsAtUpload() + 1)
    );
    expect(screen.getByTitle('old1.png')).toBeTruthy();
    expect(
      (screen.getByPlaceholderText(/search/i) as HTMLInputElement).value
    ).toBe('old1');
    expect(screen.getByText('Upload')).toBeTruthy();
  });

  it('shows the new files when listing works only once', async () => {
    const { store, list, breakListing, onUpload } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms);

    await screen.findByTitle('old1.png');
    const fetchPage = list.getMockImplementation();
    onUpload(() => {
      list.mockImplementationOnce(async (opts) => {
        const page = await fetchPage(opts);
        breakListing();
        return page;
      });
    });
    await drop(['a.png', 'b.png']);

    expect(await screen.findByTitle('a.png')).toBeTruthy();
    expect(screen.getByText('Upload')).toBeTruthy();
  });

  it('closes the preview of a file the new listing no longer has', async () => {
    const { store, remove } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms, { onSelect: vi.fn() });

    await userEvent.setup().click(await screen.findByTitle('old1.png'));
    expect(screen.getByRole('button', { name: /insert/i })).toBeTruthy();
    remove('old1.png');
    await drop(['a.png', 'b.png']);

    expect(await screen.findByTitle('a.png')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /insert/i })).toBeNull();
  });

  it("keeps the field's own file types in that listing", async () => {
    const { store, list, listsAtUpload } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms, { accept: 'image' });

    await screen.findByTitle('old1.png');
    await drop(['a.png', 'b.png']);

    expect(await screen.findByTitle('a.png')).toBeTruthy();
    expect(list.mock.calls.length).toBe(listsAtUpload() + 1);
    expect(list.mock.calls.at(-1)[0].ext).toContain('png');
  });

  it('does not list again when the one file fails', async () => {
    const { store, list, listsAtUpload } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms);

    await screen.findByTitle('old1.png');
    await drop(['b.png']);

    expect(store.persist).toHaveBeenCalled();
    expect(list.mock.calls.length).toBe(listsAtUpload());
  });

  it('still reports a file the picker rejects', async () => {
    const { store } = pagingStore();
    const { cms } = buildCms(store);
    renderPicker(cms, { accept: 'image' });

    await screen.findByTitle('old1.png');
    await act(async () => {
      fireEvent.change(document.querySelector('input[type=file]'), {
        target: {
          files: [
            new File(['x'], 'a.png', { type: 'image/png' }),
            new File(['x'], 'b.png', { type: 'image/png' }),
            new File(['x'], 'notes.txt', { type: 'text/plain' }),
          ],
        },
      });
    });

    await waitFor(() =>
      expect(cms.alerts.error).toHaveBeenCalledWith(
        'notes.txt: Invalid file type.',
        { title: 'Upload Failed' }
      )
    );
  });
});

describe.each(['Grid view', 'List view'])(
  'MediaPicker %s after paging',
  (view) => {
    afterEach(() => vi.unstubAllGlobals());

    it('leaves nothing behind when the upload and its listed copy share an id', async () => {
      const scrollToBottom = withInfiniteScroll();
      const uploaded = { ...file('z.png', 'posts'), id: 'posts/z.png' };
      const folder: Media = {
        type: 'dir',
        id: '2024',
        filename: '2024',
        directory: 'posts',
      };
      const list = vi.fn(async ({ offset }) =>
        offset
          ? { items: [uploaded, file('y.png', 'posts')], nextOffset: undefined }
          : {
              items: [folder, file('a.png', 'posts')],
              nextOffset: 'page-2',
            }
      );
      const persist = vi.fn().mockResolvedValue([uploaded]);
      const { cms } = buildCms({ list, persist });
      const consoleError = vi.spyOn(console, 'error');
      const { container } = renderPicker(cms);
      const user = userEvent.setup();
      const rows = () =>
        screen
          .getAllByRole('listitem')
          .map((row) =>
            ['2024', 'a.png', 'y.png', 'z.png'].find((name) =>
              row.textContent.includes(name)
            )
          )
          .sort();

      await screen.findByTitle('a.png');
      await user.click(screen.getByRole('button', { name: view }));
      consoleError.mockClear();
      await user.upload(
        container.querySelector<HTMLInputElement>('input[type="file"]'),
        new File(['x'], 'z.png', { type: 'image/png' })
      );
      await waitFor(() => expect(rows()).toContain('z.png'));
      act(() => scrollToBottom());
      const all = ['2024', 'a.png', 'y.png', 'z.png', 'z.png'];
      await waitFor(() => expect(rows()).toEqual(all));
      expect(highlighted()).toHaveLength(1);

      for (let cycle = 0; cycle < 2; cycle++) {
        await user.click(screen.getByRole('button', { name: 'Folders' }));
        expect(rows()).toEqual(['2024']);
        await user.click(screen.getByRole('button', { name: 'All' }));
        expect(rows()).toEqual(all);
        expect(highlighted()).toHaveLength(1);
      }
      const shown = screen.getByText('a.png').closest('li');
      await user.click(screen.getByRole('button', { name: 'Files' }));
      expect(rows()).toEqual(all.filter((name) => name !== '2024'));
      expect(screen.getByText('a.png').closest('li')).toBe(shown);
      await user.click(screen.getByRole('button', { name: 'All' }));
      expect(screen.getByText('a.png').closest('li')).toBe(shown);
      expect(highlighted()).toHaveLength(1);
      expect(consoleError).not.toHaveBeenCalledWith(
        expect.stringContaining('same key'),
        expect.anything(),
        expect.anything()
      );
      consoleError.mockRestore();
    });
  }
);
