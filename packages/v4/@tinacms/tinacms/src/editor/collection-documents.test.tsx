import type { FormId } from '../form/form-store';
import { toFieldAddress } from '../core/field/address';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { createStore } from 'zustand';
import type { AuthSlice, UserId } from '../core/auth/contract';
import {
  type ContentProvider,
  ContentError,
  type DocumentEntry,
  type DocumentReferrer,
} from '../core/content/contract';
import type { FieldRegistry } from '../core/field/registry';
import type { TinaStoreState } from '../core/plugin';
import type { CollectionSchema, FieldSchema } from '../core/schema/types';
import {
  draftKey,
  readDraft,
  readWaitingDrafts,
  unmarkStoredDrafts,
  writeDraft,
  writeWaitingDrafts,
} from '../form/drafts';
import {
  readFormStore,
  syncDrafts,
  toFormId,
  toFormValues,
  useFormStore,
} from '../form/form-store';
import { connectionOf } from '../test/connection';
import { simulateReload } from '../test/simulate-reload';
import {
  UnsavedReferrersError,
  useCollectionActions,
  useCollectionCapabilities,
  usePermissionsState,
  useDocumentsPage,
  useDraftCounts,
  useNewDocumentDrafts,
} from './collection-documents';
import { contentKeys, useDocument } from './content-queries';
import { type TinaRuntime, TinaRuntimeContext } from './context';

const unsavedScan = vi.hoisted(() => ({ fails: false }));

vi.mock('../form/form-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../form/form-store')>();
  return {
    ...actual,
    readUnsavedDocuments: () => {
      if (unsavedScan.fails) throw new Error('The drafts cannot be read.');
      return actual.readUnsavedDocuments();
    },
  };
});

const POST: CollectionSchema = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [{ name: 'title', label: 'Title', type: 'string' }],
};

const REFERENCE_TO_POST: FieldSchema = {
  name: 'related',
  label: 'Related',
  type: 'reference',
  collections: ['post'],
};

const LINKING_POST: CollectionSchema = {
  ...POST,
  fields: [...POST.fields, REFERENCE_TO_POST],
};

const PAGE: CollectionSchema = {
  name: 'page',
  path: 'content/pages',
  format: 'mdx',
  fields: [
    { name: 'title', label: 'Title', type: 'string' },
    REFERENCE_TO_POST,
  ],
};

const ORIGINAL: DocumentEntry = {
  path: 'content/posts/a/hello.mdx',
  document: { title: 'Hello' },
};

const signedIn = (roles: string[], id = 'u1'): AuthSlice =>
  ({
    status: 'signed-in',
    user: { id: id as UserId },
    roles,
    getToken: async () => undefined,
    login: async () => undefined,
    logout: async () => undefined,
    LoginScreen: () => null,
  }) as unknown as AuthSlice;

const provider = (
  overrides: Partial<ContentProvider> = {}
): ContentProvider => ({
  list: vi.fn(async () => connectionOf([])),
  get: vi.fn(async () => null),
  update: vi.fn(async (_c, path, value) => ({ path, document: value })),
  create: vi.fn(async (_c, path, value) => ({ path, document: value })),
  rename: vi.fn(async (_c, from, to) => ({
    entry: { path: to },
    referrers: [],
  })),
  delete: vi.fn(async () => undefined),
  referrers: vi.fn(async () => []),
  createFolder: vi.fn(async (_c, folder) => ({
    path: folder,
    name: folder,
    documentCount: 0,
  })),
  renameFolder: vi.fn(async (_c, from, to) => ({
    folder: { path: to, name: to, documentCount: 1 },
    moved: [
      {
        from: `content/posts/${from}/hello.mdx`,
        to: `content/posts/${to}/hello.mdx`,
      },
    ],
    referrers: [],
  })),
  deleteFolder: vi.fn(async (_c, folder) => ({
    deleted: [`content/posts/${folder}/hello.mdx`],
  })),
  ...overrides,
});

const setup = (
  content: ContentProvider,
  {
    auth,
    collection = POST,
    collections = [collection],
  }: {
    auth?: AuthSlice;
    collection?: CollectionSchema;
    collections?: CollectionSchema[];
  } = {}
) => {
  const store = createStore<TinaStoreState>()(() => ({
    content: content as unknown as Record<string, unknown>,
    ...(auth ? { auth: auth as unknown as Record<string, unknown> } : {}),
  }));
  const runtime = {
    store,
    schema: { collections },
    registry: { get: () => undefined } as unknown as FieldRegistry,
    serverHooks: new Set<string>(),
    rpcUrl: '/api/tina',
  } as unknown as TinaRuntime;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TinaRuntimeContext value={runtime}>{children}</TinaRuntimeContext>
    </QueryClientProvider>
  );
  return { wrapper, queryClient, store };
};

const draftOf = (path: string) => readDraft(toFormId(path), undefined);

const keepEditsTo = (path: string, title: string) => {
  const id = toFormId(path);
  const store = readFormStore();
  store.registerForm(id, toFormValues({ title: 'Hello' }));
  store.setFieldValue(id, 'title' as never, title);
};

const storedEntries = () =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, at) => {
      const key = localStorage.key(at) as string;
      return [key, localStorage.getItem(key)];
    })
  );

// Storage takes a write only while all keys and values stay under the limit.
const limitStorage = (limit: number) => {
  const real = localStorage.setItem.bind(localStorage);
  return refuseWith((key, value) => {
    const others = Object.entries(storedEntries()).filter(([at]) => at !== key);
    const size = [...others, [key, value]].join('').length;
    if (size > limit) throw new Error('quota');
    real(key, value);
  });
};

const refuseWith = (setItem: (key: string, value: string) => void) => {
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(setItem);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const restore = () => {
    spy.mockRestore();
    warn.mockRestore();
  };
  onTestFinished(restore);
  return restore;
};

// Storage refuses writes of the keys that match, for one test.
const refuseWrites = (match: (key: string) => boolean) => {
  const real = localStorage.setItem.bind(localStorage);
  return refuseWith((key, value) => {
    if (match(key)) throw new Error('quota');
    real(key, value);
  });
};

let stopSyncingDrafts: () => void;

beforeEach(() => {
  unsavedScan.fails = false;
  useFormStore.setState({ userId: undefined });
  stopSyncingDrafts = syncDrafts();
});

afterEach(() => {
  stopSyncingDrafts();
});

