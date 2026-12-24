import { QueryClient } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ImageIcon } from 'lucide-react';
import { use, useEffect } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { asResolvedConfig } from '../config';
import { AuthError, toUserId } from '../core/auth/contract';
import type {
  BranchInfo,
  BranchSlice,
  BranchSource,
} from '../core/branch/contract';
import { BranchCreateError, currentBranchOf } from '../core/branch/contract';
import {
  ContentError,
  type DocumentEntry,
  ProviderRefusalError,
} from '../core/content/contract';
import { toFieldAddress } from '../core/field/address';
import { definePlugin } from '../core/plugin';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import { CONTENT_STALE_TIME } from '../editor/content-queries';
import { TinaRuntimeContext } from '../editor/context';
import {
  forgetKeptAfterSave,
  forgetKeptAfterSaves,
  hasKeptAfterSave,
} from '../editor/save-pipeline';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  writeDraft,
} from '../form/drafts';
import { readAnyFormDirty, toFormId, useFormStore } from '../form/form-store';
import { simulateReload } from '../test/simulate-reload';
import { required } from '../plugins/fields';
import arrayFieldPlugin from '../plugins/fields/array/array-field.plugin';
import { array } from '../plugins/fields/array/array-field.schema';
import objectFieldPlugin from '../plugins/fields/object/object-field.plugin';
import { object } from '../plugins/fields/object/object-field.schema';
import '../plugins/fields/rich-text/rich-text-field.client';
import richTextFieldPlugin from '../plugins/fields/rich-text/rich-text-field.plugin';
import stringFieldPlugin from '../plugins/fields/string/string-field.plugin';
import { string } from '../plugins/fields/string/string-field.schema';
import homePlugin from '../plugins/home/home.plugin';
import coreValidatorsPlugin from '../plugins/validators/core-validators.plugin';
import { returnToTree } from '../test/collection-tree';
import { connectionOf } from '../test/connection';
import { TinaAdmin } from './admin';
import { resetToastClocks } from './document-form';

type Mode = 'branches' | 'local' | 'none';

const BRANCHES: BranchInfo[] = [
  { name: 'main', protected: true },
  { name: 'feature/news' },
  { name: 'other' },
];

const DATA: Record<string, DocumentEntry[]> = {
  main: [{ path: 'content/posts/hello.mdx', document: { title: 'Hello' } }],
  'feature/news': [
    { path: 'content/posts/breaking.mdx', document: { title: 'Breaking' } },
    { path: 'content/posts/hello.mdx', document: { title: 'Hello' } },
  ],
  other: [{ path: 'content/posts/hello.mdx', document: { title: 'Hello' } }],
};

let mode: Mode;
let updates: { branch: string; path: string; value: TinaDocument }[];
let releaseUpdate: (() => void) | undefined;
let holdUpdates: boolean;
let searchEnabled: boolean;
let failGet: boolean;
let holdNextGet: Promise<void> | undefined;
// Holds the answer of a read that has already seen the file.
let holdNextAnswer: Promise<void> | undefined;
let getError: Error | undefined;
let listError: boolean;
let listCalls: number;
let failAfterSave: boolean;
let failSwitch: boolean;
let holdAfterSave: Promise<void> | undefined;
let updateError: Error | undefined;
let hookWarnings: string[] | undefined;
let updateCalls = 0;
let listOmits: string | undefined;
let canCreate: boolean;
// Adds a collection with templates and an object field.
let templated: boolean;
// Adds a list of cards and a rich-text body to posts.
let rich: boolean;
// What the server makes of a saved body.
let serverBody: ((value: TinaDocument) => TinaDocument) | undefined;
let creates: { branch: string; path: string; value: TinaDocument }[];
let holdNextList: Promise<void> | undefined;
let heldDefault: Promise<void> | undefined;
let duplicateLabels: boolean;
let saveToNewBranch:
  | ReturnType<typeof vi.fn<NonNullable<BranchSlice['saveToNewBranch']>>>
  | undefined;
let created: Record<string, DocumentEntry[]>;
let switchCalls: string[];
let beforeSaveCalls: number;
let holdBeforeSave: Promise<void> | undefined;
let afterSaveCalls: number;
let failBeforeSave: boolean;
let stampBeforeSave: boolean;
let hookTitle: string | undefined;
let dropAction: () => void;
let dropCreate: () => void;
let createDirect: (name: string, from: string) => void;
let pullRequestUrls: Record<string, string>;
let createBranch:
  | ((request: {
      name: string;
      from: string;
    }) => ReturnType<NonNullable<NonNullable<BranchSource>['create']>>)
  | undefined;

const contentPlugin = () =>
  definePlugin({
    name: 'test:content',
    provides: ['content'],
    client: async () => ({
      default: {
        slice: (_set, get) => {
          const branch = () => currentBranchOf(get()) ?? 'main';
          const entries = () => DATA[branch()] ?? created[branch()] ?? [];
          return {
            ...(mode === 'local' ? { local: true } : {}),
            ...(templated ? { templateSaves: true as const } : {}),
            ...(mode === 'branches'
              ? {
                  branches: {
                    list: async () => {
                      listCalls += 1;
                      const held = holdNextList;
                      holdNextList = undefined;
                      await held;
                      if (listError) throw new Error('offline');
                      return BRANCHES.filter(
                        (entry) => entry.name !== listOmits
                      ).map((entry) => ({
                        ...entry,
                        pullRequestUrl: pullRequestUrls[entry.name],
                      }));
                    },
                    ...(createBranch ? { create: createBranch } : {}),
                    ...(saveToNewBranch ? { saveToNewBranch } : {}),
                    defaultBranch: async () => {
                      await heldDefault;
                      return 'main';
                    },
                  },
                }
              : {}),
            list: async () =>
              connectionOf(entries().map(({ path }) => ({ path }))),
            get: async (_collection: string, path: string) => {
              const held = holdNextGet;
              holdNextGet = undefined;
              await held;
              if (failGet) throw getError ?? new Error('disk unreadable');
              const found =
                entries().find((entry) => entry.path === path) ?? null;
              const answer = holdNextAnswer;
              holdNextAnswer = undefined;
              await answer;
              return found;
            },
            ...(canCreate
              ? {
                  create: async (
                    _collection: string,
                    path: string,
                    value: TinaDocument
                  ) => {
                    creates.push({ branch: branch(), path, value });
                    return { path, document: value };
                  },
                }
              : {}),
            update: async (
              _collection: string,
              path: string,
              value: TinaDocument
            ) => {
              updateCalls += 1;
              if (updateError) throw updateError;
              if (holdUpdates) {
                await new Promise<void>((resolve) => {
                  releaseUpdate = resolve;
                });
                if (updateError) throw updateError;
              }
              updates.push({ branch: branch(), path, value });
              if (serverBody) {
                return { path, document: serverBody(value) };
              }
              return hookWarnings
                ? { path, document: value, hookWarnings }
                : { path, document: value };
            },
          };
        },
      },
    }),
  });

const searchPlugin = definePlugin({
  name: 'test:search',
  provides: ['search'],
  client: async () => ({
    default: {
      slice: () => ({
        search: async () => [
          {
            ref: { collection: 'post', path: 'content/posts/hello.mdx' },
            score: 1,
            snippet: '',
          },
        ],
      }),
    },
  }),
});

const auditPlugin = definePlugin({
  name: 'test:audit',
  provides: ['hooks'],
  hooks: ['audit'],
  client: async () => ({
    default: {
      hooks: {
        audit: () => ({
          beforeSave: async (document: TinaDocument) => {
            beforeSaveCalls += 1;
            const held = holdBeforeSave;
            holdBeforeSave = undefined;
            await held;
            if (failBeforeSave) throw new Error('audit refused');
            if (hookTitle) return { ...document, title: hookTitle };
            return stampBeforeSave ? { ...document, audited: 'yes' } : document;
          },
          afterSave: async () => {
            afterSaveCalls += 1;
            await holdAfterSave;
            if (failAfterSave) throw new Error('audit endpoint down');
          },
        }),
      },
    },
  }),
});

const NotesScreen = () => <p>notes screen</p>;

// Puts the fake `saveToNewBranch` on the core branch slice, and records `switchTo`.
function BranchActionScreen() {
  const runtime = use(TinaRuntimeContext);
  useEffect(() => {
    if (!runtime) return;
    createDirect = (name, from) => {
      const create = runtime.store.getState().branch?.create;
      if (typeof create === 'function') create(name, from);
    };
    dropCreate = () =>
      runtime.store.setState((state) => ({
        branch: { ...state.branch, create: undefined },
      }));
    const action = saveToNewBranch;
    if (!action) return;
    dropAction = () =>
      runtime.store.setState((state) => ({
        branch: { ...state.branch, saveToNewBranch: undefined },
      }));
    runtime.store.setState((state) => {
      const original = state.branch?.switchTo;
      return {
        branch: {
          ...state.branch,
          saveToNewBranch: action,
          switchTo: (name: string | undefined) => {
            if (name) switchCalls.push(name);
            if (typeof original === 'function') original(name);
            if (failSwitch) throw new Error('switch listener failed');
          },
        },
      };
    });
  }, [runtime]);
  return <p>branch action screen</p>;
}

const branchActionPlugin = definePlugin({
  name: 'test:branch-action',
  client: async () => ({
    default: {
      screens: [
        {
          name: 'branch-action',
          label: 'Branch action',
          component: BranchActionScreen,
        },
      ],
    },
  }),
});

const screenPlugin = definePlugin({
  name: 'test:notes',
  client: async () => ({
    default: {
      screens: [{ name: 'notes', label: 'Notes', component: NotesScreen }],
    },
  }),
});

const duplicateScreenPlugin = definePlugin({
  name: 'test:duplicates',
  client: async () => ({
    default: {
      screens: [{ name: 'prefs', label: 'Prefs', component: NotesScreen }],
      slots: {
        globalNav: ['Prefs', 'Prefs', 'Notes', 'Notes'].map((label) => ({
          label,
          icon: ImageIcon,
          target: { kind: 'screen' as const, screen: 'prefs' },
        })),
      },
    },
  }),
});

const BLOCKS: CollectionSchema = {
  name: 'block',
  label: 'Blocks',
  path: 'content/blocks',
  format: 'mdx',
  hooks: [{ name: 'audit' }],
  templates: [
    {
      name: 'hero',
      fields: [
        { name: 'title', label: 'Title', type: 'string' },
        object({
          name: 'seo',
          label: 'SEO',
          fields: [{ name: 'note', label: 'Note', type: 'string' }],
        }),
        object({
          name: 'extra',
          label: 'Extra',
          display: 'drillIn',
          fields: [{ name: 'headline', label: 'Headline', type: 'string' }],
        }),
      ],
    },
    {
      name: 'quote',
      fields: [{ name: 'words', label: 'Words', type: 'string' }],
    },
  ],
};

const renderAdmin = (
  projectName?: string,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) =>
  render(
    <TinaAdmin
      config={asResolvedConfig({
        plugins: [
          contentPlugin(),
          auditPlugin,
          screenPlugin,
          branchActionPlugin,
          ...(duplicateLabels ? [duplicateScreenPlugin] : []),
          ...(searchEnabled ? [searchPlugin] : []),
          stringFieldPlugin,
          coreValidatorsPlugin,
          homePlugin,
          ...(templated || rich ? [objectFieldPlugin] : []),
          ...(rich ? [arrayFieldPlugin, richTextFieldPlugin] : []),
        ],
        ...(projectName ? { projectName } : {}),
        schema: {
          collections: [
            {
              name: 'post',
              label: 'Posts',
              path: 'content/posts',
              format: 'mdx',
              hooks: [{ name: 'audit' }],
              fields: [
                {
                  name: 'title',
                  label: 'Title',
                  type: 'string',
                  validators: [required()],
                },
                ...(rich
                  ? [
                      string({
                        name: 'summary',
                        label: 'Summary',
                        multiline: true,
                      }),
                      array({
                        name: 'links',
                        label: 'Links',
                        fields: [
                          { name: 'label', label: 'Label', type: 'string' },
                        ],
                      }),
                      {
                        name: 'body',
                        label: 'Body',
                        type: 'rich-text' as const,
                        isBody: true,
                      },
                    ]
                  : []),
              ],
            },
            ...(templated ? [BLOCKS] : []),
          ],
        },
      })}
      queryClient={queryClient}
    />
  );

// The default `main` is protected. Saves that should write straight through run on this one.
const useUnprotectedBranch = () =>
  localStorage.setItem(
    'tina-store',
    JSON.stringify({
      state: { branch: { current: 'feature/news' } },
      version: 0,
    })
  );

const sidebarState = () =>
  document
    .querySelector('[data-slot=sidebar-wrapper] [data-slot=sidebar]')
    ?.getAttribute('data-state');

const toggles = () =>
  screen.queryAllByRole('button', { name: 'Toggle Sidebar' });

/** Stubs `matchMedia` so `(min-width: 768px)` is false: the phone tier. */
const phoneTier = () =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const press = async (user: ReturnType<typeof userEvent.setup>, chord: string) =>
  user.keyboard(chord);

// happy-dom is 1024px wide, a tablet; the shell tests default to a desktop window.
const stubWidth = (width: number) =>
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query);
    return {
      matches: min ? width >= Number(min[1]) : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

beforeEach(() => {
  stubWidth(1440);
  mode = 'branches';
  updates = [];
  updateCalls = 0;
  canCreate = false;
  templated = false;
  rich = false;
  serverBody = undefined;
  creates = [];
  holdUpdates = false;
  releaseUpdate = undefined;
  searchEnabled = false;
  failGet = false;
  holdNextAnswer = undefined;
  holdNextGet = undefined;
  getError = undefined;
  listError = false;
  listCalls = 0;
  failAfterSave = false;
  failSwitch = false;
  holdAfterSave = undefined;
  afterSaveCalls = 0;
  updateError = undefined;
  hookWarnings = undefined;
  forgetKeptAfterSaves();
  resetToastClocks();
  listOmits = undefined;
  holdNextList = undefined;
  heldDefault = undefined;
  duplicateLabels = false;
  saveToNewBranch = undefined;
  pullRequestUrls = {};
  createBranch = undefined;
  created = {};
  switchCalls = [];
  beforeSaveCalls = 0;
  holdBeforeSave = undefined;
  failBeforeSave = false;
  stampBeforeSave = false;
  hookTitle = undefined;
  sessionStorage.clear();
  window.location.hash = '';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Branch list states', () => {
  it('says the list is loading while it is read', async () => {
    let release: () => void = () => {};
    heldDefault = new Promise<void>((resolve) => {
      release = resolve;
    });
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Branches' }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(dialog).getByText('Loading branches')).toBeVisible();
    release();
    expect(
      await within(dialog).findByRole('button', { name: /^main/ })
    ).toBeVisible();
  });

  it('shows a failed read in place, keeps the admin working and retries', async () => {
    listError = true;
    const user = userEvent.setup();
    renderAdmin();
    expect(
      await screen.findByRole('button', { name: 'Collections' })
    ).toBeEnabled();
    await user.click(await screen.findByRole('button', { name: 'Branches' }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(dialog).findByText(/Couldn't load branches/)
    ).toBeVisible();
    listError = false;
    await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(
      await within(dialog).findByRole('button', { name: /^main/ })
    ).toBeVisible();
    expect(listCalls).toBe(2);
    expect(within(dialog).queryByText(/Couldn't load branches/)).toBeNull();
  });

  it('checks a new branch name against the list', async () => {
    createBranch = async ({ name }) => ({ name });
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      within(dialog).getByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'feature/news'
    );
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'A branch called feature/news already exists. Pick another name.'
    );
  });
});

describe('Kept edits notice', () => {
  it('names the branch the edits are still unsaved on', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Home' }));
    expect(await screen.findByText('Still unsaved on main.')).toBeVisible();
  });

  it('keeps a notice raised before the branch name is known', async () => {
    let release = () => {};
    heldDefault = new Promise<void>((resolve) => {
      release = resolve;
    });
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );
    await user.click(screen.getByRole('button', { name: 'Home' }));
    const notice = /are kept in this browser/;
    expect(await screen.findByText(notice)).toBeVisible();
    await act(async () => release());
    await screen.findByRole('button', { name: /^Branch: main/ });
    // Long enough for a dismissal to take the notice off screen.
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    expect(screen.getByText(notice)).toBeVisible();
  });
});

describe('Top bar', () => {
  it('shows the one toggle, the logo, the project name and the branch', async () => {
    renderAdmin('Acme site');
    const bar = await screen.findByRole('banner', { name: 'Top bar' });
    expect(within(bar).getByRole('img', { name: 'TinaCMS' })).toBeVisible();
    expect(within(bar).getByText('Acme site')).toBeVisible();
    expect(
      await within(bar).findByRole('button', { name: /^Branch: main/ })
    ).toBeVisible();
    expect(
      within(screen.getByRole('navigation', { name: 'Content' })).queryByRole(
        'img',
        { name: 'TinaCMS' }
      )
    ).toBeNull();
  });

  it.each([
    ['content', ''],
    ['document', '#/collections/post/content%2Fposts%2Fhello.mdx'],
    ['missing document', '#/collections/post/content%2Fposts%2Fghost.mdx'],
    ['screen that does not exist', '#/screens/nope'],
  ])('draws exactly one toggle in the %s view', async (_name, hash) => {
    window.location.hash = hash;
    renderAdmin();
    await screen.findByRole('banner', { name: 'Top bar' });
    await waitFor(() => expect(toggles()).toHaveLength(1));
    await act(async () => {});
    expect(toggles()).toHaveLength(1);
  });

  it('shows the mark and Search as an icon on a phone, without the project name or the word logo', async () => {
    stubWidth(390);
    renderAdmin('Acme site');
    const bar = await screen.findByRole('banner', { name: 'Top bar' });
    expect(
      await within(bar).findByRole('button', { name: 'Open side nav' })
    ).toBeVisible();
    expect(within(bar).getAllByRole('img', { name: 'TinaCMS' })).toHaveLength(
      1
    );
    expect(
      within(bar).getByRole('img', { name: 'TinaCMS' }).getAttribute('src')
    ).toContain("width='184'");
    expect(within(bar).getByRole('button', { name: 'Search' })).toBeVisible();
  });

  it('holds only the short status words on a phone', async () => {
    stubWidth(390);
    mode = 'local';
    renderAdmin();
    const bar = await screen.findByRole('contentinfo', { name: 'Status bar' });
    expect(await within(bar).findByText('No saves yet')).toBeVisible();
    expect(within(bar).queryByText('No saves yet this session')).toBeNull();
  });

  it('announces only the short words from the live region on a phone, with no long copy in the page', async () => {
    stubWidth(390);
    mode = 'local';
    renderAdmin();
    const bar = await screen.findByRole('contentinfo', { name: 'Status bar' });
    await within(bar).findByText('No saves yet');
    const live = bar.querySelectorAll('[aria-live]');
    expect(live).toHaveLength(1);
    expect(live[0]).toHaveTextContent(/^No saves yet$/);
    expect(document.body.textContent).not.toContain(
      'No saves yet this session'
    );
  });

  it('announces the long words from the live region at desktop', async () => {
    mode = 'local';
    renderAdmin();
    const bar = await screen.findByRole('contentinfo', { name: 'Status bar' });
    const live = bar.querySelector('[aria-live]');
    await waitFor(() =>
      expect(live).toHaveTextContent('No saves yet this session')
    );
  });

  it('omits the project name when none is configured', async () => {
    renderAdmin();
    await screen.findByRole('banner', { name: 'Top bar' });
    expect(document.querySelector('[data-slot=top-bar-project]')).toBeNull();
  });

  it('toggles the side nav with the button and with ⌘B once per press', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await screen.findByRole('banner', { name: 'Top bar' });
    expect(sidebarState()).toBe('expanded');

    await user.click(toggles()[0]);
    expect(sidebarState()).toBe('collapsed');

    await press(user, '{Meta>}b{/Meta}');
    expect(sidebarState()).toBe('expanded');
    await press(user, '{Meta>}b{/Meta}');
    expect(sidebarState()).toBe('collapsed');
  });

  it('ignores ⌘B below desktop', async () => {
    stubWidth(600);
    const user = userEvent.setup();
    renderAdmin();
    await screen.findByRole('banner', { name: 'Top bar' });
    await press(user, '{Meta>}b{/Meta}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows Search without a provider and says full-text search needs one', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search' });
    expect(
      within(dialog).getByText('Full-text search needs a search provider.')
    ).toBeVisible();
    expect(within(dialog).queryByText('Content search')).toBeNull();
  });

  it('narrows the Navigation results by the query and opens the one picked', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search' });
    await user.type(within(dialog).getByRole('searchbox'), 'coll');
    const list = within(dialog).getByRole('list', {
      name: 'Navigation results',
    });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'Collections' }));
    await waitFor(() => expect(window.location.hash).toBe('#/collections'));
  });

  it('shows no Navigation heading when no entry matches the query', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search' });
    await user.type(within(dialog).getByRole('searchbox'), 'zzz');
    expect(within(dialog).queryByText('Navigation')).toBeNull();
    expect(
      within(dialog).queryByRole('list', { name: 'Navigation results' })
    ).toBeNull();
  });

  it('keeps every Search row when two entries share a label', async () => {
    duplicateLabels = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /Search/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Search' });
    const list = within(dialog).getByRole('list', {
      name: 'Navigation results',
    });
    const all = within(list).getAllByRole('listitem').length;
    const box = within(dialog).getByRole('searchbox');
    await user.type(box, 'Pre');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
    ).toEqual(['Prefs', 'Prefs']);
    await user.clear(box);
    await user.type(box, 'Not');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
    ).toEqual(['Notes', 'Notes']);
    await user.clear(box);
    expect(within(list).getAllByRole('listitem')).toHaveLength(all);
    expect(
      error.mock.calls.some(([message]) => String(message).includes('same key'))
    ).toBe(false);
    error.mockRestore();
  });

  it('opens Search with ⌘K, even from a focused field, when a search provider exists', async () => {
    searchEnabled = true;
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    await user.click(input);
    await press(user, '{Meta>}k{/Meta}');
    expect(await screen.findByRole('dialog', { name: 'Search' })).toBeVisible();
  });

  it('leaves ⌘K to the rich-text editor', async () => {
    searchEnabled = true;
    renderAdmin();
    await screen.findByRole('button', { name: /Search/ });
    const editor = document.createElement('div');
    editor.setAttribute('data-slate-editor', 'true');
    document.body.append(editor);
    act(() => {
      editor.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })
      );
    });
    expect(screen.queryByRole('dialog', { name: 'Search' })).toBeNull();
    editor.remove();
  });
});

describe('side nav entries', () => {
  it('tags only an unsaved document row', async () => {
    window.location.hash = '#/collections/post';
    const user = userEvent.setup();
    renderAdmin();
    const row = await screen.findByRole('button', { name: /hello\.mdx/ });
    expect(row).not.toHaveTextContent(/No changes|Saved|Unsaved/);

    await user.click(row);
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await returnToTree(user);
    const back = await screen.findByRole('button', { name: /hello\.mdx/ });
    expect(back).toHaveTextContent('Unsaved');
    expect(
      within(screen.getByRole('navigation', { name: 'Content' })).queryByText(
        'Unsaved'
      )
    ).toBeNull();
  });

  it('puts Help and docs at the foot and opens it in a new tab', async () => {
    renderAdmin();
    const help = await screen.findByRole('link', { name: /Help and docs/ });
    expect(help).toHaveAttribute('target', '_blank');
    expect(help).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });
});

describe('branches', () => {
  it('shows the lock and "protected" on a protected branch', async () => {
    renderAdmin();
    const button = await screen.findByRole('button', {
      name: 'Branch: main, protected',
    });
    expect(button).toHaveTextContent('protected');
    expect(
      within(screen.getByRole('contentinfo', { name: 'Status bar' })).getByText(
        'main (protected)'
      )
    ).toBeVisible();
  });

  it('titles the pop-up Branches, lists the current branch first and searches by name', async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    const lines = within(dialog).getAllByRole('listitem');
    expect(lines.map((line) => line.textContent)).toEqual([
      'main',
      'feature/news',
      'other',
    ]);
    expect(within(lines[0]).getByRole('button')).toHaveAttribute(
      'aria-current',
      'true'
    );

    await user.type(
      within(dialog).getByRole('searchbox', { name: 'Search branches' }),
      'news'
    );
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((line) => line.textContent)
    ).toEqual(['feature/news']);
    await user.click(within(dialog).getByRole('button', { name: 'Maximise' }));
    expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(
      screen.getByRole('searchbox', { name: 'Search branches' })
    ).toHaveValue('news');
  });

  it('shows "Local files" and no branch button in local mode', async () => {
    mode = 'local';
    renderAdmin();
    const bar = await screen.findByRole('contentinfo', { name: 'Status bar' });
    await within(bar).findByText('Local files');
    expect(screen.queryByRole('button', { name: /^Branch:/ })).toBeNull();
    const top = screen.getByRole('banner');
    expect(within(top).getByText('Local files')).toBeVisible();
    expect(
      within(top).queryByRole('button', { name: /Local files/ })
    ).toBeNull();
  });

  it('shows no branch spot when the provider offers none', async () => {
    mode = 'none';
    renderAdmin();
    const bar = await screen.findByRole('contentinfo', { name: 'Status bar' });
    expect(within(bar).queryByText('Local files')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Branch:/ })).toBeNull();
  });

  it("shows the other branch's documents after a switch, not cached ones", async () => {
    window.location.hash = '#/collections/post';
    const user = userEvent.setup();
    renderAdmin();
    expect(
      await screen.findByRole('button', { name: /hello\.mdx/ })
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: /breaking\.mdx/ })).toBeNull();

    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    await user.click(await screen.findByText('feature/news'));

    expect(
      await screen.findByRole('button', { name: /breaking\.mdx/ })
    ).toBeVisible();
    expect(
      await screen.findByRole('button', { name: /^Branch: feature\/news/ })
    ).toBeVisible();
  });

  it('blocks a switch while any form has unsaved edits', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');

    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Save or discard your changes first'
    );
    await user.click(within(dialog).getByText('feature/news'));
    expect(
      screen.getByRole('button', { name: /^Branch: main/, hidden: true })
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(/^Title\b/, { selector: 'input' })
    ).toHaveValue('Hello!');
  });

  it('waits for a running save before falling back from a gone branch', async () => {
    localStorage.setItem(
      'tina-store',
      JSON.stringify({ state: { branch: { current: 'deleted' } }, version: 0 })
    );
    useFormStore.getState().beginSave();
    renderAdmin();
    await waitFor(() => expect(listCalls).toBe(1));
    await act(async () => {});
    expect(screen.queryByText('Branch "deleted" no longer exists')).toBeNull();
    expect(
      screen.getByRole('button', { name: /^Branch: deleted/ })
    ).toBeVisible();

    act(() => useFormStore.getState().endSave());
    expect(
      await screen.findByText('Branch "deleted" no longer exists')
    ).toBeVisible();
    expect(
      await screen.findByRole('button', { name: /^Branch: main/ })
    ).toBeVisible();
  });

  it('falls back to the default branch with a toast when the saved branch is gone', async () => {
    localStorage.setItem(
      'tina-store',
      JSON.stringify({ state: { branch: { current: 'deleted' } }, version: 0 })
    );
    renderAdmin();
    expect(
      await screen.findByText('Branch "deleted" no longer exists')
    ).toBeVisible();
    expect(
      await screen.findByRole('button', { name: /^Branch: main/ })
    ).toBeVisible();
  });

  it('stores no branch when the default is picked by name, so its drafts use the default key', async () => {
    localStorage.setItem(
      'tina-store',
      JSON.stringify({
        state: { branch: { current: 'feature/news' } },
        version: 0,
      })
    );
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    await user.click(await screen.findByText('main', { selector: 'span' }));
    await waitFor(() =>
      expect(
        JSON.parse(localStorage.getItem('tina-store') ?? '{}').state.branch
      ).not.toHaveProperty('current')
    );
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await waitFor(() =>
      expect(
        Object.keys(localStorage).filter((key) => key.startsWith('tina-drafts'))
      ).toEqual(['tina-drafts:content/posts/hello.mdx'])
    );
  });

  it('keeps text typed before the default branch is known, and its draft', async () => {
    let release: () => void = () => {};
    heldDefault = new Promise<void>((resolve) => {
      release = resolve;
    });
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    await user.type(input, '!');
    act(() => release());
    await screen.findByRole('button', { name: /^Branch: main/ });
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
    expect(
      Object.keys(localStorage).filter((key) => key.startsWith('tina-drafts'))
    ).toEqual(['tina-drafts:content/posts/hello.mdx']);
  });

  it('keeps a draft typed on one branch off another branch', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    const first = renderAdmin();
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await waitFor(() =>
      expect(
        Object.keys(localStorage).filter((key) => key.startsWith('tina-drafts'))
      ).toHaveLength(1)
    );
    first.unmount();

    localStorage.setItem(
      'tina-store',
      JSON.stringify({
        state: { branch: { current: 'feature/news' } },
        version: 0,
      })
    );
    renderAdmin();
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
  });
});

