import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@tinacms/ui/components/sonner';
import { TooltipProvider } from '@tinacms/ui/components/tooltip';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createStore } from 'zustand';
import {
  ContentError,
  type ContentProvider,
  type DocumentReferrer,
  type DocumentSummary,
} from '../../core/content/contract';
import { queryDocuments } from '../../core/content/list-query';
import { writeDraft } from '../../form/drafts';
import { nameOf } from '../../core/content/names';
import type { TinaStoreState } from '../../core/plugin';
import type { CollectionSchema } from '../../core/schema/types';
import { type TinaRuntime, TinaRuntimeContext } from '../../editor/context';
import {
  readFormStore,
  toFormId,
  toFormValues,
  useFormStore,
} from '../../form/form-store';
import { guardConsole } from '../../test/console-guard';
import { takeFirstView } from '../created-document';
import { CollectionTable } from './collection-table';

const unsavedScan = vi.hoisted(() => ({ fails: false }));

vi.mock('../../form/form-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../form/form-store')>();
  return {
    ...actual,
    readUnsavedDocuments: () => {
      if (unsavedScan.fails) throw new Error('The drafts cannot be read.');
      return actual.readUnsavedDocuments();
    },
  };
});

const ROOT = 'content/posts';
const POST: CollectionSchema = {
  name: 'post',
  label: 'Posts',
  path: ROOT,
  format: 'md',
  fields: [
    { name: 'title', label: 'Title', type: 'string' },
    {
      name: 'related',
      label: 'Related',
      type: 'reference',
      collections: ['post'],
    },
  ],
};

interface World {
  summaries: DocumentSummary[];
  emptyFolders: string[];
  referrers: DocumentReferrer[] | 'fail';
  failList: boolean;
  holdList: Promise<void> | null;
  listCalls: number;
  renameFails: ContentError | null;
  operations: boolean;
}

let world: World;

const doc = (
  path: string,
  extra: Partial<DocumentSummary> = {}
): DocumentSummary => ({ path: `${ROOT}/${path}`, ...extra });

const provider = (): ContentProvider => {
  const base: ContentProvider = {
    list: async (_collection, query) => {
      if (world.failList) throw new ContentError('network');
      world.listCalls += 1;
      if (world.holdList && world.listCalls > 1) await world.holdList;
      const folder = query?.folder ?? '';
      const known = [
        ...world.emptyFolders,
        ...world.summaries.map((summary) =>
          summary.path
            .slice(ROOT.length + 1)
            .split('/')
            .slice(0, -1)
            .join('/')
        ),
      ];
      if (
        folder !== '' &&
        !known.some((path) => `${path}/`.startsWith(`${folder}/`))
      ) {
        throw new ContentError('not-found');
      }
      return queryDocuments({
        summaries: world.summaries,
        root: ROOT,
        emptyFolders: world.emptyFolders,
        query,
      });
    },
    get: async (_collection, path) =>
      world.summaries.some((summary) => summary.path === path)
        ? { path, document: { title: nameOf(path) } }
        : null,
    update: async (_collection, path, document) => ({ path, document }),
  };
  if (!world.operations) return base;
  return {
    ...base,
    create: async (_collection, path, document) => ({ path, document }),
    rename: async (_collection, from, to) => {
      if (world.renameFails) throw world.renameFails;
      world.summaries = world.summaries.map((summary) =>
        summary.path === from ? { ...summary, path: to } : summary
      );
      return { entry: { path: to }, referrers: [] };
    },
    delete: async (_collection, path) => {
      world.summaries = world.summaries.filter(
        (summary) => summary.path !== path
      );
    },
    referrers: async () => {
      if (world.referrers === 'fail') throw new ContentError('network');
      return world.referrers;
    },
    createFolder: async (_collection, folder) => {
      world.emptyFolders.push(folder);
      return { path: folder, name: nameOf(folder), documentCount: 0 };
    },
  };
};

const setWidth = (width: number) =>
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = /min-width: (\d+)px/.exec(query);
    const max = /max-width: (\d+)px/.exec(query);
    return {
      matches:
        (min ? width >= Number(min[1]) : false) ||
        (max ? width <= Number(max[1]) : false),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

function Where() {
  const location = useLocation();
  return (
    <output aria-label='location'>{location.pathname + location.search}</output>
  );
}

const renderTable = (
  folder = '',
  collection: CollectionSchema = POST,
  children?: ReactNode
) => {
  const store = createStore<TinaStoreState>()(() => ({
    content: provider() as unknown as Record<string, unknown>,
  }));
  const runtime = {
    store,
    schema: { collections: [collection] },
    serverHooks: new Set<string>(),
    rpcUrl: '/api/tina',
  } as unknown as TinaRuntime;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <TinaRuntimeContext value={runtime}>
        <TooltipProvider>
          <MemoryRouter>
            <CollectionTable collection='post' folder={folder} />
            <Where />
            {children}
          </MemoryRouter>
          <Toaster />
        </TooltipProvider>
      </TinaRuntimeContext>
    </QueryClientProvider>
  );
};

const consoleGuard = guardConsole();

