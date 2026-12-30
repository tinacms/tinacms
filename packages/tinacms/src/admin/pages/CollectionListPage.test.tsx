import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ModalProvider, type TinaCMS } from '@tinacms/toolkit';
import { SessionExpiredError } from '@toolkit/core/session-expired';
import { BranchDataProvider } from '@toolkit/plugin-branch-switcher';
import { CMSContext } from '@toolkit/react-core/use-cms';
import * as React from 'react';
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CREATE_FOLDER_GQL,
  DELETE_DOCUMENT_GQL,
  RENAME_DOCUMENT_GQL,
  TinaAdminApi,
} from '../api';
import CollectionListPage from './CollectionListPage';

// the page header's sidebar button needs the whole admin shell
vi.mock('../components/Page', () => {
  const Passthrough = ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  );
  return {
    PageBody: Passthrough,
    PageHeader: Passthrough,
    PageWrapper: Passthrough,
  };
});

type Variables = Record<string, string>;
type ContentOp = { query: string; variables: Variables };
type Request = { query: string; variables: Variables; branch: string };

const isMutation = ({ query }: { query: string }) =>
  /^\s*(#graphql)?\s*mutation/.test(query);
const isNameCheck = ({ query }: { query: string }) =>
  query.includes('document(collection: $collection');

/** A content API with one `post` collection, holding one file list per branch. */
const createBackend = () => {
  const files: Record<string, string[]> = {
    main: ['hello.mdx', 'other.mdx', 'news/first.mdx'],
  };
  const requests: Request[] = [];
  const collectionDefinition = {
    name: 'post',
    path: 'content/posts',
    format: 'mdx',
    fields: [],
    ui: { beforeSubmit: vi.fn() },
  };
  const state = {
    editorialWorkflow: true,
    protectedBranches: ['main'],
    hasNextPage: false,
    nameCheck: undefined as Promise<void> | undefined,
  };

  const apply = (branch: string, { query, variables }: ContentOp) => {
    const list = files[branch];
    if (query === CREATE_FOLDER_GQL) {
      list.push(`${variables.folderName}/.gitkeep.mdx`);
    }
    if (query === RENAME_DOCUMENT_GQL) {
      list[list.indexOf(variables.relativePath)] = variables.newRelativePath;
    }
    if (query === DELETE_DOCUMENT_GQL) {
      list.splice(list.indexOf(variables.relativePath), 1);
    }
  };

  const listing = (branch: string, folder: string) => {
    const prefix = folder.replace(/^~\/?/, '');
    const flat = folder === '';
    const folders = new Set<string>();
    const documents: string[] = [];
    for (const file of files[branch]) {
      if (prefix && !file.startsWith(`${prefix}/`)) continue;
      const rest = prefix ? file.slice(prefix.length + 1) : file;
      if (!flat && rest.includes('/')) folders.add(rest.split('/')[0]);
      else if (!rest.includes('.gitkeep')) documents.push(file);
    }
    return [
      ...[...folders].map((name) => ({
        node: { __typename: 'Folder', name, path: `~/${name}` },
      })),
      ...documents.map((file) => {
        const filename = file.replace(/\.mdx$/, '');
        return {
          node: {
            __typename: 'Document',
            _sys: {
              breadcrumbs: filename.split('/'),
              relativePath: file,
              filename: filename.split('/').pop(),
              extension: '.mdx',
              template: 'post',
            },
          },
        };
      }),
    ];
  };

  const tina = {
    branch: 'main',
    schema: {
      getCollection: () => collectionDefinition,
      getCollectionByFullPath: (path: string) => {
        if (!path.endsWith('.mdx')) throw new Error(`No collection: ${path}`);
        return collectionDefinition;
      },
      getCollections: () => [collectionDefinition],
      getIsTitleFieldName: () => undefined,
      transformPayload: (_name: string, values: unknown) => values,
      config: { config: {} },
    },
    authProvider: { isAuthenticated: async () => true },
    usingProtectedBranch: () =>
      state.editorialWorkflow && state.protectedBranches.includes(tina.branch),
    request: vi.fn(
      async (query: string, { variables }: { variables: Variables }) => {
        requests.push({ query, variables, branch: tina.branch });
        if (query.includes('$includeDocuments')) {
          return {
            collection: {
              name: 'post',
              format: 'mdx',
              documents: {
                pageInfo: {
                  hasNextPage: state.hasNextPage,
                  hasPreviousPage: false,
                  endCursor: 'page-2',
                },
                edges: listing(tina.branch, variables.folder),
              },
            },
          };
        }
        if (isNameCheck({ query })) {
          await state.nameCheck;
          if (files[tina.branch].includes(variables.relativePath)) {
            return { document: { __typename: 'Post' } };
          }
          throw new Error('Unable to find record');
        }
        apply(tina.branch, { query, variables });
        return {};
      }
    ),
    branchExists: async (name: string) => name in files,
    branchesExist: vi.fn(async (names: string[]) =>
      Object.fromEntries(names.map((name) => [name, name in files]))
    ),
    listBranches: async () => Object.keys(files).map((name) => ({ name })),
    executeEditorialWorkflow: vi.fn(
      async ({
        branchName,
        baseBranch,
        graphQLContentOp,
      }: {
        branchName: string;
        baseBranch: string;
        graphQLContentOp: ContentOp;
      }): Promise<{
        branchName: string;
        pullRequestUrl: string;
        warning?: string;
      }> => {
        files[branchName] = [...files[baseBranch]];
        apply(branchName, graphQLContentOp);
        return { branchName, pullRequestUrl: 'https://example.com/pull/1' };
      }
    ),
  };

  const cms = {
    enabled: true,
    api: { tina } as Record<string, unknown>,
    alerts: {
      info: vi.fn(),
      success: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    events: { dispatch: vi.fn(), subscribe: () => () => {} },
    plugins: { all: () => [] },
    flags: { get: () => undefined },
  };
  cms.api.admin = new TinaAdminApi(cms as unknown as TinaCMS);

  return {
    cms,
    tina,
    files,
    requests,
    state,
    collectionDefinition,
    mutations: () => requests.filter(isMutation),
    nameChecks: () => requests.filter(isNameCheck),
    lastListing: () =>
      requests.filter((r) => r.query.includes('$includeDocuments')).pop(),
    workflowOps: () =>
      tina.executeEditorialWorkflow.mock.calls.map(
        ([args]) => args.graphQLContentOp
      ),
  };
};

type Backend = ReturnType<typeof createBackend>;

let location = '';
let goBack = () => {};
const Probe = () => {
  location = useLocation().pathname;
  const navigate = useNavigate();
  goBack = () => navigate(-1);
  return null;
};

const renderPage = async (
  backend: Backend,
  path = '/collections/post/~',
  { history = [] as string[] } = {}
) => {
  const App = () => {
    const [branch, setBranch] = React.useState('main');
    backend.tina.branch = branch;
    return (
      <CMSContext.Provider
        value={{
          cms: backend.cms as unknown as TinaCMS,
          dispatch: () => {},
          state: {} as never,
        }}
      >
        <BranchDataProvider currentBranch={branch} setCurrentBranch={setBranch}>
          <ModalProvider>
            <MemoryRouter initialEntries={[...history, path]}>
              <Probe />
              <Routes>
                <Route
                  path='/collections/:collectionName/*'
                  element={<CollectionListPage />}
                />
              </Routes>
            </MemoryRouter>
          </ModalProvider>
        </BranchDataProvider>
      </CMSContext.Provider>
    );
  };
  render(<App />);
  await screen.findByText('Add Folder');
};

const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

const openAddFolder = () => fireEvent.mouseDown(screen.getByText('Add Folder'));
const folderInput = () =>
  screen.getByPlaceholderText('Enter the name of the new folder');
const addFolder = (name: string) => {
  openAddFolder();
  fireEvent.change(folderInput(), { target: { value: name } });
  click('Create');
};

const openRowAction = async (filename: string, action: string) => {
  // an earlier menu hands focus back a tick late, which would dismiss this one
  await flush();
  const row = screen.getByRole('cell', { name: filename }).closest('tr');
  fireEvent.click(row.querySelector('button[aria-haspopup]'));
  fireEvent.mouseDown(await screen.findByText(action));
};
const renameInput = () =>
  screen.getByPlaceholderText("Enter a new name for the document's file");
const rename = async (filename: string, newName: string) => {
  await openRowAction(filename, 'Rename');
  fireEvent.change(renameInput(), { target: { value: newName } });
  click('Rename');
};

const findPrompt = () => screen.findByText('Save changes to new branch');
const queryPrompt = () => screen.queryByText('Save changes to new branch');
const branchInput = () =>
  screen.getByRole('textbox', { name: /branch name/i }) as HTMLInputElement;
const save = () => click('Save draft');
const flush = () => act(() => new Promise((r) => setTimeout(r, 20)));
const rowNames = () =>
  screen.queryAllByRole('cell').map((cell) => cell.textContent.trim());

describe('CollectionListPage on a protected branch', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it.each([
    ['the collection root', '/collections/post/~', 'drafts', 'drafts'],
    ['a nested folder', '/collections/post/~/news', 'drafts', 'news/drafts'],
  ])(
    'creates a folder on a new branch from %s',
    async (_, path, name, folderName) => {
      const backend = createBackend();
      await renderPage(backend, path);

      addFolder(name);
      await findPrompt();
      expect(backend.mutations()).toEqual([]);
      expect(branchInput().value).toBe(`posts/${folderName}-folder`);
      save();

      await waitFor(() => expect(rowNames()).toContain(name));
      expect(backend.workflowOps()).toEqual([
        {
          query: CREATE_FOLDER_GQL,
          variables: { collection: 'post', folderName },
        },
      ]);
      expect(backend.mutations()).toEqual([]);
      expect(backend.lastListing().branch).toBe(
        `tina/posts/${folderName}-folder`
      );
      expect(location).toBe(path);
      expect(queryPrompt()).toBeNull();
      expect(
        backend.collectionDefinition.ui.beforeSubmit
      ).not.toHaveBeenCalled();
    }
  );

  it('shows the first segment of a nested folder name, on page 1', async () => {
    const backend = createBackend();
    backend.state.hasNextPage = true;
    await renderPage(backend);
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() =>
      expect(backend.lastListing().variables.after).toBe('page-2')
    );
    await screen.findByText('Add Folder');

    addFolder('a/b');
    await findPrompt();
    save();

    await waitFor(() => expect(rowNames()).toContain('a'));
    expect(backend.lastListing().variables.after).toBe('');
    expect(backend.workflowOps()[0].variables.folderName).toBe('a/b');
  });

  it('moves from the flat list to the folder view after adding a folder', async () => {
    const backend = createBackend();
    await renderPage(backend, '/collections/post');

    addFolder('drafts');
    await findPrompt();
    save();

    await waitFor(() => expect(rowNames()).toContain('drafts'));
    expect(location).toBe('/collections/post/~');
  });

  it('renames a document on a new branch, staying in the folder', async () => {
    const backend = createBackend();
    await renderPage(backend, '/collections/post/~/news');

    await rename('first', 'news/second');
    await findPrompt();
    expect(backend.mutations()).toEqual([]);
    expect(branchInput().value).toBe('posts/news/first-rename');
    save();

    await waitFor(() => expect(rowNames()).toContain('second'));
    expect(rowNames()).not.toContain('first');
    expect(backend.workflowOps()).toEqual([
      {
        query: RENAME_DOCUMENT_GQL,
        variables: {
          collection: 'post',
          relativePath: 'news/first.mdx',
          newRelativePath: 'news/second.mdx',
        },
      },
    ]);
    expect(location).toBe('/collections/post/~/news');
    expect(backend.collectionDefinition.ui.beforeSubmit).not.toHaveBeenCalled();
  });

  it('reads the protection when the name is confirmed', async () => {
    const backend = createBackend();
    backend.state.protectedBranches = [];
    await renderPage(backend);

    openAddFolder();
    fireEvent.change(folderInput(), { target: { value: 'drafts' } });
    backend.state.protectedBranches = ['main'];
    click('Create');
    await findPrompt();
    click('Cancel');
    await openRowAction('hello', 'Rename');
    backend.state.protectedBranches = [];
    fireEvent.change(renameInput(), { target: { value: 'bye' } });
    backend.state.protectedBranches = ['main'];
    click('Rename');
    await findPrompt();

    expect(backend.mutations()).toEqual([]);
  });

  it('retries a taken generated branch name with the same operation', async () => {
    const backend = createBackend();
    backend.files['tina/posts/drafts-folder'] = [];
    await renderPage(backend);

    addFolder('drafts');
    await findPrompt();
    save();

    await waitFor(() => expect(rowNames()).toContain('drafts'));
    const [{ branchName, graphQLContentOp }] =
      backend.tina.executeEditorialWorkflow.mock.calls[0];
    expect(branchName).not.toBe('tina/posts/drafts-folder');
    expect(branchName).toContain('tina/posts/drafts-folder');
    expect(graphQLContentOp.query).toBe(CREATE_FOLDER_GQL);
  });

  it('refuses a taken branch name the editor typed', async () => {
    const backend = createBackend();
    backend.files['tina/mine'] = [];
    await renderPage(backend);

    addFolder('drafts');
    await findPrompt();
    fireEvent.change(branchInput(), { target: { value: 'mine' } });
    save();

    await screen.findByText('A branch with this name already exists');
    expect(backend.tina.executeEditorialWorkflow).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Rename',
      () => rename('hello', 'other'),
      'Document was not renamed. The filename "other" is already used',
      renameInput,
    ],
    [
      'Add Folder',
      () => addFolder('news'),
      'Folder was not created, folder with name "news" already exists',
      folderInput,
    ],
  ])(
    'keeps the %s dialog open for a name in use',
    async (_, act_, message, input) => {
      const backend = createBackend();
      backend.files.main.push('news/.gitkeep.mdx');
      await renderPage(backend);

      await act_();
      await waitFor(() =>
        expect(backend.cms.alerts.error).toHaveBeenCalledWith(
          expect.stringContaining(message)
        )
      );
      await flush();

      expect(input()).toBeTruthy();
      expect(queryPrompt()).toBeNull();
      expect(backend.mutations()).toEqual([]);
    }
  );

  it('opens the prompt when the name check fails for another reason', async () => {
    const backend = createBackend();
    const failed = Promise.reject(new Error('offline'));
    failed.catch(() => {});
    backend.state.nameCheck = failed;
    await renderPage(backend);

    await rename('hello', 'other');

    await findPrompt();
  });

  it('leaves the dialog alone when the session expired during the check', async () => {
    const backend = createBackend();
    const failed = Promise.reject(new SessionExpiredError());
    failed.catch(() => {});
    backend.state.nameCheck = failed;
    await renderPage(backend);

    addFolder('drafts');
    await flush();

    expect(folderInput()).toBeTruthy();
    expect(queryPrompt()).toBeNull();
    expect(backend.cms.alerts.error).not.toHaveBeenCalled();
  });

  it('refuses characters the content API does not allow', async () => {
    const backend = createBackend();
    await renderPage(backend);

    await rename('hello', 'My Page');
    await flush();

    expect(backend.cms.alerts.error).toHaveBeenCalledWith(
      'Document was not renamed. Its current and new path must contain only a-z, A-Z, 0-9, -, _, ., or /.'
    );
    expect(backend.nameChecks()).toEqual([]);
    expect(queryPrompt()).toBeNull();

    fireEvent.change(renameInput(), { target: { value: 'my-page' } });
    click('Rename');
    await findPrompt();
  });

  it('refuses a folder inside a parent whose path has a space', async () => {
    const backend = createBackend();
    backend.files.main.push('old news/a.mdx');
    await renderPage(backend, '/collections/post/~/old%20news');

    addFolder('drafts');
    await flush();

    expect(backend.cms.alerts.error).toHaveBeenCalledWith(
      'Folder was not created. Its path must contain only a-z, A-Z, 0-9, -, _, ., or /.'
    );
    expect(backend.nameChecks()).toEqual([]);
    expect(queryPrompt()).toBeNull();
  });

  it('shows a failed workflow in the prompt and lets the editor retry', async () => {
    const backend = createBackend();
    backend.tina.executeEditorialWorkflow.mockRejectedValueOnce(
      new Error('Something broke')
    );
    await renderPage(backend);

    addFolder('drafts');
    await findPrompt();
    save();
    await screen.findByText(/Branch operation failed/);
    expect(backend.tina.branch).toBe('main');
    expect(rowNames()).not.toContain('drafts');

    save();
    await waitFor(() => expect(rowNames()).toContain('drafts'));
  });

  it('shows a workflow warning and still lands on the new branch', async () => {
    const backend = createBackend();
    const run = backend.tina.executeEditorialWorkflow.getMockImplementation();
    backend.tina.executeEditorialWorkflow.mockImplementation(async (args) => ({
      ...(await run(args)),
      warning: 'Committed as the bot.',
    }));
    await renderPage(backend);

    await rename('hello', 'bye');
    await findPrompt();
    save();

    await waitFor(() => expect(rowNames()).toContain('bye'));
    expect(backend.cms.alerts.warn).toHaveBeenCalledWith(
      expect.stringContaining('Committed as the bot.'),
      0
    );
  });

  it('sends nothing on Cancel and starts again with an empty name', async () => {
    const backend = createBackend();
    await renderPage(backend);

    openAddFolder();
    fireEvent.change(folderInput(), { target: { value: 'drafts' } });
    click('Cancel');
    openAddFolder();
    expect((folderInput() as HTMLInputElement).value).toBe('');
    fireEvent.change(folderInput(), { target: { value: 'drafts' } });
    click('Create');
    await findPrompt();
    click('Cancel');

    await rename('hello', 'bye');
    await findPrompt();
    click('Cancel');
    await openRowAction('hello', 'Rename');

    expect((renameInput() as HTMLInputElement).value).toBe('');
    expect(backend.tina.executeEditorialWorkflow).not.toHaveBeenCalled();
    expect(backend.mutations()).toEqual([]);
    expect(backend.tina.branch).toBe('main');
  });

  it('closes the prompt and names a branch that no longer exists', async () => {
    const backend = createBackend();
    await renderPage(backend);

    addFolder('drafts');
    await findPrompt();
    backend.tina.branchesExist.mockResolvedValueOnce({ main: false });
    save();

    await waitFor(() => expect(queryPrompt()).toBeNull());
    expect(backend.cms.alerts.error).toHaveBeenCalledWith(
      'The branch "main" no longer exists. Switch to another branch from the branch menu and try again.'
    );
    expect(backend.tina.executeEditorialWorkflow).not.toHaveBeenCalled();
  });

  const lateCheck = (backend: Backend) => {
    let resolve: () => void;
    backend.state.nameCheck = new Promise<void>((r) => {
      resolve = r;
    });
    return async () => {
      resolve();
      await flush();
    };
  };

  it.each([
    ['cancelling', async () => click('Cancel')],
    [
      'editing the name',
      async () =>
        fireEvent.change(renameInput(), { target: { value: 'changed' } }),
    ],
    ['pressing Back', async () => act(async () => goBack())],
  ])('ignores a name check that ends after %s', async (_, interrupt) => {
    const backend = createBackend();
    const finishCheck = lateCheck(backend);
    await renderPage(backend, '/collections/post/~', {
      history: ['/collections/post'],
    });

    await rename('hello', 'bye');
    await interrupt();
    await finishCheck();

    expect(queryPrompt()).toBeNull();
    expect(backend.mutations()).toEqual([]);
  });

  it('does not let an ignored check close a dialog opened since', async () => {
    const backend = createBackend();
    const finishCheck = lateCheck(backend);
    await renderPage(backend);

    await rename('hello', 'bye');
    click('Cancel');
    await openRowAction('other', 'Rename');
    await finishCheck();

    expect(screen.getByText('Rename other')).toBeTruthy();
    expect(queryPrompt()).toBeNull();
  });

  it('opens one prompt when confirmed twice', async () => {
    const backend = createBackend();
    const finishCheck = lateCheck(backend);
    await renderPage(backend);

    await rename('hello', 'bye');
    click('Rename');
    await finishCheck();

    expect(screen.getAllByText('Save changes to new branch')).toHaveLength(1);
  });

  it('closes the prompt on Back and sends nothing', async () => {
    const backend = createBackend();
    await renderPage(backend, '/collections/post/~', {
      history: ['/collections/post'],
    });

    addFolder('drafts');
    await findPrompt();
    await act(async () => goBack());

    expect(queryPrompt()).toBeNull();
    expect(backend.tina.executeEditorialWorkflow).not.toHaveBeenCalled();
    expect(backend.mutations()).toEqual([]);
  });

  it('deletes through the prompt with the same operation as before', async () => {
    const backend = createBackend();
    await renderPage(backend);

    await openRowAction('hello', 'Delete');
    await findPrompt();
    expect(branchInput().value).toBe('❌-posts/hello');
    save();

    await waitFor(() => expect(queryPrompt()).toBeNull());
    expect(backend.workflowOps()).toEqual([
      {
        query: DELETE_DOCUMENT_GQL,
        variables: {
          collection: 'post',
          relativePath: 'hello.mdx',
          params: expect.anything(),
        },
      },
    ]);
    expect(backend.collectionDefinition.ui.beforeSubmit).toHaveBeenCalled();
  });
});