describe('save state', () => {
  const openHello = async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    return { user, input };
  };

  const statusBar = () =>
    screen.getByRole('contentinfo', { name: 'Status bar' });

  it('says saving in words, disables the branch button, then says saved', async () => {
    const { user, input } = await openHello();
    holdUpdates = true;
    await user.type(input, '!');
    await waitFor(() =>
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible()
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(
        within(statusBar()).getByText(
          'Saving. You can switch branch and upload when it finishes.'
        )
      ).toBeVisible()
    );
    const branch = await screen.findByRole('button', { name: /^Branch:/ });
    expect(branch).toBeDisabled();
    expect(branch).not.toHaveAttribute('title');

    act(() => releaseUpdate?.());
    await waitFor(() =>
      expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
    );
    expect(updates).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Branch:/ })).toBeEnabled();
  });

  it('shows the Save progress card once a save runs long, clear of the Status bar', async () => {
    const { user, input } = await openHello();
    holdUpdates = true;
    await user.type(input, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const card = await screen
      .findByText('Saving…', {}, { timeout: 3000 })
      .then(() => document.querySelector('[data-slot=save-progress]'));
    await waitFor(
      () =>
        expect(
          document.querySelector('[data-slot=save-progress]')
        ).not.toBeNull(),
      { timeout: 3000 }
    );
    expect(
      card ?? document.querySelector('[data-slot=save-progress]')
    ).toHaveAttribute('data-placement', 'stack');
    act(() => releaseUpdate?.());
    await waitFor(() =>
      expect(document.querySelector('[data-slot=save-progress]')).toBeNull()
    );
  });

  it('says the save failed when an afterSave hook fails, after the document is saved', async () => {
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(statusBar()).getByText('Save failed')).toBeVisible()
    );
    expect(updates).toHaveLength(1);
  });

  it('retries only the afterSave hook, with no second beforeSave and no second write', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    const failed = await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    expect(updates).toHaveLength(1);
    expect(beforeSaveCalls).toBe(1);

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(
        screen.getByText('The document was saved. An afterSave hook failed.')
      ).toBeVisible()
    );
    expect(updates).toHaveLength(1);
    expect(beforeSaveCalls).toBe(1);

    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(failed).not.toBeVisible());
    await waitFor(() =>
      expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
    );
    expect(updates).toHaveLength(1);
    expect(beforeSaveCalls).toBe(1);
    errors.mockRestore();
  });

  it('keeps Save busy while the retried afterSave runs', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
    );
    let endAfterSave: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endAfterSave = resolve;
    });
    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: 'Saving' })).toBeVisible();
    await act(async () => endAfterSave());
    await waitFor(() =>
      expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
    );
    expect(updates).toHaveLength(1);
    errors.mockRestore();
  });

  it('writes nothing when Retry of an afterSave failure is pressed on another branch, and the toast goes', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: /^other/ })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch:/ })
      ).toHaveTextContent('other')
    );
    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(
        screen.queryByText('The document was saved. An afterSave hook failed.')
      ).toBeNull()
    );
    expect(updates).toHaveLength(1);
    expect(beforeSaveCalls).toBe(1);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const back = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(back).findByRole('button', { name: /^feature\/news/ })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch:/ })
      ).toHaveTextContent('feature/news')
    );
    expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(true);
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    const calls = afterSaveCalls;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(
        screen.queryByText('The document was saved. An afterSave hook failed.')
      ).toBeNull()
    );
    expect(afterSaveCalls).toBe(calls + 1);
    expect(updates).toHaveLength(1);
    expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(false);
    errors.mockRestore();
  });

  it('runs nothing from the failure toast’s Retry once the signed-in user changed, and offers the step to no later user', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const FAILED = 'The document was saved. An afterSave hook failed.';
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByText(FAILED);
    expect(afterSaveCalls).toBe(1);

    act(() => useFormStore.getState().setUserId(toUserId('someone-else')));
    expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(false);
    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
    expect(afterSaveCalls).toBe(1);
    expect(beforeSaveCalls).toBe(1);
    expect(updates).toHaveLength(1);
    expect(within(statusBar()).queryByText(/Save failed/)).toBeNull();

    act(() => {
      window.location.hash =
        '#/collections/post/content%2Fposts%2Fbreaking.mdx';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
    );
    act(() => {
      window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() =>
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!')
    );
    await act(async () => new Promise((r) => setTimeout(r, 900)));
    expect(screen.queryByText(FAILED)).toBeNull();
    expect(afterSaveCalls).toBe(1);
    errors.mockRestore();
  });

  describe('an afterSave failure and leaving the document', () => {
    const FAILED = 'The document was saved. An afterSave hook failed.';
    const goTo = (file: string) =>
      act(() => {
        window.location.hash = `#/collections/post/content%2Fposts%2F${file}.mdx`;
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    const leaveAndCome = async () => {
      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull(), {
        timeout: 4000,
      });
      goTo('hello');
      await screen.findByText(FAILED);
    };

    const closingToast = () =>
      document.querySelector('[data-sonner-toast][data-removed="true"]');
    // Sonner removes a closing toast shortly after, so act on it without another timed step.
    const waitForOldToastClosing = () =>
      waitFor(() => expect(closingToast()).toHaveTextContent(FAILED), {
        timeout: 4000,
      });
    // For each Save failure that reaches the form, whether a toast was closing then.
    const watchFailures = () => {
      const whileClosing: boolean[] = [];
      const errors = vi
        .spyOn(console, 'error')
        .mockImplementation((message) => {
          if (message === '[tinacms] Save failed:') {
            whileClosing.push(closingToast() !== null);
          }
        });
      return { errors, whileClosing };
    };
    // No timed step, unlike userEvent, so the save ends before the old toast goes.
    const editAndSave = () => {
      fireEvent.change(screen.getByLabelText(/^Title\b/), {
        target: { value: 'Hello!Z' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    };

    it('shows the failure toast with Retry when the document opens, and Retry runs only the step', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      await leaveAndCome();
      failAfterSave = false;
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(updates).toHaveLength(1);
      expect(beforeSaveCalls).toBe(1);
      errors.mockRestore();
    });

    it('shows it when the document is reopened while the old toast is still closing', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitForOldToastClosing();
      goTo('hello');
      await waitFor(
        () =>
          expect(
            document.querySelector('[data-sonner-toast][data-removed="true"]')
          ).toBeNull(),
        { timeout: 5000 }
      );
      expect(
        await screen.findByRole('button', { name: 'Retry' }, { timeout: 5000 })
      ).toBeInTheDocument();
      await expect(
        waitFor(
          () => expect(screen.queryAllByText(FAILED)).not.toHaveLength(1),
          { timeout: 800 }
        )
      ).rejects.toThrow();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      errors.mockRestore();
    });

    it('does not bring the toast back when a Retry ends the step while the reopen waits', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitForOldToastClosing();
      goTo('hello');
      failAfterSave = false;
      // The closing toast has the only Retry while the reopen waits.
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      await expect(
        screen.findAllByText(FAILED, undefined, { timeout: 1500 })
      ).rejects.toThrow();
      expect(afterSaveCalls).toBe(2);
      expect(updates).toHaveLength(1);
      errors.mockRestore();
    });

    it('does not show the toast on open while the Retry still runs', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      goTo('breaking');
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull(), {
        timeout: 4000,
      });
      const helloId = toFormId('content/posts/hello.mdx');
      act(() => useFormStore.getState().setSavePending(helloId, true));
      goTo('hello');
      await act(async () => new Promise((r) => setTimeout(r, 1200)));
      expect(screen.queryByText(FAILED)).toBeNull();
      act(() => useFormStore.getState().setSavePending(helloId, false));
      errors.mockRestore();
    });

    it('keeps the step of one branch when the document is saved on another, and offers it back', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      const switchTo = async (name: RegExp, text: string) => {
        await user.click(screen.getByRole('button', { name: /^Branch:/ }));
        const dialog = await screen.findByRole('dialog', { name: 'Branches' });
        await user.click(await within(dialog).findByRole('button', { name }));
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: /^Branch:/ })
          ).toHaveTextContent(text)
        );
      };
      await switchTo(/^other/, 'other');
      failAfterSave = false;
      await user.type(await screen.findByLabelText(/^Title\b/), 'Z');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await waitFor(() => expect(updates).toHaveLength(2));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
      );
      await switchTo(/^feature\/news/, 'feature/news');
      expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(true);
      expect(
        await screen.findByRole('button', { name: 'Retry' }, { timeout: 3000 })
      ).toBeInTheDocument();
      errors.mockRestore();
    });

    it('keeps the toast of a new failure that lands while the old one is still closing', async () => {
      const { errors, whileClosing } = watchFailures();
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitForOldToastClosing();
      goTo('hello');
      editAndSave();
      await waitFor(() => expect(whileClosing).toEqual([false, true]));
      await waitFor(
        () =>
          expect(
            document.querySelector('[data-sonner-toast][data-removed="true"]')
          ).toBeNull(),
        { timeout: 5000 }
      );
      expect(
        await screen.findByRole('button', { name: 'Retry' }, { timeout: 5000 })
      ).toBeInTheDocument();
      await new Promise((r) => setTimeout(r, 800));
      expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
      errors.mockRestore();
    });

    it('offers a failure that waited for a closing toast once the editor comes back from another branch', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      const closing = document.createElement('div');
      closing.setAttribute('data-sonner-toast', '');
      closing.setAttribute('data-removed', 'true');
      document.body.append(closing);
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(afterSaveCalls).toBe(2));
      const switchTo = async (name: RegExp, label: string) => {
        await user.click(screen.getByRole('button', { name: /^Branch:/ }));
        const dialog = await screen.findByRole('dialog', { name: 'Branches' });
        await user.click(await within(dialog).findByRole('button', { name }));
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: /^Branch:/ })
          ).toHaveTextContent(label)
        );
      };
      await switchTo(/^other/, 'other');
      closing.remove();
      await act(async () => new Promise((r) => setTimeout(r, 200)));
      expect(screen.queryByText(FAILED)).toBeNull();
      await switchTo(/^feature\/news/, 'feature/news');
      expect(
        await screen.findByText(FAILED, undefined, { timeout: 3000 })
      ).toBeVisible();
      failAfterSave = false;
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(afterSaveCalls).toBe(3);
      expect(updates).toHaveLength(1);
      errors.mockRestore();
    });

    it('drops a held failure toast once the signed-in user changed', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      hookWarnings = ['server hook says hi'];
      const { user, input } = await openHello();
      const closing = document.createElement('div');
      closing.setAttribute('data-sonner-toast', '');
      closing.setAttribute('data-removed', 'true');
      document.body.append(closing);
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await waitFor(() => expect(updates).toHaveLength(1));
      await act(async () => new Promise((r) => setTimeout(r, 100)));
      act(() => useFormStore.getState().setUserId(toUserId('someone-else')));
      closing.remove();
      await act(async () => new Promise((r) => setTimeout(r, 300)));
      expect(screen.queryByText(FAILED)).toBeNull();
      errors.mockRestore();
    });

    it('shows a server hook warning that lands while the old failure toast is still closing', async () => {
      const { errors, whileClosing } = watchFailures();
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitForOldToastClosing();
      goTo('hello');
      failAfterSave = false;
      hookWarnings = ['server hook says hi'];
      editAndSave();
      await waitFor(() => expect(whileClosing).toEqual([false, true]));
      await waitFor(
        () =>
          expect(
            document.querySelector('[data-sonner-toast][data-removed="true"]')
          ).toBeNull(),
        { timeout: 5000 }
      );
      expect(
        await screen.findByText(FAILED, undefined, { timeout: 5000 })
      ).toBeInTheDocument();
      errors.mockRestore();
    });

    it('keeps the step through a later save that fails in beforeSave, and the step Retry leaves that failure on the Status bar', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      await user.type(await screen.findByLabelText(/^Title\b/), 'Q');
      failBeforeSave = true;
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(true);
      expect(within(statusBar()).getByText(/Save failed/)).toBeVisible();

      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitFor(
        () =>
          expect(document.querySelectorAll('[data-slot=toast]')).toHaveLength(
            0
          ),
        { timeout: 5000 }
      );
      goTo('hello');
      await screen.findByText(FAILED, undefined, { timeout: 5000 });
      failAfterSave = false;
      failBeforeSave = false;
      await waitFor(() =>
        expect(
          document.querySelector('[data-sonner-toast][data-removed="true"]')
        ).toBeNull()
      );
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(screen.queryByText(/Changes made while saving/)).toBeNull();
      expect(within(statusBar()).queryByText(/^Saved/)).toBeNull();
      expect(within(statusBar()).getByText(/Save failed/)).toBeVisible();
      expect(updates).toHaveLength(1);
      errors.mockRestore();
    });

    it('keeps the step through a save refused by validation, and the step Retry leaves the form Unsaved', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await screen.findByText(FAILED);
      await user.clear(await screen.findByLabelText(/^Title\b/));
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Resolve/ })).toBeVisible()
      );
      expect(updates).toHaveLength(1);
      expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(true);

      goTo('breaking');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Breaking')
      );
      await waitFor(
        () =>
          expect(document.querySelectorAll('[data-slot=toast]')).toHaveLength(
            0
          ),
        { timeout: 5000 }
      );
      goTo('hello');
      await screen.findByText(FAILED, undefined, { timeout: 5000 });
      failAfterSave = false;
      await waitFor(() =>
        expect(
          document.querySelector('[data-sonner-toast][data-removed="true"]')
        ).toBeNull()
      );
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(screen.queryByText(/Changes made while saving/)).toBeNull();
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      expect(updates).toHaveLength(1);
      errors.mockRestore();
    });

    it('shows no failure toast for a Retry that fails after its step was forgotten', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      await screen.findByText(FAILED);
      let end: () => void = () => {};
      holdAfterSave = new Promise<void>((resolve) => {
        end = resolve;
      });
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await screen.findByRole('button', { name: 'Saving' });
      await user.click(screen.getByRole('button', { name: 'Dismiss' }));
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
      );
      act(() => forgetKeptAfterSave(toFormId('content/posts/hello.mdx')));
      await act(async () => end());
      await new Promise((r) => setTimeout(r, 800));
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      errors.mockRestore();
    });

    it('shows it too after a Retry that failed again, and the form still reads Save failed', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      failAfterSave = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(await screen.findByRole('button', { name: /^Save$/ }));
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      await screen.findByText(FAILED);
      await leaveAndCome();
      expect(within(statusBar()).getByText('Save failed')).toBeVisible();
      failAfterSave = false;
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.queryByText(FAILED)).toBeNull());
      expect(updates).toHaveLength(1);
      expect(beforeSaveCalls).toBe(1);
      errors.mockRestore();
    });
  });

  it('forgets the kept afterSave step on Discard, and its toast goes', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    await user.type(await screen.findByLabelText(/^Title\b/), 'Q');
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /Discard unsaved edits/ })
    );
    await user.click(await screen.findByRole('button', { name: /^Discard/ }));
    await waitFor(() =>
      expect(
        screen.queryByText('The document was saved. An afterSave hook failed.')
      ).toBeNull()
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(hasKeptAfterSave(toFormId('content/posts/hello.mdx'))).toBe(false);
    errors.mockRestore();
  });

  it('logs the write’s hookWarnings with a client afterSave failure, and shows no provider text', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    hookWarnings = ['webhook said: 500 secret detail'];
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining('afterSave warnings'),
      ['webhook said: 500 secret detail']
    );
    expect(screen.queryByText(/secret detail/)).toBeNull();
    errors.mockRestore();
  });

  it('reads Saved, not Save failed, when the only problem is a server afterSave warning', async () => {
    hookWarnings = ['webhook said: 500'];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    expect(within(statusBar()).queryByText(/Save failed/)).toBeNull();
    expect(within(statusBar()).getByText(/^Saved/)).toBeVisible();
    errors.mockRestore();
  });

  it('leaves Save All no way to save a document whose Retry is running', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await screen.findByText(
      'The document was saved. An afterSave hook failed.'
    );
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    let end: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      end = resolve;
    });
    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Saving' });
    await user.click(screen.getByRole('button', { name: /^Save all/ }));
    await act(async () => end());
    await waitFor(() =>
      expect(within(statusBar()).queryByText(/Saving/)).toBeNull()
    );
    expect(updates).toHaveLength(1);
    expect(beforeSaveCalls).toBe(1);
    errors.mockRestore();
  });

  it('writes the typed value on Save again after an afterSave failure, and the toast’s Retry is gone', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const { user, input } = await openHello();
    let endAfterSave: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endAfterSave = resolve;
    });
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updates).toHaveLength(1));
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    await act(async () => endAfterSave());
    await screen.findByText('Saved. Changes made while saving aren’t in it.');
    holdAfterSave = undefined;
    failAfterSave = false;
    await user.click(screen.getByRole('button', { name: 'Save again' }));
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates[1]?.value.title).toBe('Hello!?');
    expect(beforeSaveCalls).toBe(2);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
    );
    errors.mockRestore();
  });

  it('gives a server-side afterSave warning fixed words, no Retry, a close button and a clean form', async () => {
    hookWarnings = ['webhook said: 500 secret detail'];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    expect(
      await screen.findByText(
        'The document was saved. An afterSave hook failed.'
      )
    ).toBeVisible();
    expect(
      screen.getByText('Check the browser console for the reason.')
    ).toBeVisible();
    expect(screen.queryByText(/secret detail/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeVisible();
    expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello!');
    expect(
      await screen.findByRole('button', { name: /^Save$/ })
    ).toBeDisabled();
    expect(updates).toHaveLength(1);
    errors.mockRestore();
  });

  it('says the branch no longer exists, keeps the edits and offers a new branch instead of Retry', async () => {
    updateError = new ContentError('branch-not-found');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(
        within(statusBar()).getByText('Save failed: branch no longer exists')
      ).toBeVisible()
    );
    expect(input).toHaveValue('Hello!');
    const dialog = await screen.findByRole('dialog', {
      name: 'feature/news was deleted',
    });
    expect(
      within(dialog).getByRole('textbox', { name: /New branch name/ })
    ).toHaveValue('feature/news-2');
    const toast = document.querySelector('[data-slot=toast]') as HTMLElement;
    expect(toast).toHaveTextContent(
      "Couldn't save. This branch no longer exists."
    );
    expect(toast).toHaveTextContent(
      'Your edits are kept. Save them to a new branch made from main.'
    );
    expect(
      within(toast).getByRole('button', { name: 'Save to new branch' })
    ).toBeVisible();
    expect(within(toast).queryByRole('button', { name: 'Retry' })).toBeNull();
    errors.mockRestore();
  });

  it('names the document the last save wrote', async () => {
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(statusBar()).getByText('Saved: “hello.mdx”')).toBeVisible()
    );
  });

  it('logs no "Save failed" line for a blocked save', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input } = await openHello();
    await user.clear(input);
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByRole('button', { name: 'Resolve 1 error' });
    expect(
      log.mock.calls.some(([first]) => String(first).includes('Save failed'))
    ).toBe(false);
    log.mockRestore();
  });

  it('reads Save failed after a later network failure, once the blocked save is fixed', async () => {
    const { user, input } = await openHello();
    await user.clear(input);
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByRole('button', { name: 'Resolve 1 error' });
    await user.type(input, 'Hello!');
    updateError = new ContentError('network');
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(statusBar()).getByText('Save failed')).toBeVisible()
    );
  });

  it('keeps the earlier save entry of the document when its save blocks, so a newer save of another document stays the newest', async () => {
    const { user, input } = await openHello();
    useFormStore.getState().setSavePhase(toFormId('content/posts/hello.mdx'), {
      phase: 'failed',
      message: 'earlier failure',
    });
    useFormStore
      .getState()
      .setSavePhase(toFormId('content/posts/other.mdx'), { phase: 'saved' });
    await user.clear(input);
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await screen.findByRole('button', { name: 'Resolve 1 error' });
    expect(within(statusBar()).queryByText('Save failed')).toBeNull();
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
    expect(
      useFormStore.getState().saves[toFormId('content/posts/hello.mdx')]
    ).toMatchObject({ phase: 'failed', message: 'earlier failure' });
  });

  it('does not call a blocked save a failed save in the Status bar', async () => {
    const { user, input } = await openHello();
    await user.clear(input);
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    expect(within(statusBar()).queryByText('Save failed')).toBeNull();
    expect(updates).toHaveLength(0);
    const form = screen.getByRole('complementary', { name: 'Document form' });
    expect(form.querySelector('[data-slot=form-bar] [role=alert]')).toBeNull();
  });
});

describe('toasts', () => {
  it('shows a failed save at bottom right with fixed words and Retry, and nothing in the form bar', async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    updateError = new ContentError('forbidden');
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));

    const toast = await waitFor(() => {
      const found = document.querySelector('[data-slot=toast]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(toast).toHaveTextContent(
      "Couldn't save. You don't have permission to save."
    );
    expect(
      within(toast as HTMLElement).getByRole('button', { name: 'Retry' })
    ).toBeVisible();
    expect(screen.queryByRole('complementary', { name: 'Errors' })).toBeNull();
    const toaster = toast?.closest('[data-sonner-toaster]');
    expect(toaster).toHaveAttribute('data-x-position', 'right');
    expect(toaster).toHaveAttribute('data-y-position', 'bottom');
    const form = screen.getByRole('complementary', { name: 'Document form' });
    expect(form.querySelector('[data-slot=form-bar] [role=alert]')).toBeNull();
  });
});

describe('server field errors in the document form', () => {
  const refusal = () =>
    new ContentError('validation', undefined, {
      [toFieldAddress('title')]: ['Title is taken'],
    });
  const taken = () =>
    screen
      .queryAllByRole('alert')
      .some((alert) => /Title is taken/.test(alert.textContent ?? ''));

  it('lists the refused field in the Errors pane and turns Save into Resolve, with no toast', async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    updateError = refusal();
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));

    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    expect(taken()).toBe(true);
    expect(document.querySelector('[data-slot=toast]')).toBeNull();
    expect(input).toHaveValue('Hello!');

    await user.type(input, '?');
    expect(await screen.findByRole('button', { name: /^Save$/ })).toBeVisible();
    expect(taken()).toBe(false);
  });

  it('never sends a save from Resolve, and sends the next save after an edit', async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    updateError = refusal();
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    await user.type(input, '!');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    );
    expect(updateCalls).toBe(1);
    await waitFor(() => expect(input).toHaveFocus());

    updateError = undefined;
    await user.type(input, '?');
    await user.click(await screen.findByRole('button', { name: /^Save$/ }));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updateCalls).toBe(2);
  });
});

describe('read-error and screen views', () => {
  it('draws one toggle and a Close in the read-error view', async () => {
    failGet = true;
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    expect(
      await screen.findByRole('heading', { name: 'Cannot open document' })
    ).toBeVisible();
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) => /disk unreadable/.test(alert.textContent ?? ''))
    ).toBe(true);
    expect(toggles()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
  });

  it('titles a screen with its label and closes it to the collections route', async () => {
    window.location.hash = '#/screens/notes';
    const user = userEvent.setup();
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'Notes' })).toBeVisible();
    expect(screen.getByText('notes screen')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
    expect(screen.queryByText('notes screen')).toBeNull();
  });
});

describe('document form panel', () => {
  it('has a title-led head with a Location trail and a Form actions menu, no tabs, then a form bar', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    renderAdmin();
    await screen.findByLabelText(/^Title\b/);
    const panel = screen.getByRole('complementary', { name: 'Document form' });
    const trail = within(panel).getByRole('navigation', { name: 'Location' });
    expect(
      within(trail)
        .getAllByRole('button')
        .map((step) => step.textContent)
    ).toEqual(['Collections', 'Posts']);
    expect(
      within(panel).getByRole('heading', { level: 2, name: 'Hello' })
    ).toBeVisible();
    expect(
      within(panel).getByRole('button', { name: 'Form actions' })
    ).toBeVisible();
    expect(within(panel).queryByRole('button', { name: 'Close' })).toBeNull();
    expect(
      within(panel).queryByRole('button', { name: 'Return to navigator' })
    ).toBeNull();
    expect(within(panel).queryByRole('tab')).toBeNull();
    expect(
      within(panel).getByRole('button', { name: 'Document actions' })
    ).toBeVisible();
    expect(within(panel).getByRole('button', { name: /^Save/ })).toBeDisabled();
  });

  it('opens the Document actions above the bar, with a note that more come later', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    renderAdmin();
    await screen.findByLabelText(/^Title\b/);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    const menu = await screen.findByRole('menu', { name: 'Document actions' });
    expect(
      within(menu).getByText('More document actions come later.')
    ).toBeVisible();
    expect(menu.closest('[data-side]')).toHaveAttribute('data-side', 'top');
  });
});

describe('panel headers', () => {
  it('gives the form column a Location step back to its collection, and the missing views a title and Close', async () => {
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    const user = userEvent.setup();
    const view = renderAdmin();
    await screen.findByLabelText(/^Title\b/);
    await user.click(
      within(
        within(
          screen.getByRole('complementary', { name: 'Document form' })
        ).getByRole('navigation', { name: 'Location' })
      ).getByRole('button', { name: 'Posts' })
    );
    await waitFor(() =>
      expect(window.location.hash).toBe('#/collections/post?max')
    );
    view.unmount();

    window.location.hash = '#/collections/post/content%2Fposts%2Fghost.mdx';
    renderAdmin();
    expect(
      await screen.findByRole('heading', { name: 'Document not found' })
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(window.location.hash).toBe('#/'));
  });
});

