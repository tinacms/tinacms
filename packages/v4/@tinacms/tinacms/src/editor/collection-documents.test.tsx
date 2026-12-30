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
import type { CollectionSchema, FieldDefinition } from '../core/schema/types';
import { draftKey, readDraft, writeDraft } from '../form/drafts';
import {
  readFormStore,
  syncDrafts,
  toFormId,
  toFormValues,
  useFormStore,
} from '../form/form-store';
import { toFieldAddress } from '../core/field/address';
import { connectionOf } from '../test/connection';
import { simulateReload } from '../test/simulate-reload';
import { limitStorage } from '../test/storage-budget';
import {
  UnsavedReferrersError,
  useCollectionActions,
  useCollectionCapabilities,
  usePermissionsState,
  useDocumentsPage,
  useDraftCounts,
  useNewDocumentDrafts,
} from './collection-documents';
import { contentKeys } from './content-queries';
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

const REFERENCE_TO_POST: FieldDefinition = {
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

  it('refuses a rename onto a name that holds a leftover edit draft and keeps both drafts', async () => {
    const content = provider();
    const { wrapper } = setup(content);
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
    await expect(
      act(() => result.current.renameDocument(from, to))
    ).rejects.toMatchObject({ code: 'name-taken' });
    expect(content.rename).not.toHaveBeenCalled();
    expect(draftOf(from)).toBeDefined();
    expect(draftOf(to)).toMatchObject({ values: { title: 'Left over' } });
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
        } as FieldDefinition,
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

describe('renames with unsaved drafts', () => {
  const refusal = new ContentError('draft-not-moved').message;
  const hello = 'content/posts/a/hello.mdx';
  const moved = 'content/posts/b/hello.mdx';

  const actions = (content: ContentProvider) => {
    const { wrapper } = setup(content);
    return renderHook(() => useCollectionActions('post'), { wrapper }).result;
  };
  const snapshot = () => JSON.stringify({ ...localStorage });
  const titleField = toFieldAddress('title');
  const textOf = (path: string) => draftOf(path)?.values.title;
  const type = (path: string, title: string) =>
    readFormStore().setFieldValue(toFormId(path), titleField, title);
  const long = 'x'.repeat(300);

  const heldRename = () => {
    const answer = Promise.withResolvers<void>();
    const content = provider({
      renameFolder: vi.fn(async (_c, _from, to) => {
        await answer.promise;
        return {
          folder: { path: to, name: to, documentCount: 1 },
          moved: [{ from: hello, to: moved }],
          referrers: [],
        };
      }),
    });
    return { content, answer };
  };

  beforeEach(() => {
    localStorage.clear();
    simulateReload();
  });

  it('refuses a folder rename when one draft does not fit, and changes no key', async () => {
    const storage = limitStorage();
    const content = provider();
    const result = actions(content);
    keepEditsTo(hello, 'Small');
    keepEditsTo('content/posts/a/big.mdx', long);
    const before = snapshot();
    storage.fill(200);
    await expect(
      act(() => result.current.renameFolder('a', 'b'))
    ).rejects.toThrow(refusal);
    expect(content.renameFolder).not.toHaveBeenCalled();
    expect(snapshot()).toBe(before);
  });

  it('leaves every draft as it was when the server rename fails', async () => {
    const reason = new ContentError('network');
    const content = provider({
      renameFolder: vi.fn(async () => {
        throw reason;
      }),
    });
    const result = actions(content);
    keepEditsTo(hello, 'Edited');
    writeDraft(toFormId(moved), {
      values: { title: 'Already there' },
      baseline: { title: 'Gone' },
    });
    localStorage.removeItem(draftKey(toFormId(moved)));
    const before = snapshot();
    await expect(
      act(() => result.current.renameFolder('a', 'b'))
    ).rejects.toThrow(reason.message);
    expect(snapshot()).toBe(before);
  });

  it('moves the text typed while the server renames', async () => {
    const { content, answer } = heldRename();
    const result = actions(content);
    keepEditsTo(hello, 'Before');
    await act(async () => {
      const renaming = result.current.renameFolder('a', 'b');
      type(hello, 'During');
      answer.resolve();
      await renaming;
    });
    expect(textOf(moved)).toBe('During');
    expect(draftOf(hello)).toBeUndefined();
  });

  it('leaves no copy behind when a retried rename fails twice', async () => {
    const answers: (() => void)[] = [];
    const content = provider({
      rename: vi.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            answers.push(() => reject(new ContentError('network')));
          })
      ),
    });
    const result = actions(content);
    keepEditsTo(hello, 'Edited');
    const before = snapshot();
    await act(async () => {
      const attempts = [0, 1].map(() =>
        result.current.renameDocument(hello, moved)
      );
      answers.forEach((answer) => answer());
      await Promise.allSettled(attempts);
    });
    expect(content.rename).toHaveBeenCalledTimes(2);
    expect(snapshot()).toBe(before);
  });

  it('moves only the drafts of the branch a folder rename started on', async () => {
    const { content, answer } = heldRename();
    const result = actions(content);
    const fresh = 'content/posts/a/fresh.mdx';
    const theirs = { values: { title: 'On two' }, baseline: {} };
    readFormStore().setBranch('one');
    onTestFinished(() => readFormStore().setBranch(undefined));
    readFormStore().storeNewDocumentDraft(toFormId(fresh), { title: 'Fresh' });
    writeDraft(toFormId(hello), theirs, undefined, 'two');
    await act(async () => {
      const renaming = result.current.renameFolder('a', 'b');
      readFormStore().setBranch('two');
      answer.resolve();
      await renaming;
    });
    const movedNew = toFormId('content/posts/b/fresh.mdx');
    expect(readDraft(movedNew, undefined, 'one')?.values.title).toBe('Fresh');
    expect(readDraft(toFormId(hello), undefined, 'two')).toEqual(theirs);
  });

  it.each([
    ['save', () => readFormStore().markSaved(toFormId(hello))],
    ['discard', () => readFormStore().discardEdits(toFormId(hello))],
  ])('renames at full storage after a %s of typed edits', async (_way, out) => {
    const storage = limitStorage();
    const content = provider();
    const result = actions(content);
    keepEditsTo(hello, long);
    storage.fill();
    const rename = () => act(() => result.current.renameDocument(hello, moved));
    await expect(rename()).rejects.toThrow(refusal);
    out();
    await rename();
    expect(content.rename).toHaveBeenCalledOnce();
  });

  it('renames a folder again after a tab closed during the rename', async () => {
    const { content } = heldRename();
    const fresh = 'content/posts/a/fresh.mdx';
    readFormStore().storeNewDocumentDraft(toFormId(fresh), { title: 'Fresh' });
    void actions(content).current.renameFolder('a', 'b');
    simulateReload();
    const next = provider();
    const result = actions(next);
    await act(() => result.current.renameFolder('a', 'b'));
    expect(next.renameFolder).toHaveBeenCalledOnce();
    expect(textOf('content/posts/b/fresh.mdx')).toBe('Fresh');
  });

  it('keeps every edit when the editor follows the refusal', async () => {
    const storage = limitStorage();
    const content = provider({
      renameFolder: vi.fn(async (_c, _from, to) => ({
        folder: { path: to, name: to, documentCount: 3 },
        moved: ['held', 'open', 'closed'].map((name) => ({
          from: `content/posts/a/${name}.mdx`,
          to: `content/posts/b/${name}.mdx`,
        })),
        referrers: [],
      })),
    });
    const result = actions(content);
    const [held, open, closed] = ['held', 'open', 'closed'].map(
      (name) => `content/posts/a/${name}.mdx`
    ) as [string, string, string];
    const saved = toFormValues({ title: 'Hello' });
    const openForm = (path: string) =>
      readFormStore().registerForm(toFormId(path), saved);
    const save = (path: string) => readFormStore().markSaved(toFormId(path));

    writeDraft(toFormId(closed), {
      values: { title: 'Nobody opened this' },
      baseline: { title: 'Hello' },
    });
    writeDraft(toFormId(held), {
      values: { title: 'Older' },
      baseline: { title: 'Hello' },
    });
    openForm(open);
    type(open, 'Stored');
    storage.fill();
    openForm(held);
    type(held, `Newest ${long}`);
    type(open, `Newest ${long}`);

    const rename = () => act(() => result.current.renameFolder('a', 'b'));
    await expect(rename()).rejects.toThrow(refusal);
    expect(refusal).toMatch(/save every document.*Then reload/);

    save(held);
    save(open);
    simulateReload();
    openForm(held);
    readFormStore().discardWaiting(toFormId(held));
    openForm(closed);
    readFormStore().resumeWaiting(toFormId(closed));
    expect(readFormStore().forms[toFormId(closed)]?.values[titleField]).toBe(
      'Nobody opened this'
    );
    save(closed);
    simulateReload();
    openForm(closed);
    await rename();
    expect(content.renameFolder).toHaveBeenCalledOnce();
  });

  it('offers nothing under a taken name when the tab reloads before the refusal', async () => {
    const content = provider({
      rename: vi.fn(() => new Promise<never>(() => {})),
    });
    const result = actions(content);
    keepEditsTo(hello, 'Unsaved A');
    void result.current.renameDocument(hello, moved);
    simulateReload();
    readFormStore().registerForm(
      toFormId(moved),
      toFormValues({ title: 'Saved B' })
    );
    readFormStore().resumeWaiting(toFormId(moved));
    expect(readFormStore().forms[toFormId(moved)]?.values[titleField]).toBe(
      'Saved B'
    );
    expect(textOf(hello)).toBe('Unsaved A');
  });

  it('says so when text from another tab stays behind, and moves the rest', async () => {
    const storage = limitStorage();
    const answer = Promise.withResolvers<void>();
    const first = 'content/posts/a/first.mdx';
    const content = provider({
      renameFolder: vi.fn(async (_c, _from, to) => {
        await answer.promise;
        return {
          folder: { path: to, name: to, documentCount: 2 },
          moved: ['first', 'hello'].map((name) => ({
            from: `content/posts/a/${name}.mdx`,
            to: `content/posts/longer/${name}.mdx`,
          })),
          referrers: [],
        };
      }),
    });
    const result = actions(content);
    writeDraft(toFormId(hello), { values: { title: 'Drafted' }, baseline: {} });
    let error: unknown;
    await act(async () => {
      const renaming = result.current.renameFolder('a', 'longer');
      localStorage.setItem(
        draftKey(toFormId(first)),
        JSON.stringify({
          version: 3,
          values: { title: long.repeat(3) },
          baseline: {},
        })
      );
      storage.fill();
      answer.resolve();
      error = await renaming.catch((cause) => cause);
    });
    expect(error).toMatchObject({ code: 'draft-left-behind' });
    expect(textOf(first)).toBe(long.repeat(3));
    expect(draftOf(hello)).toBeUndefined();
    expect(localStorage.getItem('tina-rename-reserve')).toBeNull();
  });

  it('writes nothing of ours into the file whose name the server refused', async () => {
    const refused = Promise.withResolvers<never>();
    const content = provider({ rename: vi.fn(() => refused.promise) });
    const result = actions(content);
    keepEditsTo(hello, 'Unsaved A');
    await act(async () => {
      const renaming = result.current.renameDocument(hello, moved);
      readFormStore().registerForm(
        toFormId(moved),
        toFormValues({ title: 'Saved B' })
      );
      readFormStore().resumeWaiting(toFormId(moved));
      refused.reject(new ContentError('name-taken'));
      await expect(renaming).rejects.toMatchObject({ code: 'name-taken' });
    });
    simulateReload();
    readFormStore().registerForm(
      toFormId(moved),
      toFormValues({ title: 'Saved B' })
    );
    readFormStore().resumeWaiting(toFormId(moved));
    expect(readFormStore().forms[toFormId(moved)]?.values[titleField]).toBe(
      'Saved B'
    );
    expect(textOf(hello)).toBe('Unsaved A');
  });
});