describe('CollectionListPage without a protected branch', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  it.each([
    ['without Editorial Workflow', { editorialWorkflow: false }],
    ['on an unprotected branch', { protectedBranches: [] as string[] }],
  ])('writes directly %s', async (_, state) => {
    const backend = createBackend();
    Object.assign(backend.state, state);
    await renderPage(backend);

    await rename('hello', 'My Page');
    await waitFor(() => expect(rowNames()).toContain('My Page'));
    expect(backend.cms.alerts.info).toHaveBeenCalledWith(
      'Document was successfully renamed'
    );
    await screen.findByText('Add Folder');
    addFolder('drafts');

    await waitFor(() => expect(location).toBe('/collections/post/~/drafts'));
    expect(backend.cms.alerts.info).toHaveBeenCalledWith(
      'Folder was successfully created'
    );
    expect(backend.mutations().map((r) => r.variables)).toEqual([
      {
        collection: 'post',
        relativePath: 'hello.mdx',
        newRelativePath: 'My Page.mdx',
      },
      { collection: 'post', folderName: 'drafts' },
    ]);
    expect(backend.nameChecks()).toEqual([]);
    expect(queryPrompt()).toBeNull();
    expect(backend.tina.executeEditorialWorkflow).not.toHaveBeenCalled();
  });
});