describe('Save to new branch', () => {
  const helloHash = '#/collections/post/content%2Fposts%2Fhello.mdx';
  const openHello = async () => {
    const user = userEvent.setup();
    if (saveToNewBranch) {
      window.location.hash = '#/screens/branch-action';
      renderAdmin();
      await screen.findByText('branch action screen');
      act(() => {
        window.location.hash = helloHash;
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    } else {
      window.location.hash = helloHash;
      renderAdmin();
    }
    const input = await screen.findByLabelText(/^Title\b/);
    return { user, input };
  };
  // Resolves like a provider that makes the branch and writes the document in one request.
  const withAction = () => {
    saveToNewBranch = vi.fn(async ({ name, path, value }) => {
      created[name] = [{ path, document: value }];
      return { path, document: value };
    });
    return saveToNewBranch;
  };
  const statusBar = () =>
    screen.getByRole('contentinfo', { name: 'Status bar' });
  const toastShown = () => document.querySelector('[data-slot=toast]');
  const progressCard = () =>
    screen.queryByRole('region', { name: 'Save progress' });
  const findCard = () => screen.findByRole('region', { name: 'Save progress' });
  const stepStates = (card: HTMLElement) =>
    within(card)
      .getAllByRole('listitem')
      .map((step) => step.getAttribute('data-state'));
  const openProtectedDialog = async () => {
    const { user, input } = await openHello();
    await user.type(input, '!');
    await pressSave(user);
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    return { user, input, dialog };
  };
  const discardEdits = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
    );
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
  };
  const pressSave = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(
      within(
        document.querySelector('[data-slot=form-bar]') as HTMLElement
      ).getByRole('button', { name: /^Sav(e|ing)/ })
    );
  const nameField = (dialog: HTMLElement) =>
    within(dialog).getByRole('textbox', { name: /New branch name/ });

  it('reads Save to new branch on a protected branch, even when clean, and Save elsewhere', async () => {
    await openHello();
    expect(
      await screen.findByRole('button', { name: 'Save to new branch' })
    ).toBeDisabled();
  });

  it('reads Save in Local files', async () => {
    mode = 'local';
    await openHello();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('opens the dialog with a name from the document and writes nothing', async () => {
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    expect(nameField(dialog)).toHaveValue('docs/hello-edits');
    await waitFor(() => expect(nameField(dialog)).toHaveFocus());
    expect(dialog).toHaveTextContent('main is protected');
    expect(dialog).toHaveTextContent('“Hello!”');
    expect(updates).toHaveLength(0);
  });

  it('turns an invalid Save to new branch into Resolve, with no toast or dialog, then opens the dialog once fixed', async () => {
    const { user, input } = await openHello();
    await user.clear(input);
    await user.click(
      await screen.findByRole('button', { name: /^Save to new branch/ })
    );
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    expect(document.querySelector('[data-slot=toast]')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    const status = screen.getByRole('contentinfo', { name: 'Status bar' });
    expect(within(status).queryByText('Save failed')).toBeNull();
    expect(within(status).getByText('Unsaved')).toBeVisible();
    await user.type(input, 'Fixed');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    expect(
      await screen.findByRole('dialog', { name: 'Save to a new branch' })
    ).toBeVisible();
    expect(updates).toHaveLength(0);
  });

  it('flags a taken name at the field and, with no action, keeps the main action off; Cancel changes nothing', async () => {
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    await user.clear(nameField(dialog));
    await user.type(nameField(dialog), 'feature/news');
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'A branch called feature/news already exists. Pick another name.'
    );
    expect(nameField(dialog)).toHaveAttribute('aria-invalid', 'true');
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.clear(nameField(dialog));
    await user.type(nameField(dialog), 'docs/free{Enter}');
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(input).toHaveValue('Hello!');
    expect(beforeSaveCalls).toBe(0);
    expect(updates).toHaveLength(0);
    expect(switchCalls).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'Save to new branch' })
    ).toHaveFocus();
  });

  it('keeps the branch button off on the new branch until its afterSave ends', async () => {
    withAction();
    let endAfterSave: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endAfterSave = resolve;
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    const branch = await screen.findByRole('button', {
      name: /^Branch: docs\/hello-edits/,
    });
    expect(branch).toBeDisabled();

    await act(async () => endAfterSave());
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
      ).toBeEnabled()
    );
  });

  it.each([
    ['clears it once the request resolves', undefined, false],
    [
      'clears it once the server refuses',
      new ContentError('write-refused'),
      false,
    ],
    [
      'clears it once the provider refuses',
      new ProviderRefusalError('name-taken', 'That name is taken.'),
      false,
    ],
    [
      'clears it once a ContentError of another package copy refuses',
      Object.assign(new Error('Refused'), {
        name: 'ContentError',
        code: 'write-refused',
      }),
      false,
    ],
    [
      'keeps it when the provider refuses for a lost connection',
      new ProviderRefusalError('network', 'The connection was lost.'),
      true,
    ],
    [
      'keeps it when the connection ends with no answer',
      new ContentError('network'),
      true,
    ],
    [
      'keeps it when a reload ends the request',
      new TypeError('Failed to fetch'),
      true,
    ],
  ])(
    'writes a marker of the request in session storage while it runs and %s',
    async (_label, cause, kept) => {
      const request = withAction();
      const end = { resolve: () => {}, reject: () => {} };
      request.mockImplementationOnce(
        ({ path, value }) =>
          new Promise((resolve, reject) => {
            end.resolve = () => resolve({ path, document: value });
            end.reject = () => reject(cause);
          })
      );
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(request).toHaveBeenCalledOnce());
      expect(
        JSON.parse(sessionStorage.getItem('tinacms:branch-save') ?? 'null')
      ).toMatchObject({
        name: 'docs/hello-edits',
        collection: 'post',
        path: 'content/posts/hello.mdx',
      });
      await act(async () => (cause ? end.reject() : end.resolve()));
      await waitFor(() =>
        expect(
          screen.getByRole('region', { name: 'Save progress' })
        ).not.toHaveTextContent('Saving')
      );
      expect(sessionStorage.getItem('tinacms:branch-save') !== null).toBe(kept);
    }
  );

  it('keeps Save and the branch button busy on the new branch until the save’s afterSave ends', async () => {
    const action = withAction();
    let endFirst: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endFirst = resolve;
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    await pressSave(user);
    const branch = () =>
      screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ });
    expect(branch()).toBeDisabled();
    expect(
      within(statusBar()).getByText(
        'Saving to docs/hello-edits. Save, branches and uploads wait until it finishes.'
      )
    ).toBeVisible();

    await act(async () => endFirst());
    await waitFor(() => expect(branch()).toBeEnabled());
    expect(action).toHaveBeenCalledOnce();
    expect(updates).toHaveLength(0);
    const card = await findCard();
    expect(card).toHaveTextContent('Saved to a new branch');
    expect(within(card).getByText('Edited since this save')).toBeVisible();
    expect(
      screen.queryByText('Saved. Changes made while saving aren’t in it.')
    ).toBeNull();
  });

  it('opens no dialog and shows no failure when the signed-in user changes while Save on a protected branch validates', async () => {
    withAction();
    const { input } = await openHello();
    const { user } = { user: userEvent.setup() };
    await user.type(input, '!');
    const save = within(
      document.querySelector('[data-slot=form-bar]') as HTMLElement
    ).getByRole('button', { name: /^Sav(e|ing)/ });
    act(() => {
      save.click();
      useFormStore.getState().setUserId(toUserId('someone-else'));
    });
    await act(async () => new Promise((r) => setTimeout(r, 300)));
    expect(
      screen.queryByRole('dialog', { name: 'Save to a new branch' })
    ).toBeNull();
    expect(toastShown()).toBeNull();
    expect(within(statusBar()).queryByText(/Save failed/)).toBeNull();
    expect(
      useFormStore.getState().saves[toFormId('content/posts/hello.mdx')]
    ).toBeUndefined();
  });

  it('clears Save’s busy state on the new branch when the held afterSave of its own save then fails, and offers the step Retry', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    withAction();
    let endFirst: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endFirst = resolve;
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    const card = await findCard();
    await waitFor(() =>
      expect(stepStates(card)).toEqual(['done', 'done', 'running'])
    );
    failAfterSave = true;
    await act(async () => endFirst());
    await waitFor(() =>
      expect(stepStates(card)).toEqual(['done', 'done', 'failed'])
    );
    expect(screen.queryByRole('button', { name: 'Saving' })).toBeNull();
    expect(
      within(card).getByRole('button', { name: 'Retry save' })
    ).toBeVisible();
    expect(toastShown()).toBeNull();
    errors.mockRestore();
  });

  it('frees the branch button when a save on the new branch is refused as invalid during the first afterSave', async () => {
    withAction();
    let endFirst: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endFirst = resolve;
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    await user.clear(await screen.findByLabelText(/^Title\b/));
    await act(async () => {
      fireEvent.click(
        within(
          document.querySelector('[data-slot=form-bar]') as HTMLElement
        ).getByRole('button', { name: /^Sav(e|ing)/ })
      );
      endFirst();
    });

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
      ).toBeEnabled()
    );
    expect(within(statusBar()).queryByText('Saving…')).toBeNull();
  });

  it('saves to the new branch in one call with the beforeSave change, then switches to it', async () => {
    stampBeforeSave = true;
    let finish: () => void = () => {};
    const action = withAction();
    const resolved = action.getMockImplementation();
    action.mockImplementationOnce(async (request) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return (
        resolved?.(request) ?? { path: request.path, document: request.value }
      );
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Saving' })).toHaveFocus()
    );
    expect(action).toHaveBeenCalledOnce();
    expect(action).toHaveBeenCalledWith({
      name: 'docs/hello-edits',
      from: 'main',
      collection: 'post',
      path: 'content/posts/hello.mdx',
      value: expect.objectContaining({ title: 'Hello!', audited: 'yes' }),
    });
    await act(async () => finish());
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    expect(
      await screen.findByRole('button', { name: /^Branch: docs\/hello-edits/ })
    ).toBeVisible();
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    await waitFor(() => expect(save).toHaveFocus());
    expect(updates).toHaveLength(0);
  });

  it('lists the new branch, so the editor can switch back to it after leaving', async () => {
    withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    const listOf = async () => {
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      return screen.findByRole('dialog', { name: 'Branches' });
    };
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
      ).toBeEnabled()
    );
    let branches = await listOf();
    await user.click(
      await within(branches).findByRole('button', { name: /^other/ })
    );
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Branch:/ })
      ).toHaveTextContent('other')
    );
    branches = await listOf();
    expect(
      await within(branches).findAllByRole('button', {
        name: /^docs\/hello-edits/,
      })
    ).toHaveLength(1);
  });

  it('shows the kept afterSave toast when another save closes the failed card', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(await findCard()).findByRole('button', { name: 'Retry save' });
    expect(toastShown()).toBeNull();
    act(() =>
      useFormStore
        .getState()
        .setSavePhase(toFormId('content/posts/other.mdx'), { phase: 'saving' })
    );
    await waitFor(() => expect(progressCard()).toBeNull());
    expect(
      await screen.findByText(
        'The document was saved. An afterSave hook failed.'
      )
    ).toBeVisible();
    expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    errors.mockRestore();
  });

  it('retries only the afterSave hook on the new branch, with no second branch and no second action call', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    const action = withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const card = await findCard();
    const retry = () =>
      within(card).findByRole('button', { name: 'Retry save' });
    await user.click(await retry());
    await waitFor(() => expect(afterSaveCalls).toBe(2));
    await retry();
    expect(action).toHaveBeenCalledOnce();
    expect(switchCalls).toEqual(['docs/hello-edits']);
    expect(beforeSaveCalls).toBe(1);

    failAfterSave = false;
    await user.click(await retry());
    await waitFor(() =>
      expect(card).toHaveTextContent('Saved to a new branch')
    );
    expect(afterSaveCalls).toBe(3);
    expect(action).toHaveBeenCalledOnce();
    expect(switchCalls).toEqual(['docs/hello-edits']);
    expect(beforeSaveCalls).toBe(1);
    expect(updates).toHaveLength(0);
    expect(toastShown()).toBeNull();
    errors.mockRestore();
  });

  it('keeps the after-save failure on the card alone when its document is reopened', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(await findCard()).findByRole('button', { name: 'Retry save' });
    act(() => {
      window.location.hash = '#/';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByLabelText(/^Title\b/)).toBeNull());
    act(() => {
      window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await screen.findByLabelText(/^Title\b/);
    await act(async () => new Promise((r) => setTimeout(r, 900)));
    expect(toastShown()).toBeNull();
    expect(progressCard()).toBeVisible();
    errors.mockRestore();
  });

  it('saves again on the new branch when Retry follows a server hook warning', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const action = withAction();
    const resolved = action.getMockImplementation();
    action.mockImplementationOnce(async (request) => ({
      ...(await resolved?.(request))!,
      hookWarnings: ['index failed'],
    }));
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const card = await findCard();
    await user.click(
      await within(card).findByRole('button', { name: 'Retry save' })
    );
    await waitFor(() =>
      expect(card).toHaveTextContent('Saved to a new branch')
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.branch).toBe('docs/hello-edits');
    expect(action).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  it('takes the saved version when the write conflicts with the document open', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const action = withAction();
    action.mockRejectedValueOnce(new ContentError('conflict'));
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeVisible();
    expect(progressCard()).toBeNull();
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello');
    errors.mockRestore();
  });

  it('ends on a failed card with no Retry when the write conflicts with the document closed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const action = withAction();
    let conflict: () => void = () => {};
    action.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        conflict = resolve;
      });
      throw new ContentError('conflict');
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    act(() => {
      window.location.hash = '#/';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await waitFor(() => expect(screen.queryByLabelText(/^Title\b/)).toBeNull());
    await act(async () => conflict());
    const card = await findCard();
    await waitFor(() =>
      expect(stepStates(card)).toEqual(['done', 'failed', 'pending'])
    );
    expect(
      within(card).queryByRole('button', { name: 'Retry save' })
    ).toBeNull();
    errors.mockRestore();
  });

  it('stops, and says so, when the branch changes while the write runs', async () => {
    const action = withAction();
    const resolved = action.getMockImplementation();
    let finish: () => void = () => {};
    action.mockImplementationOnce(async (request) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return resolved!(request);
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    act(() => useFormStore.getState().setBranch('other'));
    await act(async () => finish());
    await waitFor(() => expect(progressCard()).toBeNull());
    expect(
      await screen.findByText('Stopped saving to docs/hello-edits.')
    ).toBeVisible();
    expect(switchCalls).toEqual([]);
  });

  it('keeps the dialog open when another save started as Save was pressed', async () => {
    const action = withAction();
    const { dialog } = await openProtectedDialog();
    const confirm = within(dialog).getByRole('button', { name: 'Save' });
    act(() => {
      useFormStore.getState().beginSave();
      fireEvent.click(confirm);
    });
    expect(dialog).toBeVisible();
    expect(action).not.toHaveBeenCalled();
    act(() => useFormStore.getState().endSave());
  });

  it('holds Save on another document while a conflict reads the saved version', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const action = withAction();
    let conflict: () => void = () => {};
    action.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        conflict = resolve;
      });
      throw new ContentError('conflict');
    });
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    let release: () => void = () => {};
    holdNextGet = new Promise<void>((resolve) => {
      release = resolve;
    });
    await act(async () => conflict());
    expect(
      within(statusBar()).getByText(/Saving to docs\/hello-edits/)
    ).toBeVisible();
    expect(
      useFormStore.getState().saves[toFormId('content/posts/hello.mdx')]
    ).toMatchObject({ phase: 'saving', toNewBranch: true });
    await act(async () => release());
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeVisible();
    errors.mockRestore();
  });

  it('closes the failed afterSave card when its document is discarded', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    failAfterSave = true;
    withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(await findCard()).findByRole('button', { name: 'Retry save' });
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    await discardEdits(user);
    await waitFor(() => expect(progressCard()).toBeNull());
    errors.mockRestore();
  });

  it('keeps the dialog’s name error while it closes', async () => {
    const animations = Element.prototype.getAnimations;
    Element.prototype.getAnimations = () => [
      { finished: new Promise(() => {}) } as unknown as Animation,
    ];
    try {
      withAction();
      const { user, dialog } = await openProtectedDialog();
      await user.clear(nameField(dialog));
      await user.type(nameField(dialog), 'main');
      const error = within(dialog).getByRole('alert').textContent;
      await user.keyboard('{Escape}');
      expect(
        within(dialog).getByRole('alert', { hidden: true })
      ).toHaveTextContent(error ?? '');
    } finally {
      Element.prototype.getAnimations = animations;
    }
  });

  it('keeps the dialog’s words while it closes', async () => {
    // Holds the exit animation open, so the closing dialog stays in the page.
    const animations = Element.prototype.getAnimations;
    Element.prototype.getAnimations = () => [
      { finished: new Promise(() => {}) } as unknown as Animation,
    ];
    try {
      withAction();
      const { user, dialog } = await openProtectedDialog();
      const words = () => within(dialog).getByText(/ is protected\./);
      const before = words().textContent;
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await findCard();
      expect(words().textContent).toBe(before);
    } finally {
      Element.prototype.getAnimations = animations;
    }
  });

  describe('changes typed while it saves', () => {
    const helloId = toFormId('content/posts/hello.mdx');
    const typeWhileSaving = async () => {
      let finish: () => void = () => {};
      const action = withAction();
      const resolved = action.getMockImplementation();
      action.mockImplementationOnce(async (request) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return (
          resolved?.(request) ?? {
            path: request.path,
            document: request.value,
          }
        );
      });
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(action).toHaveBeenCalledOnce());
      await user.type(screen.getByLabelText(/^Title\b/), '?');
      return { user, action, finish: () => act(async () => finish()) };
    };
    const storedOn = (branch?: string) =>
      readDraft(helloId, undefined, branch)?.values.title;
    const storedAnywhereOnMain = () =>
      [undefined, 'main'].some(
        (branch) =>
          readDraft(helloId, undefined, branch) !== undefined ||
          readWaitingDrafts(helloId, undefined, branch).length > 0
      );
    // Saves on the new branch, then switches back to the protected one.
    const saveThenReturn = async (user: ReturnType<typeof userEvent.setup>) => {
      await pressSave(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() =>
        expect(
          screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
        ).toBeEnabled()
      );
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(dialog).getByRole('button', { name: /^main/ }));
      expect(
        await screen.findByRole('button', { name: /^Branch: main/ })
      ).toBeVisible();
      await screen.findByLabelText(/^Title\b/);
    };
    const discardKeptCopy = async (
      user: ReturnType<typeof userEvent.setup>
    ) => {
      expect(
        await screen.findByText('Resume your unsaved edits?')
      ).toBeVisible();
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello');
      expect(within(statusBar()).queryByText(/^Saving/)).toBeNull();
      const prompt = screen
        .getByText('Resume your unsaved edits?')
        .closest('[data-slot=toast]') as HTMLElement;
      await user.click(within(prompt).getByRole('button', { name: 'Discard' }));
      await user.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', {
          name: 'Discard',
        })
      );
      await waitFor(() => expect(storedAnywhereOnMain()).toBe(false));
    };

    it('brings them to the new branch, in the form and in storage, and saves them there', async () => {
      const { user, finish } = await typeWhileSaving();
      await finish();
      expect(
        await screen.findByRole('button', {
          name: /^Branch: docs\/hello-edits/,
        })
      ).toBeVisible();
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!?')
      );
      expect(
        within(await findCard()).getByText('Edited since this save')
      ).toBeVisible();
      expect(toastShown()).toBeNull();
      await waitFor(() =>
        expect(within(statusBar()).getByText('Unsaved')).toBeVisible()
      );
      expect(storedOn('docs/hello-edits')).toBe('Hello!?');
      expect(storedOn('main')).toBeUndefined();
      expect(storedOn(undefined)).toBeUndefined();

      await pressSave(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]).toMatchObject({
        branch: 'docs/hello-edits',
        value: expect.objectContaining({ title: 'Hello!?' }),
      });
      await waitFor(() => expect(storedOn('docs/hello-edits')).toBeUndefined());

      updates.length = 0;
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(dialog).getByRole('button', { name: /^main/ }));
      expect(
        await screen.findByRole('button', { name: /^Branch: main/ })
      ).toBeEnabled();
      expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello');
      expect(within(statusBar()).queryByText(/^Saving|Unsaved/)).toBeNull();
      expect(screen.queryByText('Resume your unsaved edits?')).toBeNull();
      expect(storedAnywhereOnMain()).toBe(false);
    });

    it('keeps the draft under the protected branch and warns when storage refuses the new key', async () => {
      const real = localStorage.setItem.bind(localStorage);
      const spy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key.includes('docs%2Fhello-edits')) {
            throw new DOMException('full', 'QuotaExceededError');
          }
          real(key, value);
        });
      onTestFinished(() => spy.mockRestore());
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { finish } = await typeWhileSaving();
      await finish();
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!?')
      );
      expect(
        await screen.findByText('Edits can’t be stored in this browser')
      ).toBeVisible();
      expect(storedOn('docs/hello-edits')).toBeUndefined();
      expect(storedOn('main') ?? storedOn(undefined)).toBe('Hello!?');

      spy.mockRestore();
      const user = userEvent.setup();
      await saveThenReturn(user);
      await discardKeptCopy(user);
    });

    it('lands on the new branch with no failure toast when the old copy cannot be removed', async () => {
      const real = localStorage.removeItem.bind(localStorage);
      const spy = vi
        .spyOn(localStorage, 'removeItem')
        .mockImplementation((key) => {
          if (
            key.startsWith('tina-drafts:content/posts/hello.mdx') &&
            !key.includes('docs%2Fhello-edits')
          ) {
            throw new DOMException('blocked', 'SecurityError');
          }
          real(key);
        });
      onTestFinished(() => spy.mockRestore());
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { finish } = await typeWhileSaving();
      await finish();
      expect(
        await screen.findByRole('button', {
          name: /^Branch: docs\/hello-edits/,
        })
      ).toBeVisible();
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!?')
      );
      expect(screen.queryByText(/Couldn't save/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(storedOn('docs/hello-edits')).toBe('Hello!?');
      expect(storedAnywhereOnMain()).toBe(true);

      spy.mockRestore();
      const user = userEvent.setup();
      await saveThenReturn(user);
      await discardKeptCopy(user);
    });

    it('shows the load error with Close only while the new branch is not ready, and the changes once it is', async () => {
      const { finish } = await typeWhileSaving();
      failGet = true;
      getError = new ContentError('not-indexed');
      await finish();
      expect(
        await screen.findByRole('heading', { name: 'Cannot open document' })
      ).toBeVisible();
      const alert = screen
        .getAllByRole('alert')
        .find((node) =>
          /Cannot read “content\/posts\/hello\.mdx”/.test(
            node.textContent ?? ''
          )
        );
      expect(alert).toHaveTextContent("isn't ready yet");
      expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Close' })).toBeVisible();
      expect(storedOn('docs/hello-edits')).toBe('Hello!?');

      failGet = false;
      act(() => {
        window.location.hash = '#/collections/post';
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      act(() => {
        window.location.hash = helloHash;
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!?')
      );
      await waitFor(() =>
        expect(within(statusBar()).getByText('Unsaved')).toBeVisible()
      );
    });
  });

  it('shows a validation refusal of the new-branch write on the field', async () => {
    const action = withAction();
    action.mockRejectedValueOnce(
      new ContentError('validation', undefined, {
        [toFieldAddress('title')]: ['Title is taken'],
      })
    );
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByRole('button', { name: 'Resolve 1 error' })
    ).toBeVisible();
    expect(
      screen
        .getAllByRole('alert')
        .some((alert) => /Title is taken/.test(alert.textContent ?? ''))
    ).toBe(true);
    expect(switchCalls).toHaveLength(0);
    expect(progressCard()).toBeNull();
    expect(toastShown()).toBeNull();
    // An edit ends the message, and the protected branch's own label comes back.
    await user.type(screen.getByRole('textbox', { name: /^Title\b/ }), '?');
    expect(
      await screen.findByRole('button', { name: 'Save to new branch' })
    ).toBeVisible();
  });

  it('keeps the editor on the protected branch with the edits when the action rejects, and Retry sends the same call', async () => {
    const action = withAction();
    action.mockRejectedValueOnce(new Error('pr failed'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const card = await findCard();
    await waitFor(() =>
      expect(card).toHaveTextContent('Couldn’t finish saving')
    );
    expect(card).toHaveTextContent('Your edits are still here.');
    expect(card).toHaveTextContent("Couldn't save. Something went wrong.");
    expect(within(card).getAllByRole('listitem')[1]).toHaveTextContent(
      'Save to docs/hello-edits'
    );
    expect(toastShown()).toBeNull();
    expect(errors).toHaveBeenCalled();
    expect(switchCalls).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    expect(input).toHaveValue('Hello!');
    expect(within(statusBar()).getByText('Save failed')).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Save to new branch' })
    ).toBeEnabled();
    const retry = within(card).getByRole('button', { name: 'Retry save' });
    await user.click(retry);
    await user.click(retry);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action.mock.calls[1]?.[0]).toMatchObject({
      name: 'docs/hello-edits',
      from: 'main',
    });
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    await waitFor(() =>
      expect(progressCard()).toHaveTextContent('Saved to a new branch')
    );
    expect(progressCard()).toHaveTextContent('You’re now on docs/hello-edits');
    expect(action).toHaveBeenCalledTimes(2);
    expect(updates).toHaveLength(0);
    expect(toastShown()).toBeNull();
    errors.mockRestore();
  });

  it.each([
    ['docs/hello-edits', 'A branch called docs/hello-edits already exists.'],
    [
      'docs',
      'A branch called docs already exists, so docs/hello-edits can’t be used.',
    ],
  ])(
    'reopens the dialog from Retry when %s was made since, instead of resending the name',
    async (made, reason) => {
      const action = withAction();
      action.mockRejectedValueOnce(new Error('name taken'));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      const card = await findCard();
      await within(card).findByRole('button', { name: 'Retry save' });
      BRANCHES.push({ name: made });
      try {
        await user.click(
          within(card).getByRole('button', { name: 'Retry save' })
        );
        const reopened = await screen.findByRole('dialog', {
          name: 'Save to a new branch',
        });
        expect(nameField(reopened)).toHaveValue('docs/hello-edits');
        expect(within(reopened).getByRole('alert')).toHaveTextContent(reason);
        expect(action).toHaveBeenCalledTimes(1);
        expect(progressCard()).toBeNull();
        await user.clear(nameField(reopened));
        await user.type(nameField(reopened), 'hello-fix');
        await user.click(
          within(reopened).getByRole('button', { name: 'Save' })
        );
        await waitFor(() => expect(switchCalls).toEqual(['hello-fix']));
        await waitFor(() =>
          expect(
            within(
              document.querySelector('[data-slot=form-bar]') as HTMLElement
            ).getByRole('button', { name: /^Sav(e|ing)/ })
          ).toHaveFocus()
        );
        expect(action.mock.calls[1]?.[0]).toMatchObject({
          name: 'hello-fix',
          from: 'main',
        });
        expect(input).toHaveValue('Hello!');
      } finally {
        BRANCHES.pop();
        errors.mockRestore();
      }
    }
  );

  it('opens the dialog from Retry once the action is gone, instead of a silent success', async () => {
    const action = withAction();
    action.mockRejectedValueOnce(new Error('pr failed'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const card = await findCard();
    await within(card).findByRole('button', { name: 'Retry save' });
    act(() => dropAction());
    await user.click(within(card).getByRole('button', { name: 'Retry save' }));
    expect(
      await screen.findByRole('dialog', { name: 'Save to a new branch' })
    ).toBeVisible();
    expect(progressCard()).toBeNull();
    expect(action).toHaveBeenCalledOnce();
    expect(updates).toHaveLength(0);
    errors.mockRestore();
  });

  it('never calls the action when a beforeSave hook rejects, and keeps the form dirty', async () => {
    const action = withAction();
    failBeforeSave = true;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const card = await findCard();
    await within(card).findByRole('button', { name: 'Retry save' });
    expect(within(card).getAllByRole('listitem')[0]).toHaveTextContent(
      'Check your edits'
    );
    expect(toastShown()).toBeNull();
    expect(action).not.toHaveBeenCalled();
    expect(switchCalls).toHaveLength(0);
    expect(input).toHaveValue('Hello!');
    expect(
      screen.getByRole('button', { name: 'Save to new branch' })
    ).toBeEnabled();
    errors.mockRestore();
  });

  it('closes the failed card after Discard, and Save opens the dialog instead of resending', async () => {
    const action = withAction();
    action.mockRejectedValueOnce(new Error('pr failed'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await within(await findCard()).findByRole('button', { name: 'Retry save' });
    await discardEdits(user);
    await waitFor(() => expect(progressCard()).toBeNull());
    await user.type(input, '?');
    await pressSave(user);
    expect(
      await screen.findByRole('dialog', { name: 'Save to a new branch' })
    ).toBeVisible();
    expect(action).toHaveBeenCalledOnce();
    errors.mockRestore();
  });

  it('shows the after-save failure on the new branch, and its Retry runs only afterSave there, and leaves the typed value unsaved', async () => {
    const action = withAction();
    failAfterSave = true;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, dialog } = await openProtectedDialog();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
    const card = await findCard();
    await waitFor(() =>
      expect(card).toHaveTextContent(
        'Saved to docs/hello-edits, but a step after the save failed.'
      )
    );
    const steps = within(card).getAllByRole('listitem');
    expect(steps[2]).toHaveTextContent('Finish on docs/hello-edits');
    expect(toastShown()).toBeNull();
    failAfterSave = false;
    await user.type(await screen.findByLabelText(/^Title\b/), '?');
    let finish: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await user.click(within(card).getByRole('button', { name: 'Retry save' }));
    await waitFor(() =>
      expect(stepStates(card)).toEqual(['done', 'done', 'running'])
    );
    expect(
      screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Saving' })).toBeVisible();
    await act(async () => finish());
    await waitFor(() =>
      expect(card).toHaveTextContent('Saved to a new branch')
    );
    expect(updates).toHaveLength(0);
    expect(action).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!?');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(within(card).getByText('Edited since this save')).toBeVisible();
    errors.mockRestore();
  });

  it('names the empty-name reason on Enter and on the main action, with an action', async () => {
    const action = withAction();
    const { user, dialog } = await openProtectedDialog();
    await user.clear(nameField(dialog));
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Enter a branch name.'
    );
    expect(nameField(dialog)).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Enter a branch name.'
    );
    expect(action).not.toHaveBeenCalled();
  });

  it('names the empty-name reason with no action, where the main action is off', async () => {
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    await user.clear(nameField(dialog));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Enter a branch name.'
    );
    expect(nameField(dialog)).toHaveAttribute('aria-invalid', 'true');
  });

  it('leaves no Save failed once the fields are fixed and the dialog opens', async () => {
    const { user, input } = await openHello();
    await user.clear(input);
    await user.click(
      await screen.findByRole('button', { name: /^Save to new branch/ })
    );
    await screen.findByRole('button', { name: 'Resolve 1 error' });
    await user.type(input, 'Fixed');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    await screen.findByRole('dialog', { name: 'Save to a new branch' });
    expect(document.querySelector('[data-slot=toast]')).toBeNull();
    const bar = document.querySelector('[data-slot=form-bar]') as HTMLElement;
    expect(bar).not.toHaveTextContent('Save failed');
  });

  it('holds Save while the action runs, so it runs once', async () => {
    let finish: () => void = () => {};
    const action = withAction();
    action.mockImplementationOnce(async ({ path, value }) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { path, document: value };
    });
    const { user, input } = await openHello();
    await user.type(input, '!');
    await user.click(
      await screen.findByRole('button', { name: 'Save to new branch' })
    );
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await pressSave(user);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action).toHaveBeenCalledOnce();
    await act(async () => finish());
  });

  describe('the Save progress card', () => {
    const navigateTo = (hash: string) =>
      act(() => {
        window.location.hash = hash;
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    const holdWrite = () => {
      let finish: () => void = () => {};
      const action = withAction();
      const resolved = action.getMockImplementation();
      action.mockImplementationOnce(async (request) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return (
          resolved?.(request) ?? { path: request.path, document: request.value }
        );
      });
      return { action, finish: () => act(async () => finish()) };
    };
    const startHeld = async () => {
      const held = holdWrite();
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(held.action).toHaveBeenCalledOnce());
      return { ...held, user };
    };
    const typeThenFinish = async () => {
      const { user, finish } = await startHeld();
      await user.type(screen.getByLabelText(/^Title\b/), '?');
      await finish();
      const card = await findCard();
      await waitFor(() =>
        expect(card).toHaveTextContent('Saved to a new branch')
      );
      return { user, card };
    };

    it('shows at once with the steps, the branch and the time, advances the steps, and locks Discard and the branch button', async () => {
      let endAfterSave: () => void = () => {};
      holdAfterSave = new Promise<void>((resolve) => {
        endAfterSave = resolve;
      });
      const { user, finish } = await startHeld();
      expect(screen.queryByRole('dialog')).toBeNull();
      const card = await findCard();
      expect(card).toHaveTextContent('Saving to a new branch');
      expect(card).toHaveTextContent('“Hello!” to docs/hello-edits');
      expect(card).toHaveTextContent('0:00');
      const [check, write, finishOn] = within(card).getAllByRole('listitem');
      expect(check).toHaveTextContent('Check your edits');
      expect(write).toHaveTextContent('Save to docs/hello-edits');
      expect(finishOn).toHaveTextContent('Finish on docs/hello-edits');
      expect(stepStates(card)).toEqual(['done', 'running', 'pending']);
      expect(
        within(card).queryByRole('button', { name: 'Dismiss' })
      ).toBeNull();
      expect(within(card).queryByRole('status')).toBeNull();
      expect(card.contains(document.activeElement)).toBe(false);
      expect(screen.getByRole('button', { name: 'Saving' })).toHaveFocus();
      expect(
        within(statusBar()).getByText(
          'Saving to docs/hello-edits. Save, branches and uploads wait until it finishes.'
        )
      ).toBeVisible();
      expect(
        screen.getByRole('button', { name: /^Branch: main/ })
      ).toBeDisabled();
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      const discard = await screen.findByRole('menuitem', {
        name: /Discard unsaved edits/,
      });
      expect(discard).toHaveAttribute('aria-disabled', 'true');
      expect(discard).toHaveTextContent('Saving');
      await user.keyboard('{Escape}');

      await finish();
      await waitFor(() =>
        expect(stepStates(card)).toEqual(['done', 'done', 'running'])
      );
      expect(
        screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
      ).toBeDisabled();
      await act(async () => endAfterSave());
      await waitFor(() =>
        expect(progressCard()).toHaveTextContent('Saved to a new branch')
      );
      const done = progressCard() as HTMLElement;
      expect(done).toHaveTextContent('You’re now on docs/hello-edits');
      expect(done).not.toHaveTextContent('Edited since this save');
      expect(done).not.toHaveTextContent(/\d:\d\d/);
      expect(within(done).queryByRole('link')).toBeNull();
      expect(
        screen.getByRole('button', { name: /^Branch: docs\/hello-edits/ })
      ).toBeEnabled();
    });

    it('keeps the dialog’s main action off while another save runs', async () => {
      const action = withAction();
      const other = toFormId('content/posts/other.mdx');
      act(() =>
        useFormStore.getState().setSavePhase(other, { phase: 'saving' })
      );
      const { dialog } = await openProtectedDialog();
      const main = within(dialog).getByRole('button', { name: 'Save' });
      expect(main).toBeDisabled();
      act(() =>
        useFormStore.getState().setSavePhase(other, { phase: 'saved' })
      );
      await waitFor(() => expect(main).toBeEnabled());
      expect(action).not.toHaveBeenCalled();
    });

    it('counts the time and keeps its step while the editor moves to Home and back', async () => {
      const { finish } = await startHeld();
      const card = await findCard();
      await waitFor(() => expect(card).toHaveTextContent('0:01'), {
        timeout: 3000,
      });
      navigateTo('#/');
      await waitFor(() =>
        expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
      );
      const away = await findCard();
      expect(stepStates(away)).toEqual(['done', 'running', 'pending']);
      expect(away).toHaveTextContent(/0:0[12]/);
      navigateTo(helloHash);
      await screen.findByLabelText(/^Title\b/);
      expect(stepStates(await findCard())).toEqual([
        'done',
        'running',
        'pending',
      ]);
      await finish();
      await waitFor(() =>
        expect(progressCard()).toHaveTextContent('Saved to a new branch')
      );
    });

    it('starts collapsed on a phone, with the short Status bar words', async () => {
      stubWidth(390);
      const { user, finish } = await startHeld();
      const card = await findCard();
      const toggle = within(card).getByRole('button', {
        name: 'Save progress details',
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(card).toHaveTextContent('Save to docs/hello-edits · Step 2 of 3');
      expect(
        within(statusBar()).getByText('Saving to docs/hello-edits…')
      ).toBeVisible();
      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(within(card).getAllByRole('listitem')).toHaveLength(3);
      await finish();
    });

    it('holds the done card until Dismiss, which ends the Save again offer and puts focus on Save', async () => {
      const { user, card } = await typeThenFinish();
      expect(within(card).getByText('Edited since this save')).toBeVisible();
      await user.click(within(card).getByRole('button', { name: 'Dismiss' }));
      expect(progressCard()).toBeNull();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus()
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
      expect(toastShown()).toBeNull();
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      await pressSave(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.branch).toBe('docs/hello-edits');
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('puts focus on the main region when Dismiss closes a done card over a clean document', async () => {
      // jsdom focuses a disabled button; browsers refuse.
      const focus = HTMLElement.prototype.focus;
      const refuse = vi
        .spyOn(HTMLElement.prototype, 'focus')
        .mockImplementation(function (this: HTMLElement, options) {
          if (!this.hasAttribute('disabled')) focus.call(this, options);
        });
      onTestFinished(() => refuse.mockRestore());
      const { user, finish } = await startHeld();
      await finish();
      const card = await findCard();
      await waitFor(() =>
        expect(card).toHaveTextContent('Saved to a new branch')
      );
      const dismiss = within(card).getByRole('button', { name: 'Dismiss' });
      act(() => dismiss.focus());
      expect(dismiss).toHaveFocus();
      await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
      await user.keyboard('{Enter}');
      expect(progressCard()).toBeNull();
      await waitFor(() => expect(document.body).not.toHaveFocus());
      expect(document.activeElement).toBe(document.querySelector('main'));
    });

    it('pads the form scroll area by the card height while a branch card shows, and not after', async () => {
      const measure = vi
        .spyOn(Element.prototype, 'getBoundingClientRect')
        .mockImplementation(function (this: Element) {
          const top = this.matches('[data-slot=corner-stack]')
            ? window.innerHeight - 140
            : 0;
          return { top } as DOMRect;
        });
      try {
        const { user } = await typeThenFinish();
        const fields = () =>
          document.querySelector<HTMLElement>('[data-form-part=fields]');
        await waitFor(() =>
          expect(fields()?.style.paddingBottom).toBe('140px')
        );
        await user.click(
          within(await findCard()).getByRole('button', { name: 'Dismiss' })
        );
        await waitFor(() => expect(fields()?.style.paddingBottom).toBe(''));
      } finally {
        measure.mockRestore();
      }
    });

    it('drops the Edited since this save row once the edits are undone', async () => {
      const { user, card } = await typeThenFinish();
      expect(within(card).getByText('Edited since this save')).toBeVisible();
      await user.type(screen.getByLabelText(/^Title\b/), '{Backspace}');
      await waitFor(() =>
        expect(within(card).queryByText('Edited since this save')).toBeNull()
      );
      expect(card).toHaveTextContent('Saved to a new branch');
    });

    it('saves again on the new branch from the done card with the document closed, then closes the card', async () => {
      const { user } = await typeThenFinish();
      navigateTo('#/');
      await waitFor(() =>
        expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
      );
      const card = await findCard();
      await user.click(
        within(card).getByRole('button', { name: 'Save again' })
      );
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]).toMatchObject({
        branch: 'docs/hello-edits',
        value: expect.objectContaining({ title: 'Hello!?' }),
      });
      expect(progressCard()).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(await screen.findByLabelText(/^Title\b/)).toHaveValue('Hello!?');
    });

    it('closes a held card once the editor switches branch', async () => {
      const { user } = await typeThenFinish();
      await discardEdits(user);
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const branches = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(branches).getByText('other'));
      await waitFor(() => expect(progressCard()).toBeNull());
    });

    it.each([
      [
        'the branch changed',
        'The branch changed.',
        () => useFormStore.getState().setBranch('other'),
      ],
      [
        'the edits are gone',
        'Those edits are gone.',
        () =>
          useFormStore
            .getState()
            .discardEdits(toFormId('content/posts/hello.mdx')),
      ],
    ])(
      'says why Retry sent nothing when %s during its read',
      async (_name, why, change) => {
        const action = withAction();
        action.mockRejectedValueOnce(new Error('offline'));
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, dialog } = await openProtectedDialog();
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        const card = await findCard();
        await within(card).findByRole('button', { name: 'Retry save' });
        let release: () => void = () => {};
        holdNextList = new Promise<void>((resolve) => {
          release = resolve;
        });
        await user.click(
          within(card).getByRole('button', { name: 'Retry save' })
        );
        act(change);
        await act(async () => release());
        expect(await screen.findByText(why)).toBeVisible();
        expect(progressCard()).toBeNull();
        expect(action).toHaveBeenCalledOnce();
        errors.mockRestore();
      }
    );

    it('opens the document, then the dialog with the taken name, when Retry runs with the document closed', async () => {
      const action = withAction();
      action.mockRejectedValueOnce(new Error('offline'));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      await within(await findCard()).findByRole('button', {
        name: 'Retry save',
      });
      navigateTo('#/');
      await waitFor(() =>
        expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
      );
      BRANCHES.push({ name: 'docs/hello-edits' });
      try {
        await user.click(
          within(await findCard()).getByRole('button', { name: 'Retry save' })
        );
        const reopened = await screen.findByRole('dialog', {
          name: 'Save to a new branch',
        });
        expect(nameField(reopened)).toHaveValue('docs/hello-edits');
        expect(within(reopened).getByRole('alert')).toHaveTextContent(
          'A branch called docs/hello-edits already exists.'
        );
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
        expect(progressCard()).toBeNull();
        expect(action).toHaveBeenCalledOnce();
        await user.click(
          within(reopened).getByRole('button', { name: 'Cancel' })
        );
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: 'Save to new branch' })
          ).toHaveFocus()
        );
      } finally {
        BRANCHES.pop();
        errors.mockRestore();
      }
    });

    it('puts focus on Save when the dialog a Retry reopened closes with Escape', async () => {
      const action = withAction();
      action.mockRejectedValueOnce(new Error('offline'));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      const card = await findCard();
      await within(card).findByRole('button', { name: 'Retry save' });
      BRANCHES.push({ name: 'docs/hello-edits' });
      try {
        await user.click(
          within(card).getByRole('button', { name: 'Retry save' })
        );
        await screen.findByRole('dialog', { name: 'Save to a new branch' });
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await waitFor(() =>
          expect(
            screen.getByRole('button', { name: 'Save to new branch' })
          ).toHaveFocus()
        );
      } finally {
        BRANCHES.pop();
        errors.mockRestore();
      }
    });

    describe('when a blocking failure has no form to show it', () => {
      const refused = () =>
        new ContentError('validation', undefined, {
          [toFieldAddress('title')]: ['Title is taken'],
        });
      const expectFailedCard = async (states: (string | null)[]) => {
        const card = await findCard();
        await waitFor(() => expect(stepStates(card)).toEqual(states));
        expect(card).toHaveTextContent(/Couldn.t save\./);
        expect(
          within(card).getByRole('button', { name: 'Retry save' })
        ).toBeVisible();
        expect(
          within(card).getByRole('button', { name: 'Dismiss' })
        ).toBeVisible();
        expect(toastShown()?.textContent ?? '').not.toMatch(/Couldn.t save/);
      };

      it('ends the first save on a failed card when Retry is refused with the document closed', async () => {
        const action = withAction();
        action.mockRejectedValueOnce(new Error('offline'));
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, dialog } = await openProtectedDialog();
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await within(await findCard()).findByRole('button', {
          name: 'Retry save',
        });
        navigateTo('#/');
        await waitFor(() =>
          expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
        );
        action.mockRejectedValueOnce(refused());
        await user.click(
          within(await findCard()).getByRole('button', { name: 'Retry save' })
        );
        await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
        await expectFailedCard(['done', 'failed', 'pending']);
        errors.mockRestore();
      });

      it('ends the save on a failed card when edits typed during it leave no field error to show', async () => {
        const action = withAction();
        let refuse: () => void = () => {};
        action.mockImplementationOnce(async () => {
          await new Promise<void>((resolve) => {
            refuse = resolve;
          });
          throw refused();
        });
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, dialog } = await openProtectedDialog();
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(action).toHaveBeenCalledOnce());
        await user.type(screen.getByLabelText(/^Title\b/), '?');
        await act(async () => refuse());
        const card = await findCard();
        await waitFor(() =>
          expect(stepStates(card)).toEqual(['done', 'failed', 'pending'])
        );
        expect(card).toHaveTextContent(/Couldn.t save\./);
        expect(toastShown()).toBeNull();
        errors.mockRestore();
      });

      it('marks step 1 with the invalid field when Retry from Home fails validation', async () => {
        const action = withAction();
        action.mockRejectedValueOnce(new Error('offline'));
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, input, dialog } = await openProtectedDialog();
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await within(await findCard()).findByRole('button', {
          name: 'Retry save',
        });
        await user.clear(input);
        navigateTo('#/');
        await waitFor(() =>
          expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
        );
        await user.click(
          within(await findCard()).getByRole('button', { name: 'Retry save' })
        );
        await expectFailedCard(['failed', 'pending', 'pending']);
        expect(await findCard()).toHaveTextContent(
          /Couldn.t save\. Title: .*required/i
        );
        expect(action).toHaveBeenCalledOnce();
        errors.mockRestore();
      });

      it('ends the step 3 Retry on a failed card when it is refused with the document closed', async () => {
        withAction();
        failSwitch = true;
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, dialog } = await openProtectedDialog();
        await user.click(within(dialog).getByRole('button', { name: 'Save' }));
        await waitFor(() => expect(switchCalls).toEqual(['docs/hello-edits']));
        await waitFor(async () =>
          expect(await findCard()).toHaveTextContent('a step after the save')
        );
        failSwitch = false;
        navigateTo('#/');
        await waitFor(() =>
          expect(screen.queryByLabelText(/^Title\b/)).toBeNull()
        );
        updateError = refused();
        await user.click(
          within(await findCard()).getByRole('button', { name: 'Retry save' })
        );
        const card = await findCard();
        await waitFor(() =>
          expect(stepStates(card)).toEqual(['done', 'done', 'failed'])
        );
        expect(card).toHaveTextContent(/Couldn.t save\./);
        expect(
          within(card).getByRole('button', { name: 'Retry save' })
        ).toBeVisible();
        expect(toastShown()).toBeNull();
        errors.mockRestore();
      });
    });

    it('sends the request anyway when Retry cannot read the branch list', async () => {
      const action = withAction();
      action.mockRejectedValueOnce(new Error('offline'));
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, dialog } = await openProtectedDialog();
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      const card = await findCard();
      await within(card).findByRole('button', { name: 'Retry save' });
      listError = true;
      await user.click(
        within(card).getByRole('button', { name: 'Retry save' })
      );
      await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(progressCard()).toHaveTextContent('Saved to a new branch')
      );
      errors.mockRestore();
    });
  });

  describe('when the branch was deleted', () => {
    const failOnce = async () => {
      useUnprotectedBranch();
      updateError = new ContentError('branch-not-found');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      await user.type(input, '!');
      await pressSave(user);
      const dialog = await screen.findByRole('dialog', {
        name: 'feature/news was deleted',
      });
      listOmits = 'feature/news';
      return { user, dialog };
    };

    afterEach(() => vi.restoreAllMocks());

    it('removes the branch-gone toast after Discard, and its action never writes', async () => {
      const { user, dialog } = await failOnce();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await discardEdits(user);
      await waitFor(() => expect(toastShown()).toBeNull());
      expect(updates).toHaveLength(0);
    });

    it.each(['other', 'main'])(
      'removes the branch-gone toast after switching to %s',
      async (target) => {
        const { user, dialog } = await failOnce();
        await user.click(
          within(dialog).getByRole('button', { name: 'Cancel' })
        );
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await discardEdits(user);
        await user.click(
          await screen.findByRole('button', { name: /^Branch:/ })
        );
        const branches = await screen.findByRole('dialog', {
          name: 'Branches',
        });
        await user.click(within(branches).getByText(target));
        await waitFor(() => expect(toastShown()).toBeNull());
        expect(updates).toHaveLength(0);
      }
    );

    it('reopens the dialog from Save without writing again', async () => {
      const { user, dialog } = await failOnce();
      updateError = undefined;
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await pressSave(user);
      expect(
        await screen.findByRole('dialog', { name: 'feature/news was deleted' })
      ).toBeVisible();
      expect(updates).toHaveLength(0);
    });

    it('saves on the current branch with no dialog once the branch is back', async () => {
      const { user, dialog } = await failOnce();
      listOmits = undefined;
      updateError = undefined;
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await pressSave(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.branch).toBe('feature/news');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(toastShown()).toBeNull());
    });

    it('saves on the current branch from the toast action once the branch is back', async () => {
      const { user, dialog } = await failOnce();
      listOmits = undefined;
      updateError = undefined;
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(
        within(toastShown() as HTMLElement).getByRole('button', {
          name: 'Save to new branch',
        })
      );
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.branch).toBe('feature/news');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(toastShown()).toBeNull());
    });

    it('does not resume a held restore check after Discard and a switch to a protected branch', async () => {
      const { user, dialog } = await failOnce();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      listOmits = undefined;
      updateError = undefined;
      let release: () => void = () => {};
      holdNextList = new Promise<void>((resolve) => {
        release = resolve;
      });
      await pressSave(user);
      await discardEdits(user);
      await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
      const branches = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(branches).getByText('main'));
      await waitFor(() => expect(toastShown()).toBeNull());
      await act(async () => release());
      expect(updates).toHaveLength(0);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('forgets the failure after a switch: Save takes its normal route on the new branch', async () => {
      const { user, dialog } = await failOnce();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
      );
      await user.click(await screen.findByRole('button', { name: 'Discard' }));
      await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
      const branches = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(branches).getByText('main'));
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      const bar = document.querySelector('[data-slot=form-bar]') as HTMLElement;
      await user.click(
        await within(bar).findByRole('button', { name: 'Save to new branch' })
      );
      expect(
        await screen.findByRole('dialog', { name: 'Save to a new branch' })
      ).toBeVisible();
      expect(screen.queryByRole('dialog', { name: /was deleted/ })).toBeNull();
      expect(updates).toHaveLength(0);
    });

    it('closes the dialog and the branch-gone toast at once, shows the card while the action runs, then lands on the new branch', async () => {
      let finish: () => void = () => {};
      const action = withAction();
      action.mockImplementationOnce(async ({ name, path, value }) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        created[name] = [{ path, document: value }];
        return { path, document: value };
      });
      const { user, dialog } = await failOnce();
      await user.click(
        within(dialog).getByRole('button', { name: 'Save to new branch' })
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const card = await findCard();
      expect(card).toHaveTextContent('Saving to a new branch');
      expect(card).toHaveTextContent('“Hello!” to feature/news-2');
      await waitFor(() => expect(toastShown()).toBeNull());
      await waitFor(() =>
        expect(screen.getByRole('button', { name: /^Saving/ })).toHaveFocus()
      );
      expect(action).toHaveBeenCalledOnce();
      expect(action.mock.calls[0]?.[0]).toMatchObject({
        name: 'feature/news-2',
        from: undefined,
        path: 'content/posts/hello.mdx',
      });
      await act(async () => finish());
      expect(switchCalls).toEqual(['feature/news-2']);
      expect(
        await screen.findByRole('button', { name: /^Branch: feature\/news-2/ })
      ).toBeVisible();
      await waitFor(() =>
        expect(progressCard()).toHaveTextContent('You’re now on feature/news-2')
      );
      expect(toastShown()).toBeNull();
      expect(
        await screen.findByRole('button', { name: 'Save' })
      ).toHaveAttribute('aria-disabled', 'true');
      expect(updates).toHaveLength(0);
    });

    it('shows the failed card, keeps branch-gone without its toast when the action rejects, and Retry resends the same call', async () => {
      const action = withAction();
      action.mockRejectedValueOnce(new Error('nope'));
      action.mockRejectedValueOnce(new Error('nope again'));
      const { user, dialog } = await failOnce();
      await user.click(
        within(dialog).getByRole('button', { name: 'Save to new branch' })
      );
      const card = await findCard();
      await within(card).findByRole('button', { name: 'Retry save' });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(
        screen.queryByText('Couldn’t make the branch. Try again.')
      ).toBeNull();
      // Outlasts the toast's exit animation, so a dismissed toast is gone.
      await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
      expect(toastShown()).toBeNull();
      expect(
        within(statusBar()).getByText('Save failed: branch no longer exists')
      ).toBeVisible();
      expect(switchCalls).toHaveLength(0);
      await user.click(
        within(card).getByRole('button', { name: 'Retry save' })
      );
      await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
      expect(action.mock.calls[1]?.[0]).toMatchObject({
        name: 'feature/news-2',
        from: undefined,
      });
      await within(await findCard()).findByRole('button', {
        name: 'Retry save',
      });
      await user.click(
        within(progressCard() as HTMLElement).getByRole('button', {
          name: 'Dismiss',
        })
      );
      expect(progressCard()).toBeNull();
      expect(screen.getByRole('button', { name: 'Save' })).toHaveFocus();
      await pressSave(user);
      expect(
        await screen.findByRole('dialog', { name: 'feature/news was deleted' })
      ).toBeVisible();
      expect(updates).toHaveLength(0);
      expect(switchCalls).toHaveLength(0);
    });
  });
});