// The pager ignores a second click for a moment, so a test that pages twice waits it out.
const pastPagerHold = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 450)));

const rowNamed = (name: string | RegExp) =>
  screen.findByRole('button', { name });

const sortStrip = () => within(screen.getByRole('group', { name: 'Sort by' }));

const titles = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('button')[0]?.textContent);

const openMenu = async (
  user: ReturnType<typeof userEvent.setup>,
  name: string
) => {
  await user.click(
    await screen.findByRole('button', { name: `Actions for ${name}` })
  );
};

beforeEach(() => {
  unsavedScan.fails = false;
  setWidth(1400);
  world = {
    summaries: [
      doc('alpha.md', {
        title: 'Alpha',
        updatedAt: '2026-01-01T00:00:00Z',
        lastAuthor: { name: 'Ada' },
      }),
      doc('beta.md', { title: 'Beta', updatedAt: '2026-03-01T00:00:00Z' }),
      doc('gamma.md', { updatedAt: '2026-02-01T00:00:00Z' }),
      doc('guides/intro.md', { title: 'Intro' }),
      doc('guides/more.md', { title: 'More' }),
    ],
    emptyFolders: [],
    holdList: null,
    listCalls: 0,
    referrers: [],
    failList: false,
    renameFails: null,
    operations: true,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  useFormStore.setState({ forms: {} });
});

describe('CollectionTable', () => {
  it('lists folders first with counts, then documents newest first', async () => {
    renderTable();
    expect(await rowNamed('guides/')).toBeInTheDocument();
    expect(titles()).toEqual(['guides/', 'Beta', 'gamma.md', 'Alpha']);
    expect(screen.getByText('2 documents')).toBeInTheDocument();
    expect(screen.getByText('Folder')).toBeInTheDocument();
    expect(screen.getByText(/· Ada/)).toBeInTheDocument();
    expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
    expect(
      screen.getByText('1 folder, 3 documents · 5 in total')
    ).toBeInTheDocument();
  });

  it('shows the file from the collection folder, a badge only for an unsaved document, and no word for a saved one', async () => {
    useFormStore.setState({ forms: {} });
    renderTable();
    await rowNamed('Beta');
    expect(screen.getByText('posts/guides/')).toBeInTheDocument();
    const table = within(screen.getByRole('table'));
    const body = within(
      screen.getByRole('table').querySelector('tbody') as HTMLElement
    );
    expect(body.queryByText('Saved')).toBeNull();
    expect(table.queryByText('Unsaved')).toBeNull();
    expect(
      screen
        .getAllByRole('columnheader')
        .map((head) => head.textContent?.replace(/[↑↓↕]/g, '').trim())
    ).toEqual(['Title', 'File', 'Status', 'Saved', 'Actions']);
  });

  it('counts matches against the scope total with a filter, and the page rows in a status view', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    await user.type(
      screen.getByRole('searchbox', { name: 'Search Posts' }),
      'alp'
    );
    expect(await screen.findByText('1 of 3 documents')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox', { name: 'Search Posts' }));
    await screen.findByText('1 folder, 3 documents · 5 in total');
    await user.click(screen.getByRole('button', { name: 'Unsaved' }));
    expect(screen.getByText('0 of 3 documents')).toBeInTheDocument();
  });

  it('builds the header from Back, a breadcrumb, Restore and Close Collections', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    const trail = screen.getByRole('navigation', { name: 'Collection path' });
    expect(within(trail).getByText('Posts')).toHaveAttribute(
      'aria-current',
      'page'
    );
    await user.click(
      screen.getByRole('button', { name: 'Back to Collections' })
    );
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections?max'
    );
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post'
    );
    expect(screen.getByLabelText('location')).not.toHaveTextContent('?max');
    await user.click(screen.getByRole('button', { name: 'Close Collections' }));
    expect(screen.getByLabelText('location')).toHaveTextContent('/');
  });

  it('shows Collections, the label and each folder in a folder, and Back goes up one level', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('a/b/deep.md', { title: 'Deep' })];
    renderTable('a/b');
    await rowNamed('Deep');
    const trail = screen.getByRole('navigation', { name: 'Collection path' });
    expect(
      within(trail)
        .getAllByText(/^(Collections|Posts|a|b)$/)
        .map((part) => part.textContent)
    ).toEqual(['Collections', 'Posts', 'a', 'b']);
    await user.click(screen.getByRole('button', { name: 'Back to a' }));
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post/folder/a'
    );
    await user.click(within(trail).getByRole('button', { name: 'Posts' }));
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post?max'
    );
  });

  it('folds a path of more than five steps', async () => {
    world.summaries = [doc('a/b/c/d/deep.md', { title: 'Deep' })];
    renderTable('a/b/c/d');
    await rowNamed('Deep');
    const trail = screen.getByRole('navigation', { name: 'Collection path' });
    expect(
      within(trail).getByRole('button', { name: 'Show 3 more levels' })
    ).toBeInTheDocument();
  });

  it('shows the file path and the exact time on hover, and a click on the file opens the row', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    await user.hover(screen.getByText('posts/beta.md'));
    await waitFor(() =>
      expect(screen.getAllByText('posts/beta.md').length).toBeGreaterThan(1)
    );
    await user.click(screen.getAllByText('posts/beta.md')[0] as HTMLElement);
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post/content%2Fposts%2Fbeta.md'
    );
  });

  it('opens a document and a folder from their rows', async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(await rowNamed('Beta'));
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post/content%2Fposts%2Fbeta.md'
    );
    await user.click(await rowNamed('guides/'));
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post/folder/guides'
    );
  });

  it('sorts by a head, reverses on a second press and sets aria-sort', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    const head = screen.getByRole('columnheader', { name: /Title/ });
    expect(head).toHaveAttribute('aria-sort', 'none');
    await user.click(within(head).getByRole('button'));
    await waitFor(() => expect(head).toHaveAttribute('aria-sort', 'ascending'));
    await waitFor(() =>
      expect(titles()).toEqual(['guides/', 'Alpha', 'Beta', 'gamma.md'])
    );
    await user.click(within(head).getByRole('button'));
    await waitFor(() =>
      expect(titles()).toEqual(['guides/', 'gamma.md', 'Beta', 'Alpha'])
    );
    expect(head).toHaveAttribute('aria-sort', 'descending');
  });

  it('shows only the result of the last filter text and the no-match sentence', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    const box = screen.getByRole('searchbox', { name: 'Search Posts' });
    await user.type(box, 'ab');
    await user.type(box, 'c');
    await waitFor(() => expect(screen.queryByText('Beta')).toBeNull());
    await user.clear(box);
    await user.type(box, 'zzz');
    expect(
      await screen.findByText('No documents match these filters.')
    ).toBeInTheDocument();
  });

  it('switches the status view and lists unsaved copies at the top of page one', async () => {
    const user = userEvent.setup();
    useFormStore
      .getState()
      .storeNewDocumentDraft(`${ROOT}/draft.md` as never, { title: 'Draft' });
    renderTable();
    await rowNamed('Beta');
    expect(titles()[0]).toBe('draft.md');
    expect(screen.getByText('Unsaved', { selector: 'span' })).toBeVisible();
    const status = within(
      screen.getByRole('group', { name: 'Filter by status' })
    );
    await user.click(status.getByRole('button', { name: 'Saved' }));
    expect(screen.queryByText('draft.md')).toBeNull();
    await user.click(status.getByRole('button', { name: 'Unsaved' }));
    expect(titles()).toEqual(['draft.md']);
  });

  it('pages with Previous and Next and reads Page N of M', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
    await pastPagerHold();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 3 of 3')).toBeInTheDocument();
    await pastPagerHold();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
  });

  it('stays on page 1 after the filter is typed and cleared from page 2', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
    const box = screen.getByRole('searchbox', { name: 'Search Posts' });
    await user.type(box, 'p01');
    await waitFor(() => expect(screen.queryByText('Page 2 of 3')).toBeNull());
    await screen.findByRole('button', { name: 'p010.md' });
    await user.clear(box);
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('returns to page 1 when the sort strip sorts by Status', async () => {
    const user = userEvent.setup();
    setWidth(600);
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
    await user.click(sortStrip().getByRole('button', { name: 'Status' }));
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('shows no count while the page loads, then the count', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const content = provider();
    const list = content.list;
    world.summaries = [doc('beta.md', { title: 'Beta' })];
    const store = createStore<TinaStoreState>()(() => ({
      content: {
        ...content,
        list: async (...args: Parameters<typeof list>) => {
          await gate;
          return list(...args);
        },
      } as unknown as Record<string, unknown>,
    }));
    const runtime = {
      store,
      schema: { collections: [POST] },
      serverHooks: new Set<string>(),
      rpcUrl: '/api/tina',
    } as unknown as TinaRuntime;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TinaRuntimeContext value={runtime}>
          <TooltipProvider>
            <MemoryRouter>
              <CollectionTable collection='post' folder='' />
            </MemoryRouter>
          </TooltipProvider>
        </TinaRuntimeContext>
      </QueryClientProvider>
    );
    await screen.findByRole('searchbox', { name: 'Search Posts' });
    expect(screen.queryByText('0 documents')).toBeNull();
    release();
    expect(await screen.findByText('1 document')).toBeInTheDocument();
  });

  it('hides Saved and sorts by title when no row has an edit time', async () => {
    world.summaries = [
      doc('b.md', { title: 'Bee' }),
      doc('a.md', { title: 'Ant' }),
    ];
    renderTable();
    await rowNamed('Ant');
    expect(titles()).toEqual(['Ant', 'Bee']);
    expect(screen.queryByRole('columnheader', { name: /Saved/ })).toBeNull();
    expect(screen.getByRole('columnheader', { name: /Title/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    );
  });

  it('keeps the same rows on screen, marked busy, while the default sort switches to title', async () => {
    world.summaries = [
      doc('b.md', { title: 'Bee' }),
      doc('a.md', { title: 'Ant' }),
    ];
    let release = () => {};
    world.holdList = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderTable();
    const first = await rowNamed('Ant');
    await waitFor(() => expect(world.listCalls).toBe(2));
    expect(screen.getByRole('button', { name: 'Ant' })).toBe(first);
    expect(first.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true');
    expect(first.closest('[aria-busy]')).not.toHaveAttribute(
      'data-rows-locked'
    );
    expect(first.closest('tbody')).not.toHaveAttribute('inert');
    expect(first.closest('[aria-busy]')?.className ?? '').not.toMatch(
      /pointer-events-none/
    );
    release();
    await waitFor(() =>
      expect(first.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
    );
    expect(titles()).toEqual(['Ant', 'Bee']);
  });

  it('ignores a second click on Next while the next page loads and lands on page 2 with its rows', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await screen.findByText('Page 1 of 3');
    let release = () => {};
    world.holdList = new Promise<void>((resolve) => {
      release = resolve;
    });
    const next = screen.getByRole('button', { name: 'Next' });
    await user.dblClick(next);
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Page 3 of 3')).toBeNull();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    const row = screen.getByRole('button', { name: 'p000.md' });
    expect(row.closest('[aria-busy]')).toHaveAttribute('data-rows-locked');
    expect(row.closest('tbody')).toHaveAttribute('inert');
    release();
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'p050.md' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'p100.md' })).toBeNull();
  });

  it('dims and ignores the rows while the next page loads, then frees them after the hold', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await screen.findByText('Page 1 of 3');
    let release = () => {};
    world.holdList = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const busy = screen
      .getByRole('button', { name: 'p000.md' })
      .closest('[aria-busy]');
    expect(busy?.className).toMatch(/pointer-events-none/);
    expect(busy?.className).toMatch(/opacity-60/);
    release();
    await rowNamed('p050.md');
    await pastPagerHold();
    expect(busy?.className ?? '').not.toMatch(/pointer-events-none/);
  });

  it('locks the rows when a filter change on page 2 drops back to page 1', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 120 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await screen.findByText('Page 1 of 3');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Page 2 of 3');
    await pastPagerHold();
    let release = () => {};
    world.holdList = new Promise<void>((resolve) => {
      release = resolve;
    });
    await user.type(
      screen.getByRole('searchbox', { name: 'Search Posts' }),
      'p01'
    );
    const row = await screen.findByRole('button', { name: 'p050.md' });
    await waitFor(() =>
      expect(row.closest('[aria-busy]')).toHaveAttribute('data-rows-locked')
    );
    release();
    await screen.findByRole('button', { name: 'p010.md' });
  });

  it('keeps the title column from widening the table', async () => {
    renderTable();
    await rowNamed('Beta');
    expect(screen.getByRole('columnheader', { name: /Title/ })).toHaveClass(
      'max-w-0'
    );
  });

  it('shows the empty sentence and an error with Retry', async () => {
    world.summaries = [];
    const { unmount } = renderTable();
    expect(
      await screen.findByText('No documents in Posts yet.')
    ).toBeInTheDocument();
    unmount();

    world.summaries = [doc('beta.md', { title: 'Beta' })];
    world.failList = true;
    const user = userEvent.setup();
    renderTable();
    expect(
      await screen.findByText(new ContentError('network').message)
    ).toBeInTheDocument();
    expect(
      screen.getByRole('searchbox', { name: 'Search Posts' })
    ).toBeInTheDocument();
    world.failList = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await rowNamed('Beta')).toBeInTheDocument();
  });

  it('opens the row from the File text with Enter', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    const file = screen.getAllByText('posts/beta.md')[0] as HTMLElement;
    while (document.activeElement !== file) await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('location')).toHaveTextContent(
      '/collections/post/content%2Fposts%2Fbeta.md'
    );
  });

  it.each(['nope', 'a/nope', 'v1.2'])(
    'says Folder not found for the missing folder %s and links back to the table',
    async (folder) => {
      renderTable(folder);
      expect(await screen.findByText('Folder not found.')).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Back to Posts' })
      ).toHaveAttribute('href', '#/collections/post?max');
    }
  );
});