describe('useDocumentsPage', () => {
  it('asks list for one page and keys it under the collection list key', async () => {
    const content = provider({
      list: vi.fn(async () => connectionOf([{ path: 'content/posts/a.mdx' }])),
    });
    const { wrapper, queryClient } = setup(content);
    const query = { folder: 'a', first: 50 };
    const { result } = renderHook(() => useDocumentsPage('post', query), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(content.list).toHaveBeenCalledWith('post', query);
    expect(
      queryClient
        .getQueryCache()
        .findAll({ queryKey: contentKeys.list('post') })
    ).toHaveLength(1);
  });
});

describe('useCollectionCapabilities', () => {
  const capabilities = (
    content: ContentProvider,
    options?: Parameters<typeof setup>[1],
    folder = ''
  ) => {
    const { wrapper } = setup(content, options);
    return renderHook(() => useCollectionCapabilities('post', folder), {
      wrapper,
    }).result.current;
  };

  it('allows everything when no auth plugin is mounted', () => {
    expect(capabilities(provider())).toEqual({
      canCreateFolder: true,
      canCreateDocument: true,
      canRename: true,
      canDuplicate: true,
      canDelete: true,
    });
  });

  it('hides an action the provider has no operation for', () => {
    const result = capabilities(
      provider({ rename: undefined, delete: undefined })
    );
    expect(result.canRename).toBe(false);
    expect(result.canDelete).toBe(false);
    expect(result.canDuplicate).toBe(true);
  });

  it('hides New document and Duplicate for a provider with no create, as on TinaCloud', () => {
    const result = capabilities(provider({ create: undefined }));
    expect(result.canCreateDocument).toBe(false);
    expect(result.canDuplicate).toBe(false);
  });

  it('hides New document and Duplicate for a templates collection on a provider without templateSaves', () => {
    const templated: CollectionSchema = {
      name: 'post',
      path: 'content/posts',
      format: 'mdx',
      templates: [{ name: 'article', fields: [] }],
    };
    const without = capabilities(provider(), { collection: templated });
    expect(without.canCreateDocument).toBe(false);
    expect(without.canDuplicate).toBe(false);
    const withFlag = capabilities(provider({ templateSaves: true }), {
      collection: templated,
    });
    expect(withFlag.canCreateDocument).toBe(true);
    expect(withFlag.canDuplicate).toBe(true);
  });

  it('hides Duplicate when canCreate is off, even with canDuplicate on', () => {
    const result = capabilities(provider(), {
      collection: {
        ...POST,
        allowedActions: { canCreate: false, canDuplicate: true },
      },
    });
    expect(result.canCreateDocument).toBe(false);
    expect(result.canDuplicate).toBe(false);
  });

  describe('with an auth plugin (session/permissions)', () => {
    const NONE = {
      canCreateFolder: false,
      canCreateDocument: false,
      canRename: false,
      canDuplicate: false,
      canDelete: false,
    };
    const ALL = {
      canCreateFolder: true,
      canCreateDocument: true,
      canRename: true,
      canDuplicate: true,
      canDelete: true,
    };
    const answer = (respond: () => Promise<Response> | Response) => {
      const fetchMock = vi.fn(async () => respond());
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    };
    const capabilitiesOf = (auth: AuthSlice) => {
      const { wrapper, store } = setup(provider(), { auth });
      const hook = renderHook(() => useCollectionCapabilities('post', ''), {
        wrapper,
      });
      return { hook, store };
    };
    afterEach(() => vi.unstubAllGlobals());

    it('shows only Delete to an author whose server role holds only content:delete', async () => {
      answer(() => Response.json(['content:delete']));
      const { hook } = capabilitiesOf(signedIn(['author']));
      await waitFor(() => expect(hook.result.current.canDelete).toBe(true));
      expect(hook.result.current).toEqual({ ...NONE, canDelete: true });
    });

    it('shows every action when the answer grants them', async () => {
      answer(() =>
        Response.json([
          'content:save',
          'content:create',
          'content:rename',
          'content:delete',
        ])
      );
      const { hook } = capabilitiesOf(signedIn(['editor']));
      await waitFor(() => expect(hook.result.current).toEqual(ALL));
    });

    it('shows no action to a role with no permissions', async () => {
      const fetchMock = answer(() => Response.json([]));
      const { hook } = capabilitiesOf(signedIn(['viewer']));
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
      await act(async () => {});
      expect(hook.result.current).toEqual(NONE);
    });

    const bothOf = (auth: AuthSlice) => {
      const { wrapper } = setup(provider(), { auth });
      return renderHook(
        () => ({
          capabilities: useCollectionCapabilities('post', ''),
          state: usePermissionsState(),
        }),
        { wrapper }
      );
    };

    it.each([
      [
        'a 500',
        () =>
          Response.json(
            { error: { code: 'boom', message: 'Server error' } },
            { status: 500 }
          ),
      ],
      [
        'a network error',
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
    ])(
      'shows no action after %s, for an editor and for a custom role, and offers a retry',
      async (_name, respond) => {
        const failing = answer(respond);
        for (const role of ['editor', 'custom-author']) {
          const hook = bothOf(signedIn([role], role));
          await waitFor(() =>
            expect(hook.result.current.state?.status).toBe('failed')
          );
          expect(hook.result.current.capabilities).toEqual(NONE);
          vi.stubGlobal(
            'fetch',
            vi.fn(async () => Response.json(['content:delete']))
          );
          await act(async () => hook.result.current.state?.retry());
          await waitFor(() =>
            expect(hook.result.current.capabilities.canDelete).toBe(true)
          );
          expect(hook.result.current.state?.status).toBe('ready');
          hook.unmount();
          vi.stubGlobal('fetch', failing);
        }
      }
    );

    it('shows no action while the answer is pending, for an editor and for a custom role', async () => {
      const pending = answer(() => new Promise<Response>(() => {}));
      for (const roles of [['editor'], ['custom-author']]) {
        const hook = bothOf(signedIn(roles, roles[0]));
        await waitFor(() => expect(pending).toHaveBeenCalled());
        await act(async () => {});
        expect(hook.result.current.capabilities).toEqual(NONE);
        expect(hook.result.current.state?.status).toBe('pending');
        hook.unmount();
      }
    });

    it.each([
      ['404', () => new Response('', { status: 404 })],
      ['405', () => new Response('', { status: 405 })],
      [
        'a non-JSON body',
        () =>
          new Response('<html></html>', {
            headers: { 'content-type': 'text/html' },
          }),
      ],
    ])(
      'falls back to the default role map when the route answers %s',
      async (_case, respond) => {
        answer(respond);
        const editor = capabilitiesOf(signedIn(['editor']));
        await waitFor(() => expect(editor.hook.result.current).toEqual(ALL));
        editor.hook.unmount();
        const guest = capabilitiesOf(signedIn(['guest']));
        await act(async () => {});
        expect(guest.hook.result.current).toEqual(NONE);
      }
    );

    it('shows every action when the server answers the wildcard', async () => {
      answer(() => Response.json(['*']));
      const { hook } = capabilitiesOf(signedIn(['guest']));
      await waitFor(() => expect(hook.result.current).toEqual(ALL));
    });

    it("never shows the previous user's answer after a switch of user", async () => {
      let release: (response: Response) => void = () => {};
      const fetchMock = answer(() => Response.json(['*']));
      const { hook, store } = capabilitiesOf(signedIn(['admin'], 'ada'));
      await waitFor(() => expect(hook.result.current).toEqual(ALL));

      fetchMock.mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          })
      );
      act(() => {
        store.setState({
          auth: signedIn(['admin'], 'grace') as unknown as Record<
            string,
            unknown
          >,
        });
      });
      expect(hook.result.current).toEqual(NONE);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      await act(async () => release(Response.json(['content:delete'])));
      await waitFor(() =>
        expect(hook.result.current).toEqual({ ...NONE, canDelete: true })
      );
    });
  });

  it('follows the allowedActions switches', () => {
    const result = capabilities(
      provider(),
      {
        collection: {
          ...POST,
          allowedActions: {
            canDelete: false,
            canDuplicate: false,
            canCreateNestedFolder: false,
          },
        },
      },
      'a'
    );
    expect(result).toMatchObject({
      canDelete: false,
      canDuplicate: false,
      canCreateFolder: false,
      canRename: true,
    });
  });
});