describe('branch switcher rows and creating a branch', () => {
  const openSwitcher = async () => {
    const user = userEvent.setup();
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    return {
      user,
      dialog: await screen.findByRole('dialog', { name: 'Branches' }),
    };
  };

  const startCreate = async (name = 'cms/x') => {
    const opened = await openSwitcher();
    await opened.user.click(
      await within(opened.dialog).findByRole('button', { name: 'New branch' })
    );
    await opened.user.type(
      within(opened.dialog).getByRole('searchbox', { name: 'New branch name' }),
      name
    );
    return opened;
  };

  const press = (
    dialog: HTMLElement,
    user: ReturnType<typeof userEvent.setup>
  ) =>
    user.click(
      within(dialog).getByRole('button', { name: /^(Create branch|Retry)$/ })
    );

  it('shows a pull request number on its row and finds the branch by it', async () => {
    pullRequestUrls = {
      'feature/news': 'https://github.com/acme/site/pull/482',
      other: 'https://github.com/acme/site/compare/other',
    };
    const { user, dialog } = await openSwitcher();
    await within(dialog).findByText('#482');
    expect(
      within(dialog).queryByText(/^#/, { selector: 'span' })
    ).toHaveTextContent('#482');
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'Search branches' }),
      '#482'
    );
    expect(
      within(dialog)
        .getAllByRole('listitem')
        .map((row) => row.textContent)
    ).toEqual(['feature/news#482']);
  });

  it('makes a branch from the current one and lands on it when it is ready', async () => {
    let ready: () => void = () => {};
    const create = vi.fn(async ({ name }: { name: string; from: string }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    }));
    createBranch = create;
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(within(dialog).getByRole('button', { name: 'Creating' }));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({ name: 'cms/x', from: 'main' });
    expect(
      await within(dialog).findByRole('button', { name: 'Creating' })
    ).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    act(() => ready());
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull()
    );
    expect(screen.getByRole('button', { name: 'Branch: cms/x' })).toBeVisible();
  });

  it('keeps the form with Retry when the branch could not be made, and retries with the same name', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const create = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ name: 'cms/x' });
    createBranch = create;
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    expect(
      await within(dialog).findByText("Couldn't create cms/x. Try again.")
    ).toBeVisible();
    expect(warn).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    await press(dialog, user);
    expect(create).toHaveBeenLastCalledWith({ name: 'cms/x', from: 'main' });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Branch: cms/x' })
      ).toBeVisible()
    );
  });

  it('warns and does not switch when the branch was made but is not ready', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const create = vi.fn(async ({ name }: { name: string; from: string }) => ({
      name,
      ready: Promise.reject(new Error('timed out')),
    }));
    createBranch = create;
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    expect(
      await screen.findByText(
        "cms/x isn't ready yet. It was made. You can switch to it after reloading the page."
      )
    ).toBeVisible();
    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    expect(await screen.findByRole('button', { name: /cms\/x/ })).toBeVisible();
  });

  it('keeps an unready branch unswitchable after creating clears and after a later create', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi.fn(async ({ name }: { name: string; from: string }) =>
      name === 'cms/x'
        ? { name, ready: Promise.reject(new Error('timed out')) }
        : { name }
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByText(/isn't ready yet/);
    const unswitchable = () => {
      const row = within(dialog).getByRole('button', { name: /cms\/x/ });
      expect(row).toHaveAttribute('aria-disabled', 'true');
      expect(row).toHaveTextContent('Reload to switch');
      expect(row).not.toHaveTextContent('Getting ready');
    };
    unswitchable();
    await user.click(within(dialog).getByRole('button', { name: /cms\/x/ }));
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    await user.click(
      within(dialog).getByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/y'
    );
    await press(dialog, user);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Branch: cms/y' })
      ).toBeVisible()
    );
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    const row = within(reopened).getByRole('button', { name: /cms\/x/ });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    await user.click(row);
    expect(screen.getByRole('button', { name: 'Branch: cms/y' })).toBeVisible();
  });

  it('refuses Switch to while an afterSave hook still runs, and switches once it ends', async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    let endAfterSave: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endAfterSave = resolve;
    });
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(readAnyFormDirty()).toBe(false);
    const formId = toFormId('content/posts/hello.mdx');

    act(() => ready());
    await user.click(
      await screen.findByRole('button', { name: 'Switch to cms/x' })
    );
    expect(
      screen.getByRole('button', { name: /^Branch: feature\/news/ })
    ).toBeVisible();
    expect(
      await screen.findByText('Wait for the save to finish.')
    ).toBeVisible();
    expect(useFormStore.getState().forms[formId]).toBeDefined();
    expect(useFormStore.getState().saves[formId]?.phase).toBe('saving');

    act(() => endAfterSave());
    await waitFor(() =>
      expect(useFormStore.getState().saves[formId]?.phase).toBe('saved')
    );
    await waitFor(() =>
      expect(screen.queryByText('Wait for the save to finish.')).toBeNull()
    );
    await user.click(screen.getByRole('button', { name: 'Switch to cms/x' }));
    expect(screen.getByRole('button', { name: 'Branch: cms/x' })).toBeVisible();
  });

  it('says to wait for the save, not to save, when Switch to is pressed while the write runs', async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    holdUpdates = true;
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(releaseUpdate).toBeDefined());
    expect(readAnyFormDirty()).toBe(true);

    act(() => ready());
    await user.click(
      await screen.findByRole('button', { name: 'Switch to cms/x' })
    );
    expect(
      await screen.findByText('Wait for the save to finish.')
    ).toBeVisible();
    expect(screen.queryByText('Save or discard your changes first')).toBeNull();
    act(() => releaseUpdate?.());
  });

  it("shows a blocked note's Switch to reason once", async () => {
    useUnprotectedBranch();
    window.location.hash = '#/collections/post/content%2Fposts%2Fhello.mdx';
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await user.type(await screen.findByLabelText(/^Title\b/), '!');
    act(() => ready());
    await screen.findByRole('button', { name: 'Switch to cms/x' });
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(reopened).findByRole('button', { name: 'Switch to cms/x' })
    );

    expect(
      within(reopened).getAllByText('Save or discard your changes first')
    ).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: /^Branch: feature\/news/ })
    ).toBeVisible();
  });

  it('holds the auto-switch to a ready branch until the running save ends', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    const formId = toFormId('content/posts/hello.mdx');
    act(() =>
      useFormStore.getState().setSavePhase(formId, { phase: 'saving' })
    );
    act(() => ready());
    expect(await within(dialog).findByText(/cms\/x is ready/)).toBeVisible();
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();

    act(() => useFormStore.getState().setSavePhase(formId, { phase: 'saved' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Branch: cms/x' })
      ).toBeVisible()
    );
    expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull();
  });

  it('drops the held auto-switch when the pop-up closes, leaving Switch to in the toast', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    const formId = toFormId('content/posts/hello.mdx');
    act(() =>
      useFormStore.getState().setSavePhase(formId, { phase: 'saving' })
    );
    act(() => ready());
    await within(dialog).findByText(/cms\/x is ready/);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => useFormStore.getState().setSavePhase(formId, { phase: 'saved' }));

    const switchTo = await screen.findByRole('button', {
      name: 'Switch to cms/x',
    });
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    await user.click(switchTo);
    expect(screen.getByRole('button', { name: 'Branch: cms/x' })).toBeVisible();
  });

  it('offers Switch in a toast when the pop-up was closed while the branch was made', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => ready());
    expect(await screen.findByText('cms/x is ready')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Switch to cms/x' }));
    expect(screen.getByRole('button', { name: 'Branch: cms/x' })).toBeVisible();
  });

  it('shows an error toast with Retry when the branch could not be made while the pop-up is closed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: (cause: Error) => void = () => {};
    const create = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          })
      )
      .mockResolvedValueOnce({ name: 'cms/x' });
    createBranch = create;
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => fail(new Error('offline')));
    expect(await screen.findByText("Couldn't create cms/x")).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(create).toHaveBeenLastCalledWith({ name: 'cms/x', from: 'main' });
  });

  it('shows each branch its own unsaved count, and none once the edits are discarded', async () => {
    localStorage.setItem(
      draftKey(toFormId('content/posts/hello.mdx'), undefined, 'other'),
      JSON.stringify({
        version: 3,
        values: { title: 'Kept' },
        baseline: { title: 'Hello' },
      })
    );
    localStorage.setItem(
      draftKey(toFormId('content/posts/breaking.mdx'), undefined, 'other'),
      JSON.stringify({
        version: 3,
        values: { title: 'Kept' },
        baseline: { title: 'Breaking' },
      })
    );
    const { dialog } = await openSwitcher();
    const other = await within(dialog).findByRole('button', { name: /^other/ });
    expect(other).toHaveTextContent('2 unsaved');
    expect(
      within(dialog).getByRole('button', { name: /^main/ })
    ).not.toHaveTextContent('unsaved');
  });

  it('stays on the branch it started on, and toasts, when the branch changed while it was made', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      await within(dialog).findByRole('button', { name: /^other/ })
    );
    await user.click(screen.getByRole('button', { name: /^Branch: other/ }));
    act(() => ready());
    expect(await screen.findByText('cms/x is ready')).toBeVisible();
    expect(
      screen.getByRole('button', { name: /^Branch: other/ })
    ).toBeVisible();
  });

  it('lands on the new branch when it started from the default branch while on another one', async () => {
    const create = vi.fn(async ({ name }: { name: string; from: string }) => ({
      name,
    }));
    createBranch = create;
    const first = await openSwitcher();
    await first.user.click(
      await within(first.dialog).findByRole('button', { name: /^other/ })
    );
    await first.user.click(
      screen.getByRole('button', { name: /^Branch: other/ })
    );
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await first.user.click(
      within(dialog).getByRole('button', { name: 'New branch' })
    );
    await first.user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    await first.user.click(
      within(
        within(dialog).getByRole('radiogroup', { name: 'Start from' })
      ).getByRole('radio', { name: /^main/ })
    );
    await press(dialog, first.user);
    expect(create).toHaveBeenCalledWith({ name: 'cms/x', from: 'main' });
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Branch: cms/x' })
      ).toBeVisible()
    );
  });

  const openDocument = async (user: ReturnType<typeof userEvent.setup>) => {
    window.location.hash = '#/collections/post';
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: /hello\.mdx/ }));
    return screen.findByLabelText(/^Title\b/);
  };

  it("counts the current branch's dirty form, and drops the badge once the edit is undone", async () => {
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.type(title, '!');
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(dialog).findByRole('button', { name: /^main/ })
    ).toHaveTextContent('1 unsaved');
    await user.keyboard('{Escape}');
    await user.click(title);
    await user.keyboard('{Backspace}');
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const again = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(again).findByRole('button', { name: /^main/ })
    ).not.toHaveTextContent('unsaved');
  });

  it('keeps New branch off while the list loads, and Create branch off with unsaved changes', async () => {
    const user = userEvent.setup();
    let release: () => void = () => {};
    heldDefault = new Promise<void>((resolve) => {
      release = resolve;
    });
    createBranch = async ({ name }) => ({ name });
    const title = await openDocument(user);
    await user.click(screen.getByRole('button', { name: 'Branches' }));
    const loading = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      within(loading).getByRole('button', { name: 'New branch' })
    ).toBeDisabled();
    release();
    await within(loading).findByRole('button', { name: /^main/ });
    await user.keyboard('{Escape}');
    await user.type(title, '!');
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      within(dialog).getByText('Save or discard your changes first')
    ).toBeVisible();
    await user.click(
      within(dialog).getByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    expect(
      within(dialog).getByRole('button', { name: 'Create branch' })
    ).toBeDisabled();
  });

  it('stays put and toasts when a form became dirty while the branch was made', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    await press(dialog, user);
    fireEvent.change(title, { target: { value: 'Hello!' } });
    act(() => ready());
    expect(await within(dialog).findByText('cms/x is ready')).toBeVisible();
    expect(document.querySelectorAll('[data-sonner-toast]')).toHaveLength(0);
    const switchButton = within(dialog).getByRole('button', {
      name: 'Switch to cms/x',
    });
    await user.click(switchButton);
    const note = dialog.querySelector(
      '[data-slot="branch-outcome-note"]'
    ) as HTMLElement;
    expect(
      within(dialog).getAllByText('Save or discard your changes first')
    ).toHaveLength(1);
    expect(within(note).getByText('cms/x is ready')).toBeVisible();
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
  });

  it('refuses Switch in the ready toast, and a Retry, while a form is dirty', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => ready());
    await screen.findByText('cms/x is ready');
    await user.type(title, '!');
    await user.click(screen.getByRole('button', { name: 'Switch to cms/x' }));
    expect(
      await screen.findByText('Save or discard your changes first')
    ).toBeVisible();
    expect(screen.getByRole('button', { name: /^Branch: main/ })).toBeVisible();
  });

  it("reads no other branch's drafts while the switcher is closed", async () => {
    localStorage.setItem(
      draftKey(toFormId('content/posts/hello.mdx'), undefined, 'other'),
      JSON.stringify({
        version: 3,
        values: { title: 'Kept' },
        baseline: { title: 'Hello' },
      })
    );
    const read = vi.spyOn(window.localStorage, 'getItem');
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.type(title, '!');
    const touched = () =>
      read.mock.calls.some(([key]) => String(key).includes('@@other'));
    expect(touched()).toBe(false);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await within(dialog).findByRole('button', { name: /^other/ });
    await waitFor(() => expect(touched()).toBe(true));
    read.mockRestore();
  });

  const failWhileClosed = async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rejects: ((cause: Error) => void)[] = [];
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(
      () =>
        new Promise((_resolve, reject) => {
          rejects.push(reject);
        })
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => rejects[0](new Error('offline')));
    await screen.findByText("Couldn't create cms/x");
    return { user, rejects };
  };

  const toasts = () => document.querySelectorAll('[data-sonner-toast]');

  it('takes the failure toast back when the switcher reopens and shows the note instead', async () => {
    const { user } = await failWhileClosed();
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(dialog).findByText("Couldn't create cms/x. Try again.")
    ).toBeVisible();
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  it('keeps the typed name and the form when the form create fails while the switcher is closed', async () => {
    const { user } = await failWhileClosed();
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(dialog).findByRole('searchbox', { name: 'New branch name' })
    ).toHaveValue('cms/x');
  });

  it('takes the failure toast back after the failed form create is emptied and the switcher closed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
      Promise.reject(new Error('offline'))
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByText(/Couldn't create cms\/x\. Try/);
    await user.click(
      within(dialog).getByRole('button', { name: 'Clear name' })
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(reopened).findByText(/Couldn't create cms\/x\. Try/)
    ).toBeVisible();
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  it('retries from the note, and focuses the search box only when the retry started', async () => {
    const { user, rejects } = await failWhileClosed();
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'Retry' })
    );
    await waitFor(() => expect(rejects).toHaveLength(2));
    expect(createBranch).toHaveBeenLastCalledWith({
      name: 'cms/x',
      from: 'main',
    });
    expect(await within(dialog).findByText('Creating cms/x…')).toBeVisible();
    act(() => rejects[1](new Error('offline')));
    expect(
      await within(dialog).findByText("Couldn't create cms/x. Try again.")
    ).toBeVisible();
    await waitFor(() => expect(toasts()).toHaveLength(0));
  });

  it('sends no toast for a ready note once you switched to its branch from the list', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => ready());
    await screen.findByText('cms/x is ready');
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const open = await screen.findByRole('dialog', { name: 'Branches' });
    await waitFor(() => expect(toasts()).toHaveLength(0));
    const row = (
      await within(open).findAllByRole('button', { name: /cms\/x/ })
    ).find((button) => !/Switch to/.test(button.textContent ?? ''));
    if (!row) throw new Error('no cms/x row');
    await user.click(row);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Branch: cms/x' })
      ).toBeVisible()
    );
    if (screen.queryByRole('dialog', { name: 'Branches' })) {
      await user.keyboard('{Escape}');
    }
    await act(async () => {});
    await waitFor(() => expect(toasts()).toHaveLength(0), { timeout: 3000 });
  });

  it('keeps a failure toast gone after its own Dismiss when the failure first showed in the form', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: () => void = () => {};
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(
      () =>
        new Promise((_resolve, reject) => {
          fail = () => reject(new Error('offline'));
        })
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    act(() => fail());
    expect(
      await within(dialog).findByText("Couldn't create cms/x. Try again.")
    ).toBeVisible();
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    const sent = (await screen.findByText("Couldn't create cms/x")).closest(
      '[data-slot=toast]'
    ) as HTMLElement;
    await user.click(within(sent).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toasts()).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const again = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(again).queryByText(/Couldn't create cms\/x/)).toBeNull();
    await user.click(
      within(again).getByRole('button', { name: 'Close branches' })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull()
    );
    expect(toasts()).toHaveLength(0);
  });

  it('keeps a ready outcome as the note after its toast closes by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finish: () => void = () => {};
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(
      ({ name }) =>
        new Promise((resolve) => {
          finish = () => resolve({ name });
        })
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => finish());
    expect(await screen.findByText('cms/x is ready')).toBeVisible();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    await waitFor(() => expect(toasts()).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const again = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(again).getByText('cms/x is ready')).toBeVisible();
  });

  it('keeps a failure toast gone after its own Dismiss, also once the switcher opens and closes', async () => {
    const { user } = await failWhileClosed();
    const toast = screen
      .getByText("Couldn't create cms/x")
      .closest('[data-slot=toast]') as HTMLElement;
    await user.click(within(toast).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(toasts()).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(dialog).queryByText(/Couldn't create cms\/x/)).toBeNull();
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull()
    );
    expect(toasts()).toHaveLength(0);
    expect(screen.queryByText("Couldn't create cms/x")).toBeNull();
  });

  it('sends one toast when the switcher closes with the note, and none after Dismiss', async () => {
    const { user } = await failWhileClosed();
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'Dismiss' })
    );
    expect(
      within(dialog).getByRole('searchbox', { name: 'Search branches' })
    ).toHaveFocus();
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await waitFor(() => expect(toasts()).toHaveLength(0));
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const again = await screen.findByRole('dialog', { name: 'Branches' });
    expect(within(again).queryByText(/Couldn't create cms\/x/)).toBeNull();
  });

  it.each([
    ['desktop', false],
    ['phone sheet', true],
  ] as const)(
    'ArrowDown in the New branch name field stays in the field (%s)',
    async (_tier, phone) => {
      createBranch = async ({ name }) => ({ name });
      if (phone) phoneTier();
      const { user, dialog } = await startCreate('cms/a');
      const name = within(dialog).getByRole('searchbox', {
        name: 'New branch name',
      });
      await user.keyboard('{ArrowDown}');
      expect(name).toHaveFocus();
    }
  );

  describe.each([
    ['desktop', false],
    ['phone sheet', true],
  ] as const)('a form create that failed while closed (%s)', (_tier, phone) => {
    const failThenRetry = async (end: 'ready' | 'unready') => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      if (phone) phoneTier();
      window.location.hash = '#/screens/branch-action';
      let failFirst: () => void = () => {};
      let finish: () => void = () => {};
      createBranch = vi
        .fn<NonNullable<BranchSource['create']>>()
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              failFirst = () => reject(new Error('offline'));
            })
        )
        .mockImplementation(
          ({ name }) =>
            new Promise((resolve) => {
              finish = () =>
                resolve({
                  name,
                  ready:
                    end === 'ready'
                      ? Promise.resolve()
                      : Promise.reject(new Error('late')),
                });
            })
        );
      const { user, dialog } = await startCreate('cms/a');
      await press(dialog, user);
      await user.keyboard('{Escape}');
      act(() => failFirst());
      await screen.findByText("Couldn't create cms/a");
      return { user, finish: () => act(() => finish()) };
    };

    it.each(['ready', 'unready'] as const)(
      'resets the form when the note Retry ends %s, and never shows "already exists"',
      async (end) => {
        const { user, finish } = await failThenRetry(end);
        await user.click(screen.getByRole('button', { name: /^Branch:/ }));
        const dialog = await screen.findByRole('dialog', { name: 'Branches' });
        const name = await within(dialog).findByRole('searchbox', {
          name: 'New branch name',
        });
        expect(name).toHaveValue('cms/a');
        await user.click(
          await within(dialog).findByRole('button', { name: 'Retry' })
        );
        finish();
        if (end === 'ready') {
          expect(
            await screen.findByRole('button', { name: 'Branch: cms/a' })
          ).toBeVisible();
        } else {
          expect(
            await within(dialog).findByText(/cms\/a isn't ready yet/)
          ).toBeVisible();
          expect(
            within(dialog).queryByRole('form', { name: 'New branch form' })
          ).toBeNull();
        }
        expect(screen.queryByText(/already exists/)).toBeNull();
      }
    );

    it('resets the hidden form when the toast Retry ends ready, so reopening shows the list', async () => {
      const { user, finish } = await failThenRetry('ready');
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      finish();
      expect(await screen.findByText('cms/a is ready')).toBeVisible();
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      expect(
        await within(dialog).findByRole('button', { name: 'New branch' })
      ).toBeVisible();
      expect(
        within(dialog).queryByRole('form', { name: 'New branch form' })
      ).toBeNull();
    });

    it('keeps a different typed name and shows the ready outcome beside it when the toast Retry ends', async () => {
      const { user, finish } = await failThenRetry('ready');
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      const name = await within(dialog).findByRole('searchbox', {
        name: 'New branch name',
      });
      await user.clear(name);
      await user.type(name, 'cms/b');
      await user.keyboard('{Escape}');
      await user.click(await screen.findByRole('button', { name: 'Retry' }));
      finish();
      expect(await screen.findByText('cms/a is ready')).toBeVisible();
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Branches' });
      expect(
        await within(reopened).findByRole('searchbox', {
          name: 'New branch name',
        })
      ).toHaveValue('cms/b');
      expect(await within(reopened).findByText('cms/a is ready')).toBeVisible();
    });
  });

  it.each([
    [
      'hit its deadline',
      new BranchCreateError('no answer', 'timeout'),
      "Couldn't create cms/x. Check your connection, then retry. It may still have been made, so reload to check.",
      true,
    ],
    [
      'was refused because the name is taken',
      new BranchCreateError('conflict', 'exists'),
      'A branch called cms/x already exists. Reload to see it.',
      false,
    ],
    [
      'failed with the server saying something long',
      new Error('<html>502 Bad Gateway</html>'),
      "Couldn't create cms/x. Try again.",
      true,
    ],
    [
      'needed a new sign-in',
      new AuthError('expired'),
      "Couldn't create cms/x. Sign in again to create a branch.",
      false,
    ],
    [
      'was refused for lack of access',
      new BranchCreateError('403', 'forbidden'),
      "Couldn't create cms/x. You don't have permission to create branches.",
      false,
    ],
    [
      'could not reach the sign-in service',
      new AuthError('network'),
      "Couldn't create cms/x. Can't reach the sign-in service. Try again.",
      true,
    ],
    [
      'was refused because of the branch name',
      new BranchCreateError('422', 'refused'),
      "Couldn't create cms/x. This branch name was refused.",
      false,
    ],
    [
      'failed for an unknown reason',
      new Error('offline'),
      "Couldn't create cms/x. Try again.",
      true,
    ],
  ])(
    'says the right thing and offers Retry only when it can help when the create %s',
    async (_label, cause, words, retry) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
        Promise.reject(cause)
      );
      const { user, dialog } = await startCreate();
      await press(dialog, user);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent(words);
      expect(
        within(dialog).queryByRole('button', { name: 'Retry' }) !== null
      ).toBe(retry);
      await user.click(
        within(dialog).getByRole('button', { name: 'Close branches' })
      );
      await screen.findByText("Couldn't create cms/x");
      expect(screen.queryByRole('button', { name: 'Retry' }) !== null).toBe(
        retry
      );
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Branches' });
      expect(await within(reopened).findByRole('alert')).toHaveTextContent(
        words
      );
      expect(
        within(reopened).queryByRole('button', { name: 'Retry' }) !== null
      ).toBe(retry);
    }
  );

  it('disables Create branch for a name the server said is taken until the name changes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
      Promise.reject(new BranchCreateError('conflict', 'exists'))
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByText(/already exists/);
    const create = within(dialog).getByRole('button', {
      name: 'Create branch',
    });
    expect(create).toBeDisabled();
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      '2'
    );
    expect(
      within(dialog).getByRole('button', { name: 'Create branch' })
    ).toBeEnabled();
    expect(createBranch).toHaveBeenCalledTimes(1);
  });

  it('moves focus to the name field when a failure disables the focused Create branch', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
      Promise.reject(new BranchCreateError('conflict', 'exists'))
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByText(/already exists/);
    expect(
      within(dialog).getByRole('searchbox', { name: 'New branch name' })
    ).toHaveFocus();
  });

  it.each([
    ['exists', new BranchCreateError('conflict', 'exists')],
    ['refused', new BranchCreateError('422', 'refused')],
  ])(
    'keeps Create branch off for the same name after a %s failure, even after closing and reopening',
    async (_label, cause) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
        Promise.reject(cause)
      );
      const { user, dialog } = await startCreate();
      await press(dialog, user);
      await within(dialog).findByRole('alert');
      expect(
        within(dialog).getByRole('button', { name: 'Create branch' })
      ).toBeDisabled();
      await user.keyboard('{Escape}');
      await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Branches' });
      const name = await within(reopened).findByRole('searchbox', {
        name: 'New branch name',
      });
      expect(name).toHaveValue('cms/x');
      expect(
        within(reopened).getByRole('button', { name: 'Create branch' })
      ).toBeDisabled();
      await user.type(name, '2');
      expect(
        within(reopened).getByRole('button', { name: 'Create branch' })
      ).toBeEnabled();
    }
  );

  it('keeps Create branch off for a name refused while the switcher was closed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rejects: ((cause: Error) => void)[] = [];
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(
      () =>
        new Promise((_resolve, reject) => {
          rejects.push(reject);
        })
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => rejects[0](new BranchCreateError('conflict', 'exists')));
    await screen.findByText("Couldn't create cms/x");
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    const name = await within(reopened).findByRole('searchbox', {
      name: 'New branch name',
    });
    expect(name).toHaveValue('cms/x');
    expect(
      within(reopened).getByRole('button', { name: 'Create branch' })
    ).toBeDisabled();
    expect(within(reopened).getAllByRole('alert').pop()).toHaveTextContent(
      'A branch called cms/x already exists. Reload to see it.'
    );
    await user.type(name, '{Enter}');
    expect(createBranch).toHaveBeenCalledTimes(1);
  });

  it('lets the same name be tried again after reopening once a sign-in failure is over', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
      Promise.reject(new AuthError('expired'))
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByRole('alert');
    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    await within(reopened).findByRole('searchbox', { name: 'New branch name' });
    expect(
      within(reopened).getByRole('button', { name: 'Create branch' })
    ).toBeEnabled();
  });

  it.each([
    ['sign-in', new AuthError('expired')],
    ['permission', new BranchCreateError('403', 'forbidden')],
    ['sign-in service', new AuthError('network')],
    ['timeout', new BranchCreateError('late', 'timeout')],
  ])(
    'leaves Create branch on for the same name after a %s failure',
    async (_label, cause) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
        Promise.reject(cause)
      );
      const { user, dialog } = await startCreate();
      await press(dialog, user);
      await within(dialog).findByRole('alert');
      expect(
        within(dialog).getByRole('button', { name: /^(Create branch|Retry)$/ })
      ).toBeEnabled();
    }
  );

  it('keeps a taken name blocked after another create ended ready', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new BranchCreateError('conflict', 'exists'))
      .mockImplementation(async ({ name }) => ({ name }));
    window.location.hash = '#/screens/branch-action';
    const { user, dialog } = await startCreate('cms/taken');
    await press(dialog, user);
    await within(dialog).findByText(/already exists/);
    const name = within(dialog).getByRole('searchbox', {
      name: 'New branch name',
    });
    await user.clear(name);
    await user.type(name, 'cms/new');
    await press(dialog, user);
    await screen.findByRole('button', { name: 'Branch: cms/new' });
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(reopened).findByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(reopened).getByRole('searchbox', { name: 'New branch name' }),
      'cms/taken'
    );
    expect(
      within(reopened).getByRole('button', { name: 'Create branch' })
    ).toBeDisabled();
  });

  it('keeps validating the name after a create ended ready', async () => {
    createBranch = async ({ name }) => ({ name, ready: Promise.resolve() });
    const { user, dialog } = await startCreate('cms/z');
    await press(dialog, user);
    await user.click(
      await screen.findByRole('button', { name: 'Branch: cms/z' })
    );
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(reopened).findByRole('button', { name: 'New branch' })
    );
    const name = within(reopened).getByRole('searchbox', {
      name: 'New branch name',
    });
    await user.type(name, 'cms/z');
    expect(await within(reopened).findByRole('alert')).toHaveTextContent(
      /already exists/
    );
    expect(
      within(reopened).getByRole('button', { name: 'Create branch' })
    ).toBeDisabled();
  });

  it('does not pull focus from the top bar Search when a create ends in the maximised view', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let finish: () => void = () => {};
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(
      ({ name }) =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ name, ready: Promise.reject(new Error('late')) });
        })
    );
    const { user, dialog } = await startCreate();
    await user.click(within(dialog).getByRole('button', { name: 'Maximise' }));
    await screen.findByRole('button', { name: 'Restore' });
    const frame = globalThis.document.querySelector<HTMLElement>(
      '[data-slot="branch-maximised"]'
    );
    if (!frame) throw new Error('no maximised view');
    await press(frame, user);
    const search = await screen.findByRole('button', { name: /Search/ });
    search.focus();
    expect(search).toHaveFocus();
    act(() => finish());
    expect(
      await within(frame).findByText(/cms\/x isn't ready yet/)
    ).toBeVisible();
    await act(async () => {});
    expect(search).toHaveFocus();
  });

  it('never shows "already exists" while a form create ends ready', async () => {
    createBranch = async ({ name }) => ({ name, ready: Promise.resolve() });
    const { user, dialog } = await startCreate();
    const seen: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          seen.push(node.textContent ?? '');
        }
      }
    });
    observer.observe(globalThis.document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    await press(dialog, user);
    await screen.findByRole('button', { name: 'Branch: cms/x' });
    await act(async () => {});
    observer.disconnect();
    expect(seen.filter((text) => /already exists/.test(text))).toEqual([]);
  });

  it('keeps the toast when Retry is pressed after the provider lost its create', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.location.hash = '#/screens/branch-action';
    createBranch = vi.fn<NonNullable<BranchSource['create']>>(() =>
      Promise.reject(new Error('offline'))
    );
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await within(dialog).findByText(/Couldn't create cms\/x\. Try/);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    act(() => dropCreate());
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText("Couldn't create cms/x")).toBeVisible();
  });

  it('leaves focus on the field you clicked when you dismiss the pop-up by clicking outside', async () => {
    const { user } = await openSwitcher();
    const outside = screen.getAllByRole('button', {
      name: 'Toggle Sidebar',
    })[0];
    await user.click(outside);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Branches' })).toBeNull()
    );
    expect(outside).toHaveFocus();
  });

  it('sends the toast again when the switcher closes with the note still held', async () => {
    const { user } = await failWhileClosed();
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    await screen.findByRole('dialog', { name: 'Branches' });
    await waitFor(() => expect(toasts()).toHaveLength(0));
    await user.keyboard('{Escape}');
    expect(await screen.findByText("Couldn't create cms/x")).toBeVisible();
    expect(toasts()).toHaveLength(1);
  });

  it('keeps the failure toast when Retry is refused for unsaved edits, and retries once they are saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const create = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(() => {}));
    createBranch = create;
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    await user.type(title, '!');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByText("Couldn't create cms/x")).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(create).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      await within(reopened).findByText(/Couldn't create cms\/x/)
    ).toBeVisible();
    await user.click(
      within(reopened).getByRole('button', { name: 'Close branches' })
    );
    await user.clear(title);
    await user.type(title, 'Hello');
    await waitFor(() => expect(readAnyFormDirty()).toBe(false));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByText("Couldn't create cms/x")).toBeNull()
    );
  });

  it('shows one unsaved-changes warning however often a refused Retry or Switch to is pressed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let ready: () => void = () => {};
    createBranch = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async ({ name }) => ({
        name,
        ready: new Promise<void>((resolve) => {
          ready = resolve;
        }),
      }));
    const user = userEvent.setup();
    const title = await openDocument(user);
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(
      await within(dialog).findByRole('button', { name: 'New branch' })
    );
    await user.type(
      within(dialog).getByRole('searchbox', { name: 'New branch name' }),
      'cms/x'
    );
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    await user.type(title, '!');
    const retry = screen.getByRole('button', { name: 'Retry' });
    await user.click(retry);
    await user.click(retry);
    await user.click(retry);
    const warnings = () =>
      screen.queryAllByText('Save or discard your changes first');
    await waitFor(() => expect(warnings()).toHaveLength(1));
    await user.clear(title);
    await user.type(title, 'Hello');
    await waitFor(() => expect(readAnyFormDirty()).toBe(false));
    await user.click(await screen.findByRole('button', { name: 'Retry' }));
    act(() => ready());
    await screen.findByText('cms/x is ready');
    await user.type(title, '!');
    const switchTo = screen.getByRole('button', { name: 'Switch to cms/x' });
    await user.click(switchTo);
    await user.click(switchTo);
    await user.click(switchTo);
    await waitFor(() => expect(warnings()).toHaveLength(1));
  });

  it('shows one wait warning however often Retry is pressed while another create runs', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(() => new Promise(() => {}));
    window.location.hash = '#/screens/branch-action';
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    act(() => createDirect('cms/y', 'main'));
    const retry = screen.getByRole('button', { name: 'Retry' });
    await user.click(retry);
    await user.click(retry);
    await user.click(retry);
    await waitFor(() =>
      expect(
        screen.getAllByText('Wait for cms/y to finish first')
      ).toHaveLength(1)
    );
    expect(screen.getByText("Couldn't create cms/x")).toBeVisible();
  });

  describe('a create started from the note while the New branch form is open', () => {
    type Outcome = 'ready' | 'unready' | 'failed';
    const settle = (end: Outcome, name: string) =>
      end === 'failed'
        ? Promise.reject(new Error('again'))
        : Promise.resolve({
            name,
            ready:
              end === 'ready'
                ? Promise.resolve()
                : Promise.reject(new Error('late')),
          });

    const noteRetry = async (
      end: Outcome,
      options: { typed?: string; phone?: boolean; third?: Outcome } = {}
    ) => {
      const { typed = 'cms/b', phone = false, third = 'ready' } = options;
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      if (phone) phoneTier();
      window.location.hash = '#/screens/branch-action';
      let finish: () => void = () => {};
      let failFirst: () => void = () => {};
      createBranch = vi
        .fn<NonNullable<BranchSource['create']>>()
        .mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              failFirst = () => reject(new Error('offline'));
            })
        )
        .mockImplementationOnce(
          ({ name }) =>
            new Promise((resolve, reject) => {
              finish = () => {
                void settle(end, name).then(resolve, reject);
              };
            })
        )
        .mockImplementation(({ name }) => settle(third, name));
      const first = await startCreate('cms/a');
      await press(first.dialog, first.user);
      if (phone) await first.user.keyboard('{Escape}');
      else {
        await first.user.click(
          within(first.dialog).getByRole('button', { name: 'Close branches' })
        );
      }
      act(() => failFirst());
      await screen.findByText("Couldn't create cms/a");
      const { user } = first;
      await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await within(dialog).findByText(/Couldn't create cms\/a\. Try/);
      const open = within(dialog).queryByRole('button', {
        name: 'New branch',
      });
      if (open) await user.click(open);
      const name = within(dialog).getByRole('searchbox', {
        name: 'New branch name',
      });
      await user.clear(name);
      if (typed !== '') await user.type(name, typed);
      await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
      // Ends the create, then waits for the wait line to go: a state change that follows the end.
      const ended = async () => {
        act(() => finish());
        await waitFor(() =>
          expect(
            within(dialog).queryByText('Wait for cms/a to finish first')
          ).toBeNull()
        );
        await act(async () => {});
      };
      return { user, dialog, name, ended };
    };
    const tiers = [
      ['desktop', false],
      ['phone sheet', true],
    ] as const;

    it.each(tiers)(
      'does not make the form busy or touch what was typed, and shows the running create (%s)',
      async (_tier, phone) => {
        const { dialog, name } = await noteRetry('ready', { phone });
        expect(name).not.toHaveAttribute('readonly');
        expect(name).toHaveValue('cms/b');
        expect(within(dialog).getByText('Creating cms/a…')).toBeVisible();
        expect(
          within(dialog).getByRole('button', { name: 'Create branch' })
        ).toBeDisabled();
        expect(
          within(dialog).getByText('Wait for cms/a to finish first')
        ).toBeVisible();
      }
    );

    describe.each(tiers)('when the create ends (%s)', (_tier, phone) => {
      it('puts focus in the search box when the outcome note closes the focused empty form', async () => {
        const { dialog, name, ended } = await noteRetry('unready', {
          typed: '',
          phone,
        });
        name.focus();
        await ended();
        expect(
          await within(dialog).findByText(/cms\/a isn't ready yet/)
        ).toBeVisible();
        await waitFor(() =>
          expect(
            within(dialog).getByRole('searchbox', { name: 'Search branches' })
          ).toHaveFocus()
        );
      });

      it.each([
        ['ready', 'cms/a is ready'],
        ['unready', /cms\/a isn't ready yet/],
        ['failed', /Couldn't create cms\/a\. Try/],
      ] as const)(
        'keeps the typed name, the form and the branch when it ends %s, and shows the note once the form closes',
        async (end, note) => {
          const { user, dialog, name, ended } = await noteRetry(end, {
            phone,
          });
          await ended();
          expect(name).toHaveValue('cms/b');
          expect(screen.getByRole('dialog', { name: 'Branches' })).toBe(dialog);
          expect(
            within(dialog).getByRole('form', { name: 'New branch form' })
          ).toBeVisible();
          expect(switchCalls).toEqual([]);
          await user.click(
            within(dialog).getByRole('button', { name: 'Back to branches' })
          );
          expect(await within(dialog).findByText(note)).toBeVisible();
          expect(
            screen.getByRole('button', { name: /^Branch: main/, hidden: true })
          ).toBeInTheDocument();
        }
      );
    });

    it.each([
      ['ready', 'cms/a is ready'],
      ['unready', /cms\/a isn't ready yet/],
    ] as const)(
      'resets the form and shows the outcome when a typed name equals the create that ends %s',
      async (end, note) => {
        const { dialog, ended } = await noteRetry(end, { typed: 'cms/a' });
        await ended();
        expect(
          within(dialog).queryByRole('form', { name: 'New branch form' })
        ).toBeNull();
        if (end === 'unready') {
          expect(await within(dialog).findByText(note)).toBeVisible();
        }
      }
    );

    it('keeps a typed name equal to the create that ends failed', async () => {
      const { dialog, name, ended } = await noteRetry('failed', {
        typed: 'cms/a',
      });
      await ended();
      expect(name).toHaveValue('cms/a');
      expect(
        within(dialog).getByRole('form', { name: 'New branch form' })
      ).toBeVisible();
      expect(
        await within(dialog).findByText(/Couldn't create cms\/a\. Try/)
      ).toBeVisible();
    });

    it('drops a held ready outcome when the form create switches the editor', async () => {
      const { user, dialog, ended } = await noteRetry('ready', {
        third: 'ready',
      });
      await ended();
      await user.click(
        within(dialog).getByRole('button', { name: 'Create branch' })
      );
      await screen.findByRole('button', { name: 'Branch: cms/b' });
      await act(async () => {});
      expect(screen.queryByText('cms/a is ready')).toBeNull();
    });

    it.each([
      ['unready', /cms\/b isn't ready yet/],
      ['failed', /Couldn't create cms\/b/],
    ] as const)(
      'shows the new create when it ends %s, not the older held outcome',
      async (third, note) => {
        const { user, dialog, ended } = await noteRetry('ready', { third });
        await ended();
        await user.click(
          within(dialog).getByRole('button', { name: 'Create branch' })
        );
        expect(await within(dialog).findByText(note)).toBeVisible();
        if (third === 'failed') {
          await user.click(
            within(dialog).getByRole('button', { name: 'Back to branches' })
          );
        }
        await act(async () => {});
        expect(screen.queryByText('cms/a is ready')).toBeNull();
      }
    );

    it('shows the held outcome when the name is emptied, keeps the form open and focused, and lets a new name be typed', async () => {
      const { user, dialog, name, ended } = await noteRetry('ready');
      await ended();
      await user.clear(name);
      expect(await within(dialog).findByText('cms/a is ready')).toBeVisible();
      expect(
        within(dialog).getByRole('form', { name: 'New branch form' })
      ).toBeVisible();
      expect(name).toHaveFocus();
      await user.type(name, 'cms/c');
      expect(name).toHaveValue('cms/c');
    });

    it('shows the newest failure, not an older held outcome, when a later create fails', async () => {
      const { user, dialog, ended } = await noteRetry('ready', {
        third: 'failed',
      });
      await ended();
      act(() => createDirect('cms/z', 'main'));
      expect(
        await within(dialog).findByText(/Couldn't create cms\/z/)
      ).toBeVisible();
      await user.click(
        within(dialog).getByRole('button', { name: 'Back to branches' })
      );
      expect(within(dialog).getByText(/Couldn't create cms\/z/)).toBeVisible();
      expect(screen.queryByText('cms/a is ready')).toBeNull();
    });

    it('opens the next time as the list after a note-started create switched with an empty form', async () => {
      const { user, ended } = await noteRetry('ready', { typed: '' });
      await ended();
      await screen.findByRole('button', { name: 'Branch: cms/a' });
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Branches' });
      expect(
        within(reopened).queryByRole('form', { name: 'New branch form' })
      ).toBeNull();
      expect(
        within(reopened).getByRole('button', { name: 'New branch' })
      ).toBeVisible();
    });
  });

  it('resets a form that started the create even when the provider renamed the branch', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    createBranch = async ({ name }) => ({
      name: `${name}-1`,
      ready: Promise.reject(new Error('late')),
    });
    const { user, dialog } = await startCreate('foo');
    await press(dialog, user);
    await within(dialog).findByText(/foo-1 isn't ready yet/);
    await user.click(
      within(dialog).getByRole('button', { name: 'New branch' })
    );
    expect(
      within(dialog).getByRole('searchbox', { name: 'New branch name' })
    ).toHaveValue('');
  });

  describe('refusals and outcomes clear once their cause is gone', () => {
    const failedToast = async (withDocument = true) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const calls: ((value: {
        name: string;
        ready?: Promise<void>;
      }) => void)[] = [];
      createBranch = vi
        .fn<NonNullable<BranchSource['create']>>()
        .mockRejectedValueOnce(new Error('offline'))
        .mockImplementation(
          () =>
            new Promise((resolve) => {
              calls.push(resolve);
            })
        );
      const user = userEvent.setup();
      let title: HTMLElement | undefined;
      if (withDocument) title = await openDocument(user);
      else {
        window.location.hash = '#/screens/branch-action';
        renderAdmin();
        await screen.findByText('branch action screen');
      }
      await user.click(await screen.findByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(
        await within(dialog).findByRole('button', { name: 'New branch' })
      );
      await user.type(
        within(dialog).getByRole('searchbox', { name: 'New branch name' }),
        'cms/x'
      );
      await press(dialog, user);
      await user.click(
        within(dialog).getByRole('button', { name: 'Close branches' })
      );
      await screen.findByText("Couldn't create cms/x");
      return { user, title: title as HTMLElement, calls };
    };
    const dirtyWarning = () =>
      screen.queryAllByText('Save or discard your changes first');

    it('drops the unsaved-changes warning when the edits are undone, and when the switcher opens', async () => {
      const { user, title } = await failedToast();
      await user.type(title, '!');
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(dirtyWarning()).toHaveLength(1);
      await user.click(title);
      await user.keyboard('{Backspace}');
      await waitFor(() => expect(dirtyWarning()).toHaveLength(0));
      await user.type(title, '!');
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(dirtyWarning()).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await waitFor(() =>
        expect(
          dirtyWarning().filter((el) => !dialog.contains(el))
        ).toHaveLength(0)
      );
    });

    it('drops the in-switcher refusal when the switcher closes and reopens after the edits are saved', async () => {
      const { user, title } = await failedToast();
      await user.type(title, '!');
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const dialog = await screen.findByRole('dialog', { name: 'Branches' });
      await user.click(within(dialog).getByRole('button', { name: 'Retry' }));
      expect(
        await within(dialog).findAllByText(/Save or discard/)
      ).not.toHaveLength(0);
      await user.click(
        within(dialog).getByRole('button', { name: 'Close branches' })
      );
      await user.click(title);
      await user.keyboard('{Backspace}');
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const reopened = await screen.findByRole('dialog', { name: 'Branches' });
      expect(
        within(reopened).queryByText('Save or discard your changes first')
      ).toBeNull();
    });

    it('keeps one wait warning when the running create is renamed between two presses', async () => {
      const { user, calls } = await failedToast(false);
      act(() => createDirect('cms/y', 'main'));
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(
        await screen.findByText('Wait for cms/y to finish first')
      ).toBeVisible();
      act(() =>
        calls[0]({ name: 'cms/y-1', ready: new Promise<void>(() => {}) })
      );
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(
        await screen.findByText('Wait for cms/y-1 to finish first')
      ).toBeVisible();
      await waitFor(() =>
        expect(screen.queryAllByText(/^Wait for /)).toHaveLength(1)
      );
    });

    it('drops the wait warning when the other create ends, and replaces a stale failure toast with the new outcome', async () => {
      const { user, calls } = await failedToast(false);
      act(() => createDirect('cms/y', 'main'));
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(
        await screen.findByText('Wait for cms/y to finish first')
      ).toBeVisible();
      act(() => calls[0]({ name: 'cms/y' }));
      await screen.findByText('cms/y is ready');
      await waitFor(() => {
        expect(screen.queryByText('Wait for cms/y to finish first')).toBeNull();
        expect(screen.queryByText("Couldn't create cms/x")).toBeNull();
      });
    });
  });

  it('runs a toast action once however often it is pressed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    window.location.hash = '#/screens/branch-action';
    saveToNewBranch = vi.fn();
    let finish: () => void = () => {};
    const create = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(
        ({ name }) =>
          new Promise((resolve) => {
            finish = () => resolve({ name });
          })
      );
    createBranch = create;
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    await screen.findByText("Couldn't create cms/x");
    await user.dblClick(screen.getByRole('button', { name: 'Retry' }));
    expect(create).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^Wait for/)).toBeNull();
    act(() => finish());
    await screen.findByText('cms/x is ready');
    expect(create).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/^Wait for/)).toBeNull();
    await user.dblClick(
      screen.getByRole('button', { name: 'Switch to cms/x' })
    );
    await screen.findByRole('button', { name: 'Branch: cms/x' });
    expect(switchCalls).toEqual(['cms/x']);
    expect(screen.queryByText('Save or discard your changes first')).toBeNull();
  });

  it('shows no ready toast or note for a branch once it was switched to from the list', async () => {
    let ready: () => void = () => {};
    createBranch = async ({ name }) => ({
      name,
      ready: new Promise<void>((resolve) => {
        ready = resolve;
      }),
    });
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => ready());
    await screen.findByText('cms/x is ready');
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const reopened = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(within(reopened).getByRole('button', { name: /^cms\/x/ }));
    await screen.findByRole('button', { name: 'Branch: cms/x' });
    await waitFor(() =>
      expect(screen.queryByText('cms/x is ready')).toBeNull()
    );
    expect(
      screen.queryByRole('button', { name: 'Switch to cms/x' })
    ).toBeNull();
  });

  it('dismisses the failure toast when its Retry is pressed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let fail: (cause: Error) => void = () => {};
    createBranch = vi
      .fn<NonNullable<BranchSource['create']>>()
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          })
      )
      .mockImplementationOnce(() => new Promise(() => {}));
    const { user, dialog } = await startCreate();
    await press(dialog, user);
    await user.click(
      within(dialog).getByRole('button', { name: 'Close branches' })
    );
    act(() => fail(new Error('offline')));
    await screen.findByText("Couldn't create cms/x");
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() =>
      expect(screen.queryByText("Couldn't create cms/x")).toBeNull()
    );
  });

  it('offers no New branch when the provider cannot create', async () => {
    const { dialog } = await openSwitcher();
    await within(dialog).findByRole('searchbox', { name: 'Search branches' });
    expect(
      within(dialog).queryByRole('button', { name: 'New branch' })
    ).toBeNull();
  });

  it('refuses a name that is already listed and sends no request', async () => {
    const create = vi.fn(async ({ name }: { name: string; from: string }) => ({
      name,
    }));
    createBranch = create;
    const { user, dialog } = await startCreate('other');
    expect(
      within(dialog).getByRole('button', { name: 'Create branch' })
    ).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  });
});