describe('row actions', () => {
  it('keeps the row and menu of a listed file whose stored copy is marked new', async () => {
    const user = userEvent.setup();
    writeDraft(toFormId(`${ROOT}/beta.md`), {
      values: { title: 'Mine' },
      baseline: {},
      new: true,
    });
    renderTable();
    const row = (await rowNamed('Beta')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Unsaved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'beta.md' })).toBeNull();
    await openMenu(user, 'Beta');
    expect(
      await screen.findByRole('menuitem', { name: 'Rename' })
    ).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Your unsaved edits to it go too.'
    );
    localStorage.clear();
  });

  it('renames with the extension fixed and keeps the dialog open on a refusal', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog', { name: /Rename/ });
    expect(within(dialog).getByText('.md')).toBeInTheDocument();
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    expect(box).toHaveValue('beta');

    world.renameFails = new ContentError('name-taken');
    await user.clear(box);
    await user.type(box, 'alpha');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A document or folder with that name already exists.'
    );

    world.renameFails = null;
    await user.clear(box);
    await user.type(box, 'omega');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    expect(world.summaries.some((s) => s.path === `${ROOT}/omega.md`)).toBe(
      true
    );
  });

  it('refuses an invalid name under the box', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.clear(box);
    await user.type(box, '.hidden');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That name is not allowed.'
    );
  });

  it('refuses a name whose file name with its extension is over 255 bytes, as the server does', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.clear(box);
    await user.click(box);
    await user.paste('a'.repeat(253));
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That name is not allowed.'
    );
    expect(world.summaries.some((s) => s.path.includes('aaaaaaaa'))).toBe(
      false
    );
  });

  it('returns focus to the row menu after Cancel', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Cancel',
      })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for Beta' })
      ).toHaveFocus()
    );
  });

  it('lists referrers (first 10, then the rest) in the delete confirm, deletes and toasts', async () => {
    const user = userEvent.setup();
    world.referrers = Array.from({ length: 12 }, (_, index) => ({
      collection: 'post',
      path: `${ROOT}/ref${index}.md`,
      title: `Ref ${index}`,
    }));
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete “Beta”?',
    });
    expect(await within(dialog).findByText('Ref 9')).toBeInTheDocument();
    expect(within(dialog).queryByText('Ref 10')).toBeNull();
    expect(within(dialog).getByText('and 2 more')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Deleted beta.md')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Beta')).toBeNull());
  });

  it('names the document by its title and its file in the delete confirm', async () => {
    renderTable();
    const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
    expect(dialog).toHaveAccessibleName('Delete “Beta”?');
    expect(dialog).toHaveAccessibleDescription(/This deletes beta\.md\./);
  });

  it('shows each referrer with its path, so two with the same title differ', async () => {
    world.referrers = [
      { collection: 'post', path: `${ROOT}/one.md`, title: 'Same title' },
      { collection: 'post', path: `${ROOT}/two.md`, title: 'Same title' },
    ];
    renderTable();
    const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
    await within(dialog).findAllByText('Same title');
    const items = within(within(dialog).getByRole('list')).getAllByRole(
      'listitem'
    );
    expect(items.map((item) => item.textContent)).toEqual([
      `Same title${ROOT}/one.md`,
      `Same title${ROOT}/two.md`,
    ]);
  });

  it.each([undefined, '   '])(
    'shows the path alone for a referrer titled %j',
    async (title) => {
      world.referrers = [
        { collection: 'post', path: `${ROOT}/untitled.md`, title },
      ];
      renderTable();
      const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
      const list = await within(dialog).findByRole('list');
      // Exact text: `toHaveTextContent` hides a title of spaces.
      expect(within(list).getByRole('listitem').textContent).toBe(
        `${ROOT}/untitled.md`
      );
    }
  );

  it('keeps the Deleted toast when deleting the last row of the last page drops the table back a page', async () => {
    const user = userEvent.setup();
    world.summaries = Array.from({ length: 51 }, (_, index) =>
      doc(`p${String(index).padStart(3, '0')}.md`)
    );
    renderTable();
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await openMenu(user, 'p050.md');
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() => expect(screen.queryByText('Page 2 of 2')).toBeNull());
    expect(await screen.findByText('Deleted p050.md')).toBeVisible();
  });

  const editAlphaToLinkBeta = () => {
    const id = toFormId(`${ROOT}/alpha.md`);
    readFormStore().registerForm(id, toFormValues({ title: 'Alpha' }));
    readFormStore().setFieldValue(id, 'title' as never, 'Alpha, edited');
    readFormStore().setFieldValue(id, 'related' as never, `${ROOT}/beta.md`);
  };

  const openDeleteFor = async (
    user: ReturnType<typeof userEvent.setup>,
    name: string
  ) => {
    await openMenu(user, name);
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    return screen.findByRole('alertdialog');
  };

  it('says no other document links to it when nothing saved or unsaved does', async () => {
    renderTable();
    const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
    expect(
      await within(dialog).findByText('No other document links to it.')
    ).toBeInTheDocument();
  });

  it('lists an unsaved document that links to the one being deleted', async () => {
    editAlphaToLinkBeta();
    renderTable();
    const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
    expect(
      await within(dialog).findByText('1 document links to it', {
        exact: false,
      })
    ).toBeInTheDocument();
    expect(within(dialog).getByText('Alpha, edited')).toBeInTheDocument();
  });

  it('lists unsaved referrers under the could-not-check note and still allows Delete', async () => {
    world.referrers = 'fail';
    editAlphaToLinkBeta();
    renderTable();
    const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
    expect(
      await within(dialog).findByText('Links to it could not be checked.')
    ).toBeInTheDocument();
    const caption = within(dialog).getByText('Unsaved edits that link to it:');
    expect(caption.nextElementSibling).toBe(within(dialog).getByRole('list'));
    expect(within(dialog).getByText('Alpha, edited')).toBeInTheDocument();
    expect(
      within(dialog).getByRole('button', { name: 'Delete' })
    ).toBeEnabled();
  });

  it.each([
    [
      'the saved referrers',
      [{ collection: 'post', path: `${ROOT}/gamma.md`, title: 'Gamma' }],
      ['1 document links to it', 'Unsaved edits could not be checked.'],
    ],
    [
      'no saved referrer',
      [],
      ['No saved document links to it.', 'Unsaved edits could not be checked.'],
    ],
    [
      'the could-not-check note',
      'fail',
      [
        'Links to it could not be checked.',
        'Unsaved edits could not be checked.',
      ],
    ],
  ] as const)(
    'shows %s when the unsaved scan throws',
    async (_name, saved, notes) => {
      world.referrers = saved === 'fail' ? 'fail' : [...saved];
      unsavedScan.fails = true;
      editAlphaToLinkBeta();
      renderTable();
      const dialog = await openDeleteFor(userEvent.setup(), 'Beta');
      for (const note of notes) {
        expect(
          await within(dialog).findByText(note, { exact: false })
        ).toBeInTheDocument();
      }
      expect(
        within(dialog).queryByText('No other document links to it.')
      ).toBeNull();
      expect(
        within(dialog).queryByText('Checking which documents link to it…')
      ).toBeNull();
      expect(within(dialog).queryByText('Alpha, edited')).toBeNull();
      expect(
        within(dialog).getByRole('button', { name: 'Delete' })
      ).toBeEnabled();
    }
  );

  it('says links could not be checked and still allows Delete', async () => {
    const user = userEvent.setup();
    world.referrers = 'fail';
    renderTable();
    await openMenu(user, 'Beta');
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      await within(dialog).findByText('Links to it could not be checked.')
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole('list')).toBeNull();
    expect(
      within(dialog).queryByText('Unsaved edits that link to it:')
    ).toBeNull();
    expect(
      within(dialog).getByRole('button', { name: 'Delete' })
    ).toBeEnabled();
  });

  it('creates a folder that shows at once with 0 documents', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    await user.click(screen.getByRole('button', { name: 'New' }));
    expect(
      await screen.findByRole('menuitem', { name: /^Document/ })
    ).not.toHaveAttribute('aria-describedby');
    await user.click(screen.getByRole('menuitem', { name: /^Folder/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'New folder in Posts',
    });
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Folder name' }),
      'drafts'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Create folder' })
    );
    expect(await rowNamed('drafts/')).toBeInTheDocument();
    expect(screen.getByText('0 documents')).toBeInTheDocument();
  });

  it('hides row actions and New for a provider with no write operations, as on TinaCloud', async () => {
    world.operations = false;
    renderTable();
    await rowNamed('Beta');
    expect(
      screen.queryByRole('button', { name: 'Actions for Beta' })
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
  });
});

