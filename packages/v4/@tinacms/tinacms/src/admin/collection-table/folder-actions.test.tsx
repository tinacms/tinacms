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
import { type ReactNode, useState } from 'react';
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
import type { AuthSlice, UserId } from '../../core/auth/contract';
import {
  ContentError,
  type ContentProvider,
  type DocumentSummary,
} from '../../core/content/contract';
import { queryDocuments } from '../../core/content/list-query';
import { nameOf } from '../../core/content/names';
import type { FieldRegistry } from '../../core/field/registry';
import type { TinaStoreState } from '../../core/plugin';
import type { AllowedActions, CollectionSchema } from '../../core/schema/types';
import { type TinaRuntime, TinaRuntimeContext } from '../../editor/context';
import { readDraft, writeDraft } from '../../form/drafts';
import { toFieldAddress } from '../../core/field/address';
import { toFormId, useFormStore } from '../../form/form-store';
import { guardConsole } from '../../test/console-guard';
import { simulateReload } from '../../test/simulate-reload';
import { CollectionTable } from './collection-table';

const ROOT = 'content/posts';

interface World {
  summaries: DocumentSummary[];
  emptyFolders: string[];
  /** Thrown by the next folder rename, folder delete, document delete or new folder. */
  fails: ContentError | null;
  /** Thrown by the next document rename only. */
  renameFails: ContentError | null;
  /** How many times the server was asked to rename a document or folder. */
  renameCalls: number;
  /** Thrown by every document lookup. */
  getFails: ContentError | null;
  /** Holds every document lookup until it resolves. */
  getGate: Promise<void> | null;
}

let world: World;

const doc = (path: string, title?: string): DocumentSummary => ({
  path: `${ROOT}/${path}`,
  ...(title ? { title } : {}),
});

const folderOf = (path: string) => path.slice(ROOT.length + 1);

const provider = (): ContentProvider => ({
  list: async (_collection, query) =>
    queryDocuments({
      summaries: world.summaries,
      root: ROOT,
      emptyFolders: world.emptyFolders,
      query,
    }),
  get: async (_collection, path) => {
    if (world.getGate) await world.getGate;
    if (world.getFails) throw world.getFails;
    const found = world.summaries.find((entry) => entry.path === path);
    return found
      ? { path, document: found.title ? { title: found.title } : {} }
      : null;
  },
  update: async (_collection, path, document) => ({ path, document }),
  create: async (_collection, path, document) => ({ path, document }),
  rename: async (_collection, from, to) => {
    world.renameCalls += 1;
    if (world.renameFails) throw world.renameFails;
    world.summaries = world.summaries.map((entry) =>
      entry.path === from ? { ...entry, path: to } : entry
    );
    return { entry: { path: to }, referrers: [] };
  },
  delete: async (_collection, path) => {
    if (world.fails) throw world.fails;
    world.summaries = world.summaries.filter((entry) => entry.path !== path);
  },
  referrers: async () => [],
  createFolder: async (_collection, folder) => {
    if (world.fails) throw world.fails;
    world.emptyFolders.push(folder);
    return { path: folder, name: nameOf(folder), documentCount: 0 };
  },
  renameFolder: async (_collection, from, to) => {
    world.renameCalls += 1;
    if (world.fails) throw world.fails;
    const moved = world.summaries
      .filter((entry) => folderOf(entry.path).startsWith(`${from}/`))
      .map((entry) => ({
        from: entry.path,
        to: `${ROOT}/${to}${folderOf(entry.path).slice(from.length)}`,
      }));
    world.summaries = world.summaries.map((entry) => ({
      ...entry,
      path: moved.find((pair) => pair.from === entry.path)?.to ?? entry.path,
    }));
    return {
      folder: { path: to, name: nameOf(to), documentCount: moved.length },
      moved,
      referrers: [],
    };
  },
  deleteFolder: async (_collection, folder) => {
    if (world.fails) throw world.fails;
    const deleted = world.summaries
      .filter((entry) => folderOf(entry.path).startsWith(`${folder}/`))
      .map((entry) => entry.path);
    world.summaries = world.summaries.filter(
      (entry) => !deleted.includes(entry.path)
    );
    return { deleted };
  },
});

const signedIn = (roles: string[]): AuthSlice =>
  ({
    status: 'signed-in',
    user: { id: 'u1' as UserId },
    roles,
    getToken: async () => undefined,
    login: async () => undefined,
    logout: async () => undefined,
    LoginScreen: () => null,
  }) as unknown as AuthSlice;

const setWidth = (width: number) =>
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = /min-width: (\d+)px/.exec(query);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

function Where() {
  return <output aria-label='location'>{useLocation().pathname}</output>;
}

interface RenderOptions {
  folder?: string;
  allowedActions?: AllowedActions;
  auth?: AuthSlice;
  /** Stands in for the table, for a test that takes it away. */
  table?: ReactNode;
}