describe('saving state transitions', () => {
  const helloHash = '#/collections/post/content%2Fposts%2Fhello.mdx';
  const breakingHash = '#/collections/post/content%2Fposts%2Fbreaking.mdx';
  const go = (hash: string) =>
    act(() => {
      window.location.hash = hash;
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  const openHello = async () => {
    useUnprotectedBranch();
    window.location.hash = helloHash;
    const user = userEvent.setup();
    renderAdmin();
    const input = await screen.findByLabelText(/^Title\b/);
    return { user, input };
  };
  const statusBar = () =>
    screen.getByRole('contentinfo', { name: 'Status bar' });
  const saveButton = () =>
    within(
      document.querySelector('[data-slot=form-bar]') as HTMLElement
    ).getByRole('button', { name: /^(Save|Saving|Resolve)/ });
  // Returns false when a handler called `preventDefault`.
  const saveKey = (target: Element, init: KeyboardEventInit = {}) =>
    fireEvent.keyDown(target, { key: 's', code: 'KeyS', ...init });
  const newerToast = () =>
    screen.queryByText('Saved. Changes made while saving aren’t in it.');

  describe('Cmd/Ctrl+S', () => {
    it('saves from a field with Ctrl or Cmd, Caps Lock on, and keeps the browser dialog shut', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      expect(saveKey(input, { ctrlKey: true })).toBe(false);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.value.title).toBe('Hello!');
      const again = await screen.findByLabelText(/^Title\b/);
      await user.type(again, '?');
      expect(saveKey(again, { metaKey: true, key: 'S' })).toBe(false);
      await waitFor(() => expect(updates).toHaveLength(2));
    });

    it('saves from Admin chrome with nothing focused', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      act(() => input.blur());
      expect(saveKey(document.body, { metaKey: true })).toBe(false);
      await waitFor(() => expect(updates).toHaveLength(1));
    });

    it('starts no extra save for a held key or a second press while saving', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      saveKey(input, { ctrlKey: true });
      await waitFor(() => expect(updateCalls).toBe(1));
      expect(saveKey(input, { ctrlKey: true, repeat: true })).toBe(false);
      saveKey(input, { ctrlKey: true });
      await user.click(saveButton());
      act(() => releaseUpdate?.());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Save'));
      expect(updateCalls).toBe(1);
    });

    it('leaves Shift and Alt chords, and IME composition, to the browser', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      expect(saveKey(input, { metaKey: true, shiftKey: true })).toBe(true);
      expect(saveKey(input, { metaKey: true, altKey: true })).toBe(true);
      expect(saveKey(input, { ctrlKey: true, isComposing: true })).toBe(true);
      await act(async () => {});
      expect(updates).toHaveLength(0);
    });

    it('saves nothing behind a modal, with the browser dialog still shut', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      await user.click(
        await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
      );
      const confirm = await screen.findByRole('alertdialog');
      expect(saveKey(confirm, { metaKey: true })).toBe(false);
      await act(async () => {});
      expect(updates).toHaveLength(0);
    });

    it('saves nothing with the search dialog open, and the dialog is modal', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(screen.getByRole('button', { name: 'Search' }));
      const dialog = await screen.findByRole('dialog', { name: 'Search' });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      saveKey(dialog, { metaKey: true });
      await act(async () => {});
      expect(updates).toHaveLength(0);
    });

    it('saves with the branch switcher open, which is not modal', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const switcher = await screen.findByRole('dialog', { name: 'Branches' });
      expect(switcher).not.toHaveAttribute('aria-modal', 'true');
      saveKey(switcher, { metaKey: true });
      await waitFor(() => expect(updates).toHaveLength(1));
    });

    it('does nothing with no document open, or on a clean document', async () => {
      const user = userEvent.setup();
      renderAdmin();
      await screen.findByRole('button', { name: 'Collections' });
      expect(saveKey(document.body, { metaKey: true })).toBe(false);
      await act(async () => {});
      expect(updates).toHaveLength(0);
      void user;
      go(helloHash);
      await screen.findByLabelText(/^Title\b/);
      saveKey(document.body, { metaKey: true });
      await act(async () => {});
      expect(updates).toHaveLength(0);
    });

    it('does what Save does on an invalid document: no save, the error pane opens', async () => {
      const { user, input } = await openHello();
      await user.clear(input);
      saveKey(input, { ctrlKey: true });
      expect(
        await screen.findByRole('button', { name: 'Resolve 1 error' })
      ).toBeVisible();
      expect(updates).toHaveLength(0);
    });

    it('opens Save to new branch on a protected branch, and focus returns to Save on Cancel', async () => {
      window.location.hash = helloHash;
      const user = userEvent.setup();
      renderAdmin();
      const input = await screen.findByLabelText(/^Title\b/);
      await user.type(input, '!');
      saveKey(input, { metaKey: true });
      const dialog = await screen.findByRole('dialog', {
        name: 'Save to a new branch',
      });
      expect(dialog).toHaveAttribute('aria-modal', 'true');
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(saveButton()).toHaveFocus());
      saveKey(saveButton(), { metaKey: true });
      await screen.findByRole('dialog', { name: 'Save to a new branch' });
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(saveButton()).toHaveFocus());
    });

    it('on a phone, saves nothing behind the Search panel and saves with the branch panel open', async () => {
      phoneTier();
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(screen.getByRole('button', { name: 'Search' }));
      const search = await screen.findByRole('dialog', { name: 'Search' });
      expect(search).toHaveAttribute('aria-modal', 'true');
      saveKey(search, { ctrlKey: true });
      await act(async () => {});
      expect(updates).toHaveLength(0);
      await user.click(
        within(search).getByRole('button', { name: 'Close search' })
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await user.click(screen.getByRole('button', { name: /^Branch:/ }));
      const branches = await screen.findByRole('dialog', { name: 'Branches' });
      expect(branches).not.toHaveAttribute('aria-modal', 'true');
      saveKey(branches, { ctrlKey: true });
      await waitFor(() => expect(updates).toHaveLength(1));
    });

    it('names its shortcut on Save', async () => {
      await openHello();
      expect(saveButton()).toHaveAttribute(
        'aria-keyshortcuts',
        'Meta+S Control+S'
      );
    });
  });

  describe('one save per document', () => {
    it('reads Saving while it saves, says why controls wait, and disables Discard', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Saving'));
      expect(
        within(statusBar()).getByText(
          'Saving. You can switch branch and upload when it finishes.'
        )
      ).toBeVisible();
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      const discard = await screen.findByRole('menuitem', {
        name: /Discard unsaved edits/,
      });
      expect(discard).toHaveAttribute('aria-disabled', 'true');
      expect(discard).toHaveTextContent('Saving');
      await user.keyboard('{Escape}');
      await user.click(saveButton());
      act(() => releaseUpdate?.());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Save'));
      expect(updateCalls).toBe(1);
    });

    it('enables Discard again when a save fails', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      updateError = new ContentError('network');
      await user.type(input, '!');
      await user.click(saveButton());
      await screen.findByText("Couldn't save. Can't reach the content server.");
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      expect(
        await screen.findByRole('menuitem', { name: 'Discard unsaved edits' })
      ).not.toHaveAttribute('aria-disabled', 'true');
      errors.mockRestore();
    });

    it('keeps Saving after leaving the document and coming back mid-save', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Saving'));
      go(breakingHash);
      await screen.findByDisplayValue('Breaking');
      go(helloHash);
      await screen.findByDisplayValue('Hello!');
      expect(saveButton()).toHaveAccessibleName('Saving');
      await user.click(saveButton());
      saveKey(document.body, { metaKey: true });
      act(() => releaseUpdate?.());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Save'));
      expect(updateCalls).toBe(1);
    });
  });

  describe('changes made while saving', () => {
    it('keeps the note open until it is closed, with no timeout', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      await screen.findByText('Saved. Changes made while saving aren’t in it.');
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        await act(async () => {
          vi.advanceTimersByTime(30_000);
        });
      } finally {
        vi.useRealTimers();
      }
      expect(newerToast()).toBeVisible();
    });

    it('keeps the change, says the save left it out, and Save again saves it', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Saving'));
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      expect(
        await screen.findByText(
          'Saved. Changes made while saving aren’t in it.'
        )
      ).toBeVisible();
      expect(screen.getByText('Save again to include them.')).toBeVisible();
      expect(input).toHaveValue('Hello!?');
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      holdUpdates = false;
      await user.click(screen.getByRole('button', { name: 'Save again' }));
      await waitFor(() => expect(updates).toHaveLength(2));
      expect(updates[1]?.value.title).toBe('Hello!?');
      await waitFor(() => expect(newerToast()).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      expect(saveButton()).toHaveFocus();
      await waitFor(() => expect(newerToast()).toBeNull());
    });

    it('works from the keyboard alone: Save again by Enter saves and focus lands on Save', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(saveButton()).toHaveAccessibleName('Saving'));
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      const again = await screen.findByRole('button', { name: 'Save again' });
      holdUpdates = false;
      act(() => again.focus());
      await user.keyboard('{Enter}');
      await waitFor(() => expect(updates).toHaveLength(2));
      await waitFor(() => expect(newerToast()).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      expect(saveButton()).toHaveAccessibleName('Save');
      expect(saveButton()).toHaveFocus();
    });

    it('lets go of focus when the editor types after Save again', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      await user.click(
        await screen.findByRole('button', { name: 'Save again' })
      );
      const field = screen.getByLabelText(/^Title\b/);
      await user.click(field);
      act(() => releaseUpdate?.());
      await waitFor(() => expect(updates).toHaveLength(2));
      await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
      expect(saveButton()).not.toHaveFocus();
      await act(() => new Promise((resolve) => setTimeout(resolve, 1200)));
      expect(saveButton()).toBeDisabled();
      expect(saveButton()).not.toHaveAttribute('aria-disabled');
    });

    it('turns Save plain disabled when the hold ends with no key or click and focus elsewhere', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      holdUpdates = false;
      await user.click(
        await screen.findByRole('button', { name: 'Save again' })
      );
      await waitFor(() => expect(updates).toHaveLength(2));
      await waitFor(() => expect(newerToast()).toBeNull());
      await waitFor(() => expect(saveButton()).toHaveFocus());
      act(() => screen.getByLabelText(/^Title\b/).focus());
      await act(() => new Promise((resolve) => setTimeout(resolve, 1300)));
      expect(saveButton()).not.toHaveFocus();
      expect(saveButton()).toBeDisabled();
      expect(saveButton()).not.toHaveAttribute('aria-disabled');
    });

    it('writes once when Save again is pressed a second time after the first save ended', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      const again = await screen.findByRole('button', { name: 'Save again' });
      holdUpdates = false;
      await user.click(again);
      await waitFor(() => expect(updates).toHaveLength(2));
      await waitFor(() =>
        expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
      );
      fireEvent.click(again);
      await act(async () => {});
      expect(updates).toHaveLength(2);
    });

    it('keeps the note when Save again starts nothing', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      act(() => releaseUpdate?.());
      const again = await screen.findByRole('button', { name: 'Save again' });
      act(() =>
        useFormStore
          .getState()
          .setSavePending(toFormId('content/posts/hello.mdx'), true)
      );
      await user.click(again);
      expect(newerToast()).toBeVisible();
      expect(updates).toHaveLength(1);
      act(() =>
        useFormStore
          .getState()
          .setSavePending(toFormId('content/posts/hello.mdx'), false)
      );
    });

    it('shows no note when the change is typed back to what the save sent', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?{Backspace}');
      act(() => releaseUpdate?.());
      await waitFor(() =>
        expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
      );
      expect(newerToast()).toBeNull();
    });

    it('shows the failure toast, not the note, when that save fails', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      holdUpdates = true;
      updateError = new ContentError('network');
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      await screen.findByText("Couldn't save. Can't reach the content server.");
      expect(newerToast()).toBeNull();
      expect(input).toHaveValue('Hello!?');
      errors.mockRestore();
    });

    it('shows the note when the document opens again, until it is closed', async () => {
      const { user, input } = await openHello();
      holdUpdates = true;
      await user.type(input, '!');
      await user.click(saveButton());
      await user.type(input, '?');
      go(breakingHash);
      await screen.findByDisplayValue('Breaking');
      act(() => releaseUpdate?.());
      await waitFor(() =>
        expect(within(statusBar()).getByText('Unsaved')).toBeVisible()
      );
      expect(newerToast()).toBeNull();
      go(helloHash);
      expect(
        await screen.findByText(
          'Saved. Changes made while saving aren’t in it.'
        )
      ).toBeVisible();
      go(breakingHash);
      await screen.findByDisplayValue('Breaking');
      await waitFor(() => expect(newerToast()).toBeNull());
      go(helloHash);
      const toast = await screen.findByText(
        'Saved. Changes made while saving aren’t in it.'
      );
      await user.click(
        within(toast.closest('[data-slot=toast]') as HTMLElement).getByRole(
          'button',
          { name: /close|dismiss/i }
        )
      );
      await waitFor(() => expect(newerToast()).toBeNull());
      go(breakingHash);
      await screen.findByDisplayValue('Breaking');
      go(helloHash);
      await screen.findByDisplayValue('Hello!?');
      await act(async () => {});
      expect(newerToast()).toBeNull();
    });
  });

  describe('failed saves', () => {
    it.each([
      ['network', "Couldn't save. Can't reach the content server."],
      ['not-indexed', "Couldn't save. This branch isn't ready yet."],
      ['forbidden', "Couldn't save. You don't have permission to save."],
      ['unauthorized', "Couldn't save. Your session has ended."],
      ['unknown', "Couldn't save. Something went wrong."],
    ] as const)(
      'keeps the edit after a %s failure, shows fixed words only, and Retry saves',
      async (code, words) => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, input } = await openHello();
        updateError =
          code === 'unknown'
            ? new Error('provider wrote this')
            : new ContentError(code, 'provider wrote this');
        await user.type(input, '!');
        await user.click(saveButton());
        expect(await screen.findByText(words)).toBeVisible();
        expect(
          screen.getByText('Your edits are kept. Try again in a few seconds.')
        ).toBeVisible();
        expect(document.body).not.toHaveTextContent('provider wrote this');
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
        updateError = undefined;
        await user.click(screen.getByRole('button', { name: 'Retry' }));
        await waitFor(() => expect(updates).toHaveLength(1));
        expect(updates[0]?.value.title).toBe('Hello!');
        await waitFor(() =>
          expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
        );
        expect(within(statusBar()).queryByText(/failed/)).toBeNull();
        errors.mockRestore();
      }
    );

    it('saves and reports its own result when the branch list cannot be read', async () => {
      listError = true;
      const { user, input } = await openHello();
      await user.type(input, '!');
      await user.click(saveButton());
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() =>
        expect(within(statusBar()).getByText(/^Saved/)).toBeVisible()
      );
    });
  });

  describe('someone else saved first', () => {
    const hello = () =>
      DATA['feature/news']?.find((entry) => entry.path.endsWith('hello.mdx'));
    // A new entry object, so the cached one stays as it was and only a re-read sees theirs.
    const theirs = (title: string) => {
      const entries = DATA['feature/news'];
      const entry = hello();
      if (!entries || !entry) throw new Error('fixture');
      const at = entries.indexOf(entry);
      entries[at] = { ...entry, document: { title } };
      onTestFinished(() => {
        entries[at] = entry;
      });
    };

    it('shows their version, waits with Resume, and Resume puts the change on top', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      await user.type(input, '!');
      theirs('Their title');
      updateError = new ContentError('conflict');
      await user.click(saveButton());
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Their title')
      );
      expect(
        await screen.findByText(
          'Someone else saved first. Resume puts your changes on top of theirs.'
        )
      ).toBeVisible();
      expect(
        within(statusBar()).getByText('Save failed: someone else saved first')
      ).toBeVisible();
      expect(screen.queryByText(/Couldn't save/)).toBeNull();
      updateError = undefined;
      act(() => screen.getByRole('button', { name: 'Resume' }).focus());
      await user.keyboard('{Enter}');
      await waitFor(() =>
        expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!')
      );
      expect(
        await screen.findByText(
          'Your changes are back on top of the saved version.'
        )
      ).toBeVisible();
      expect(
        within(statusBar()).queryByText('Save failed: someone else saved first')
      ).toBeNull();
      act(() => screen.getByRole('button', { name: 'Save again' }).focus());
      await user.keyboard('{Enter}');
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.value.title).toBe('Hello!');
      await waitFor(() => expect(saveButton()).toHaveFocus());
      errors.mockRestore();
    });

    it('keeps the editor’s values and offers Retry when the saved version cannot be read', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      await user.type(input, '!');
      updateError = new ContentError('conflict');
      failGet = true;
      await user.click(saveButton());
      expect(
        await screen.findByText(
          "Couldn't save. Someone else saved this document first."
        )
      ).toBeVisible();
      expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
      expect(input).toHaveValue('Hello!');
      expect(
        screen.queryByRole('heading', { name: 'Cannot open document' })
      ).toBeNull();
      expect(input).toBeVisible();
      errors.mockRestore();
    });

    it('shows the failure toast when setting the edits aside throws', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      await user.type(input, '!');
      updateError = new ContentError('conflict');
      const aside = vi
        .spyOn(useFormStore.getState(), 'setAsideForConflict')
        .mockImplementation(() => {
          throw new Error('storage exploded');
        });
      onTestFinished(() => aside.mockRestore());
      await user.click(saveButton());
      expect(
        await screen.findByText(
          "Couldn't save. Someone else saved this document first."
        )
      ).toBeVisible();
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
      errors.mockRestore();
    });

    it('keeps Discard off while the saved version is read again', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, input } = await openHello();
      await user.type(input, '!');
      updateError = new ContentError('conflict');
      let endRead: () => void = () => {};
      holdNextGet = new Promise<void>((resolve) => {
        endRead = resolve;
      });
      await user.click(saveButton());
      await waitFor(() =>
        expect(
          within(statusBar()).getByText('Save failed: someone else saved first')
        ).toBeVisible()
      );
      await user.click(
        screen.getByRole('button', { name: 'Document actions' })
      );
      const discard = await screen.findByRole('menuitem', {
        name: /Discard unsaved edits/,
      });
      expect(discard).toHaveAttribute('aria-disabled', 'true');
      expect(discard).toHaveTextContent('Saving');
      await user.keyboard('{Escape}');
      await act(async () => endRead());
      expect(
        await screen.findByText(
          'Someone else saved first. Resume puts your changes on top of theirs.'
        )
      ).toBeVisible();
      errors.mockRestore();
    });
  });

  describe('a background refresh that fails', () => {
    it('keeps a loaded document on screen with its unsaved edits and a working Save', async () => {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      useUnprotectedBranch();
      window.location.hash = helloHash;
      const user = userEvent.setup();
      renderAdmin(undefined, queryClient);
      await user.type(await screen.findByLabelText(/^Title\b/), '!');
      failGet = true;
      const realNow = Date.now.bind(Date);
      const clock = vi
        .spyOn(Date, 'now')
        .mockImplementation(() => realNow() + CONTENT_STALE_TIME + 1);
      onTestFinished(() => clock.mockRestore());
      act(() => {
        window.dispatchEvent(new Event('visibilitychange'));
      });
      await waitFor(() =>
        expect(
          queryClient
            .getQueryCache()
            .findAll()
            .some(
              ({ state }) =>
                state.status === 'error' && state.data !== undefined
            )
        ).toBe(true)
      );
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(
        screen.queryByRole('heading', { name: 'Cannot open document' })
      ).toBeNull();
      expect(screen.getByLabelText(/^Title\b/)).toHaveValue('Hello!');
      await user.click(saveButton());
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]?.value.title).toBe('Hello!');
    });
  });

  describe('keyboard layouts', () => {
    it('leaves Cmd/Ctrl+O to the browser on Dvorak, where the S key types o', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      expect(saveKey(input, { metaKey: true, key: 'o', code: 'KeyS' })).toBe(
        true
      );
      await act(async () => {});
      expect(updates).toHaveLength(0);
    });

    it('saves from the S key on a layout that types no Latin letter there', async () => {
      const { user, input } = await openHello();
      await user.type(input, '!');
      expect(saveKey(input, { ctrlKey: true, key: 'ы', code: 'KeyS' })).toBe(
        false
      );
      await waitFor(() => expect(updates).toHaveLength(1));
    });
  });

  it('notes changes typed while an afterSave hook ran and then failed', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { user, input } = await openHello();
    failAfterSave = true;
    let endAfterSave: () => void = () => {};
    holdAfterSave = new Promise<void>((resolve) => {
      endAfterSave = resolve;
    });
    await user.type(input, '!');
    await user.click(saveButton());
    await waitFor(() => expect(updates).toHaveLength(1));
    await user.type(screen.getByLabelText(/^Title\b/), '?');
    await act(async () => endAfterSave());
    expect(
      await screen.findByText('Saved. Changes made while saving aren’t in it.')
    ).toBeVisible();
    expect(
      screen.getByText('The document was saved. An afterSave hook failed.')
    ).toBeVisible();
    errors.mockRestore();
  });
});