describe('the empty level', () => {
  it('keeps the column headers on desktop and drops them on a tablet and a phone', async () => {
    world.summaries = [];
    setWidth(1440);
    const { unmount } = renderTable();
    await screen.findByText('No documents in Posts yet.');
    expect(screen.getAllByRole('columnheader').length).toBeGreaterThan(0);
    unmount();

    for (const width of [768, 390]) {
      setWidth(width);
      const view = renderTable();
      await screen.findByText('No documents in Posts yet.');
      expect(screen.queryByRole('columnheader')).toBeNull();
      expect(screen.queryByRole('group', { name: 'Sort by' })).toBeNull();
      view.unmount();
    }
  });
});

describe('the New menu', () => {
  it('shows a chevron on the button and "in <where>" after each item', async () => {
    const user = userEvent.setup();
    renderTable('guides');
    await screen.findByRole('button', { name: 'Intro' });
    const newButton = screen.getByRole('button', { name: 'New' });
    expect(newButton.querySelectorAll('svg')).toHaveLength(2);
    await user.click(newButton);
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Documentin guides',
      'Folderin guides',
    ]);
  });
});

describe('narrow screens', () => {
  it.each([768, 390])(
    'draws a sort strip in place of the heads at %ipx, with every row menu',
    async (width) => {
      const user = userEvent.setup();
      setWidth(width);
      renderTable();
      await rowNamed('Beta');
      expect(screen.queryByRole('combobox', { name: 'Sort by' })).toBeNull();
      expect(
        screen.getAllByRole('columnheader').map((head) => head.textContent)
      ).toEqual(['Title', 'Actions']);
      const strip = sortStrip();
      expect(strip.getAllByRole('button')).toHaveLength(3);
      expect(
        strip.getByRole('button', { name: 'Saved, descending' })
      ).toHaveAttribute('aria-pressed', 'true');
      await user.click(strip.getByRole('button', { name: 'Title' }));
      expect(
        await strip.findByRole('button', { name: 'Title, ascending' })
      ).toHaveAttribute('aria-pressed', 'true');
      await waitFor(() =>
        expect(titles()).toEqual(['guides/', 'Alpha', 'Beta', 'gamma.md'])
      );
      expect(
        screen.getByRole('button', { name: 'Actions for Beta' })
      ).toBeInTheDocument();
      expect(screen.getByText(/· Ada/)).toBeInTheDocument();
    }
  );

  it('has no Saved button in the strip when no row has an edit time', async () => {
    setWidth(390);
    world.summaries = [doc('a.md', { title: 'Ant' })];
    renderTable();
    await rowNamed('Ant');
    await waitFor(() =>
      expect(sortStrip().getAllByRole('button')).toHaveLength(2)
    );
    expect(sortStrip().queryByRole('button', { name: /^Saved/ })).toBeNull();
  });

  it('uses a status select and no Maximise on a phone', async () => {
    setWidth(390);
    renderTable();
    await rowNamed('Beta');
    expect(
      screen.getByRole('combobox', { name: 'Filter by status' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Maximise|Restore/ })
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Close Collections' })
    ).toBeInTheDocument();
  });
});