describe('useCollectionActions', () => {
  it('moves the drafts of a renamed document and refreshes the lists', async () => {
    const content = provider();
    const { wrapper, queryClient } = setup(content);
    const from = 'content/posts/a/hello.mdx';
    const to = 'content/posts/a/renamed.mdx';
    keepEditsTo(from, 'Edited');
    expect(draftOf(from)).toBeDefined();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameDocument(from, to));
    expect(content.rename).toHaveBeenCalledWith('post', from, to);
    expect(draftOf(from)).toBeUndefined();
    expect(draftOf(to)?.values).toMatchObject({ title: 'Edited' });
    expect(readFormStore().forms[toFormId(to)]).toBeDefined();
    expect(readFormStore().forms[toFormId(from)]).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: contentKeys.list('post', undefined),
    });
  });

  it('shows the moved file to a screen that is open on the new name', async () => {
    const from = 'content/posts/a/hello.mdx';
    const to = 'content/posts/a/renamed.mdx';
    let filePath = from;
    const { wrapper } = setup(
      provider({
        get: vi.fn(async (_c, path) =>
          path === filePath ? { ...ORIGINAL, path } : null
        ),
        rename: vi.fn(async (_c, _from, path) => {
          filePath = path;
          return { entry: { path }, referrers: [] };
        }),
      })
    );
    const { result } = renderHook(
      () => ({
        read: useDocument('post', to),
        actions: useCollectionActions('post'),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.read.isLoading).toBe(false));
    expect(result.current.read.entry).toBeNull();
    await act(() => result.current.actions.renameDocument(from, to));
    await waitFor(() =>
      expect(result.current.read.entry).toEqual({ ...ORIGINAL, path: to })
    );
  });

  it('resolves a rename and keeps the draft when storage refuses writes', async () => {
    const { wrapper } = setup(provider());
    const from = 'content/posts/a/hello.mdx';
    const to = 'content/posts/a/renamed.mdx';
    keepEditsTo(from, 'Edited');
    refuseWrites(() => true);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameDocument(from, to));
    expect(draftOf(from)?.values).toMatchObject({ title: 'Edited' });
    expect(draftOf(to)).toBeUndefined();
    expect(readFormStore().forms[toFormId(to)]).toBeDefined();
  });

  it.each([
    [
      'discarded',
      (path: string) => readFormStore().discardStoredDraft(toFormId(path)),
    ],
    [
      'saved',
      (path: string) => {
        const id = toFormId(path);
        readFormStore().seedNewDocument(
          id,
          toFormValues({ title: 'New' }) as never
        );
        readFormStore().markSaved(id);
      },
    ],
  ])(
    'moves each document of a renamed folder on its own, and back once the draft is %s',
    async (_, settle) => {
      const moved = ['one', 'two'].map((name) => ({
        from: `content/posts/a/${name}.mdx`,
        to: `content/posts/b/${name}.mdx`,
      }));
      const { wrapper } = setup(
        provider({
          renameFolder: vi.fn(async (_c, _from, to) => ({
            folder: { path: to, name: to, documentCount: 2 },
            moved:
              to === 'b'
                ? moved
                : moved.map((pair) => ({ from: pair.to, to: pair.from })),
            referrers: [],
          })),
        })
      );
      const fresh = 'content/posts/a/new.mdx';
      for (const { from } of moved) keepEditsTo(from, 'Edited');
      writeDraft(toFormId(fresh), {
        values: { title: 'New' },
        baseline: {},
        new: true,
      });
      refuseWrites(
        (key) => key.includes('b/one.mdx') || key.includes('b/new.mdx')
      );
      const { result } = renderHook(() => useCollectionActions('post'), {
        wrapper,
      });
      await act(() => result.current.renameFolder('a', 'b'));
      expect(draftOf('content/posts/a/one.mdx')).toBeDefined();
      expect(draftOf('content/posts/b/two.mdx')).toBeDefined();
      expect(draftOf('content/posts/a/two.mdx')).toBeUndefined();
      expect(draftOf(fresh)?.new).toBe(true);
      const { failures } = readFormStore();
      expect(failures[toFormId('content/posts/b/one.mdx')]).toBe(1);
      expect(failures[toFormId('content/posts/b/two.mdx')]).toBeUndefined();
      await expect(
        act(() => result.current.renameFolder('b', 'a'))
      ).rejects.toMatchObject({ code: 'name-taken' });
      act(() => settle(fresh));
      await act(() => result.current.renameFolder('b', 'a'));
      for (const { from, to } of moved) {
        expect(draftOf(from)?.values).toMatchObject({ title: 'Edited' });
        expect(draftOf(to)).toBeUndefined();
      }
    }
  );

  it('leaves the drafts alone when the rename fails', async () => {
    const content = provider({
      rename: vi.fn(async () => {
        throw new ContentError('name-taken');
      }),
    });
    const { wrapper } = setup(content);
    const from = 'content/posts/hello.mdx';
    keepEditsTo(from, 'Edited');
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await expect(
      act(() => result.current.renameDocument(from, 'content/posts/other.mdx'))
    ).rejects.toMatchObject({ code: 'name-taken' });
    expect(draftOf(from)).toBeDefined();
  });

  it('renames onto a name that holds a leftover edit draft and keeps both copies', async () => {
    const { wrapper } = setup(provider());
    const from = 'content/posts/hello.mdx';
    const to = 'content/posts/ghost.mdx';
    keepEditsTo(from, 'Edited');
    writeDraft(toFormId(to), {
      values: { title: 'Left over' },
      baseline: { title: 'Gone' },
    });
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameDocument(from, to));
    expect(draftOf(to)).toMatchObject({ values: { title: 'Edited' } });
    expect(readWaitingDrafts(toFormId(to))).toMatchObject([
      { values: { title: 'Left over' } },
    ]);
  });

  it('renames onto a name that holds only a waiting copy and keeps it', async () => {
    const { wrapper } = setup(provider());
    const to = 'content/posts/ghost.mdx';
    const left = { values: { title: 'Left over' }, baseline: {} };
    writeWaitingDrafts(toFormId(to), [left]);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() =>
      result.current.renameDocument('content/posts/hello.mdx', to)
    );
    expect(readWaitingDrafts(toFormId(to))).toEqual([left]);
  });

  it('renames a document back onto the edits a failed rename left there', async () => {
    const { wrapper } = setup(provider());
    const from = 'content/posts/hello.mdx';
    const to = 'content/posts/other.mdx';
    keepEditsTo(from, 'Edited');
    const restore = refuseWrites((key) => key.includes(to));
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameDocument(from, to));
    restore();
    await act(() => result.current.renameDocument(to, from));
    expect(draftOf(from)).toMatchObject({ values: { title: 'Edited' } });
  });

  const copiesOf = (path: string) => [
    ...(draftOf(path) ? [draftOf(path)] : []),
    ...readWaitingDrafts(toFormId(path), undefined),
  ];
  const MINE = { values: { title: 'Mine' }, baseline: {} };
  const MARKED = { ...MINE, new: true as const };

  // A new-document draft set aside because a file now holds its name is not new.
  it.each([
    ['moves aside', () => () => {}],
    [
      'cannot move aside',
      (from: string) => refuseWrites((key) => key.includes(`${from}#waiting`)),
    ],
  ])(
    'renames a saved document back when its draft marked new %s',
    async (_name, refuse) => {
      const { wrapper } = setup(provider());
      const from = 'content/posts/hello.mdx';
      const to = 'content/posts/other.mdx';
      const id = toFormId(from);
      writeDraft(id, MARKED);
      const lift = refuse(from);
      readFormStore().registerForm(id, toFormValues({ title: 'Theirs' }));
      lift();
      const restore = refuseWrites((key) => key.includes(to));
      const { result } = renderHook(() => useCollectionActions('post'), {
        wrapper,
      });
      await act(() => result.current.renameDocument(from, to));
      expect(copiesOf(from)).toEqual([MINE]);
      restore();
      await act(() => result.current.renameDocument(to, from));
      expect(copiesOf(from)).toEqual([MINE]);
    }
  );

  it.each([
    ['live', () => writeDraft(toFormId('content/posts/hello.mdx'), MARKED)],
    [
      'waiting',
      () => writeWaitingDrafts(toFormId('content/posts/hello.mdx'), [MARKED]),
    ],
  ])(
    'renames back a document that was never opened, with a %s marked copy',
    async (_name, store) => {
      const { wrapper } = setup(provider());
      const from = 'content/posts/hello.mdx';
      const to = 'content/posts/other.mdx';
      store();
      const restore = refuseWrites((key) => key.includes(to));
      const { result } = renderHook(() => useCollectionActions('post'), {
        wrapper,
      });
      await act(() => result.current.renameDocument(from, to));
      expect(copiesOf(from)).toEqual([MINE]);
      restore();
      await act(() => result.current.renameDocument(to, from));
      expect(copiesOf(from)).toEqual([MINE]);
    }
  );

  it('leaves the new marks when the provider refuses the rename', async () => {
    const content = provider({
      rename: vi.fn(async () => {
        throw new ContentError('not-found');
      }),
    });
    const { wrapper } = setup(content);
    const from = 'content/posts/hello.mdx';
    writeDraft(toFormId(from), MARKED);
    writeWaitingDrafts(toFormId(from), [MARKED]);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await expect(
      act(() => result.current.renameDocument(from, 'content/posts/other.mdx'))
    ).rejects.toMatchObject({ code: 'not-found' });
    expect(copiesOf(from)).toEqual([MARKED, MARKED]);
  });

  it('keeps the values and mark when the shorter write is refused too, and refuses the rename back', async () => {
    const { wrapper } = setup(provider());
    const from = 'content/posts/hello.mdx';
    const to = 'content/posts/other.mdx';
    writeDraft(toFormId(from), MARKED);
    const restore = refuseWrites(() => true);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameDocument(from, to));
    restore();
    expect(copiesOf(from)).toEqual([MARKED]);
    await expect(
      act(() => result.current.renameDocument(to, from))
    ).rejects.toMatchObject({ code: 'name-taken' });
  });

  it('ends the mark of a moved document in a folder rename, and keeps that of a new document', async () => {
    const { wrapper } = setup(provider());
    const saved = 'content/posts/a/hello.mdx';
    const fresh = 'content/posts/a/fresh.mdx';
    writeDraft(toFormId(saved), MARKED);
    writeDraft(toFormId(fresh), MARKED);
    const restore = refuseWrites((key) => key.includes('content/posts/b/'));
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameFolder('a', 'b'));
    restore();
    expect(copiesOf(saved)).toEqual([MINE]);
    expect(copiesOf(fresh)).toEqual([MARKED]);
    await expect(
      act(() => result.current.renameFolder('b', 'a'))
    ).rejects.toMatchObject({ code: 'name-taken' });
    act(() => readFormStore().discardStoredDraft(toFormId(fresh)));
    await act(() => result.current.renameFolder('b', 'a'));
    expect(copiesOf(saved)).toEqual([MINE]);
  });

  // A rename, here or in another tab, can end the mark while the Discard confirmation is open.
  it('discards the copies it offered before their new mark ended', () => {
    const id = toFormId('content/posts/hello.mdx');
    writeWaitingDrafts(id, [MARKED, { ...MARKED, values: { title: 'Other' } }]);
    readFormStore().registerForm(id, toFormValues({ title: 'Theirs' }));
    const offered = readFormStore().waiting[id] ?? [];
    unmarkStoredDrafts(id, undefined, undefined);
    readFormStore().discardWaiting(id, offered);
    expect(readWaitingDrafts(id)).toEqual([]);
  });

  // The open holds the draft; only the rename ends its mark.
  it.each([
    ['clean', () => {}],
    [
      'edited',
      (id: FormId) =>
        readFormStore().setFieldValue(id, toFieldAddress('title'), 'Typed'),
    ],
  ])(
    'renames a saved document back after its draft marked new was held (%s form)',
    async (form, edit) => {
      const { wrapper } = setup(provider());
      const from = 'content/posts/hello.mdx';
      const to = 'content/posts/other.mdx';
      const id = toFormId(from);
      writeDraft(id, MARKED);
      const lift = refuseWrites((key) => key.includes(`${from}#waiting`));
      readFormStore().registerForm(id, toFormValues({ title: 'Theirs' }));
      lift();
      edit(id);
      const restore = refuseWrites((key) => key.includes(to));
      const { result } = renderHook(() => useCollectionActions('post'), {
        wrapper,
      });
      await act(() => result.current.renameDocument(from, to));
      restore();
      await act(() => result.current.renameDocument(to, from));
      expect(copiesOf(from)).toContainEqual(expect.objectContaining(MINE));
      expect(copiesOf(from).filter((copy) => copy?.new)).toEqual([]);
      expect(
        readFormStore().forms[id]?.values[toFieldAddress('title')],
        'the form holds what was typed'
      ).toBe(form === 'edited' ? 'Typed' : 'Theirs');
    }
  );

  const cachedKey = (path: string) => contentKeys.document('post', path);

  it('drops the cached old file under the new path of an unsaved document when its folder is renamed', async () => {
    const { wrapper, queryClient } = setup(
      provider({
        renameFolder: vi.fn(async (_c, _from, to) => ({
          folder: { path: to, name: to, documentCount: 0 },
          moved: [],
          referrers: [],
        })),
      })
    );
    const from = 'content/posts/a/x.mdx';
    const to = 'content/posts/c/x.mdx';
    queryClient.setQueryData(cachedKey(to), ORIGINAL);
    writeDraft(toFormId(from), MARKED);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameFolder('a', 'c'));
    expect(queryClient.getQueryData(cachedKey(to))).toBeNull();
    expect(draftOf(to)).toEqual(MARKED);
  });

  it('keeps an unsaved document at its old path when the new one cannot be stored', async () => {
    const { wrapper, queryClient } = setup(
      provider({
        renameFolder: vi.fn(async (_c, _from, to) => ({
          folder: { path: to, name: to, documentCount: 0 },
          moved: [],
          referrers: [],
        })),
      })
    );
    const from = 'content/posts/a/x.mdx';
    const to = 'content/posts/b/x.mdx';
    queryClient.setQueryData(cachedKey(to), ORIGINAL);
    writeDraft(toFormId(from), MARKED);
    refuseWrites((key) => key.includes(to));
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameFolder('a', 'b'));
    expect(draftOf(from)).toEqual(MARKED);
    expect(draftOf(to)).toBeUndefined();
  });

  it('moves a form marked new once when its folder rename moves a file at its path', async () => {
    const { wrapper, queryClient } = setup(provider());
    const from = 'content/posts/a/hello.mdx';
    const to = 'content/posts/b/hello.mdx';
    const moved = { path: to, document: { title: 'Theirs' } };
    queryClient.setQueryData(cachedKey(to), moved);
    act(() => {
      readFormStore().storeNewDocumentDraft(
        toFormId(from),
        toFormValues({ title: 'Mine' })
      );
      readFormStore().seedNewDocument(
        toFormId(from),
        toFormValues({ title: 'Mine' })
      );
    });
    refuseWrites((key) => key.includes(to));
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameFolder('a', 'b'));
    // A file is there, so the entry is not "no file".
    expect(queryClient.getQueryData(cachedKey(to))).toBeUndefined();
    expect(readFormStore().failures[toFormId(to)]).toBe(1);
  });

  it.each([
    ['an edited form in memory', (to: string) => keepEditsTo(to, 'Typed')],
    [
      'typing that storage refused',
      (to: string) => {
        refuseWrites((key) => key.includes(to));
        keepEditsTo(to, 'Typed');
        vi.restoreAllMocks();
        expect(draftOf(to)).toBeUndefined();
      },
    ],
    [
      'a stored new-document draft',
      (to: string) => {
        writeDraft(toFormId(to), {
          values: { title: 'New' },
          baseline: {},
          new: true,
        });
      },
    ],
    [
      'a waiting new-document draft',
      (to: string) => {
        writeWaitingDrafts(toFormId(to), [
          { values: { title: 'New' }, baseline: {}, new: true },
        ]);
      },
    ],
  ])('refuses a rename onto a name that holds %s', async (_name, hold) => {
    const content = provider();
    const { wrapper } = setup(content);
    const from = 'content/posts/hello.mdx';
    const to = 'content/posts/ghost.mdx';
    keepEditsTo(from, 'Edited');
    hold(to);
    const held = () => ({
      from: draftOf(from),
      to: draftOf(to),
      waiting: readWaitingDrafts(toFormId(to), undefined),
      form: readFormStore().forms[toFormId(to)],
    });
    const before = held();
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await expect(
      act(() => result.current.renameDocument(from, to))
    ).rejects.toMatchObject({ code: 'name-taken' });
    expect(content.rename).not.toHaveBeenCalled();
    expect(held()).toEqual(before);
  });

  it('discards every draft of a deleted document', async () => {
    const { wrapper } = setup(provider());
    const path = 'content/posts/hello.mdx';
    keepEditsTo(path, 'Edited');
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.deleteDocument(path));
    expect(draftOf(path)).toBeUndefined();
    expect(readFormStore().forms[toFormId(path)]).toBeUndefined();
  });

  it('keeps the draft when the delete fails', async () => {
    const content = provider({
      delete: vi.fn(async () => {
        throw new ContentError('forbidden');
      }),
    });
    const { wrapper } = setup(content);
    const path = 'content/posts/hello.mdx';
    keepEditsTo(path, 'Edited');
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await expect(
      act(() => result.current.deleteDocument(path))
    ).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(draftOf(path)).toBeDefined();
  });

  it('moves the drafts inside a renamed folder, unsaved copies included', async () => {
    const { wrapper } = setup(provider());
    const edited = 'content/posts/a/hello.mdx';
    const copy = 'content/posts/a/copy.mdx';
    keepEditsTo(edited, 'Edited');
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId(copy), { title: 'Copy' });
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.renameFolder('a', 'b'));
    expect(draftOf('content/posts/b/hello.mdx')).toBeDefined();
    expect(draftOf('content/posts/b/copy.mdx')?.new).toBe(true);
    expect(draftOf(edited)).toBeUndefined();
    expect(draftOf(copy)).toBeUndefined();
  });

  it('discards the drafts inside a deleted folder, unsaved copies included', async () => {
    const { wrapper } = setup(provider());
    keepEditsTo('content/posts/a/hello.mdx', 'Edited');
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId('content/posts/a/copy.mdx'), {
        title: 'Copy',
      });
    useFormStore
      .getState()
      .storeNewDocumentDraft(toFormId('content/posts/b/keep.mdx'), {
        title: 'Keep',
      });
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    await act(() => result.current.deleteFolder('a'));
    expect(draftOf('content/posts/a/hello.mdx')).toBeUndefined();
    expect(draftOf('content/posts/a/copy.mdx')).toBeUndefined();
    expect(draftOf('content/posts/b/keep.mdx')).toBeDefined();
  });

  describe('duplicateDocument', () => {
    it.each(['live', 'waiting'])(
      'refuses a name that holds a stored %s copy',
      async (slot) => {
        const to = 'content/posts/a/copy.mdx';
        const id = toFormId(to);
        const left = { values: { title: 'Left' }, baseline: {} };
        if (slot === 'live') writeDraft(id, left);
        else writeWaitingDrafts(id, [left]);
        const content = provider({ get: vi.fn(async () => null) });
        const { wrapper } = setup(content);
        const { result } = renderHook(() => useCollectionActions('post'), {
          wrapper,
        });
        await expect(
          act(() => result.current.duplicateDocument(ORIGINAL.path, to))
        ).rejects.toMatchObject({ code: 'name-taken' });
        expect(
          slot === 'live' ? readDraft(id) : readWaitingDrafts(id)[0]
        ).toEqual(left);
      }
    );

    const duplicate = (content: ContentProvider, to: string) => {
      const { wrapper } = setup(content);
      const { result } = renderHook(() => useCollectionActions('post'), {
        wrapper,
      });
      return act(() => result.current.duplicateDocument(ORIGINAL.path, to));
    };
    const reading = (taken: Record<string, DocumentEntry> = {}) =>
      provider({
        get: vi.fn(async (_c, path) =>
          path === ORIGINAL.path ? ORIGINAL : (taken[path] ?? null)
        ),
      });

    it('stores a new-document draft of the saved original and writes nothing', async () => {
      const content = reading();
      await duplicate(content, 'content/posts/a/hello-copy.mdx');
      const stored = draftOf('content/posts/a/hello-copy.mdx');
      expect(stored).toMatchObject({
        new: true,
        baseline: {},
        values: { title: 'Hello' },
      });
      expect(content.create).not.toHaveBeenCalled();
      expect(content.update).not.toHaveBeenCalled();
    });

    it('refuses a name a file already holds', async () => {
      const taken = { 'content/posts/a/taken.mdx': ORIGINAL };
      await expect(
        duplicate(reading(taken), 'content/posts/a/taken.mdx')
      ).rejects.toMatchObject({ code: 'name-taken' });
    });

    it('refuses a name another unsaved copy holds', async () => {
      useFormStore
        .getState()
        .storeNewDocumentDraft(toFormId('content/posts/a/held.mdx'), {});
      await expect(
        duplicate(reading(), 'content/posts/a/held.mdx')
      ).rejects.toMatchObject({ code: 'name-taken' });
    });

    it('refuses a name that holds an unsaved edit and leaves that draft alone', async () => {
      const path = 'content/posts/a/ghost.mdx';
      writeDraft(toFormId(path), {
        values: { title: 'Mine' },
        baseline: { title: 'Old' },
      });
      await expect(duplicate(reading(), path)).rejects.toMatchObject({
        code: 'name-taken',
      });
      expect(draftOf(path)).toMatchObject({ values: { title: 'Mine' } });
    });

    it.each([
      'content/posts/a/.hidden.mdx',
      'content/posts/a/hello-copy.md',
      'content/posts/b/hello-copy.mdx',
      'content/posts/a/ .mdx',
    ])('refuses the invalid name %s', async (to) => {
      await expect(duplicate(reading(), to)).rejects.toMatchObject({
        code: 'invalid-path',
      });
      expect(draftOf(to)).toBeUndefined();
    });

    it('says the same for Duplicate', async () => {
      refuseWrites(() => true);
      await expect(
        duplicate(reading(), 'content/posts/a/copy.mdx')
      ).rejects.toMatchObject({
        message: 'This browser cannot keep the new document.',
      });
    });
  });

  describe('duplicateDocument in a collection with templates', () => {
    const TEMPLATED_PAGE: CollectionSchema = {
      name: 'page',
      path: 'content/pages',
      format: 'mdx',
      templates: [
        { name: 'article', fields: [{ name: 'headline', type: 'string' }] },
        { name: 'event', fields: [{ name: 'venue', type: 'string' }] },
      ],
    };
    const copyOf = async (document: Record<string, unknown>) => {
      const original = { path: 'content/pages/a.mdx', document };
      const content = provider({
        get: vi.fn(async (_c, path) =>
          path === original.path ? original : null
        ),
      });
      const { wrapper } = setup(content, { collection: TEMPLATED_PAGE });
      const { result } = renderHook(() => useCollectionActions('page'), {
        wrapper,
      });
      return act(() =>
        result.current.duplicateDocument(original.path, 'content/pages/b.mdx')
      );
    };

    it('keeps the template of the original', async () => {
      await copyOf({ _template: 'event', venue: 'Hall', headline: 'ignored' });
      expect(draftOf('content/pages/b.mdx')?.values).toEqual({
        _template: 'event',
        venue: 'Hall',
      });
    });

    it('refuses an original with no known template and stores nothing', async () => {
      await expect(copyOf({ venue: 'Hall' })).rejects.toMatchObject({
        code: 'invalid-template',
        message:
          'This document names no template of this collection, so it cannot be duplicated.',
      });
      expect(draftOf('content/pages/b.mdx')).toBeUndefined();
    });
  });

  describe('createDocument', () => {
    const SEEDED: CollectionSchema = {
      ...POST,
      fields: [
        {
          name: 'title',
          label: 'Title',
          type: 'string',
          defaultValue: 'Untitled',
        },
        { name: 'note', label: 'Note', type: 'string' },
        {
          name: 'seo',
          label: 'SEO',
          type: 'object',
          fields: [
            { name: 'robots', type: 'string', defaultValue: 'index' },
            {
              name: 'social',
              type: 'object',
              fields: [{ name: 'card', type: 'string', defaultValue: 'big' }],
            },
          ],
        } as FieldSchema,
      ],
    };
    const TEMPLATED: CollectionSchema = {
      name: 'page',
      path: 'content/pages',
      format: 'mdx',
      templates: [
        {
          name: 'article',
          fields: [{ name: 'headline', type: 'string' }],
          defaultItem: { headline: 'Big news', stray: 'dropped' },
        },
        { name: 'event', fields: [{ name: 'date', type: 'string' }] },
      ],
    };
    const create = (
      content: ContentProvider,
      path: string,
      template?: string,
      collection: CollectionSchema = SEEDED
    ) => {
      const { wrapper } = setup(content, { collection });
      const { result } = renderHook(
        () => useCollectionActions(collection.name),
        { wrapper }
      );
      return act(() => result.current.createDocument(path, template));
    };

    it('stores a new-document draft with the field defaults and writes nothing', async () => {
      const content = provider();
      await create(content, 'content/posts/a/fresh.mdx');
      expect(draftOf('content/posts/a/fresh.mdx')).toMatchObject({
        new: true,
        baseline: {},
        values: {
          title: 'Untitled',
          note: null,
          seo: { robots: 'index', social: { card: 'big' } },
        },
      });
      expect(content.create).not.toHaveBeenCalled();
    });

    it('seeds a template from its defaultItem and puts _template first', async () => {
      await create(provider(), 'content/pages/p.mdx', 'article', TEMPLATED);
      const stored = draftOf('content/pages/p.mdx');
      expect(stored?.values).toEqual({
        _template: 'article',
        headline: 'Big news',
      });
      expect(Object.keys(stored?.values ?? {})[0]).toBe('_template');
    });

    it('refuses a template the collection lacks, or one a fields collection is given', async () => {
      await expect(
        create(provider(), 'content/pages/p.mdx', undefined, TEMPLATED)
      ).rejects.toMatchObject({ code: 'invalid-template' });
      await expect(
        create(provider(), 'content/pages/p.mdx', 'nope', TEMPLATED)
      ).rejects.toMatchObject({ code: 'invalid-template' });
      await expect(
        create(provider(), 'content/posts/p.mdx', 'article')
      ).rejects.toMatchObject({ code: 'invalid-template' });
    });

    it('refuses a name a saved file holds', async () => {
      const content = provider({
        get: vi.fn(async () => ORIGINAL),
      });
      await expect(
        create(content, 'content/posts/a/taken.mdx')
      ).rejects.toMatchObject({ code: 'name-taken' });
      expect(draftOf('content/posts/a/taken.mdx')).toBeUndefined();
    });

    it('refuses a name any draft holds and leaves that draft alone', async () => {
      const store = readFormStore();
      store.storeNewDocumentDraft(toFormId('content/posts/new-held.mdx'), {
        title: 'Mine',
      });
      keepEditsTo('content/posts/edit-held.mdx', 'Edited');
      for (const path of [
        'content/posts/new-held.mdx',
        'content/posts/edit-held.mdx',
      ]) {
        await expect(create(provider(), path)).rejects.toMatchObject({
          code: 'name-taken',
        });
      }
      expect(draftOf('content/posts/new-held.mdx')?.values).toEqual({
        title: 'Mine',
      });
    });

    it.each([
      'content/posts/.hidden.mdx',
      'content/posts/ .mdx',
      'content/elsewhere/x.mdx',
    ])('refuses the invalid path %s', async (path) => {
      await expect(create(provider(), path)).rejects.toMatchObject({
        code: 'invalid-path',
      });
    });

    it('does not read a failed lookup as a free name', async () => {
      const content = provider({
        get: vi.fn(async () => {
          throw new ContentError('network');
        }),
      });
      await expect(
        create(content, 'content/posts/fresh.mdx')
      ).rejects.toMatchObject({ code: 'network' });
      expect(draftOf('content/posts/fresh.mdx')).toBeUndefined();
    });

    it('says the browser cannot keep the document when the draft cannot be stored', async () => {
      const blocked = vi
        .spyOn(globalThis, 'localStorage', 'get')
        .mockImplementation(() => {
          throw new DOMException('Access denied', 'SecurityError');
        });
      try {
        await expect(
          create(provider(), 'content/posts/fresh.mdx')
        ).rejects.toMatchObject({
          code: 'draft-not-stored',
          message: 'This browser cannot keep the new document.',
        });
      } finally {
        blocked.mockRestore();
      }
    });

    it('refuses when the provider has no create', async () => {
      const content = provider({ create: undefined });
      await expect(
        create(content, 'content/posts/fresh.mdx')
      ).rejects.toMatchObject({ code: 'forbidden' });
    });
  });
});