const renderTable = ({
  folder = '',
  allowedActions,
  auth,
  table,
}: RenderOptions = {}) => {
  const collection: CollectionSchema = {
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
    ...(allowedActions ? { allowedActions } : {}),
  };
  const store = createStore<TinaStoreState>()(() => ({
    content: provider() as unknown as Record<string, unknown>,
    ...(auth ? { auth: auth as unknown as Record<string, unknown> } : {}),
  }));
  const runtime = {
    store,
    schema: { collections: [collection] },
    registry: { get: () => undefined } as unknown as FieldRegistry,
    serverHooks: new Set<string>(),
    rpcUrl: '/api/tina',
  } as unknown as TinaRuntime;
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TinaRuntimeContext value={runtime}>
        <TooltipProvider>
          <MemoryRouter>
            {table ?? <CollectionTable collection='post' folder={folder} />}
            <Where />
          </MemoryRouter>
          <Toaster />
        </TooltipProvider>
      </TinaRuntimeContext>
    </QueryClientProvider>
  );
};

type User = ReturnType<typeof userEvent.setup>;

const openMenu = async (user: User, name: string) => {
  await user.click(
    await screen.findByRole('button', { name: `Actions for ${name}` })
  );
};

const pick = async (user: User, item: string) =>
  user.click(
    await screen.findByRole('menuitem', { name: new RegExp(`^${item}`) })
  );

const menuItems = () =>
  screen
    .getAllByRole('menuitem')
    .map((item) => item.querySelector('span')?.textContent);

const openNewMenu = async (user: User) => {
  await screen.findByRole('button', { name: 'Beta' });
  await user.click(screen.getByRole('button', { name: 'New' }));
  await screen.findAllByRole('menuitem');
};

const consoleGuard = guardConsole();

const PATHS = {
  intro: `${ROOT}/guides/intro.md`,
  more: `${ROOT}/guides/more.md`,
  copy: `${ROOT}/guides/copy.md`,
};

const EDITOR_PERMISSIONS = [
  'content:save',
  'content:create',
  'content:rename',
  'content:delete',
];

// A test with no stubbed `fetch` sends this request to a real server on localhost:3000.
const answerPermissions = (permissions: string[]) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(permissions))
  );

beforeEach(() => {
  setWidth(1400);
  answerPermissions(EDITOR_PERMISSIONS);
  world = {
    summaries: [
      doc('alpha.md', 'Alpha'),
      doc('beta.md', 'Beta'),
      doc('gamma.md', 'Gamma'),
      doc('guides/intro.md', 'Intro'),
      doc('guides/more.md', 'More'),
      doc('other/one.md', 'One'),
    ],
    emptyFolders: [],
    fails: null,
    renameFails: null,
    renameCalls: 0,
    getFails: null,
    getGate: null,
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  useFormStore.setState({ forms: {} });
});

describe('folder rename and new folder', () => {
  it('keeps the dialog open under each refusal, then renames the row', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'guides');
    await pick(user, 'Rename');
    const dialog = await screen.findByRole('dialog', { name: /Rename/ });
    const box = within(dialog).getByRole('textbox', { name: 'Folder name' });
    expect(box).toHaveValue('guides');

    for (const [fails, message] of [
      [
        new ContentError('name-taken'),
        'A document or folder with that name already exists.',
      ],
      [new ContentError('folder-not-owned'), 'This folder holds files'],
    ] as const) {
      world.fails = fails;
      await user.clear(box);
      await user.type(box, 'renamed');
      await user.click(
        within(dialog).getByRole('button', { name: 'Rename folder' })
      );
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        message
      );
      expect(screen.getByRole('dialog')).toBeVisible();
    }

    await user.clear(box);
    await user.type(box, '.hidden');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename folder' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That name is not allowed.'
    );
    expect(
      screen.getByRole('button', { name: 'guides/', hidden: true })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'renamed/', hidden: true })
    ).toBeNull();

    world.fails = null;
    await user.clear(box);
    await user.type(box, 'renamed');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename folder' })
    );
    expect(
      await screen.findByRole('button', { name: 'renamed/' })
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'guides/' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the New folder dialog open when the name is taken or invalid', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await pick(user, 'Folder');
    const dialog = await screen.findByRole('dialog', {
      name: 'New folder in Posts',
    });
    const box = within(dialog).getByRole('textbox', { name: 'Folder name' });

    world.fails = new ContentError('name-taken');
    await user.type(box, 'guides');
    await user.click(
      within(dialog).getByRole('button', { name: 'Create folder' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'A document or folder with that name already exists.'
    );

    await user.clear(box);
    await user.type(box, 'a/b');
    await user.click(
      within(dialog).getByRole('button', { name: 'Create folder' })
    );
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'That name is not allowed.'
    );
    expect(world.emptyFolders).toEqual([]);
    expect(screen.getByRole('dialog')).toBeVisible();
  });
});