describe('edits typed while the branch changes', () => {
  const HELLO = 'content/posts/hello.mdx';
  const OTHER = 'content/posts/second.mdx';
  const THIRD = 'content/posts/third.mdx';
  const BLOCK = 'content/blocks/fresh.mdx';
  const hashOf = (path: string) => {
    const collection = path === BLOCK ? 'block' : 'post';
    return `#/collections/${collection}/${encodeURIComponent(path)}`;
  };
  const title = () => screen.getByRole('textbox', { name: /^Title\b/ });
  const open = (path: string) =>
    act(() => {
      window.location.hash = hashOf(path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

  const addSecondDocument = () => {
    const main = DATA.main;
    DATA.main = [...main, { path: OTHER, document: { title: 'Second' } }];
    onTestFinished(() => {
      DATA.main = main;
    });
  };

  // A save of hello to a new branch that holds until `finish`. The new branch
  // holds hello and `landed`.
  const saveHeld = async ({
    saved = HELLO,
    landed = [{ path: OTHER, document: { title: 'Second' } }],
    before,
    answer = (value: TinaDocument) => value,
  }: {
    saved?: string;
    answer?: (value: TinaDocument) => TinaDocument;
    landed?: DocumentEntry[];
    before?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>;
  } = {}) => {
    addSecondDocument();
    let release = () => {};
    saveToNewBranch = vi.fn(async ({ name, path, value }) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      const document = answer(value);
      created[name] = [{ path, document }, ...landed];
      return { path, document };
    });
    const user = userEvent.setup();
    window.location.hash = '#/screens/branch-action';
    const view = renderAdmin();
    await screen.findByText('branch action screen');
    await before?.(user);
    open(saved);
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );
    await user.keyboard('{Meta>}s{/Meta}');
    const dialog = await screen.findByRole('dialog', {
      name: 'Save to a new branch',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(saveToNewBranch).toHaveBeenCalledOnce());
    return { user, view, finish: () => act(async () => release()) };
  };
  const typeIn = async (
    user: ReturnType<typeof userEvent.setup>,
    path: string,
    text = ' typed'
  ) => {
    open(path);
    await waitFor(() => expect(window.location.hash).toBe(hashOf(path)));
    await user.type(await screen.findByDisplayValue(/^(Second|Third)$/), text);
  };
  const holdRead = () => {
    let read = () => {};
    holdNextGet = new Promise((resolve) => {
      read = resolve;
    });
    return () => act(async () => read());
  };
  const NEW_BRANCH = 'docs/hello-edits';
  const onNewBranch = () =>
    screen.findByRole('button', { name: /^Branch: docs\/hello-edits/ });
  const switchToMain = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(within(dialog).getByRole('button', { name: /^main/ }));
    await screen.findByRole('button', { name: /^Branch: main/ });
  };
  const statusBar = () =>
    screen.getByRole('contentinfo', { name: 'Status bar' });
  const reloadBlocked = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const refuseSecondDrafts = () => {
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key, value) => {
        if (key.includes(OTHER)) {
          throw new DOMException('full', 'QuotaExceededError');
        }
        real(key, value);
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    onTestFinished(() => {
      spy.mockRestore();
      warn.mockRestore();
    });
  };

  // The stored branch is gone, so the admin moves the typed edit to `main` by itself.
  const fallBack = async ({
    main = [{ path: HELLO, document: { title: 'Hello' } }],
    protectedMain = false,
    at = hashOf(HELLO),
    path = HELLO,
  }: {
    path?: string;
    main?: DocumentEntry[];
    protectedMain?: boolean;
    at?: string;
  } = {}) => {
    const before = { main: DATA.main, protected: BRANCHES[0].protected };
    DATA.main = main;
    BRANCHES[0].protected = protectedMain;
    onTestFinished(() => {
      DATA.main = before.main;
      BRANCHES[0].protected = before.protected;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useUnprotectedBranch();
    listOmits = 'feature/news';
    let list = () => {};
    heldDefault = new Promise((resolve) => {
      list = resolve;
    });
    const user = userEvent.setup();
    window.location.hash = hashOf(path);
    const view = renderAdmin();
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      ' typed'
    );
    const switchAway = async () => {
      if (at !== hashOf(HELLO)) {
        act(() => {
          window.location.hash = at;
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
      }
      await act(async () => list());
      await waitFor(() =>
        expect(useFormStore.getState().branch).toBeUndefined()
      );
    };
    return { user, view, switchAway, list: () => act(async () => list()) };
  };
  const NEWER = [{ path: HELLO, document: { title: 'Newer' } }];
  const save = (user: ReturnType<typeof userEvent.setup>) =>
    user.keyboard('{Meta>}s{/Meta}');
  const saveAll = (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: /^Save all/ }));
  const discard = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /Discard unsaved edits/ })
    );
    await user.click(await screen.findByRole('button', { name: 'Discard' }));
  };
  const resume = async (
    user: ReturnType<typeof userEvent.setup>,
    text = /Someone else saved first\. Resume/
  ) => {
    const prompt = (await screen.findByText(text)).closest(
      '[data-slot=toast]'
    ) as HTMLElement;
    await user.click(within(prompt).getByRole('button', { name: 'Resume' }));
  };

  // The two ways a document with unsaved edits moves to another branch. `landed`
  // is its title there, or null when that branch has no file for it.
  const ROUTES = [
    {
      route: 'the admin falls back',
      path: HELLO,
      was: 'Hello',
      move: async (landed: string | null, at?: string) => {
        const { user, view, switchAway } = await fallBack({
          main:
            landed === null
              ? []
              : [{ path: HELLO, document: { title: landed } }],
          at,
        });
        await switchAway();
        const put = (title: string) => {
          DATA.main = [{ path: HELLO, document: { title } }];
        };
        return { user, view, put };
      },
    },
    {
      route: 'a save to a new branch',
      path: OTHER,
      was: 'Second',
      move: async (landed: string | null, at?: string) => {
        const { user, view, finish } = await saveHeld({
          landed:
            landed === null
              ? []
              : [{ path: OTHER, document: { title: landed } }],
        });
        await typeIn(user, OTHER);
        if (at) {
          act(() => {
            window.location.hash = at;
            window.dispatchEvent(new PopStateEvent('popstate'));
          });
        }
        await finish();
        await onNewBranch();
        const put = (title: string) => {
          created[NEW_BRANCH] = [{ path: OTHER, document: { title } }];
        };
        return { user, view, put };
      },
    },
  ];

  describe.each(ROUTES)('when $route', ({ path, was, move }) => {
    const typed = `${was} typed`;

    it('saves an unchanged document in one step', async () => {
      const { user } = await move(was);
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(screen.queryByText(/Someone else saved/)).toBeNull();
    });

    it('writes nothing over different content until the editor resumes', async () => {
      const { user } = await move('Newer');
      await save(user);
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
      await resume(user);
      await waitFor(() => expect(title()).toHaveValue(typed));
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
    });

    it('reports a different document as not saved from Save All', async () => {
      const { user } = await move('Newer');
      await saveAll(user);
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
      expect(
        useFormStore.getState().saveAll.results[toFormId(path)]
      ).toMatchObject({ status: 'not-saved' });
    });

    it('writes nothing while the check cannot read, and checks again', async () => {
      const { user } = await move('Newer');
      failGet = true;
      await save(user);
      await waitFor(() =>
        expect(within(statusBar()).getByText('Save failed')).toBeVisible()
      );
      expect(updates).toHaveLength(0);
      failGet = false;
      await save(user);
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
    });

    it('writes nothing when the set-aside copy is refused', async () => {
      const { user } = await move('Newer');
      const real = localStorage.setItem.bind(localStorage);
      const spy = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation((key, value) => {
          if (key.endsWith('#waiting')) {
            throw new DOMException('full', 'QuotaExceededError');
          }
          real(key, value);
        });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      onTestFinished(() => {
        spy.mockRestore();
        warn.mockRestore();
      });
      await save(user);
      await waitFor(() =>
        expect(
          within(statusBar()).getByText('Save failed: someone else saved first')
        ).toBeVisible()
      );
      await save(user);
      expect(title()).toHaveValue(typed);
      expect(updates).toHaveLength(0);
    });

    it.each([
      ['after the save fails', false],
      ['while the check reads', true],
    ])(
      'drops the refused set-aside failure after an undo by hand %s',
      async (_when, early) => {
        const { user } = await move('Newer');
        await waitFor(() => expect(title()).toHaveValue(typed));
        const real = localStorage.setItem.bind(localStorage);
        const spy = vi
          .spyOn(localStorage, 'setItem')
          .mockImplementation((key, value) => {
            if (key.endsWith('#waiting')) {
              throw new DOMException('full', 'QuotaExceededError');
            }
            real(key, value);
          });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        onTestFinished(() => {
          spy.mockRestore();
          warn.mockRestore();
        });
        const read = early ? holdRead() : undefined;
        const failure = 'Save failed: someone else saved first';
        await save(user);
        if (!read) {
          await waitFor(() =>
            expect(within(statusBar()).getByText(failure)).toBeVisible()
          );
        }
        await user.type(title(), '{Backspace}'.repeat(' typed'.length));
        await read?.();
        await waitFor(() => expect(title()).toHaveValue('Newer'));
        await waitFor(() => {
          expect(within(statusBar()).queryByText(failure)).toBeNull();
          expect(
            screen.queryByText(/Someone else saved this document first/)
          ).toBeNull();
        });
        expect(updates).toHaveLength(0);
      }
    );

    it('shows a document with no file, and creates it on Save', async () => {
      canCreate = true;
      const { user } = await move(null);
      await waitFor(() => expect(title()).toHaveValue(typed));
      expect(screen.queryByText('Document not found')).toBeNull();
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      expect(creates).toHaveLength(0);
      await save(user);
      await waitFor(() => expect(creates).toHaveLength(1));
      expect(creates[0]).toMatchObject({ path, value: { title: typed } });
      expect(updates).toHaveLength(0);
      await waitFor(() =>
        expect(within(statusBar()).queryByText('Unsaved')).toBeNull()
      );
      expect(title()).toHaveValue(typed);
    });

    it.each([
      ['Save', save],
      ['Save All', saveAll],
    ])(
      'creates a document with no file, first opened after the switch, by %s',
      async (_how, run) => {
        canCreate = true;
        const { user } = await move(null, '#/collections');
        if (run === save) {
          open(path);
          await waitFor(() => expect(title()).toHaveValue(typed));
        }
        await run(user);
        await waitFor(() => expect(creates).toHaveLength(1));
        expect(updates).toHaveLength(0);
      }
    );

    it('checks a file that appears before the save', async () => {
      canCreate = true;
      const { user, put } = await move(null);
      await waitFor(() => expect(title()).toHaveValue(typed));
      put('Newer');
      await save(user);
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(creates).toHaveLength(0);
      expect(updates).toHaveLength(0);
    });

    it('keeps the text when the provider cannot create the document', async () => {
      const { user } = await move(null);
      await waitFor(() => expect(title()).toHaveValue(typed));
      await save(user);
      expect(
        await screen.findByText("Couldn't save. Something went wrong.")
      ).toBeVisible();
      expect(title()).toHaveValue(typed);
      expect(updates).toHaveLength(0);
    });

    const erase = (user: ReturnType<typeof userEvent.setup>) =>
      user.type(title(), '{Backspace}'.repeat(' typed'.length));

    describe.each([
      ['Discard', discard],
      ['an undo by hand', erase],
    ])('after %s', (_how, revert) => {
      it.each([
        ['on screen', undefined],
        ['first opened after the switch', '#/collections'],
      ])('shows this branch’s file, %s', async (_when, at) => {
        const { user } = await move('Newer', at);
        if (at) open(path);
        await waitFor(() => expect(title()).toHaveValue(typed));
        await revert(user);
        await waitFor(() => expect(title()).toHaveValue('Newer'));
        expect(within(statusBar()).queryByText('Unsaved')).toBeNull();
        // A held Backspace must not go on into this branch's text.
        await user.keyboard('{Backspace}');
        expect(title()).toHaveValue('Newer');
        await user.type(title(), '!');
        await save(user);
        await waitFor(() => expect(updates).toHaveLength(1));
        expect(updates[0].value).toMatchObject({ title: 'Newer!' });
      });
    });

    it('writes nothing over a moved document kept open and undone while the check reads', async () => {
      const { user } = await move('Newer');
      await waitFor(() => expect(title()).toHaveValue(typed));
      const read = holdRead();
      await save(user);
      await erase(user);
      open(path === HELLO ? BLOCK : HELLO);
      open(path);
      await waitFor(() => expect(title()).toHaveValue(was));
      await read();
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
    });

    it.each([
      ['the check reads', () => holdRead()],
      [
        'a beforeSave hook runs',
        () => {
          let release = () => {};
          holdBeforeSave = new Promise((resolve) => {
            release = resolve;
          });
          return () => act(async () => release());
        },
      ],
    ])('writes nothing when the edit is undone while %s', async (_w, hold) => {
      const { user } = await move('Newer');
      await waitFor(() => expect(title()).toHaveValue(typed));
      const release = hold();
      await save(user);
      await erase(user);
      expect(title()).toHaveValue(was);
      await release();
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
    });

    it.each([
      ['Save', save],
      ['Save All', saveAll],
    ])(
      'reports no conflict when %s finds one after the edit was undone',
      async (_how, run) => {
        const { user } = await move('Newer');
        await waitFor(() => expect(title()).toHaveValue(typed));
        const read = holdRead();
        await run(user);
        await erase(user);
        await read();
        await waitFor(() => expect(title()).toHaveValue('Newer'));
        await waitFor(() =>
          expect(useFormStore.getState().savesRunning).toBe(0)
        );
        await waitFor(() =>
          expect(useFormStore.getState().saveAll.running).toBeNull()
        );
        expect(screen.queryByText(/Someone else saved/)).toBeNull();
        expect(within(statusBar()).queryByText(/Save failed/)).toBeNull();
        expect(useFormStore.getState().waiting[toFormId(path)] ?? []).toEqual(
          []
        );
        expect(
          useFormStore.getState().saveAll.results[toFormId(path)]
        ).toBeUndefined();
      }
    );

    it.each([
      [
        'the reply to a write was lost and the editor types on',
        new Error('offline'),
      ],
      [
        'someone else saved what a refused save sent',
        new ContentError('forbidden'),
      ],
    ])('writes nothing when %s', async (_why, error) => {
      const { user, put } = await move(was);
      await waitFor(() => expect(title()).toHaveValue(typed));
      updateError = error;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await save(user);
      await waitFor(() =>
        expect(within(statusBar()).getByText('Save failed')).toBeVisible()
      );
      put(typed);
      updateError = undefined;
      await user.type(title(), '!');
      await save(user);
      await resume(user);
      expect(updates).toHaveLength(0);
      await waitFor(() => expect(title()).toHaveValue(`${typed}!`));
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
    });

    it('gives no field focus after its first save, until the editor goes back', async () => {
      const { user } = await move(was);
      await waitFor(() => expect(title()).toHaveValue(typed));
      expect(title()).toHaveFocus();
      await user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() =>
        expect(within(statusBar()).queryByText('Unsaved')).toBeNull()
      );
      await user.keyboard('zz');
      expect(title()).toHaveValue(typed);
      await user.type(title(), '!');
      const before = title();
      await user.keyboard('{Control>}s{/Control}');
      await waitFor(() => expect(updates).toHaveLength(2));
      await waitFor(() => expect(title()).not.toBe(before));
      await waitFor(() => expect(title()).toHaveFocus());
    });

    it('saves on Retry when the file already holds the edits', async () => {
      const { user, put } = await move(was);
      await waitFor(() => expect(title()).toHaveValue(typed));
      updateError = new Error('offline');
      await save(user);
      await waitFor(() =>
        expect(within(statusBar()).getByText('Save failed')).toBeVisible()
      );
      // The write landed, and only its reply was lost.
      put(typed);
      updateError = undefined;
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(screen.queryByText(/Someone else saved/)).toBeNull();
      expect(title()).toHaveValue(typed);
    });

    it('says the document is not found once its edits are discarded', async () => {
      const { user } = await move(null);
      await waitFor(() => expect(title()).toHaveValue(typed));
      await discard(user);
      expect(await screen.findByText('Document not found')).toBeVisible();
      expect(updates).toHaveLength(0);
      expect(creates).toHaveLength(0);
    });
  });

  const outsideInput = () => {
    const input = document.body.appendChild(document.createElement('input'));
    onTestFinished(() => input.remove());
    return input;
  };
  const RENAMED = 'content/posts/renamed.mdx';

  describe.each([
    'the saved document',
    'a moved document',
    'a renamed moved document',
  ])('%s', (doc) => {
    it.each([
      'before the save ends',
      'while the new branch is read',
      'and again after going back into a field',
    ])('leaves focus outside the form when it moves there %s', async (when) => {
      const saved = doc === 'the saved document';
      const { user, finish } = await saveHeld();
      if (saved) await user.click(title());
      else await typeIn(user, OTHER);
      const outside = outsideInput();
      const read = holdRead();
      if (when === 'before the save ends') await user.click(outside);
      await finish();
      await onNewBranch();
      if (doc === 'a renamed moved document') {
        await read();
        created[NEW_BRANCH].push({
          path: RENAMED,
          document: { title: 'Second' },
        });
        act(() =>
          useFormStore.getState().moveForm(toFormId(OTHER), toFormId(RENAMED))
        );
        open(RENAMED);
        await waitFor(() => expect(title()).toHaveValue('Second typed'));
      }
      // Renaming reopens the form, so the editor leaves it again afterwards.
      const renamed = doc === 'a renamed moved document';
      if (renamed || when !== 'before the save ends') {
        await user.click(outside);
      }
      if (when === 'and again after going back into a field') {
        await user.click(title());
        await user.click(outside);
      }
      const before = title();
      await read();
      if (!saved) {
        await user.keyboard('{Meta>}s{/Meta}');
        await waitFor(() => expect(updates).toHaveLength(1));
      }
      // A renamed document was rebuilt when it opened on its new path.
      if (doc !== 'a renamed moved document') {
        await waitFor(() => expect(title()).not.toBe(before));
      }
      await user.keyboard('al');
      expect(outside).toHaveFocus();
      expect(outside).toHaveValue('al');
      expect(title()).toHaveValue(saved ? 'Hello!' : 'Second typed');
    });
  });

  const label = () => screen.getByRole('textbox', { name: /^Label\b/ });
  const body = () => screen.getByRole('textbox', { name: /^Body/ });
  const summary = () => screen.getByRole('textbox', { name: /^Summary\b/ });
  const FIELDS = {
    Title: title,
    'multi-line text': summary,
    'rich text': body,
    'a card': label,
  };
  type FieldName = keyof typeof FIELDS;
  const FIELD_NAMES = Object.keys(FIELDS) as FieldName[];
  const goInto = async (
    user: ReturnType<typeof userEvent.setup>,
    field: FieldName
  ) => {
    if (
      field === 'a card' &&
      !screen.queryByRole('textbox', { name: /^Label\b/ })
    ) {
      await user.click(await screen.findByText('First'));
    }
    await user.click(FIELDS[field]());
  };
  // The rich text takes focus in a timeout.
  const lateFocus = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const expectKeysGoNowhere = async (
    user: ReturnType<typeof userEvent.setup>,
    expected: { title: string; body?: string }
  ) => {
    await lateFocus();
    expect(document.body).toHaveFocus();
    await user.keyboard('zz{Backspace}');
    expect(title()).toHaveValue(expected.title);
    expect(summary()).toHaveValue('');
    expect(body()).toHaveTextContent(
      new RegExp(`^${expected.body ?? 'Words'}$`)
    );
  };
  const richHeld = async (landedTitle = 'Second') => {
    rich = true;
    const main = DATA.main;
    const document = (name: string) => ({
      title: name,
      links: [{ label: 'First' }],
      body: 'Words',
    });
    DATA.main = [{ path: HELLO, document: document('Hello') }];
    onTestFinished(() => {
      DATA.main = main;
    });
    const held = await saveHeld({
      landed: [{ path: OTHER, document: document(landedTitle) }],
    });
    DATA.main = [
      ...DATA.main.slice(0, 1),
      { path: OTHER, document: document('Second') },
    ];
    return held;
  };

  it.each(
    FIELD_NAMES.flatMap((field) => [
      [field, 'the switch'] as const,
      [field, 'going back into it during the read'] as const,
    ])
  )(
    'gives %s no focus when the read rebuilds the saved document (after %s)',
    async (field, when) => {
      const { user, finish } = await richHeld();
      await goInto(user, field);
      const read = holdRead();
      await finish();
      await onNewBranch();
      if (when !== 'the switch') {
        await user.click(outsideInput());
        await goInto(user, field);
      }
      const before = title();
      await read();
      await waitFor(() => expect(title()).not.toBe(before));
      await expectKeysGoNowhere(user, { title: 'Hello!' });
    }
  );

  it.each(FIELD_NAMES)(
    'gives %s no focus when its first save rebuilds a moved document',
    async (field) => {
      const { user, finish } = await richHeld();
      await typeIn(user, OTHER);
      await finish();
      await onNewBranch();
      await user.click(outsideInput());
      await goInto(user, field);
      serverBody = (value) => ({ ...value, body: 'Changed' });
      const before = title();
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() => expect(title()).not.toBe(before));
      await expectKeysGoNowhere(user, {
        title: 'Second typed',
        body: 'Changed',
      });
    }
  );

  it('gives no field focus when a conflict swaps a moved document', async () => {
    const { user, finish } = await richHeld('Newer');
    await typeIn(user, OTHER);
    await finish();
    await onNewBranch();
    await user.click(outsideInput());
    await goInto(user, 'Title');
    await save(user);
    await waitFor(() => expect(title()).toHaveValue('Newer'));
    await lateFocus();
    await user.keyboard('zz{Backspace}');
    expect(title()).toHaveValue('Newer');
  });

  it.each([
    ['Discard', (user: ReturnType<typeof userEvent.setup>) => discard(user)],
    [
      'an undo by hand',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(outsideInput());
        await user.type(title(), '{Backspace}'.repeat(' typed'.length));
      },
    ],
  ])(
    'gives no field focus when the text arrives after %s during the read',
    async (_how, revert) => {
      const { user, finish } = await richHeld('Newer');
      await typeIn(user, OTHER);
      const read = holdRead();
      await finish();
      await onNewBranch();
      await revert(user);
      await waitFor(() =>
        expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull()
      );
      await read();
      await screen.findByDisplayValue('Newer');
      await user.keyboard('{Backspace}');
      await expectKeysGoNowhere(user, { title: 'Newer' });
    }
  );

  it('gives no field focus when a new saved document shows again after the read', async () => {
    canCreate = true;
    rich = true;
    const main = DATA.main;
    DATA.main = [];
    onTestFinished(() => {
      DATA.main = main;
    });
    writeDraft(
      toFormId(HELLO),
      { values: { title: 'Hello' }, baseline: {}, new: true },
      undefined,
      undefined
    );
    const { user, finish } = await saveHeld();
    await user.click(title());
    const outside = outsideInput();
    const read = holdRead();
    await finish();
    await onNewBranch();
    expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull();
    await user.click(outside);
    await read();
    await screen.findByDisplayValue('Hello!');
    await lateFocus();
    await user.keyboard('zz');
    expect(outside).toHaveValue('zz');
    expect(title()).toHaveValue('Hello!');
  });

  it.each(['the saved document', 'a moved document'])(
    'keeps the saved text and the focus when the read of %s ends after its save',
    async (doc) => {
      const saved = doc === 'the saved document';
      const { user, finish } = await richHeld();
      if (saved) await user.type(title(), '?');
      else await typeIn(user, OTHER);
      const text = saved ? 'Hello!?' : 'Second typed';
      let answer = () => {};
      holdNextAnswer = new Promise((resolve) => {
        answer = resolve;
      });
      await finish();
      await onNewBranch();
      const before = title();
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() => expect(title()).not.toBe(before));
      await user.click(title());
      const outside = outsideInput();
      await user.click(outside);
      await act(async () => answer());
      await lateFocus();
      await user.keyboard('zz');
      expect(outside).toHaveValue('zz');
      expect(title()).toHaveValue(text);
    }
  );

  it('leaves the caret in place when the switch and the read rebuild nothing', async () => {
    const { user, finish } = await richHeld();
    await user.type(title(), '?');
    await goInto(user, 'rich text');
    const before = title();
    await finish();
    await onNewBranch();
    await lateFocus();
    expect(title()).toBe(before);
    expect(body()).toHaveFocus();
  });

  it('leaves the caret as before when an ordinary Save redraws rich text', async () => {
    rich = true;
    const branch = DATA['feature/news'];
    DATA['feature/news'] = [
      { path: HELLO, document: { title: 'Hello', body: 'Words' } },
    ];
    onTestFinished(() => {
      DATA['feature/news'] = branch;
    });
    useUnprotectedBranch();
    serverBody = (value) => ({ ...value, title: 'Stamped' });
    const user = userEvent.setup();
    window.location.hash = hashOf(HELLO);
    renderAdmin();
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );
    await user.click(body());
    await user.keyboard('{Meta>}s{/Meta}');
    await waitFor(() => expect(updates).toHaveLength(1));
    await waitFor(() => expect(title()).toHaveValue('Stamped'));
    expect(body()).not.toHaveFocus();
  });

  it.each([
    [
      'Save',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.click(screen.getByRole('button', { name: 'Save' })),
    ],
    [
      'Cmd+S from another box',
      async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(outsideInput());
        await user.keyboard('{Meta>}s{/Meta}');
      },
    ],
  ])(
    'gives the caret back after an ordinary %s, as before',
    async (_how, run) => {
      useUnprotectedBranch();
      const user = userEvent.setup();
      window.location.hash = hashOf(HELLO);
      renderAdmin();
      await user.type(
        await screen.findByRole('textbox', { name: /^Title\b/ }),
        '!'
      );
      const before = title();
      await run(user);
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() => expect(title()).not.toBe(before));
      await waitFor(() => expect(title()).toHaveFocus());
    }
  );

  it.each([
    ['Discard', (user: ReturnType<typeof userEvent.setup>) => discard(user)],
    [
      'an undo by hand',
      (user: ReturnType<typeof userEvent.setup>) =>
        user.type(title(), '{Backspace}'.repeat(' typed'.length)),
    ],
  ])(
    'never shows the old branch’s text after %s while the new branch is read',
    async (_how, revert) => {
      const { user, finish } = await saveHeld({
        landed: [{ path: OTHER, document: { title: 'Newer' } }],
      });
      await typeIn(user, OTHER);
      const read = holdRead();
      await finish();
      await onNewBranch();
      await revert(user);
      await waitFor(() =>
        expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull()
      );
      await read();
      await waitFor(() => expect(title()).toHaveValue('Newer'));
      expect(updates).toHaveLength(0);
    }
  );

  it('checks edits typed while a deleted branch is made again under its name', async () => {
    addSecondDocument();
    const news = DATA['feature/news'];
    DATA['feature/news'] = [...news, DATA.main[1]];
    onTestFinished(() => {
      DATA['feature/news'] = news;
    });
    useUnprotectedBranch();
    updateError = new ContentError('branch-not-found');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let release = () => {};
    saveToNewBranch = vi.fn(async ({ path, value }) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { path, document: value };
    });
    const user = userEvent.setup();
    window.location.hash = hashOf(HELLO);
    renderAdmin();
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );
    await save(user);
    const dialog = await screen.findByRole('dialog', {
      name: 'feature/news was deleted',
    });
    listOmits = 'feature/news';
    updateError = undefined;
    const name = within(dialog).getByRole('textbox', {
      name: /New branch name/,
    });
    await user.clear(name);
    await user.type(name, 'feature/news');
    await user.click(
      within(dialog).getByRole('button', { name: 'Save to new branch' })
    );
    await waitFor(() => expect(saveToNewBranch).toHaveBeenCalledOnce());
    await typeIn(user, OTHER);
    DATA['feature/news'] = [{ path: OTHER, document: { title: 'Newer' } }];
    await act(async () => release());
    await waitFor(() =>
      expect(useFormStore.getState().carriedBase[toFormId(OTHER)]).toBe(true)
    );
    await save(user);
    await waitFor(() => expect(title()).toHaveValue('Newer'));
    expect(updates).toHaveLength(0);
  });

  it('checks again when the write fails after the check', async () => {
    const { user, view } = await fallBack().then(async (moved) => {
      await moved.switchAway();
      return moved;
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    updateError = new Error('offline');
    await save(user);
    await waitFor(() =>
      expect(within(statusBar()).getByText('Save failed')).toBeVisible()
    );
    updateError = undefined;
    DATA.main = NEWER;
    await save(user);
    await waitFor(() => expect(title()).toHaveValue('Newer'));
    expect(updates).toHaveLength(0);
    view.unmount();
  });

  it('moves them to the new branch with the save, and writes them only when saved', async () => {
    const { user, finish } = await saveHeld();
    await typeIn(user, OTHER);
    const input = title();
    const read = holdRead();
    await finish();
    await onNewBranch();

    const unsaved = () => {
      expect(title()).toBe(input);
      expect(input).toHaveValue('Second typed');
      expect(input).toHaveFocus();
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
    };
    unsaved();
    await read();
    await user.type(input, '?');
    expect(input).toHaveValue('Second typed?');
    await waitFor(() =>
      expect(screen.queryByText(/Edits to “Second/)).toBeNull()
    );
    expect(updates).toHaveLength(0);
    expect(readDraft(toFormId(OTHER), undefined, undefined)).toBeUndefined();

    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    expect(
      within(dialog).getByRole('button', { name: /^main/ })
    ).not.toHaveTextContent('unsaved');
    await user.keyboard('{Escape}');

    await save(user);
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toEqual({
      branch: NEW_BRANCH,
      path: OTHER,
      value: { title: 'Second typed?' },
    });
    await waitFor(() =>
      expect(within(statusBar()).queryByText('Unsaved')).toBeNull()
    );
  });

  it('moves several documents, typed before and during the save, on screen or not', async () => {
    const main = DATA.main;
    DATA.main = [...main, { path: THIRD, document: { title: 'Third' } }];
    onTestFinished(() => {
      DATA.main = main;
    });
    const { user, finish } = await saveHeld({
      landed: [
        { path: OTHER, document: { title: 'Second' } },
        { path: THIRD, document: { title: 'Third' } },
      ],
      before: (editor) => typeIn(editor, THIRD),
    });
    await typeIn(user, OTHER);
    open(HELLO);
    expect(await screen.findByText(/Edits to “Second/)).toBeVisible();
    await finish();
    await onNewBranch();
    // Leaving B during the save said it was unsaved on `main`. The short wait
    // ends before the notice would expire by itself.
    await waitFor(
      () => expect(screen.queryByText(/are kept in this browser/)).toBeNull(),
      { timeout: 1000 }
    );

    open(OTHER);
    await waitFor(() => expect(title()).toHaveValue('Second typed'));
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
    expect(screen.queryByText('Resume your unsaved edits?')).toBeNull();
    await saveAll(user);
    await waitFor(() => expect(updates).toHaveLength(2));
    expect(updates.map(({ branch }) => branch)).toEqual([
      NEW_BRANCH,
      NEW_BRANCH,
    ]);
    expect(updates.map(({ value }) => value.title).sort()).toEqual([
      'Second typed',
      'Third typed',
    ]);
  });

  it('leaves a discarded document on the new branch’s version, with nothing written', async () => {
    const { user, finish } = await saveHeld({
      landed: [{ path: OTHER, document: { title: 'Second there' } }],
    });
    await typeIn(user, OTHER);
    await finish();
    await onNewBranch();
    await discard(user);
    await waitFor(() => expect(title()).toHaveValue('Second there'));
    expect(within(statusBar()).queryByText('Unsaved')).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it('shows the load error, and the edits once a later read succeeds', async () => {
    const { user, finish } = await saveHeld();
    await typeIn(user, OTHER);
    failGet = true;
    await finish();
    expect(
      await screen.findByRole('heading', { name: 'Cannot open document' })
    ).toBeVisible();
    expect(readAnyFormDirty()).toBe(true);
    failGet = false;
    open(HELLO);
    await screen.findByDisplayValue('Hello!');
    open(OTHER);
    await waitFor(() => expect(title()).toHaveValue('Second typed'));
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
  });

  it('keeps showing edits that storage will not move, and saves them', async () => {
    refuseSecondDrafts();
    const { user, finish } = await saveHeld();
    await typeIn(user, OTHER);
    await finish();
    await onNewBranch();

    expect(title()).toHaveValue('Second typed');
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
    expect(
      await screen.findByText('Edits can’t be stored in this browser')
    ).toBeVisible();
    expect(reloadBlocked()).toBe(true);
    await save(user);
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toMatchObject({ branch: NEW_BRANCH, path: OTHER });
  });

  it('offers moved edits back with Resume after a reload', async () => {
    const { user, view, finish } = await saveHeld();
    await typeIn(user, OTHER);
    await finish();
    await onNewBranch();
    view.unmount();
    simulateReload();
    localStorage.setItem(
      'tina-store',
      JSON.stringify({
        state: { branch: { current: NEW_BRANCH } },
        version: 0,
      })
    );
    BRANCHES.push({ name: NEW_BRANCH });
    onTestFinished(() => {
      BRANCHES.pop();
    });
    window.location.hash = hashOf(OTHER);
    renderAdmin();
    await waitFor(() => expect(title()).toHaveValue('Second'));
    await resume(user, /Resume your unsaved edits/);
    await waitFor(() => expect(title()).toHaveValue('Second typed'));
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
  });

  it('leaves the saved document mounted', async () => {
    const { user, finish } = await saveHeld();
    const input = title();
    await user.type(input, '?');
    await finish();
    await onNewBranch();
    await waitFor(() => expect(title()).toHaveValue('Hello!?'));
    expect(title()).toBe(input);
    expect(input).toHaveFocus();
  });

  it('shows the new branch’s version of a clean document, and saves typing in it', async () => {
    const { user, finish } = await saveHeld({
      landed: [{ path: OTHER, document: { title: 'Second there' } }],
    });
    open(OTHER);
    await screen.findByDisplayValue('Second');
    const read = holdRead();
    await finish();
    await onNewBranch();
    expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull();
    await read();
    await waitFor(() => expect(title()).toHaveValue('Second there'));
    expect(within(statusBar()).queryByText('Unsaved')).toBeNull();

    await user.type(title(), '?');
    expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
    await save(user);
    await waitFor(() => expect(updates).toHaveLength(1));
    expect(updates[0]).toMatchObject({
      branch: NEW_BRANCH,
      value: { title: 'Second there?' },
    });
  });

  it('never shows the previous branch’s clean document in an editable form after a switcher change', async () => {
    const other = DATA.other;
    DATA.other = [{ path: HELLO, document: { title: 'Hello on other' } }];
    onTestFinished(() => {
      DATA.other = other;
    });
    const user = userEvent.setup();
    window.location.hash = hashOf(HELLO);
    renderAdmin();
    await screen.findByRole('textbox', { name: /^Title\b/ });
    let read = () => {};
    holdNextGet = new Promise((resolve) => {
      read = resolve;
    });
    await user.click(screen.getByRole('button', { name: /^Branch:/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Branches' });
    await user.click(within(dialog).getByRole('button', { name: /^other/ }));

    expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull();
    await act(async () => read());
    await waitFor(() => expect(title()).toHaveValue('Hello on other'));
  });

  it.each([
    ['', 'Second'],
    [', and writes none over different content', 'Newer'],
  ])(
    'brings every edit along from a deleted branch%s',
    async (_case, landed) => {
      useUnprotectedBranch();
      const source = DATA['feature/news'];
      DATA['feature/news'] = [
        ...source,
        { path: OTHER, document: { title: 'Second' } },
      ];
      onTestFinished(() => {
        DATA['feature/news'] = source;
      });
      updateError = new ContentError('branch-not-found');
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let release = () => {};
      saveToNewBranch = vi.fn(async ({ name, path, value }) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        created[name] = [
          { path, document: value },
          { path: OTHER, document: { title: landed } },
        ];
        return { path, document: value };
      });
      const user = userEvent.setup();
      window.location.hash = '#/screens/branch-action';
      renderAdmin();
      await screen.findByText('branch action screen');
      open(HELLO);
      await user.type(
        await screen.findByRole('textbox', { name: /^Title\b/ }),
        '!'
      );
      listOmits = 'feature/news';
      await user.keyboard('{Meta>}s{/Meta}');
      const dialog = await screen.findByRole('dialog', {
        name: 'feature/news was deleted',
      });
      await user.click(
        within(dialog).getByRole('button', { name: 'Save to new branch' })
      );
      await waitFor(() => expect(saveToNewBranch).toHaveBeenCalledOnce());
      open(OTHER);
      await user.type(
        await screen.findByRole('textbox', { name: /^Title\b/ }),
        ' typed'
      );
      act(() =>
        useFormStore.getState().setSavePhase(toFormId(OTHER), {
          phase: 'failed',
          message: 'refused',
        })
      );
      updateError = undefined;
      await act(async () => release());

      await screen.findByRole('button', { name: /^Branch: feature\/news-2/ });
      await waitFor(() => expect(title()).toHaveValue('Second typed'));
      expect(within(statusBar()).queryByText(/^Saved|No changes/)).toBeNull();
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      expect(updates).toHaveLength(0);
      await user.keyboard('{Meta>}s{/Meta}');
      if (landed !== 'Second') {
        await waitFor(() => expect(title()).toHaveValue(landed));
        expect(updates).toHaveLength(0);
        return;
      }
      await waitFor(() => expect(updates).toHaveLength(1));
      expect(updates[0]).toMatchObject({
        branch: 'feature/news-2',
        value: { title: 'Second typed' },
      });
    }
  );

  it('saves a carried document when the branch it landed on is deleted too', async () => {
    useUnprotectedBranch();
    const source = DATA['feature/news'];
    DATA['feature/news'] = [
      ...source,
      { path: OTHER, document: { title: 'Second' } },
    ];
    onTestFinished(() => {
      DATA['feature/news'] = source;
    });
    updateError = new ContentError('branch-not-found');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let release = () => {};
    saveToNewBranch = vi.fn(async ({ path, value }) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return { path, document: value };
    });
    const user = userEvent.setup();
    window.location.hash = '#/screens/branch-action';
    renderAdmin();
    await screen.findByText('branch action screen');
    const saveToNew = async () => {
      await save(user);
      const dialog = await screen.findByRole('dialog', {
        name: /was deleted$/,
      });
      await user.click(
        within(dialog).getByRole('button', { name: 'Save to new branch' })
      );
    };
    open(HELLO);
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      '!'
    );
    listOmits = 'feature/news';
    await saveToNew();
    await waitFor(() => expect(saveToNewBranch).toHaveBeenCalledOnce());
    open(OTHER);
    await user.type(
      await screen.findByRole('textbox', { name: /^Title\b/ }),
      ' typed'
    );
    await act(async () => release());
    await screen.findByRole('button', { name: /^Branch: feature\/news-2/ });
    await waitFor(() => expect(title()).toHaveValue('Second typed'));

    listOmits = 'feature/news-2';
    failGet = true;
    getError = new ContentError('branch-not-found');
    saveToNewBranch.mockImplementationOnce(async ({ path, value }) => ({
      path,
      document: value,
    }));
    await saveToNew();
    await waitFor(() => expect(saveToNewBranch).toHaveBeenCalledTimes(2));
    expect(saveToNewBranch.mock.calls[1]?.[0]).toMatchObject({
      path: OTHER,
      value: { title: 'Second typed' },
    });
  });

  it.each([
    ['feature/news', 'feature/news', false],
    ['feature/news with storage refused', 'feature/news', true],
    ['the default by name', 'main', false],
  ])(
    'brings the edits to the default when it switches away from %s by itself',
    async (_case, current, refused) => {
      const kept = draftKey(toFormId(OTHER), undefined, 'other');
      localStorage.setItem(kept, 'another document');
      if (refused) {
        const real = localStorage.setItem.bind(localStorage);
        const spy = vi
          .spyOn(localStorage, 'setItem')
          .mockImplementation((key, value) => {
            if (key.includes(HELLO)) {
              throw new DOMException('full', 'QuotaExceededError');
            }
            real(key, value);
          });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        onTestFinished(() => {
          spy.mockRestore();
          warn.mockRestore();
        });
      }
      localStorage.setItem(
        'tina-store',
        JSON.stringify({ state: { branch: { current } }, version: 0 })
      );
      listOmits = current === 'main' ? undefined : current;
      let list = () => {};
      heldDefault = new Promise((resolve) => {
        list = resolve;
      });
      const user = userEvent.setup();
      window.location.hash = hashOf(HELLO);
      renderAdmin();
      await user.type(
        await screen.findByRole('textbox', { name: /^Title\b/ }),
        ' typed'
      );
      await act(async () => list());
      await waitFor(() =>
        expect(useFormStore.getState().branch).toBeUndefined()
      );
      await waitFor(() => expect(title()).toHaveValue('Hello typed'));
      expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      if (refused) {
        expect(
          await screen.findByText('Edits can’t be stored in this browser')
        ).toBeVisible();
      } else {
        expect(screen.queryByText(/in this browser/)).toBeNull();
      }
      expect(updates).toHaveLength(0);
      expect(localStorage.getItem(kept)).toBe('another document');
    }
  );

  it.each([
    ['a failed save', true],
    ['typing during a good save', false],
  ])(
    'leaves Save working after %s ends as the admin falls back',
    async (_case, fails) => {
      holdUpdates = true;
      // A save that lands leaves its own values as the base to compare.
      const { user, list } = await fallBack(
        fails
          ? {}
          : { main: [{ path: HELLO, document: { title: 'Hello typed' } }] }
      );
      await save(user);
      await waitFor(() => expect(releaseUpdate).toBeDefined());
      if (!fails) await user.type(title(), '!');
      // The list returns while the save still runs, so the switch waits for it.
      await list();
      expect(useFormStore.getState().branch).toBe('feature/news');
      if (fails) updateError = new Error('offline');
      await act(async () => releaseUpdate?.());
      await waitFor(() =>
        expect(useFormStore.getState().branch).toBeUndefined()
      );
      updateError = undefined;
      holdUpdates = false;
      const written = updates.length;
      await save(user);
      await waitFor(() => expect(updates).toHaveLength(written + 1));
    }
  );

  describe('an open level', () => {
    const headline = () =>
      screen.queryByRole('textbox', { name: /^Headline\b/ });
    const HERO = {
      _template: 'hero',
      title: 'Fresh',
      extra: { headline: 'deep' },
    };

    const openLevel = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(
        await screen.findByRole('button', { name: 'Open Extra' })
      );
      await user.click(
        await screen.findByRole('textbox', { name: /^Headline\b/ })
      );
    };

    // The block with an open level is the saved document, or one that moves.
    const landWithLevel = async (which: 'saved' | 'moved') => {
      templated = true;
      const main = DATA.main;
      DATA.main = [...main, { path: BLOCK, document: HERO }];
      onTestFinished(() => {
        DATA.main = main;
      });
      const moved = which === 'moved';
      const { user, finish } = await saveHeld({
        saved: moved ? HELLO : BLOCK,
        landed: moved
          ? [{ path: BLOCK, document: HERO }]
          : [{ path: OTHER, document: { title: 'Second' } }],
      });
      if (moved) {
        open(BLOCK);
        await user.type(await screen.findByDisplayValue('Fresh'), ' typed');
      } else {
        await openLevel(user);
        await user.keyboard(' typed');
      }
      await finish();
      // The new branch is named after the saved document.
      await screen.findByRole('button', { name: /^Branch: docs\// });
      if (moved) await openLevel(user);
      return user;
    };

    it.each([
      [
        'the server changes a value',
        () => {
          serverBody = (value) => ({ ...value, title: 'Stamped' });
        },
      ],
      [
        'a beforeSave hook changes a value',
        () => {
          hookTitle = 'Stamped';
        },
      ],
      ['nothing changes', () => {}],
    ])(
      'stays open at the first save of a moved document when %s',
      async (_case, change) => {
        const user = await landWithLevel('moved');
        change();
        await user.keyboard('{Meta>}s{/Meta}');
        await waitFor(() => expect(updates).toHaveLength(1));
        await waitFor(() =>
          expect(within(statusBar()).queryByText('Unsaved')).toBeNull()
        );
        expect(headline()).toHaveValue('deep');
        expect(headline()).not.toHaveFocus();
      }
    );

    it('stays open at the first save of a saved document typed in during the save', async () => {
      const user = await landWithLevel('saved');
      serverBody = (value) => ({ ...value, title: 'Stamped' });
      await user.keyboard('{Meta>}s{/Meta}');
      await waitFor(() => expect(updates).toHaveLength(1));
      await waitFor(() =>
        expect(within(statusBar()).queryByText('Unsaved')).toBeNull()
      );
      expect(headline()).toHaveValue('deep typed');
      expect(headline()).not.toHaveFocus();
    });

    it.each([
      ['moved', 'the server'],
      ['moved', 'a beforeSave hook'],
      ['saved', 'the server'],
    ] as const)(
      'keeps the keys typed in a %s document when %s changes a value and newer edits wait',
      async (which, by) => {
        const user = await landWithLevel(which);
        if (by === 'the server') {
          serverBody = (value) => ({ ...value, title: 'Stamped' });
        } else {
          hookTitle = 'Stamped';
        }
        holdUpdates = true;
        await user.keyboard('{Meta>}s{/Meta}');
        await waitFor(() => expect(releaseUpdate).toBeDefined());
        const input = headline();
        const typed = which === 'moved' ? 'deep' : 'deep typed';
        await user.keyboard('4');
        await act(async () => releaseUpdate?.());
        await waitFor(() => expect(updates).toHaveLength(1));
        await user.keyboard('5');
        expect(headline()).toBe(input);
        expect(input).toHaveValue(`${typed}45`);
        expect(input).toHaveFocus();
        expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
      }
    );

    it('gives no focus back to a level left while the save runs', async () => {
      const user = await landWithLevel('moved');
      serverBody = (value) => ({ ...value, title: 'Stamped' });
      holdUpdates = true;
      await user.keyboard('{Meta>}s{/Meta}');
      await waitFor(() => expect(releaseUpdate).toBeDefined());
      await user.keyboard('4');
      const branch = screen.getByRole('button', { name: /^Branch: docs\// });
      act(() => branch.focus());
      await act(async () => releaseUpdate?.());
      await waitFor(() => expect(updates).toHaveLength(1));
      await user.keyboard('5');
      expect(branch).toHaveFocus();
      expect(headline()).toHaveValue('deep4');
    });
  });

  describe('a new document', () => {
    const NOTE = { _template: 'hero', title: 'Fresh', seo: { note: 'deep' } };
    // Hello is saved to a new branch while a new block, never written, is typed in.
    const moveNew = async (landed: DocumentEntry[] = []) => {
      templated = true;
      canCreate = true;
      writeDraft(
        toFormId(BLOCK),
        { values: NOTE, baseline: {}, new: true },
        undefined,
        undefined
      );
      const { user, finish } = await saveHeld({ landed });
      open(BLOCK);
      await user.type(await screen.findByDisplayValue('Fresh'), ' typed');
      const input = title();
      const read = holdRead();
      return {
        user,
        input,
        read,
        move: async () => {
          await finish();
          await onNewBranch();
        },
      };
    };

    it.each([
      ['', false],
      [' that storage will not move', true],
    ])(
      'stays open with its nested values%s, and Save creates it there',
      async (_case, refused) => {
        const { user, input, read, move } = await moveNew();
        if (refused) {
          const real = localStorage.setItem.bind(localStorage);
          const spy = vi
            .spyOn(localStorage, 'setItem')
            .mockImplementation((key, value) => {
              if (key.includes(BLOCK)) {
                throw new DOMException('full', 'QuotaExceededError');
              }
              real(key, value);
            });
          const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
          onTestFinished(() => {
            spy.mockRestore();
            warn.mockRestore();
          });
        }
        await move();
        expect(title()).toBe(input);
        expect(input).toHaveValue('Fresh typed');
        expect(within(statusBar()).getByText('Unsaved')).toBeVisible();
        await read();
        if (!refused) {
          const id = toFormId(BLOCK);
          expect(readDraft(id, undefined, NEW_BRANCH)?.new).toBe(true);
          expect(readDraft(id, undefined, undefined)).toBeUndefined();
        }
        expect(creates).toHaveLength(0);
        await save(user);
        await waitFor(() => expect(creates).toHaveLength(1));
        expect(creates[0]).toEqual({
          branch: NEW_BRANCH,
          path: BLOCK,
          value: { ...NOTE, title: 'Fresh typed' },
        });
      }
    );

    it.each([
      ['while the new branch is still being read', []],
      [
        'with a file of another template at its path',
        [{ path: BLOCK, document: { _template: 'quote', words: 'Theirs' } }],
      ],
    ])('can be discarded %s', async (_case, landed) => {
      const { user, read, move } = await moveNew(landed);
      if (landed.length > 0) await read();
      await move();
      await waitFor(() => expect(title()).toHaveValue('Fresh typed'));
      await discard(user);
      await waitFor(() =>
        expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull()
      );
      expect(window.location.hash).not.toContain('fresh');
      expect(creates).toHaveLength(0);
      expect(updates).toHaveLength(0);
      expect(readDraft(toFormId(BLOCK), undefined, NEW_BRANCH)).toBeUndefined();
      await read();
    });

    it('writes nothing over a file at its path, and Resume puts the edits on top', async () => {
      const { user, read, move } = await moveNew([
        {
          path: BLOCK,
          document: { _template: 'hero', title: 'Theirs' },
        },
      ]);
      await read();
      await move();
      await save(user);
      await waitFor(() => expect(title()).toHaveValue('Theirs'));
      expect(creates).toHaveLength(0);
      expect(updates).toHaveLength(0);
      await resume(user);
      await waitFor(() => expect(title()).toHaveValue('Fresh typed'));
    });
  });

  describe('a file of another template at its path', () => {
    const QUOTE = { _template: 'quote', words: 'Theirs' };
    const HERO = { _template: 'hero', title: 'Mine' };
    const REFUSED =
      "Couldn't save. This document uses another template on this branch.";
    const words = () => screen.queryByRole('textbox', { name: /^Words\b/ });

    const addBlock = (branch: 'main' | 'feature/news') => {
      const before = DATA[branch];
      DATA[branch] = [...before, { path: BLOCK, document: HERO }];
      onTestFinished(() => {
        DATA[branch] = before;
      });
    };

    // Hello is saved to a new branch while a hero block is typed in. The new
    // branch has `file` at the block's path.
    const moveBlock = async (
      when: 'on screen' | 'opened after it' | 'reopened before it',
      { isNew = false, file = QUOTE as TinaDocument } = {}
    ) => {
      templated = true;
      canCreate = true;
      if (isNew) {
        writeDraft(
          toFormId(BLOCK),
          { values: HERO, baseline: {}, new: true },
          undefined,
          undefined
        );
      } else {
        addBlock('main');
      }
      const { user, finish } = await saveHeld({
        landed: [{ path: BLOCK, document: file }],
      });
      open(BLOCK);
      await user.type(await screen.findByDisplayValue('Mine'), ' typed');
      if (when !== 'on screen') open(HELLO);
      if (when === 'reopened before it') {
        open(BLOCK);
        await screen.findByDisplayValue('Mine typed');
      }
      await finish();
      await onNewBranch();
      return {
        user,
        show: async () => {
          if (when === 'opened after it') open(BLOCK);
          await waitFor(() => expect(title()).toHaveValue('Mine typed'));
        },
      };
    };

    const expectRefused = async () => {
      await waitFor(() =>
        expect(within(statusBar()).getByText('Save failed')).toBeVisible()
      );
      expect(title()).toHaveValue('Mine typed');
      expect(words()).toBeNull();
      expect(screen.queryByText(/Someone else saved/)).toBeNull();
      expect(updates).toHaveLength(0);
      expect(creates).toHaveLength(0);
    };

    describe.each([
      ['an existing document', false],
      ['a new document', true],
    ])('for %s', (_kind, isNew) => {
      it.each(['on screen', 'opened after it', 'reopened before it'] as const)(
        'keeps the text and refuses Save, %s',
        async (when) => {
          vi.spyOn(console, 'error').mockImplementation(() => {});
          const { user, show } = await moveBlock(when, { isNew });
          await show();
          expect(words()).toBeNull();
          expect(within(statusBar()).getByText('Unsaved')).toBeVisible();

          await save(user);
          await expectRefused();
          const toast = (await screen.findByText(REFUSED)).closest(
            '[data-slot=toast]'
          ) as HTMLElement;
          expect(toast).toHaveTextContent(
            'Your edits are kept here. Copy what you need to another document before you discard them or reload.'
          );
          expect(
            within(toast).getAllByRole('button', { name: 'Dismiss' })[0]
          ).toBeVisible();
          expect(
            within(toast).queryByRole('button', { name: 'Retry' })
          ).toBeNull();
        }
      );

      it('refuses Save All, and saves once the file has its template', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user } = await moveBlock('opened after it', { isNew });
        await saveAll(user);
        await waitFor(() =>
          expect(
            useFormStore.getState().saveAll.results[toFormId(BLOCK)]
          ).toMatchObject({ status: 'failed' })
        );
        await user.click(screen.getByRole('button', { name: 'Save results' }));
        const results = await screen.findByRole('dialog', {
          name: 'Save results',
        });
        expect(results).toHaveTextContent(`Failed: ${REFUSED}`);
        await user.keyboard('{Escape}');
        expect(updates).toHaveLength(0);
        expect(creates).toHaveLength(0);

        // A new document has nothing to compare with, so its path is freed.
        created[NEW_BRANCH] = isNew ? [] : [{ path: BLOCK, document: HERO }];
        await saveAll(user);
        await waitFor(() => expect(isNew ? creates : updates).toHaveLength(1));
      });
    });

    it('drops the Save All failed row after an undo by hand', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, show } = await moveBlock('opened after it');
      await show();
      await saveAll(user);
      const row = () =>
        useFormStore.getState().saveAll.results[toFormId(BLOCK)];
      await waitFor(() => expect(row()).toMatchObject({ status: 'failed' }));
      await user.type(title(), '{Backspace}'.repeat(' typed'.length));
      await waitFor(() => expect(row()).toBeUndefined());
    });

    it.each(['on screen', 'opened after it', 'reopened before it'] as const)(
      'shows the file after Discard, and saves typing in it, %s',
      async (when) => {
        const { user, show } = await moveBlock(when);
        await show();
        await save(user);
        expect(await screen.findByText(REFUSED)).toBeVisible();
        await discard(user);
        await waitFor(() => expect(words()).toHaveValue('Theirs'));
        expect(
          within(statusBar()).queryByText(/Unsaved|Save failed/)
        ).toBeNull();
        await user.type(screen.getByRole('textbox', { name: /^Words\b/ }), '!');
        await save(user);
        await waitFor(() => expect(updates).toHaveLength(1));
        expect(updates[0].value).toEqual({ ...QUOTE, words: 'Theirs!' });
        expect(words()).toHaveValue('Theirs!');
      }
    );

    it.each(['on screen', 'opened after it', 'reopened before it'] as const)(
      'shows the file, and drops the failure, after an undo by hand, %s',
      async (when) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { user, show } = await moveBlock(when);
        await show();
        await save(user);
        expect(await screen.findByText(REFUSED)).toBeVisible();
        await user.type(title(), '{Backspace}'.repeat(' typed'.length));
        await waitFor(() => expect(words()).toHaveValue('Theirs'));
        await waitFor(() => expect(screen.queryByText(REFUSED)).toBeNull());
        expect(
          within(statusBar()).queryByText(/Unsaved|Save failed/)
        ).toBeNull();
        expect(updates).toHaveLength(0);
      }
    );

    it.each([
      ['Discard', 'discard'],
      ['an undo by hand', 'undo'],
    ])(
      'with the same template, opened after the switch, shows the file after %s',
      async (_how, how) => {
        const file = { _template: 'hero', title: 'Theirs' };
        const { user, show } = await moveBlock('opened after it', { file });
        await show();
        if (how === 'discard') await discard(user);
        else await user.type(title(), '{Backspace}'.repeat(' typed'.length));
        await waitFor(() => expect(title()).toHaveValue('Theirs'));
        expect(updates).toHaveLength(0);
      }
    );

    it.each(['on screen', 'opened after it', 'reopened before it'] as const)(
      'leaves a new document on Discard, %s',
      async (when) => {
        const { user, show } = await moveBlock(when, { isNew: true });
        await show();
        await discard(user);
        await waitFor(() =>
          expect(screen.queryByRole('textbox', { name: /^Title\b/ })).toBeNull()
        );
        expect(window.location.hash).not.toContain('fresh');
        expect(updates).toHaveLength(0);
        expect(creates).toHaveLength(0);
      }
    );

    it('shows the text, not a notice, for a template the schema does not have', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { user, show } = await moveBlock('opened after it', {
        file: { _template: 'gone' },
      });
      await show();
      await save(user);
      await expectRefused();
      expect(
        await screen.findByText("Couldn't save. Something went wrong.")
      ).toBeVisible();
    });

    it.each([
      ['never brings discarded text back', 'discard'],
      ['puts the edits aside on a conflict and saves typing over it', 'save'],
    ])(
      'with the same template, reopened before the switch, %s',
      async (_c, how) => {
        const file = { _template: 'hero', title: 'Theirs' };
        const { user, show } = await moveBlock('reopened before it', { file });
        await show();
        if (how === 'discard') await discard(user);
        else await save(user);
        await waitFor(() => expect(title()).toHaveValue('Theirs'));
        expect(updates).toHaveLength(0);
        await user.type(title(), '!');
        await save(user);
        await waitFor(() => expect(updates).toHaveLength(1));
        expect(updates[0].value).toMatchObject({ title: 'Theirs!' });
        expect(title()).toHaveValue('Theirs!');
      }
    );

    it('creates no branch from a protected default', async () => {
      templated = true;
      vi.spyOn(console, 'error').mockImplementation(() => {});
      addBlock('feature/news');
      saveToNewBranch = vi.fn(async ({ path, value }) => ({
        path,
        document: value,
      }));
      const { user, switchAway } = await fallBack({
        path: BLOCK,
        main: [{ path: BLOCK, document: QUOTE }],
        protectedMain: true,
        at: hashOf(BLOCK),
      });
      await switchAway();
      await waitFor(() => expect(title()).toHaveValue('Mine typed'));
      await save(user);
      const dialog = await screen.findByRole('dialog', {
        name: 'Save to a new branch',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Save' }));
      const advised = new RegExp(`${REFUSED} Your edits are kept here`);
      expect(await screen.findByText(advised)).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'Retry save' }));
      expect(await screen.findByText(advised)).toBeVisible();
      expect(saveToNewBranch).not.toHaveBeenCalled();
      expect(title()).toHaveValue('Mine typed');
      expect(updates).toHaveLength(0);
    });
  });

  it('keeps a document whose file is gone listed, not shown, after a reload', async () => {
    const { view, switchAway } = await fallBack({ main: [] });
    await switchAway();
    await waitFor(() => expect(title()).toHaveValue('Hello typed'));
    view.unmount();
    simulateReload();
    window.location.hash = hashOf(HELLO);
    renderAdmin();
    expect(await screen.findByText('Document not found')).toBeVisible();
    act(() => {
      window.location.hash = '#/collections?unsaved';
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const gone = await screen.findByRole('list', {
      name: 'Edits for documents that are gone',
    });
    expect(
      within(gone).getByText(
        'Its file was not found. The edits are still kept here.'
      )
    ).toBeVisible();
    expect(
      within(gone).getByRole('button', { name: /^Discard/ })
    ).toBeVisible();
  });
});