describe('rename guards', () => {
  const actionsFor = (content: ContentProvider) => {
    const { wrapper, queryClient } = setup(content, {
      collections: [LINKING_POST, PAGE],
    });
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    return { actions: result, queryClient };
  };
  const target = 'content/posts/a.mdx';
  const referrer = 'content/pages/p.mdx';
  const keepEditsReferencing = (path: string, reference: string) => {
    const id = toFormId(path);
    const store = readFormStore();
    store.registerForm(id, toFormValues({ title: 'Page' }));
    store.setFieldValue(id, 'title' as never, 'Page, edited');
    store.setFieldValue(id, 'related' as never, reference);
  };

  it('refuses a document rename onto an unsaved copy and moves nothing', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    readFormStore().storeNewDocumentDraft(toFormId('content/posts/b.mdx'), {
      title: 'Copy',
    });
    keepEditsTo('content/posts/c.mdx', 'Edited');
    await expect(
      act(() =>
        actions.current.renameDocument(
          'content/posts/c.mdx',
          'content/posts/b.mdx'
        )
      )
    ).rejects.toMatchObject({ code: 'name-taken' });
    expect(content.rename).not.toHaveBeenCalled();
    expect(draftOf('content/posts/c.mdx')).toBeDefined();
    expect(draftOf('content/posts/b.mdx')?.new).toBe(true);
  });

  it('refuses a folder rename onto a path that holds an unsaved copy', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    readFormStore().storeNewDocumentDraft(toFormId('content/posts/g/new.mdx'), {
      title: 'Copy',
    });
    await expect(
      act(() => actions.current.renameFolder('f', 'g'))
    ).rejects.toMatchObject({ code: 'name-taken' });
    expect(content.renameFolder).not.toHaveBeenCalled();
  });

  const refused = async (
    attempt: () => Promise<unknown>
  ): Promise<UnsavedReferrersError> => {
    try {
      await act(attempt);
    } catch (cause) {
      if (cause instanceof UnsavedReferrersError) return cause;
      throw cause;
    }
    throw new Error('The rename was not refused.');
  };

  it('lists a referrer with an open dirty form and renames nothing', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    keepEditsReferencing(referrer, target);
    const error = await refused(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(error.referrers).toEqual([
      { collection: 'page', path: referrer, title: 'Page, edited' },
    ]);
    expect(content.rename).not.toHaveBeenCalled();
    expect(draftOf(referrer)).toBeDefined();
  });

  it('lists a referrer that only has a stored draft', async () => {
    const { actions } = actionsFor(provider());
    writeDraft(toFormId(referrer), {
      values: { related: target },
      baseline: {},
    });
    const error = await refused(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(error.referrers.map(({ path }) => path)).toEqual([referrer]);
  });

  it('lists a referrer that is itself an unsaved copy', async () => {
    const { actions } = actionsFor(provider());
    readFormStore().storeNewDocumentDraft(toFormId(referrer), {
      related: target,
    });
    const error = await refused(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(error.referrers.map(({ path }) => path)).toEqual([referrer]);
  });

  it('blocks a document whose own unsaved edits reference itself', async () => {
    const { actions } = actionsFor(provider());
    keepEditsReferencing(target, target);
    const error = await refused(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(error.referrers.map(({ path }) => path)).toEqual([target]);
  });

  it('renames when unsaved edits reference no moved path, and the drafts move', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    keepEditsReferencing(referrer, 'content/posts/other.mdx');
    keepEditsTo(target, 'Edited');
    await act(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(content.rename).toHaveBeenCalled();
    expect(draftOf('content/posts/b.mdx')?.values).toMatchObject({
      title: 'Edited',
    });
  });

  it('blocks a folder rename for a referrer outside and inside the folder', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    keepEditsReferencing(referrer, 'content/posts/f/x.mdx');
    keepEditsReferencing('content/posts/f/y.mdx', 'content/posts/f/x.mdx');
    const error = await refused(() => actions.current.renameFolder('f', 'g'));
    expect(error.referrers.map(({ path }) => path).sort()).toEqual([
      referrer,
      'content/posts/f/y.mdx',
    ]);
    expect(content.renameFolder).not.toHaveBeenCalled();
  });

  it('renames a folder when no unsaved document references it', async () => {
    const content = provider();
    const { actions } = actionsFor(content);
    keepEditsReferencing(referrer, 'content/posts/elsewhere.mdx');
    await act(() => actions.current.renameFolder('f', 'g'));
    expect(content.renameFolder).toHaveBeenCalled();
  });

  it("invalidates another collection's lists when a rename rewrites its referrers", async () => {
    const content = provider({
      rename: vi.fn(async (_c, _from, to) => ({
        entry: { path: to },
        referrers: [referrer],
      })),
    });
    const { actions, queryClient } = actionsFor(content);
    const pageList = [...contentKeys.list('page', undefined), 'page', ''];
    queryClient.setQueryData(pageList, { nodes: [] });
    await act(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(queryClient.getQueryState(pageList)?.isInvalidated).toBe(true);
  });

  it("leaves another collection's lists alone when no referrer was rewritten", async () => {
    const { actions, queryClient } = actionsFor(provider());
    const pageList = [...contentKeys.list('page', undefined), 'page', ''];
    queryClient.setQueryData(pageList, { nodes: [] });
    await act(() =>
      actions.current.renameDocument(target, 'content/posts/b.mdx')
    );
    expect(queryClient.getQueryState(pageList)?.isInvalidated).toBe(false);
  });
});

describe('referrersOf', () => {
  const target = 'content/posts/a.mdx';
  const page = 'content/pages/p.mdx';
  const savedPage = { collection: 'page', path: page, title: 'Saved page' };
  const lookupWith = (content: ContentProvider) => {
    const { wrapper } = setup(content, { collections: [LINKING_POST, PAGE] });
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    return (path = target) => act(() => result.current.referrersOf(path));
  };
  const savedReferrers = (...referrers: DocumentReferrer[]) =>
    provider({ referrers: vi.fn(async () => referrers) });
  const editPage = (
    path: string,
    { title, related }: { title: string; related: string }
  ) => {
    const id = toFormId(path);
    const store = readFormStore();
    store.registerForm(id, toFormValues({ title: 'Saved page' }));
    store.setFieldValue(id, 'title' as never, title);
    store.setFieldValue(id, 'related' as never, related);
  };

  it('lists an unsaved document that adds a reference to the target', async () => {
    const referrersOf = lookupWith(savedReferrers());
    editPage(page, { title: 'Draft page', related: target });
    expect(await referrersOf()).toEqual({
      checked: true,
      unsavedChecked: true,
      referrers: [{ collection: 'page', path: page, title: 'Draft page' }],
    });
  });

  it('lists a saved and unsaved referrer once, under its unsaved title, sorted by path', async () => {
    const referrersOf = lookupWith(
      savedReferrers(savedPage, {
        collection: 'page',
        path: 'content/pages/z.mdx',
      })
    );
    editPage(page, { title: 'Draft page', related: target });
    editPage('content/pages/b.mdx', { title: 'B', related: target });
    expect(await referrersOf()).toEqual({
      checked: true,
      unsavedChecked: true,
      referrers: [
        { collection: 'page', path: 'content/pages/b.mdx', title: 'B' },
        { collection: 'page', path: page, title: 'Draft page' },
        { collection: 'page', path: 'content/pages/z.mdx' },
      ],
    });
  });

  it('keeps the saved title when the unsaved title is empty', async () => {
    const referrersOf = lookupWith(savedReferrers(savedPage));
    editPage(page, { title: '', related: target });
    expect((await referrersOf()).referrers).toEqual([savedPage]);
  });

  it('still lists a saved referrer whose unsaved edit removed the reference', async () => {
    const referrersOf = lookupWith(savedReferrers(savedPage));
    editPage(page, { title: 'Draft page', related: 'content/posts/other.mdx' });
    expect((await referrersOf()).referrers).toEqual([savedPage]);
  });

  it('stops listing an unsaved referrer after its edits are discarded', async () => {
    const referrersOf = lookupWith(savedReferrers());
    editPage(page, { title: 'Draft page', related: target });
    expect((await referrersOf()).referrers).toHaveLength(1);
    act(() => readFormStore().discardEdits(toFormId(page)));
    expect((await referrersOf()).referrers).toEqual([]);
  });

  it('never lists the target, even when its own unsaved copy references it', async () => {
    const referrersOf = lookupWith(savedReferrers());
    const id = toFormId(target);
    readFormStore().registerForm(id, toFormValues({ title: 'A' }));
    readFormStore().setFieldValue(id, 'related' as never, target);
    expect(await referrersOf()).toEqual({
      checked: true,
      unsavedChecked: true,
      referrers: [],
    });
  });

  it('resolves unchecked with the unsaved referrers when the lookup fails', async () => {
    const referrersOf = lookupWith(
      provider({
        referrers: vi.fn(async () => {
          throw new ContentError('network');
        }),
      })
    );
    expect(await referrersOf()).toEqual({
      checked: false,
      unsavedChecked: true,
      referrers: [],
    });
    editPage(page, { title: 'Draft page', related: target });
    expect(await referrersOf()).toEqual({
      checked: false,
      unsavedChecked: true,
      referrers: [{ collection: 'page', path: page, title: 'Draft page' }],
    });
  });
  it('resolves with the saved referrers and unsaved unchecked when the unsaved scan throws', async () => {
    const referrersOf = lookupWith(savedReferrers(savedPage));
    editPage('content/pages/b.mdx', { title: 'B', related: target });
    unsavedScan.fails = true;
    expect(await referrersOf()).toEqual({
      checked: true,
      unsavedChecked: false,
      referrers: [savedPage],
    });
  });

  it('resolves empty with unsaved unchecked when the unsaved scan throws and nothing saved links', async () => {
    const referrersOf = lookupWith(savedReferrers());
    editPage(page, { title: 'Draft page', related: target });
    unsavedScan.fails = true;
    expect(await referrersOf()).toEqual({
      checked: true,
      unsavedChecked: false,
      referrers: [],
    });
  });

  it('never lists the target when the unsaved scan throws', async () => {
    const referrersOf = lookupWith(
      savedReferrers({ collection: 'post', path: target }, savedPage)
    );
    unsavedScan.fails = true;
    expect((await referrersOf()).referrers).toEqual([savedPage]);
  });

  it('resolves with both halves unchecked when the lookup and the unsaved scan fail', async () => {
    const referrersOf = lookupWith(
      provider({
        referrers: vi.fn(async () => {
          throw new ContentError('network');
        }),
      })
    );
    unsavedScan.fails = true;
    expect(await referrersOf()).toEqual({
      checked: false,
      unsavedChecked: false,
      referrers: [],
    });
  });
});

describe('unsaved copies', () => {
  it('lists the new-document drafts directly in a folder and counts a subtree', () => {
    const { wrapper } = setup(provider());
    const store = useFormStore.getState();
    store.storeNewDocumentDraft(toFormId('content/posts/a/one.mdx'), {});
    store.storeNewDocumentDraft(toFormId('content/posts/a/deep/two.mdx'), {});
    store.storeNewDocumentDraft(toFormId('content/posts/top.mdx'), {});
    keepEditsTo('content/posts/a/hello.mdx', 'Edited');

    const folder = renderHook(() => useNewDocumentDrafts('post', 'a'), {
      wrapper,
    });
    expect(folder.result.current).toEqual([
      { path: 'content/posts/a/one.mdx' },
    ]);
    const top = renderHook(() => useNewDocumentDrafts('post', ''), { wrapper });
    expect(top.result.current).toEqual([{ path: 'content/posts/top.mdx' }]);

    const counts = renderHook(() => useDraftCounts('post'), { wrapper }).result
      .current;
    expect(counts.newDraftsUnder('a')).toBe(2);
    expect(counts.draftsUnder('a')).toBe(3);
    expect(
      counts.documentsWithDraft([
        'content/posts/a/hello.mdx',
        'content/posts/a/none.mdx',
      ])
    ).toBe(1);
  });
});

describe('a form with no file under it, when a rename moves a file from its path', () => {
  const folderFrom = 'content/posts/a/hello.mdx';
  const TITLE = toFieldAddress('title');
  const titleAt = (path: string) =>
    readFormStore().forms[toFormId(path)]?.values[TITLE];
  const copiesOf = (path: string) => [
    ...(draftOf(path) ? [draftOf(path)] : []),
    ...readWaitingDrafts(toFormId(path), undefined),
  ];
  const titlesOf = (path: string) =>
    copiesOf(path).map((copy) => copy?.values.title);
  const markedAt = (path: string) => copiesOf(path).filter((copy) => copy?.new);
  const type = (path: string, title: string) =>
    readFormStore().setFieldValue(toFormId(path), TITLE, title);
  const openNew = (path: string, title = 'Mine') => {
    const id = toFormId(path);
    const values = toFormValues({ title });
    readFormStore().storeNewDocumentDraft(id, values);
    readFormStore().seedNewDocument(id, values);
  };
  const open = (path: string) =>
    readFormStore().registerForm(
      toFormId(path),
      toFormValues({ title: 'Theirs' })
    );
  const actionsOf = (content = provider()) => {
    const { wrapper } = setup(content);
    const { result } = renderHook(() => useCollectionActions('post'), {
      wrapper,
    });
    return { content, result };
  };

  const MARKED_MINE = { values: { title: 'Mine' }, new: true };

  const KINDS = [
    [
      'document',
      'content/posts/hello.mdx',
      'content/posts/other.mdx',
      'rename',
    ],
    ['folder', folderFrom, 'content/posts/b/hello.mdx', 'renameFolder'],
  ] as const;

  describe.each(KINDS)('%s rename', (kind, from, to, operation) => {
    const rename = (
      result: ReturnType<typeof actionsOf>['result'],
      back = false
    ) =>
      act(async () => {
        if (kind === 'document') {
          await result.current.renameDocument(
            back ? to : from,
            back ? from : to
          );
        } else {
          await result.current.renameFolder(back ? 'b' : 'a', back ? 'a' : 'b');
        }
      });

    const expectOffered = (title: string) => {
      expect(readFormStore().forms[toFormId(from)]).toBeUndefined();
      expect(readFormStore().forms[toFormId(to)]).toBeUndefined();
      expect(titlesOf(to)).toEqual([title]);
      expect(markedAt(to)).toEqual([]);
      open(to);
      expect(titleAt(to)).toBe('Theirs');
      expect(readFormStore().waiting[toFormId(to)]).toMatchObject([
        { values: { title } },
      ]);
      type(to, 'After');
      expect(markedAt(to)).toEqual([]);
    };

    it.each([
      ['typed in', () => type(from, 'Typed'), 'Typed'],
      ['never typed in', () => {}, 'Mine'],
      [
        'with a failed Save and Save all',
        () => {
          const id = toFormId(from);
          readFormStore().setSavePhase(id, {
            phase: 'failed',
            reason: 'refused',
          } as never);
          readFormStore().recordSaveAllResult(id, {
            status: 'failed',
          } as never);
        },
        'Mine',
      ],
    ])(
      'releases a new-document form %s, and its text waits',
      async (_n, edit, title) => {
        openNew(from);
        edit();
        const { result } = actionsOf();
        await rename(result);
        expect(readFormStore().saves[toFormId(to)]).toBeUndefined();
        expect(readFormStore().saveAll.results[toFormId(to)]).toBeUndefined();
        expectOffered(title);
      }
    );

    const OTHER = { values: { title: 'Other tab' }, baseline: {} };
    const LEFT = { values: { title: 'Left' }, baseline: {} };
    const offeredAt = (path: string) =>
      readFormStore().waiting[toFormId(path)]?.map((copy) => copy.values.title);

    it.each([
      ['a leftover at the new name', ['Left', 'Other tab']],
      ['nothing at the new name', ['Other tab']],
    ])(
      'keeps another tab’s edits to a saved document beside its own, with %s',
      async (_n, waiting) => {
        open(from);
        type(from, 'Mine');
        writeDraft(toFormId(from), OTHER);
        if (waiting.includes('Left')) writeDraft(toFormId(to), LEFT);
        const { result } = actionsOf();
        await rename(result);
        expect(draftOf(to)?.values.title).toBe('Mine');
        expect(offeredAt(to)).toEqual(waiting);
        simulateReload();
        open(to);
        expect(offeredAt(to)).toEqual([...waiting, 'Mine']);
      }
    );

    const STARTS = {
      'dirty, beside another tab’s copy': () => {
        open(from);
        type(from, 'Mine');
        writeDraft(toFormId(from), OTHER);
        return 'Other tab';
      },
      'clean, beside another tab’s copy': () => {
        open(from);
        writeDraft(toFormId(from), OTHER);
        return 'Other tab';
      },
      'held on open': () => {
        writeDraft(toFormId(from), OTHER);
        const unblock = refuseWrites(() => true);
        open(from);
        unblock();
        return 'Other tab';
      },
    };

    it.each(
      Object.entries(STARTS).flatMap(([name, start]) =>
        [true, false].map((leftover) => [name, leftover, start] as const)
      )
    )(
      'keeps every stored copy at every limit (%s, leftover: %s)',
      async (_name, leftover, start) => {
        for (let limit = 0; limit <= 700; limit += 7) {
          useFormStore.setState(useFormStore.getInitialState(), true);
          useFormStore.setState({ userId: undefined });
          localStorage.clear();
          const other = start();
          if (leftover) writeDraft(toFormId(to), LEFT);
          const texts = leftover ? [other, 'Left'] : [other];
          const expectKept = () =>
            expect({
              limit,
              titles: [...titlesOf(from), ...titlesOf(to)],
            }).toEqual({ limit, titles: expect.arrayContaining(texts) });
          const lift = limitStorage(limit);
          const { result } = actionsOf();
          await rename(result);
          expectKept();
          type(to, 'Typed');
          expectKept();
          lift();
          type(to, 'After');
          expectKept();
          expect({ limit, live: draftOf(to)?.values.title }).toEqual({
            limit,
            live: 'After',
          });
        }
      }
    );

    it('releases a form that lost its mark to Discard and was typed in again', async () => {
      openNew(from);
      readFormStore().discardEdits(toFormId(from));
      type(from, 'Again');
      const { result } = actionsOf();
      await rename(result);
      expectOffered('Again');
    });

    it('releases a form that lost its mark to Resume', async () => {
      openNew(from);
      writeWaitingDrafts(toFormId(from), [
        { values: { title: 'Older' }, baseline: {} },
      ]);
      readFormStore().discardEdits(toFormId(from));
      writeWaitingDrafts(toFormId(from), [
        { values: { title: 'Older' }, baseline: {} },
      ]);
      useFormStore.setState({
        waiting: {
          [toFormId(from)]: [
            { values: toFormValues({ title: 'Older' }), baseline: {} },
          ],
        },
      });
      readFormStore().resumeWaiting(toFormId(from));
      const { result } = actionsOf();
      await rename(result);
      expect(readFormStore().forms[toFormId(to)]).toBeUndefined();
      open(to);
      expect(titleAt(to)).toBe('Theirs');
      expect(titlesOf(to)).toContain('Older');
    });

    it('stores no copy for an unmarked form that is clean again', async () => {
      openNew(from);
      readFormStore().discardEdits(toFormId(from));
      type(from, 'Again');
      readFormStore().setFieldValue(toFormId(from), TITLE, undefined);
      const { result } = actionsOf();
      await rename(result);
      expect(copiesOf(to)).toEqual([]);
    });

    it('keeps the text at the old path when the new one cannot be written', async () => {
      openNew(from);
      const restore = refuseWrites((key) => key.includes(to));
      const { result } = actionsOf();
      await rename(result);
      expect(titlesOf(from)).toEqual(['Mine']);
      expect(markedAt(from)).toEqual([]);
      expect(readFormStore().failures[toFormId(to)]).toBe(1);
      restore();
      await rename(result, true);
      expect(titlesOf(from)).toEqual(['Mine']);
    });

    it('stores typing that was refused before it renames', async () => {
      openNew(from);
      const lift = refuseWrites((key) => key.includes(from));
      type(from, 'Newest');
      lift();
      const { result } = actionsOf();
      await rename(result);
      expect(titlesOf(to).sort()).toEqual(['Mine', 'Newest']);
      open(to);
      readFormStore().resumeWaiting(toFormId(to));
      expect(titleAt(to)).toBe('Newest');
    });

    it.each([
      ['writes are refused', () => refuseWrites((key) => key.includes(from))],
      [
        'storage cannot be read',
        () => {
          const spy = vi
            .spyOn(window, 'localStorage', 'get')
            .mockImplementation(() => {
              throw new Error('blocked');
            });
          onTestFinished(() => spy.mockRestore());
          return () => spy.mockRestore();
        },
      ],
    ])(
      'refuses the rename when the text cannot be kept (%s)',
      async (_n, refuse) => {
        openNew(from);
        const lift = refuse();
        type(from, 'Newest');
        const content = provider({
          get: vi.fn(async () => ({ path: from, document: {} })),
        });
        const { result } = actionsOf(content);
        await expect(rename(result)).rejects.toThrow(
          `This browser can’t store your unsaved edits to ${
            kind === 'document' ? 'this document' : 'the document below'
          }, so nothing was renamed. Free some space or discard the edits, then try again.`
        );
        lift();
        expect(content[operation]).not.toHaveBeenCalled();
        expect(titleAt(from)).toBe('Newest');
        expect(titlesOf(from)).toEqual(['Mine']);
      }
    );

    it('stores a held form beside the held copy', async () => {
      writeDraft(toFormId(from), {
        values: { title: 'Held' },
        baseline: {},
      });
      const lift = refuseWrites((key) => key.includes(`${from}#waiting`));
      open(from);
      lift();
      expect(readFormStore().held[toFormId(from)]).toBe(true);
      // The form has no file under it, as after Discard and new typing.
      useFormStore.setState((state) => ({
        forms: {
          ...state.forms,
          [toFormId(from)]: {
            status: 'edited',
            values: toFormValues({ title: 'Typed' }),
            baseline: {},
            errors: {},
            equal: Object.is as never,
            isNew: true,
          },
        },
      }));
      const { result } = actionsOf();
      await rename(result);
      expect(titlesOf(to).sort()).toEqual(['Held', 'Typed']);
      open(to);
      readFormStore().resumeWaiting(toFormId(to));
      expect(titleAt(to)).toBe('Held');
      expect(readFormStore().waiting[toFormId(to)]).toMatchObject([
        { values: { title: 'Typed' } },
      ]);
    });

    it('leaves every stored copy as it was when only the live write is refused', async () => {
      openNew(from);
      const lift = refuseWrites((key) => key.includes(from));
      type(from, 'Newest');
      lift();
      const before = storedEntries();
      refuseWrites((key) => key === draftKey(toFormId(from)));
      const content = provider({
        get: vi.fn(async () => ({ path: from, document: {} })),
      });
      const { result } = actionsOf(content);
      await expect(rename(result)).rejects.toThrow('nothing was renamed');
      expect(storedEntries()).toEqual(before);
    });

    it('keeps the longer text of another tab when the provider refuses', async () => {
      openNew(from);
      const theirs = {
        values: { title: 'Mine, longer' },
        baseline: {},
        new: true as const,
      };
      writeDraft(toFormId(from), theirs);
      const refused = vi.fn(async () => {
        throw new ContentError('name-taken');
      });
      const { result } = actionsOf(provider({ [operation]: refused }));
      await expect(rename(result)).rejects.toMatchObject({
        code: 'name-taken',
      });
      expect(copiesOf(from)).toEqual(
        expect.arrayContaining([theirs, expect.objectContaining(MARKED_MINE)])
      );
      expect(copiesOf(from)).toHaveLength(2);
    });

    it('keeps the text of another tab after writes were refused here', async () => {
      openNew(from);
      const lift = refuseWrites((key) => key.includes(from));
      type(from, 'Newest');
      lift();
      const theirs = {
        values: { title: 'From another tab' },
        baseline: {},
        new: true as const,
      };
      writeDraft(toFormId(from), theirs);
      const refused = vi.fn(async () => {
        throw new ContentError('name-taken');
      });
      const { result } = actionsOf(provider({ [operation]: refused }));
      await expect(rename(result)).rejects.toMatchObject({
        code: 'name-taken',
      });
      expect(titlesOf(from).sort()).toEqual(['From another tab', 'Newest']);
    });

    it('leaves the form and its mark when the provider refuses', async () => {
      openNew(from);
      const refused = vi.fn(async () => {
        throw new ContentError('not-found');
      });
      const { result } = actionsOf(provider({ [operation]: refused }));
      await expect(rename(result)).rejects.toMatchObject({ code: 'not-found' });
      expect(readFormStore().forms[toFormId(from)]).toMatchObject({
        isNew: true,
      });
      expect(markedAt(from)).toHaveLength(1);
    });
  });

  describe.each(KINDS)(
    'the cached read at a path a %s rename moves a file to',
    (kind, from, to) => {
      const key = contentKeys.document('post', to);
      const moving = () => {
        const content = provider({
          renameFolder: vi.fn(async (_c, _from, path) => ({
            folder: { path, name: path, documentCount: 1 },
            moved: [{ from, to }],
            referrers: [],
          })),
        });
        const { wrapper, queryClient } = setup(content);
        const { result } = renderHook(() => useCollectionActions('post'), {
          wrapper,
        });
        const rename = () =>
          act(async () => {
            if (kind === 'document') {
              await result.current.renameDocument(from, to);
            } else {
              await result.current.renameFolder('a', 'b');
            }
          });
        return { queryClient, rename };
      };

      it.each(['fresh', 'stale'])('drops a %s entry', async (state) => {
        const { queryClient, rename } = moving();
        queryClient.setQueryData(key, ORIGINAL);
        if (state === 'stale') {
          await queryClient.invalidateQueries({ queryKey: key });
        }
        await rename();
        expect(queryClient.getQueryData(key)).toBeUndefined();
      });

      it('cancels a read of the old file that is still running', async () => {
        const { queryClient, rename } = moving();
        let release = (_entry: DocumentEntry) => {};
        const read = queryClient
          .fetchQuery({
            queryKey: key,
            queryFn: () =>
              new Promise<DocumentEntry>((resolve) => {
                release = resolve;
              }),
          })
          .catch(() => {});
        await rename();
        release(ORIGINAL);
        await read;
        expect(queryClient.getQueryData(key)).toBeUndefined();
      });
    }
  );

  describe('a folder rename refused for text it cannot store', () => {
    const one = 'content/posts/a/one.mdx';
    const two = 'content/posts/a/two.mdx';
    const noFile = 'content/posts/a/three.mdx';
    const refusedRename = async (
      content: ContentProvider,
      actions = actionsOf(content).result
    ) => {
      for (const path of [one, two, noFile]) openNew(path);
      refuseWrites(() => true);
      for (const path of [one, two, noFile]) type(path, 'Newest');
      return act(() => actions.current.renameFolder('a', 'b'));
    };
    const files = () =>
      draftOnly({
        get: vi.fn(async (_c, path) =>
          path === noFile
            ? null
            : { path, document: path === one ? { title: 'One' } : {} }
        ),
      });

    it('lists exactly the documents that hold a file, then goes ahead after Discard', async () => {
      const content = files();
      const { result } = actionsOf(content);
      await expect(refusedRename(content, result)).rejects.toMatchObject({
        message: expect.stringContaining('the documents below'),
        documents: [
          { collection: 'post', path: one, title: 'One' },
          { collection: 'post', path: two },
        ],
      });
      expect(content.renameFolder).not.toHaveBeenCalled();
      for (const path of [one, two]) {
        readFormStore().discardEdits(toFormId(path));
      }
      await act(() => result.current.renameFolder('a', 'b'));
      expect(content.renameFolder).toHaveBeenCalled();
    });

    it("looks the file up in the draft's own collection", async () => {
      const content = files();
      openNew(one);
      readFormStore().registerCollection(toFormId(one), 'page');
      refuseWrites(() => true);
      type(one, 'Newest');
      const { result } = actionsOf(content);
      await expect(
        act(() => result.current.renameFolder('a', 'b'))
      ).rejects.toMatchObject({
        documents: [{ collection: 'page', path: one, title: 'One' }],
      });
      expect(content.get).toHaveBeenCalledWith('page', one);
    });
  });

  const draftOnly = (overrides: Partial<ContentProvider> = {}) =>
    provider({
      renameFolder: vi.fn(async (_c, _from, to) => ({
        folder: { path: to, name: to, documentCount: 0 },
        moved: [],
        referrers: [],
      })),
      ...overrides,
    });

  it('keeps a draft with no file open and marked through a folder rename', async () => {
    openNew(folderFrom);
    const { result } = actionsOf(draftOnly());
    await act(() => result.current.renameFolder('a', 'b'));
    const to = 'content/posts/b/hello.mdx';
    expect(readFormStore().forms[toFormId(to)]).toMatchObject({ isNew: true });
    expect(markedAt(to)).toHaveLength(1);
  });

  it('moves a draft with no file although its text cannot be stored', async () => {
    openNew(folderFrom);
    refuseWrites(() => true);
    type(folderFrom, 'Newest');
    const { result } = actionsOf(draftOnly());
    await act(() => result.current.renameFolder('a', 'b'));
    expect(
      readFormStore().forms[toFormId('content/posts/b/hello.mdx')]
    ).toMatchObject({ isNew: true });
  });

  describe('a new document with no file, through a folder rename with little room', () => {
    const to = 'content/posts/b/hello.mdx';
    const THEIRS = 'From another tab';
    const storedTitles = () =>
      [...titlesOf(folderFrom), ...titlesOf(to)] as string[];

    const AT_NEW_PATH = {
      'no form': () => {},
      'a clean form': () => open(to),
      'a dirty form on a file': () => {
        open(to);
        type(to, 'Dirty');
      },
      'a dirty form with no mark': () => {
        useFormStore.setState((state) => ({
          forms: {
            ...state.forms,
            [toFormId(to)]: {
              status: 'edited',
              values: toFormValues({ title: 'Dirty' }),
              baseline: {},
              errors: {},
              equal: Object.is as never,
            },
          },
        }));
      },
    };

    it.each(
      Object.entries(AT_NEW_PATH).flatMap(([name, arrange]) =>
        (['this tab', 'another tab'] as const).map(
          (owner) => [name, owner, arrange] as const
        )
      )
    )(
      'keeps the older copy at every limit (%s, %s)',
      async (_name, owner, arrange) => {
        const kept = owner === 'this tab' ? 'Mine' : THEIRS;
        for (let limit = 0; limit <= 900; limit += 7) {
          useFormStore.setState(useFormStore.getInitialState(), true);
          useFormStore.setState({ userId: undefined });
          localStorage.clear();
          arrange();
          openNew(folderFrom);
          const unblock = refuseWrites(() => true);
          type(folderFrom, 'Newest text');
          unblock();
          if (owner === 'another tab') {
            writeDraft(toFormId(folderFrom), {
              values: { title: THEIRS },
              baseline: {},
              new: true,
            });
          }
          const lift = limitStorage(limit);
          const { result } = actionsOf(draftOnly());
          await act(() => result.current.renameFolder('a', 'b'));
          lift();
          expect({ limit, titles: storedTitles() }).toEqual({
            limit,
            titles: expect.arrayContaining([kept]),
          });
          expect(titleAt(to)).toBe('Newest text');
          expect(draftOf(to)?.new ?? draftOf(folderFrom)?.new).toBe(true);
        }
      }
    );

    it('keeps the text another tab stores while the provider works', async () => {
      openNew(folderFrom);
      const content = draftOnly({
        renameFolder: vi.fn(async (_c, _from, path) => {
          writeDraft(toFormId(folderFrom), {
            values: { title: THEIRS },
            baseline: {},
            new: true,
          });
          return {
            folder: { path, name: path, documentCount: 0 },
            moved: [],
            referrers: [],
          };
        }),
      });
      open(to);
      const { result } = actionsOf(content);
      await act(() => result.current.renameFolder('a', 'b'));
      expect(storedTitles()).toEqual(expect.arrayContaining([THEIRS, 'Mine']));
    });
  });

  it('keeps a new document new through two Resumes', () => {
    openNew(folderFrom);
    writeWaitingDrafts(toFormId(folderFrom), [
      { values: { title: 'Older' }, baseline: {} },
    ]);
    open(folderFrom);
    for (const _press of [1, 2]) {
      readFormStore().resumeWaiting(toFormId(folderFrom));
      expect(readFormStore().forms[toFormId(folderFrom)]).toMatchObject({
        isNew: true,
      });
      expect(draftOf(folderFrom)?.new).toBe(true);
    }
  });

  it('does not make a document with a file new by a Resume', () => {
    writeWaitingDrafts(toFormId(folderFrom), [
      { values: { title: 'Older' }, baseline: {}, new: true },
    ]);
    open(folderFrom);
    readFormStore().resumeWaiting(toFormId(folderFrom));
    expect(readFormStore().forms[toFormId(folderFrom)]).not.toHaveProperty(
      'isNew'
    );
    expect(draftOf(folderFrom)?.new).toBeUndefined();
  });

  it('renames nothing when the check for a file fails', async () => {
    openNew(folderFrom);
    refuseWrites(() => true);
    type(folderFrom, 'Newest');
    const content = draftOnly({
      get: vi.fn(async () => {
        throw new ContentError('forbidden');
      }),
    });
    const { result } = actionsOf(content);
    await expect(
      act(() => result.current.renameFolder('a', 'b'))
    ).rejects.toMatchObject({ code: 'forbidden' });
    expect(content.renameFolder).not.toHaveBeenCalled();
  });
});