describe('folder delete', () => {
  it('counts the documents and unsaved edits, then removes the row and discards every draft', async () => {
    const user = userEvent.setup();
    writeDraft(toFormId(PATHS.intro), {
      values: { title: 'Edited' },
      baseline: { title: 'Intro' },
    });
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(PATHS.copy), { title: 'Copy' });
    renderTable();
    await openMenu(user, 'guides');
    await pick(user, 'Delete');
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Delete “guides/”?',
    });
    expect(dialog).toHaveTextContent('the folder and 2 documents in it');
    expect(dialog).toHaveTextContent(
      'Your unsaved edits to 2 documents in it go too.'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'guides/' })).toBeNull()
    );
    expect(await screen.findByText('Deleted guides')).toBeVisible();
    expect(readDraft(toFormId(PATHS.intro))).toBeUndefined();
    expect(readDraft(toFormId(PATHS.copy))).toBeUndefined();
  });

  it('says nothing about edits when no document inside has a draft', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'guides');
    await pick(user, 'Delete');
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('the folder and 2 documents in it');
    expect(dialog).not.toHaveTextContent('unsaved edits');
  });

  it('keeps every row and draft and shows the message when the delete fails', async () => {
    const user = userEvent.setup();
    writeDraft(toFormId(PATHS.intro), {
      values: { title: 'Edited' },
      baseline: { title: 'Intro' },
    });
    renderTable();
    world.fails = new ContentError('network');
    await openMenu(user, 'guides');
    await pick(user, 'Delete');
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      new ContentError('network').message
    );
    expect(
      screen.getByRole('button', { name: 'guides/', hidden: true })
    ).toBeInTheDocument();
    expect(world.summaries).toHaveLength(6);
    expect(readDraft(toFormId(PATHS.intro))).toBeDefined();
  });
});

describe('focus after a dialog closes', () => {
  it('moves to the next row after a Delete', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Alpha');
    await pick(user, 'Delete');
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Beta' })).toHaveFocus()
    );
  });

  it('moves to the table heading after deleting the last row', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('only.md', 'Only')];
    renderTable();
    await openMenu(user, 'Only');
    await pick(user, 'Delete');
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete',
      })
    );
    await waitFor(() => expect(screen.queryByText('Only')).toBeNull());
    await waitFor(() =>
      expect(
        within(
          screen.getByRole('navigation', { name: 'Collection path' })
        ).getByText('Posts')
      ).toHaveFocus()
    );
  });

  it('returns to the row menu after a failed Rename is cancelled', async () => {
    const user = userEvent.setup();
    renderTable();
    await openMenu(user, 'Beta');
    await pick(user, 'Rename');
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.clear(box);
    await user.type(box, '.hidden');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for Beta' })
      ).toHaveFocus()
    );
  });

  it('returns to the row menu after a failed Delete is cancelled', async () => {
    const user = userEvent.setup();
    renderTable();
    world.fails = new ContentError('network');
    await openMenu(user, 'Beta');
    await pick(user, 'Delete');
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await within(dialog).findByRole('alert');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for Beta' })
      ).toHaveFocus()
    );
  });
});