describe('the table chrome', () => {
  const described = {
    ...POST,
    description: 'Posts for the blog.',
    help: { url: 'https://wiki.example.com/posts', label: 'Guide' },
  } satisfies CollectionSchema;

  const textLink = () =>
    screen.queryByRole('link', {
      name: 'How this collection works (opens in a new tab)',
    });

  const filterRowOf = (search: string) =>
    screen
      .getByRole('searchbox', { name: search })
      .closest('[data-slot="search-box"]')?.parentElement;

  it('shows the description and the help text link above the table at the top level', async () => {
    renderTable('', described);
    await rowNamed('Beta');
    expect(screen.getByText('Posts for the blog.')).toBeInTheDocument();
    expect(textLink()).toHaveAttribute('href', described.help.url);
    expect(textLink()).toHaveAttribute('target', '_blank');
    expect(textLink()).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByRole('link', { name: 'Guide' })).toBeInTheDocument();
    expect(filterRowOf('Search Posts')).not.toContainElement(
      screen.getByRole('button', { name: 'New' })
    );
  });

  it('drops the row in a folder, keeps the (?) icon and puts New after the filters', async () => {
    renderTable('guides', described);
    await rowNamed('Intro');
    expect(screen.queryByText('Posts for the blog.')).toBeNull();
    expect(textLink()).toBeNull();
    expect(screen.getByRole('link', { name: 'Guide' })).toBeInTheDocument();
    expect(filterRowOf('Search guides')).toContainElement(
      screen.getByRole('button', { name: 'New' })
    );
  });

  it('shows neither help link for a url that fails the scheme rule', async () => {
    renderTable('', {
      ...described,
      help: { url: 'javascript:alert(1)', label: 'Guide' },
    });
    await rowNamed('Beta');
    expect(textLink()).toBeNull();
    expect(screen.queryByRole('link', { name: 'Guide' })).toBeNull();
  });

  it('shows no clear button in the search box', async () => {
    const user = userEvent.setup();
    renderTable();
    await rowNamed('Beta');
    await user.type(
      screen.getByRole('searchbox', { name: 'Search Posts' }),
      'a'
    );
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });

  it.each([
    ['text', () => userEvent.type(screen.getByRole('searchbox'), 'zzz')],
    [
      'a status view',
      () => userEvent.click(screen.getByRole('button', { name: 'Unsaved' })),
    ],
  ])(
    'offers Clear filters when %s leaves no rows, and leaves focus on the page',
    async (_case, narrow) => {
      const user = userEvent.setup();
      renderTable();
      await rowNamed('Beta');
      await narrow();
      expect(
        await screen.findByText('No documents match these filters.')
      ).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(await rowNamed('Beta')).toBeInTheDocument();
      expect(screen.getByRole('searchbox')).toHaveValue('');
      expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
      expect(document.activeElement).toBe(document.body);
    }
  );

  it('leaves focus on the page when a folder table opens', async () => {
    renderTable('guides');
    await rowNamed('Intro');
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    ['title', () => screen.getByRole('button', { name: 'Beta' })],
    ['file', () => screen.getAllByText('posts/beta.md')[0] as HTMLElement],
  ])(
    'opens a row from its %s in the maximised pane and marks it to take focus',
    async (_cell, target) => {
      const user = userEvent.setup();
      renderTable();
      await rowNamed('Beta');
      await user.click(target());
      expect(screen.getByLabelText('location')).toHaveTextContent('?max');
      expect(takeFirstView(toFormId(`${ROOT}/beta.md`))).toEqual({
        id: `${ROOT}/beta.md`,
        created: false,
      });
    }
  );

  it('marks and maximises a narrow row too', async () => {
    const user = userEvent.setup();
    setWidth(390);
    renderTable();
    await user.click(await rowNamed('Beta'));
    expect(screen.getByLabelText('location')).toHaveTextContent('?max');
    expect(takeFirstView(toFormId(`${ROOT}/beta.md`))?.created).toBe(false);
  });
});