describe('the keyboard', () => {
  it('reaches a row menu with Tab and runs an item with Enter', async () => {
    const user = userEvent.setup();
    renderTable();
    const trigger = await screen.findByRole('button', {
      name: 'Actions for Beta',
    });
    for (let presses = 0; presses < 40; presses += 1) {
      if (document.activeElement === trigger) break;
      await user.tab();
    }
    expect(trigger).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(
      await screen.findByRole('menuitem', { name: 'Rename' })
    ).toBeVisible();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Duplicate' })).toHaveFocus();
    await user.keyboard('{ArrowUp}{Enter}');
    expect(await screen.findByRole('dialog', { name: /Rename/ })).toBeVisible();
  });

  it('opens the New document dialog from New > Document', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog', {
      name: 'New document in Posts',
    });
    expect(
      within(dialog).getByRole('textbox', { name: 'File name' })
    ).toHaveValue('');
    expect(within(dialog).getByText('.md')).toBeVisible();
    expect(
      within(dialog).queryByRole('combobox', { name: 'Template' })
    ).toBeNull();
  });

  const fillAndCreate = async (
    user: User,
    dialog: HTMLElement,
    name: string
  ) => {
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.clear(box);
    if (name !== '') await user.type(box, name);
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
  };

  it('stores a draft in the open folder and opens the document', async () => {
    const user = userEvent.setup();
    renderTable({ folder: 'guides' });
    await screen.findByRole('button', { name: 'Intro' });
    await user.click(screen.getByRole('button', { name: 'New' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /^Document/ })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'New document in guides',
    });
    await fillAndCreate(user, dialog, 'fresh');
    const path = `${ROOT}/guides/fresh.md`;
    await waitFor(() =>
      expect(screen.getByLabelText('location')).toHaveTextContent(
        `/collections/post/${encodeURIComponent(path)}`
      )
    );
    expect(readDraft(toFormId(path))?.new).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([
    [
      'a/b',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      '.hidden',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      '-draft',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      'my post',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      'café',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      'Résumé',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    [
      '_draft',
      'Start with a letter or number. Use only letters, numbers, dashes, underscores and dots.',
    ],
    ['con', 'That name is not allowed.'],
    ['aux.notes', 'That name is not allowed.'],
    ['post.', 'That name is not allowed.'],
  ])(
    'refuses the invalid name %j and stores nothing',
    async (name, message) => {
      const user = userEvent.setup();
      renderTable();
      await openNewMenu(user);
      await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
      const dialog = await screen.findByRole('dialog');
      await fillAndCreate(user, dialog, name);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        message
      );
      expect(
        within(dialog).getByRole('textbox', { name: 'File name' })
      ).toHaveValue(name);
      expect(readDraft(toFormId(`${ROOT}/${name}.md`))).toBeUndefined();
    }
  );

  it.each(['my-post', 'Post_1', 'a..b'])(
    'accepts the name %j',
    async (name) => {
      const user = userEvent.setup();
      renderTable();
      await openNewMenu(user);
      await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
      await fillAndCreate(user, await screen.findByRole('dialog'), name);
      await waitFor(() =>
        expect(readDraft(toFormId(`${ROOT}/${name}.md`))?.new).toBe(true)
      );
    }
  );

  it('submits the name without the spaces around it', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    await fillAndCreate(user, await screen.findByRole('dialog'), ' padded ');
    await waitFor(() =>
      expect(readDraft(toFormId(`${ROOT}/padded.md`))?.new).toBe(true)
    );
  });

  it('names the close button "Close dialog", which stores nothing and returns to New', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox'), 'fresh');
    await user.click(
      within(dialog).getByRole('button', { name: 'Close dialog' })
    );
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'New' })).toHaveFocus()
    );
    expect(readDraft(toFormId(`${ROOT}/fresh.md`))).toBeUndefined();
  });

  it('refuses a name a saved file or an unsaved copy holds, and accepts it in another folder', async () => {
    const user = userEvent.setup();
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(`${ROOT}/held.md`), {});
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog');
    for (const taken of ['alpha', 'held']) {
      await fillAndCreate(user, dialog, taken);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        /already exists/
      );
    }
    await fillAndCreate(user, dialog, 'intro');
    await waitFor(() =>
      expect(screen.getByLabelText('location')).toHaveTextContent(
        encodeURIComponent(`${ROOT}/intro.md`)
      )
    );
  });

  it('shows a failed name check under the box, stores nothing and lets the editor retry', async () => {
    const user = userEvent.setup();
    world.getFails = new ContentError('network');
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog');
    await fillAndCreate(user, dialog, 'fresh');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /Can't reach the content server/
    );
    expect(readDraft(toFormId(`${ROOT}/fresh.md`))).toBeUndefined();
    expect(
      within(dialog).getByRole('button', { name: 'Create document' })
    ).toBeEnabled();
  });

  it('disables the file name box while the name check is pending and re-enables it on refusal', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog');
    const box = within(dialog).getByRole('textbox', { name: 'File name' });
    await user.type(box, 'alpha');
    world.getGate = gate;
    await user.click(
      within(dialog).getByRole('button', { name: 'Create document' })
    );
    expect(box).toBeDisabled();
    await user.type(box, '2');
    expect(box).toHaveValue('alpha');
    release();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      /already exists/
    );
    await waitFor(() => expect(box).toBeEnabled());
  });

  it('returns focus to the New button on Cancel and Escape', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'New' })).toHaveFocus()
    );
    await openNewMenu(user);
    await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'New' })).toHaveFocus()
    );
  });

  describe('the empty table', () => {
    it.each(['Cancel', 'Close dialog', '{Escape}'])(
      'offers New document for an empty folder and leaves focus on the page after %s',
      async (way) => {
        const user = userEvent.setup();
        world.summaries = [];
        world.emptyFolders = ['drafts'];
        renderTable({ folder: 'drafts' });
        await user.click(
          await screen.findByRole('button', { name: 'New document' })
        );
        const dialog = await screen.findByRole('dialog', {
          name: 'New document in drafts',
        });
        if (way === '{Escape}') await user.keyboard(way);
        else {
          await user.click(within(dialog).getByRole('button', { name: way }));
        }
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() => expect(document.activeElement).toBe(document.body));
      }
    );

    it('offers no action for a level with only a sub-folder, or a filter with no match', async () => {
      const user = userEvent.setup();
      world.summaries = [doc('guides/intro.md', 'Intro')];
      renderTable();
      await screen.findByRole('button', { name: 'guides/' });
      expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
      await user.type(screen.getByRole('searchbox'), 'zzz');
      await screen.findByText(/No documents match/);
      expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
    });

    it('offers no action without permission to create', async () => {
      world.summaries = [];
      renderTable({ allowedActions: { canCreate: false } });
      await screen.findByText(/No documents in Posts yet/);
      expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
    });
  });
});

describe('allowedActions in the menus', () => {
  it('drops Delete from document and folder menus and keeps Rename', async () => {
    const user = userEvent.setup();
    renderTable({ allowedActions: { canDelete: false } });
    await openMenu(user, 'Beta');
    expect(menuItems()).toEqual(['Rename', 'Duplicate']);
    await user.keyboard('{Escape}');
    await openMenu(user, 'guides');
    expect(menuItems()).toEqual(['Rename']);
  });

  it('drops Duplicate only', async () => {
    const user = userEvent.setup();
    renderTable({ allowedActions: { canDuplicate: false } });
    await openMenu(user, 'Beta');
    expect(menuItems()).toEqual(['Rename', 'Delete']);
  });

  it('drops New > Folder when canCreateFolder is off', async () => {
    const user = userEvent.setup();
    renderTable({ allowedActions: { canCreateFolder: false } });
    await openNewMenu(user);
    expect(menuItems()).toEqual(['Document']);
  });

  it('drops New > Document and Duplicate when canCreate is off, even with canDuplicate on', async () => {
    const user = userEvent.setup();
    renderTable({ allowedActions: { canCreate: false, canDuplicate: true } });
    await openNewMenu(user);
    expect(menuItems()).toEqual(['Folder']);
    await user.keyboard('{Escape}');
    await openMenu(user, 'Beta');
    expect(menuItems()).toEqual(['Rename', 'Delete']);
  });

  it('hides New > Folder inside a folder but not at the top level when canCreateNestedFolder is off', async () => {
    const user = userEvent.setup();
    const { unmount } = renderTable({
      allowedActions: { canCreateNestedFolder: false },
    });
    await openNewMenu(user);
    expect(menuItems()).toEqual(['Document', 'Folder']);
    unmount();

    renderTable({
      folder: 'guides',
      allowedActions: { canCreateNestedFolder: false },
    });
    await screen.findByRole('button', { name: 'Intro' });
    await user.click(screen.getByRole('button', { name: 'New' }));
    await screen.findByRole('menuitem', { name: /^Document/ });
    expect(menuItems()).toEqual(['Document']);
  });
});

describe('a failed permissions answer', () => {
  it('says so with a Retry, shows no action, and shows the actions once Retry succeeds', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'boom', message: 'Server error' } },
          { status: 500 }
        )
      )
    );
    renderTable({ auth: signedIn(['editor']) });
    expect(
      await screen.findByText("Couldn't check your permissions.")
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    answerPermissions(EDITOR_PERMISSIONS);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(
        screen.queryByText("Couldn't check your permissions.")
      ).not.toBeInTheDocument()
    );
    await openMenu(user, 'Beta');
    expect(menuItems()).toEqual(['Rename', 'Duplicate', 'Delete']);
  });

  it('disables Retry and says it is retrying while the answer is loading again', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'boom', message: 'Server error' } },
          { status: 500 }
        )
      )
    );
    renderTable({ auth: signedIn(['editor']) });
    await screen.findByText("Couldn't check your permissions.");
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByRole('button', { name: 'Retrying…' })
    ).toBeDisabled();
  });

  it('shows no notice and no action while the answer is pending', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    renderTable({ auth: signedIn(['editor']) });
    await screen.findByRole('button', { name: 'Beta' });
    expect(screen.queryByText("Couldn't check your permissions.")).toBeNull();
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
  });
});

describe('New document while permissions load, fail and recover', () => {
  beforeEach(() => {
    world.summaries = [];
  });

  it('hides both entry points while the answer is pending', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    renderTable({ auth: signedIn(['editor']) });
    await screen.findByText(/No documents in Posts yet/);
    expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    expect(screen.queryByText("Couldn't check your permissions.")).toBeNull();
  });

  it('hides both when the answer fails and shows them after a Retry that works', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'boom', message: 'Server error' } },
          { status: 500 }
        )
      )
    );
    renderTable({ auth: signedIn(['editor']) });
    await screen.findByText("Couldn't check your permissions.");
    expect(screen.queryByRole('button', { name: 'New document' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
    answerPermissions(EDITOR_PERMISSIONS);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(
      await screen.findByRole('button', { name: 'New document' })
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'New' })).toBeVisible();
  });
});

describe('roles in the menus', () => {
  it('shows Rename, Duplicate and Delete for content:save, create, rename and delete', async () => {
    const user = userEvent.setup();
    renderTable({ auth: signedIn(['editor']) });
    await openMenu(user, 'Beta');
    expect(menuItems()).toEqual(['Rename', 'Duplicate', 'Delete']);
  });

  it('shows no row action and no New for an empty permission list', async () => {
    const user = userEvent.setup();
    answerPermissions([]);
    renderTable({ auth: signedIn(['guest']) });
    await screen.findByRole('button', { name: 'Beta' });
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New' })).toBeNull();
  });
});

const renameDialogFor = async (user: User, row: string) => {
  await openMenu(user, row);
  await pick(user, 'Rename');
  return screen.findByRole('dialog', { name: /Rename/ });
};

const submitRename = async (
  user: User,
  dialog: HTMLElement,
  boxName: string,
  name: string
) => {
  const box = within(dialog).getByRole('textbox', { name: boxName });
  await user.clear(box);
  if (name !== '') await user.type(box, name);
  await user.click(
    within(dialog).getByRole('button', {
      name: boxName === 'File name' ? 'Rename document' : 'Rename folder',
    })
  );
};