describe('collection help', () => {
  const withHelp = {
    ...POST,
    help: {
      url: 'https://wiki.example.com/posts',
      label: 'How to write posts',
    },
  } satisfies CollectionSchema;

  const helpOf = () => screen.getByRole('link', { name: 'How to write posts' });

  it('shows a (?) link beside the breadcrumb that opens the help url in a new tab', async () => {
    renderTable('', withHelp);
    await rowNamed('Beta');
    const help = helpOf();
    expect(help).toHaveAttribute('href', 'https://wiki.example.com/posts');
    expect(help).toHaveAttribute('target', '_blank');
    expect(help).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('shows the same (?) link inside a collection folder', async () => {
    renderTable('guides', withHelp);
    await rowNamed('Intro');
    const help = helpOf();
    expect(help).toHaveAttribute('href', 'https://wiki.example.com/posts');
    expect(help).toHaveAttribute('target', '_blank');
  });

  it('puts the (?) link in the tab order, and it takes focus and activation', async () => {
    const user = userEvent.setup();
    renderTable('', withHelp);
    await rowNamed('Beta');
    const help = helpOf();
    let activations = 0;
    help.addEventListener('click', (event) => {
      event.preventDefault();
      activations += 1;
    });
    for (let tabs = 0; tabs < 20 && document.activeElement !== help; tabs++) {
      await user.tab();
    }
    expect(help).toHaveFocus();
    // jsdom does not turn Enter into a click on a link, so a direct click
    // asserts activation; Enter works through the native anchor in a real
    // browser (PR #8130's keyboard capture shows it).
    await user.click(help);
    expect(activations).toBe(1);
  });

  it('adds no link to the header when help is unset, at each width tier', async () => {
    for (const width of [1400, 900, 390]) {
      setWidth(width);
      const { unmount } = renderTable();
      await rowNamed('Beta');
      const header = document.querySelector('[data-slot="panel-header"]');
      expect(header?.querySelector('a')).toBeNull();
      unmount();
    }
  });

  it('keeps the (?) link and its name at the phone tier and at tablet width', async () => {
    const user = userEvent.setup();
    for (const width of [390, 600]) {
      setWidth(width);
      const { unmount } = renderTable('', withHelp);
      await rowNamed('Beta');
      const help = helpOf();
      expect(help).toHaveAttribute('rel', 'noopener noreferrer');
      for (let tabs = 0; tabs < 20 && document.activeElement !== help; tabs++) {
        await user.tab();
      }
      expect(help).toHaveFocus();
      unmount();
    }
  });

  it('shows the label in a tooltip on hover, wrapped so a long label cannot escape it', async () => {
    const user = userEvent.setup();
    renderTable('', withHelp);
    await rowNamed('Beta');
    await user.hover(helpOf());
    await waitFor(() =>
      expect(screen.getByText('How to write posts')).toBeInTheDocument()
    );
    expect(screen.getByText('How to write posts')).toHaveClass(
      'min-w-0',
      'break-words'
    );
  });

  it('wraps an unbreakable label inside the tooltip bubble', async () => {
    const user = userEvent.setup();
    // jsdom cannot measure layout: PR #8130's evidence shows
    // this label wrapping inside the bubble instead of escaping it.
    const label = 'Howtowriteposts'.repeat(20);
    const unbreakable = {
      ...POST,
      help: { url: 'https://wiki.example.com/posts', label },
    } satisfies CollectionSchema;
    renderTable('', unbreakable);
    await rowNamed('Beta');
    await user.hover(screen.getByRole('link', { name: label }));
    await waitFor(() => expect(screen.getByText(label)).toBeInTheDocument());
    expect(screen.getByText(label)).toHaveClass('min-w-0', 'break-words');
  });

  it('falls back to the "Open help" name and no tooltip when the label is empty or blank', async () => {
    const user = userEvent.setup();
    for (const label of [undefined, '', '   ']) {
      const blank = {
        ...POST,
        help: { url: 'https://wiki.example.com/posts', label },
      } satisfies CollectionSchema;
      const { unmount } = renderTable('', blank);
      await rowNamed('Beta');
      const help = screen.getByRole('link', { name: 'Open help' });
      expect(help).toHaveAttribute('href', 'https://wiki.example.com/posts');
      await user.hover(help);
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      expect(screen.queryByText('Open help')).toBeNull();
      unmount();
    }
  });

  it('renders no link when help is not an object or its url fails the scheme rule', async () => {
    const rawHelp = (help: unknown) =>
      ({ ...POST, help }) as unknown as CollectionSchema;
    for (const help of [
      null,
      42,
      'https://wiki.example.com',
      {},
      { url: 42 },
      { url: null },
      { url: 'wiki.example.com/docs' },
      { url: 'javascript:alert(1)' },
      { url: 'https://' },
    ]) {
      const { unmount } = renderTable('', rawHelp(help));
      await rowNamed('Beta');
      const header = document.querySelector('[data-slot="panel-header"]');
      expect(header?.querySelector('a')).toBeNull();
      unmount();
    }
  });

  it('treats a non-string label as unset: fallback name, no tooltip, no crash', async () => {
    const user = userEvent.setup();
    for (const label of [5, { name: 'Docs' }, null] as unknown[]) {
      const raw = {
        ...POST,
        help: { url: 'https://wiki.example.com/posts', label },
      } as unknown as CollectionSchema;
      const { unmount } = renderTable('', raw);
      await rowNamed('Beta');
      const help = screen.getByRole('link', { name: 'Open help' });
      expect(help).toHaveAttribute('href', 'https://wiki.example.com/posts');
      await user.hover(help);
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      expect(
        document.querySelector('[data-slot="tooltip-content"]')
      ).toBeNull();
      unmount();
    }
  });
});

// A toast still on screen at the end of a file leaves a removal timer that fires after the test environment is gone.
afterAll(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 300));
});