describe('rename refusals from unsaved edits', () => {
  it('keeps the Rename dialog open and asks the server nothing when an unsaved copy holds the target', async () => {
    const user = userEvent.setup();
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(`${ROOT}/taken.md`), { title: 'Copy' });
    renderTable();
    const dialog = await renameDialogFor(user, 'Beta');
    await submitRename(user, dialog, 'File name', 'taken');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      new ContentError('name-taken').message
    );
    expect(world.renameCalls).toBe(0);
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('keeps Rename folder open and asks the server nothing when an unsaved copy lies under the target', async () => {
    const user = userEvent.setup();
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(`${ROOT}/target/new.md`), {
        title: 'Copy',
      });
    renderTable();
    const dialog = await renameDialogFor(user, 'guides');
    await submitRename(user, dialog, 'Folder name', 'target');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      new ContentError('name-taken').message
    );
    expect(world.renameCalls).toBe(0);
  });

  it('lists the documents whose unsaved edits link to the renamed one, each as a link, and renames nothing', async () => {
    const user = userEvent.setup();
    writeDraft(toFormId(`${ROOT}/other/one.md`), {
      values: { title: 'Edited one', related: `${ROOT}/alpha.md` },
      baseline: { title: 'One' },
    });
    renderTable();
    const dialog = await renameDialogFor(user, 'Alpha');
    await submitRename(user, dialog, 'File name', 'alpha-2');
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Save or discard your unsaved edits to these documents first:'
    );
    expect(
      within(dialog).getByRole('link', { name: 'Edited one' })
    ).toHaveAttribute(
      'href',
      `#/collections/post/${encodeURIComponent(`${ROOT}/other/one.md`)}`
    );
    expect(world.renameCalls).toBe(0);
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('shows the first ten blocking documents and then the count of the rest', async () => {
    const user = userEvent.setup();
    world.summaries = [
      doc('alpha.md', 'Alpha'),
      ...Array.from({ length: 12 }, (_, index) =>
        doc(`refs/r${index}.md`, `R${index}`)
      ),
    ];
    for (let index = 0; index < 12; index += 1) {
      writeDraft(toFormId(`${ROOT}/refs/r${index}.md`), {
        values: { title: `Draft ${index}`, related: `${ROOT}/alpha.md` },
        baseline: { title: `R${index}` },
      });
    }
    renderTable();
    const dialog = await renameDialogFor(user, 'Alpha');
    await submitRename(user, dialog, 'File name', 'alpha-2');
    const alert = await within(dialog).findByRole('alert');
    expect(within(dialog).getAllByRole('link')).toHaveLength(10);
    expect(dialog).toHaveTextContent('and 2 more');
  });

  it('shows a forbidden refusal in the Rename dialog', async () => {
    const user = userEvent.setup();
    world.renameFails = new ContentError('forbidden');
    renderTable();
    const dialog = await renameDialogFor(user, 'Beta');
    await submitRename(user, dialog, 'File name', 'beta-2');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      new ContentError('forbidden').message
    );
    expect(screen.getByRole('dialog')).toBeVisible();
  });

  it('tells an empty name what to do', async () => {
    const user = userEvent.setup();
    renderTable();
    const dialog = await renameDialogFor(user, 'Beta');
    await submitRename(user, dialog, 'File name', '');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Enter a file name.'
    );
  });
});

describe('focus after a successful rename', () => {
  it('moves to the renamed document row, which keeps its place', async () => {
    const user = userEvent.setup();
    renderTable();
    const dialog = await renameDialogFor(user, 'Beta');
    await submitRename(user, dialog, 'File name', 'beta-2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for Beta' })
      ).toHaveFocus()
    );
  });

  it('moves to the renamed row where the sort puts it', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('alpha.md'), doc('mid.md'), doc('zulu.md')];
    renderTable();
    const dialog = await renameDialogFor(user, 'zulu.md');
    await submitRename(user, dialog, 'File name', 'aaa');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for aaa.md' })
      ).toHaveFocus()
    );
  });

  it('moves to the renamed folder row', async () => {
    const user = userEvent.setup();
    renderTable();
    const dialog = await renameDialogFor(user, 'guides');
    await submitRename(user, dialog, 'Folder name', 'handbook');
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Actions for handbook' })
      ).toHaveFocus()
    );
  });

  it('falls back to the heading when the filter hides the renamed row', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('gam.md'), doc('other.md')];
    renderTable();
    await user.type(
      await screen.findByRole('searchbox', {
        name: 'Search Posts',
      }),
      'gam'
    );
    await waitFor(() => expect(screen.queryByText('other.md')).toBeNull());
    const dialog = await renameDialogFor(user, 'gam.md');
    await submitRename(user, dialog, 'File name', 'xyz');
    await waitFor(() =>
      expect(
        within(
          screen.getByRole('navigation', { name: 'Collection path' })
        ).getByText('Posts')
      ).toHaveFocus()
    );
  });
});

// A toast still on screen at the end of a file leaves a removal timer that fires after the test environment is gone.
afterAll(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 300));
});

describe('the words and the name rule of each name dialog', () => {
  const SYSTEM = 'That name is not allowed.';

  const kinds = [
    {
      kind: 'Rename',
      open: async (user: User) => {
        await openMenu(user, 'Beta');
        await pick(user, 'Rename');
      },
      title: 'Rename “Beta”',
      description: 'The file name is part of the page’s address.',
      box: 'File name',
      confirm: 'Rename document',
      empty: 'Enter a file name.',
    },
    {
      kind: 'Duplicate',
      open: async (user: User) => {
        await openMenu(user, 'Beta');
        await pick(user, 'Duplicate');
      },
      title: 'Duplicate “Beta”',
      description:
        'The copy is a new document in Posts with everything the original has.',
      box: 'File name for the copy',
      confirm: 'Duplicate document',
      empty: 'Enter a file name.',
    },
    {
      kind: 'New folder',
      open: async (user: User) => {
        await openNewMenu(user);
        await pick(user, 'Folder');
      },
      title: 'New folder in Posts',
      description: undefined,
      box: 'Folder name',
      confirm: 'Create folder',
      empty: 'Enter a folder name.',
    },
    {
      kind: 'Rename folder',
      open: async (user: User) => {
        await openMenu(user, 'guides');
        await pick(user, 'Rename');
      },
      title: 'Rename “guides/”',
      description: undefined,
      box: 'Folder name',
      confirm: 'Rename folder',
      empty: 'Enter a folder name.',
    },
  ];

  it.each(kinds)(
    '$kind has the prototype words and refuses names the file system rejects',
    async ({ open, title, description, box, confirm, empty }) => {
      const user = userEvent.setup();
      renderTable();
      await open(user);
      const dialog = await screen.findByRole('dialog', { name: title });
      if (description === undefined) {
        expect(dialog).not.toHaveAccessibleDescription();
      } else {
        expect(dialog).toHaveAccessibleDescription(description);
      }
      expect(within(dialog).queryByText(box)).toBeNull();
      expect(
        within(dialog).getByRole('button', { name: 'Close dialog' })
      ).toBeInTheDocument();
      const input = within(dialog).getByRole('textbox', { name: box });
      for (const [name, message] of [
        ['', empty],
        ['a/b', SYSTEM],
        ['.hidden', SYSTEM],
        ['..', SYSTEM],
        ['con', SYSTEM],
        ['post.', SYSTEM],
      ] as const) {
        await user.clear(input);
        if (name !== '') await user.type(input, name);
        await user.click(within(dialog).getByRole('button', { name: confirm }));
        expect(within(dialog).getByRole('alert')).toHaveTextContent(message);
      }
      expect(world.renameCalls).toBe(0);
      expect(world.emptyFolders).toEqual([]);
    }
  );

  it('gives the New folder box its placeholder', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await pick(user, 'Folder');
    expect(
      within(await screen.findByRole('dialog')).getByRole('textbox')
    ).toHaveAttribute('placeholder', 'Folder name');
  });

  it('names the close button "Close dialog" in a phone sheet too', async () => {
    const user = userEvent.setup();
    setWidth(390);
    renderTable();
    await openMenu(user, 'Beta');
    await pick(user, 'Rename');
    expect(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Close dialog',
      })
    ).toBeInTheDocument();
  });

  it('duplicates _index.md with its prefilled _index-copy name', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('_index.md', 'Home')];
    renderTable();
    await openMenu(user, 'Home');
    await pick(user, 'Duplicate');
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByRole('textbox', { name: 'File name for the copy' })
    ).toHaveValue('_index-copy');
    await user.click(
      within(dialog).getByRole('button', { name: 'Duplicate document' })
    );
    await waitFor(() =>
      expect(readDraft(toFormId(`${ROOT}/_index-copy.md`))?.new).toBe(true)
    );
  });

  it('renames a file whose name has a space', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('my post.md', 'Spaced')];
    renderTable();
    await openMenu(user, 'Spaced');
    await pick(user, 'Rename');
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('textbox', { name: 'File name' });
    expect(input).toHaveValue('my post');
    await user.click(
      within(dialog).getByRole('button', { name: 'Rename document' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(world.renameCalls).toBe(0);

    await openMenu(user, 'Spaced');
    await pick(user, 'Rename');
    const renameDialog = await screen.findByRole('dialog');
    const renameInput = within(renameDialog).getByRole('textbox', {
      name: 'File name',
    });
    await user.clear(renameInput);
    await user.type(renameInput, 'my renamed post');
    await user.click(
      within(renameDialog).getByRole('button', { name: 'Rename document' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(world.renameCalls).toBe(1);
    expect(
      world.summaries.some(
        (entry) => entry.path === `${ROOT}/my renamed post.md`
      )
    ).toBe(true);
  });

  it('lets New folder and Rename folder use names with spaces, leading underscores and accents', async () => {
    const user = userEvent.setup();
    renderTable();
    await openNewMenu(user);
    await pick(user, 'Folder');
    const createDialog = await screen.findByRole('dialog', {
      name: 'New folder in Posts',
    });
    await user.type(
      within(createDialog).getByRole('textbox', { name: 'Folder name' }),
      '_drafts café'
    );
    await user.click(
      within(createDialog).getByRole('button', { name: 'Create folder' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(world.emptyFolders).toEqual(['_drafts café']);

    await openMenu(user, 'guides');
    await pick(user, 'Rename');
    const renameDialog = await screen.findByRole('dialog', {
      name: 'Rename “guides/”',
    });
    const input = within(renameDialog).getByRole('textbox', {
      name: 'Folder name',
    });
    await user.clear(input);
    await user.type(input, 'my guides');
    await user.click(
      within(renameDialog).getByRole('button', { name: 'Rename folder' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      await screen.findByRole('button', { name: 'my guides/' })
    ).toBeVisible();
  });
});

describe('leaving the table while a create or duplicate is in flight', () => {
  const holdLookups = () => {
    let release = () => {};
    world.getGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return () => release();
  };

  const actions = {
    create: async (user: User) => {
      await openNewMenu(user);
      await user.click(screen.getByRole('menuitem', { name: /^Document/ }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByRole('textbox'), 'fresh');
      await user.click(
        within(dialog).getByRole('button', { name: 'Create document' })
      );
      return `${ROOT}/fresh.md`;
    },
    duplicate: async (user: User) => {
      await openMenu(user, 'Beta');
      await pick(user, 'Duplicate');
      const dialog = await screen.findByRole('dialog');
      await user.click(
        within(dialog).getByRole('button', { name: 'Duplicate document' })
      );
      return `${ROOT}/beta-copy.md`;
    },
  };

  it.each([
    ['create', 'unmounts', null],
    ['create', 'shows another folder', 'guides'],
    ['duplicate', 'unmounts', null],
    ['duplicate', 'shows another folder', 'guides'],
  ] as const)(
    'a %s opens nothing and keeps no draft once the table %s',
    async (action, _leaves, folder) => {
      const user = userEvent.setup();
      let show: (folder: string | null) => void = () => {};
      function Table() {
        const [shown, setShown] = useState<string | null>('');
        show = setShown;
        return shown === null ? null : (
          <CollectionTable collection='post' folder={shown} />
        );
      }
      renderTable({ table: <Table /> });
      await screen.findByRole('button', { name: 'Beta' });
      const release = holdLookups();
      const path = await actions[action](user);
      act(() => show(folder));
      release();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.getByLabelText('location')).toHaveTextContent(/^\/$/);
      expect(readDraft(toFormId(path))).toBeUndefined();
    }
  );
});

describe('a rename refused for unsaved text the browser cannot store', () => {
  const TITLE = toFieldAddress('title');
  const openUnstored = (...paths: string[]) => {
    const forms = paths.map((path) => toFormId(`${ROOT}/${path}`));
    consoleGuard.expect(/could not store the draft/);
    act(() => {
      for (const id of forms) {
        useFormStore.getState().seedNewDocument(id, { [TITLE]: 'Mine' });
      }
      vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      for (const id of forms) {
        useFormStore.getState().setFieldValue(id, TITLE, 'Typed');
      }
    });
  };
  const after = (what: string) =>
    `This browser can’t store your unsaved edits to ${what}, so nothing was renamed. Free some space or discard the edits, then try again.`;

  afterEach(() => {
    // The outer reset of the store must not reach a mounted table.
    cleanup();
    simulateReload();
    window.location.hash = '';
  });

  it('says so in Rename document', async () => {
    const user = userEvent.setup();
    world.summaries = [doc('beta.md', 'Beta')];
    openUnstored('beta.md');
    renderTable();
    const dialog = await renameDialogFor(user, 'Beta');
    await submitRename(user, dialog, 'File name', 'beta-2');
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      after('this document')
    );
    expect(within(dialog).queryByRole('link')).toBeNull();
    expect(world.renameCalls).toBe(0);
  });

  it('links each affected document in Rename folder, and a link closes the dialog', async () => {
    const user = userEvent.setup();
    world.summaries = [
      doc('guides/a.md', 'First'),
      doc('guides/untitled.md'),
      ...Array.from({ length: 9 }, (_, index) =>
        doc(`guides/r${index}.md`, `R${index}`)
      ),
    ];
    openUnstored(
      'guides/a.md',
      'guides/untitled.md',
      ...Array.from({ length: 9 }, (_, index) => `guides/r${index}.md`)
    );
    renderTable();
    const dialog = await renameDialogFor(user, 'guides');
    await submitRename(user, dialog, 'Folder name', 'target');
    const alert = await within(dialog).findByRole('alert');
    expect(dialog).toHaveTextContent(after('the documents below'));
    expect(within(dialog).getAllByRole('link')).toHaveLength(10);
    expect(dialog).toHaveTextContent('and 1 more');
    expect(
      within(dialog).getByRole('link', {
        name: `${ROOT}/guides/untitled.md`,
      })
    ).toBeVisible();
    expect(alert).toBeInTheDocument();
    await user.click(within(dialog).getByRole('link', { name: 'First' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      useFormStore.getState().forms[toFormId(`${ROOT}/guides/a.md`)]?.values
    ).toEqual({ [TITLE]: 'Typed' });
  });
});
