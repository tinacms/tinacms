import type { MediaWorkflowConfirmBranchEvent } from '@toolkit/form-builder/editorial-workflow-utils';
import type { TinaCMS } from '@toolkit/tina-cms';
import { Client } from '../../internalClient';
import { EventBus } from './event';
import type { Media, MediaUploadOptions } from './media';
import { MediaManager, MediaRenameError } from './media';
import { TinaMediaStore } from './media-store.default';
import {
  MediaUploadUnconfirmedError,
  isUploadUnconfirmed,
} from './media-upload-unconfirmed-error';

/** Runs `fn`, returning the value it throws/rejects with (or fails the test). */
const captureRejection = async (fn: () => Promise<unknown>): Promise<any> => {
  try {
    await fn();
  } catch (err) {
    return err;
  }
  throw new Error('Expected the operation to reject, but it resolved');
};

type FetchWithTokenMock = ReturnType<typeof vi.fn>;
type TinaApiMock = {
  branch?: string;
  clientId: string;
  contentApiUrl: string;
  assetsApiUrl: string;
  isLocalMode: boolean;
  isCustomContentApi: boolean;
  authProvider: {
    fetchWithToken: FetchWithTokenMock;
    isAuthenticated: ReturnType<typeof vi.fn>;
  };
  options: Record<string, unknown>;
  getRequestStatus: ReturnType<typeof vi.fn>;
  schema: { schema: { config: { media: { tina: Record<string, unknown> } } } };
  usingProtectedBranch: ReturnType<typeof vi.fn>;
  createBranch: ReturnType<typeof vi.fn>;
  createPullRequest: ReturnType<typeof vi.fn>;
  getIndexStatus: ReturnType<typeof vi.fn>;
  startMediaEditorialWorkflow: ReturnType<typeof vi.fn>;
  waitForEditorialWorkflowStatus: ReturnType<typeof vi.fn>;
  gitSettingsLink: string;
};

const makeJsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  }) as unknown as Response;

const stubS3PutOk = () =>
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: vi.fn().mockResolvedValue(''),
      json: vi.fn().mockResolvedValue({}),
    })
  );

const buildStore = ({
  branch = 'main',
  isLocalMode = false,
  isCustomContentApi = false,
  contentApiUrl = 'https://content.tinajs.io/1.1/content/test-client/github/main',
  authenticated = true,
  usingProtectedBranch = false,
  createBranch,
  createPullRequest,
  getIndexStatus,
  startMediaEditorialWorkflow,
  waitForEditorialWorkflowStatus,
  autoConfirmMediaBranchPrompt = true,
}: {
  branch?: string | undefined;
  isLocalMode?: boolean;
  isCustomContentApi?: boolean;
  contentApiUrl?: string;
  authenticated?: boolean;
  usingProtectedBranch?: boolean;
  createBranch?: ReturnType<typeof vi.fn>;
  createPullRequest?: ReturnType<typeof vi.fn>;
  getIndexStatus?: ReturnType<typeof vi.fn>;
  startMediaEditorialWorkflow?: ReturnType<typeof vi.fn>;
  waitForEditorialWorkflowStatus?: ReturnType<typeof vi.fn>;
  autoConfirmMediaBranchPrompt?: boolean;
} = {}) => {
  const fetchWithToken: FetchWithTokenMock = vi.fn();
  let startedMediaWorkflowBranch = branch;
  const authProvider = {
    fetchWithToken,
    isAuthenticated: vi.fn().mockResolvedValue(authenticated),
  };
  const api: TinaApiMock = {
    branch,
    clientId: 'test-client',
    contentApiUrl,
    assetsApiUrl: 'https://assets.tinajs.io',
    isLocalMode,
    isCustomContentApi,
    authProvider,
    options: {},
    getRequestStatus: vi.fn().mockResolvedValue({ error: false }),
    setBranch: vi.fn((branchName: string) => {
      api.branch = branchName;
    }),
    schema: { schema: { config: { media: { tina: {} } } } },
    usingProtectedBranch: vi.fn().mockReturnValue(usingProtectedBranch),
    createBranch:
      createBranch ??
      vi.fn().mockImplementation(async ({ branchName }) => {
        api.branch = branchName;
        return branchName;
      }),
    createPullRequest:
      createPullRequest ??
      vi.fn().mockResolvedValue({
        url: 'https://github.com/x/y/pull/1',
      }),
    getIndexStatus:
      getIndexStatus ?? vi.fn().mockResolvedValue({ status: 'complete' }),
    startMediaEditorialWorkflow:
      startMediaEditorialWorkflow ??
      vi.fn().mockImplementation(async ({ branchName }) => ({
        branchName: (startedMediaWorkflowBranch = branchName),
        requestId: 'media-workflow-1',
        status: 'queued',
      })),
    waitForEditorialWorkflowStatus:
      waitForEditorialWorkflowStatus ??
      vi.fn().mockResolvedValue({
        branchName: startedMediaWorkflowBranch,
        pullRequestUrl: 'https://github.com/x/y/pull/1',
      }),
    gitSettingsLink: 'https://app.tina.io/settings',
  };
  const events = new EventBus();
  if (autoConfirmMediaBranchPrompt) {
    events.subscribe('media:workflow:confirm-branch', (event) => {
      event.onConfirm(`tina/${event.branchName}`);
    });
  }
  const alerts = { warn: vi.fn(), success: vi.fn(), error: vi.fn() };
  const cms = { api: { tina: api }, events, alerts } as unknown as TinaCMS;
  const store = new TinaMediaStore(cms);
  return {
    store,
    fetchWithToken,
    authProvider,
    api,
    cms,
    events,
    alerts,
    getIndexStatus: api.getIndexStatus as ReturnType<typeof vi.fn>,
    startMediaEditorialWorkflow: api.startMediaEditorialWorkflow as ReturnType<
      typeof vi.fn
    >,
    waitForEditorialWorkflowStatus:
      api.waitForEditorialWorkflowStatus as ReturnType<typeof vi.fn>,
  };
};

describe('TinaMediaStore — capabilities', () => {
  it('advertises searchable so the media manager shows the search box', () => {
    const { store } = buildStore();
    expect(store.searchable).toBe(true);
  });
});

describe('TinaMediaStore — endpoint version (v1 vs v2)', () => {
  it('lists media from the v2 endpoint', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [] });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).toContain('/v2/test-client/list');
    expect(calledUrl).not.toContain('/v1/');
  });

  it('lists a subdirectory from the v2 endpoint', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: 'uploads', thumbnailSizes: [] });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).toContain('/v2/test-client/list/uploads');
    expect(calledUrl).not.toContain('/v1/');
  });

  describe('mutating operations stay on v1', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('deletes via the v1 endpoint', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'main' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { requestId: 'req-1' })
      );

      const deletePromise = store.delete({
        directory: 'images',
        filename: 'a.png',
      } as Media);
      await vi.advanceTimersByTimeAsync(1100);
      await deletePromise;

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain('/v1/test-client/');
      expect(calledUrl).not.toContain('/v2/');
    });

    it('requests the upload URL via v1 but resolves uploaded entries via v2', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'feat%2Fx' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/signed',
          requestId: 'req-1',
        })
      );
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          files: [
            {
              filename: 'llama.png',
              src: 'https://assets.tina.io/test-client/__file/uploads/llama.png',
            },
          ],
          directories: [],
          cursor: 0,
        })
      );
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: vi.fn().mockResolvedValue(''),
        json: vi.fn().mockResolvedValue({}),
      });
      vi.stubGlobal('fetch', fetchMock);

      const uploads: MediaUploadOptions[] = [
        {
          directory: 'uploads',
          file: new File(['x'], 'llama.png', { type: 'image/png' }),
        },
      ];

      const persistPromise = store.persist(uploads);
      await vi.advanceTimersByTimeAsync(1100);
      await persistPromise;

      const uploadUrl = fetchWithToken.mock.calls[0][0];
      const listUrl = fetchWithToken.mock.calls[1][0];
      expect(uploadUrl).toContain('/v1/test-client/upload_url/');
      expect(listUrl).toContain('/v2/test-client/list');
    });
  });
});

describe('TinaMediaStore — search query param', () => {
  it('appends the url-encoded search term', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [], search: 'a b/c' });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).toContain('&search=a%20b%2Fc');
  });

  it('omits the search param when unset', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [] });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).not.toContain('search=');
  });

  it('omits the search param when empty', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [], search: '' });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).not.toContain('search=');
  });
});

describe('TinaMediaStore — cursor query param', () => {
  it('url-encodes a cursor containing reserved characters', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({
      directory: '',
      thumbnailSizes: [],
      offset: 'aW1nL2Eg+Yg==',
    });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).toContain('&cursor=aW1nL2Eg%2BYg%3D%3D');
  });

  it('round-trips the cursor through a query-string parser', async () => {
    const cursor = Buffer.from('img/a 2025-03-14 at 11.43.03 am.gif').toString(
      'base64'
    );
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [], offset: cursor });

    const calledUrl: string = fetchWithToken.mock.calls[0][0];
    const parsed = new URLSearchParams(calledUrl.split('?')[1]);
    expect(parsed.get('cursor')).toBe(cursor);
  });

  it('omits the cursor param when unset', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await store.list({ directory: '', thumbnailSizes: [] });

    const calledUrl = fetchWithToken.mock.calls[0][0];
    expect(calledUrl).not.toContain('cursor=');
  });
});

describe('TinaMediaStore — branch query param', () => {
  describe('list()', () => {
    it('appends single-encoded branch for a simple branch', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'main' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );

      await store.list({ directory: '', thumbnailSizes: [] });

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain('&branch=main');
      expect(calledUrl).not.toContain('branch=undefined');
    });

    it('single-encodes a branch containing `/` (already encoded on the Client)', async () => {
      // `Client.setBranch('feat/x')` stores `'feat%2Fx'`; list() should
      // forward exactly `branch=feat%2Fx`, never the double-encoded form.
      const { store, fetchWithToken } = buildStore({ branch: 'feat%2Fx' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );

      await store.list({ directory: '', thumbnailSizes: [] });

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain('&branch=feat%2Fx');
      expect(calledUrl).not.toContain('feat%252Fx');
    });

    it('omits the branch param when branch is the literal string "undefined"', async () => {
      // `Client.setBranch(undefined)` runs `encodeURIComponent(undefined)`,
      // which returns the literal 9-char string "undefined". We must not
      // forward that to the assets-api as a real branch.
      const { store, fetchWithToken } = buildStore({ branch: 'undefined' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );

      await store.list({ directory: '', thumbnailSizes: [] });

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).not.toContain('branch=');
    });

    it('omits the branch param when branch is empty', async () => {
      const { store, fetchWithToken } = buildStore({ branch: '' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );

      await store.list({ directory: '', thumbnailSizes: [] });

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).not.toContain('branch=');
    });
  });

  describe('delete()', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('appends branch as the first query param', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'feat%2Fx' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { requestId: 'req-1' })
      );

      const deletePromise = store.delete({
        directory: 'images',
        filename: 'a.png',
      } as Media);
      await vi.advanceTimersByTimeAsync(1100);
      await deletePromise;

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain('/images/a.png?branch=feat%2Fx');
    });

    it('omits the branch param when branch is unset', async () => {
      const { store, fetchWithToken } = buildStore({ branch: '' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { requestId: 'req-1' })
      );

      const deletePromise = store.delete({
        directory: 'images',
        filename: 'a.png',
      } as Media);
      await vi.advanceTimersByTimeAsync(1100);
      await deletePromise;

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain('/images/a.png');
      expect(calledUrl).not.toContain('branch=');
    });

    it('targets the stored filename verbatim, without re-sanitizing', async () => {
      // A file already stored under a non-canonical name (e.g. legacy upload or
      // committed outside Tina). Sanitizing on delete would point at a path that
      // doesn't exist and the delete would silently fail to remove the file.
      const { store, fetchWithToken } = buildStore({ branch: 'main' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { requestId: 'req-1' })
      );

      const storedName = 'My Photo.png'; // spaces — sanitize() would hyphenate
      const deletePromise = store.delete({
        directory: 'images',
        filename: storedName,
      } as Media);
      await vi.advanceTimersByTimeAsync(1100);
      await deletePromise;

      const calledUrl = fetchWithToken.mock.calls[0][0];
      expect(calledUrl).toContain(`/images/${storedName}`);
      expect(calledUrl).not.toContain('My-Photo.png');
    });
  });

  describe('persist()', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const stubFetchGlobal = (status: number, body: unknown) => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        text: vi.fn().mockResolvedValue(''),
        json: vi.fn().mockResolvedValue(body),
      });
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    };

    it('forwards the encoded branch on the upload_url request and resolves canonical entries via list()', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'feat%2Fx' });
      // 1) upload_url response
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/signed',
          requestId: 'req-1',
        })
      );
      // 2) the post-upload list() call inside fetchUploadedEntries
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          files: [
            {
              filename: 'llama.png',
              src: 'https://assets.tina.io/test-client/__staging/feat/x/__file/uploads/llama.png',
            },
          ],
          directories: [],
          cursor: 0,
        })
      );
      stubFetchGlobal(200, {});

      const uploads: MediaUploadOptions[] = [
        {
          directory: 'uploads',
          file: new File(['x'], 'llama.png', { type: 'image/png' }),
        },
      ];

      const persistPromise = store.persist(uploads);
      // Advance past the 1s polling sleep inside the upload loop.
      await vi.advanceTimersByTimeAsync(1100);
      const result = await persistPromise;

      // First call is upload_url with branch query.
      const uploadUrl = fetchWithToken.mock.calls[0][0];
      expect(uploadUrl).toContain(
        '/upload_url/uploads/llama.png?contentType=image%2Fpng&branch=feat%2Fx'
      );

      // Result contains the canonical entry from the list endpoint, not a
      // locally-constructed `https://assets.tina.io/<clientId>/<path>` URL.
      expect(result).toHaveLength(1);
      expect(result[0].filename).toBe('llama.png');
      expect(result[0].src).toBe(
        'https://assets.tina.io/test-client/__staging/feat/x/__file/uploads/llama.png'
      );
    });

    it('PUTs with the Content-Type the upload URL was signed for', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'main' });
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/signed',
          requestId: 'req-1',
          contentType: 'image/webp',
        })
      );
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );
      const fetchMock = stubFetchGlobal(200, {});

      const persistPromise = store.persist([
        {
          directory: 'uploads',
          file: new File(['x'], 'llama.png', { type: 'image/png' }),
        },
      ]);
      await vi.advanceTimersByTimeAsync(1100);
      await persistPromise;

      const putCall = fetchMock.mock.calls.find(
        ([url]) => url === 'https://s3.example/signed'
      );
      expect(putCall?.[1].headers['Content-Type']).toBe('image/webp');
    });

    it('sanitizes the filename so the upload URL matches the canonical (sanitized) entry', async () => {
      const { store, fetchWithToken } = buildStore({ branch: 'main' });
      // macOS-style decomposed (NFD) accent + a space — both get normalized.
      const rawName = 'Cafe\u0301 Photo.png'; // 'e' + combining acute (NFD) + space
      const sanitized = 'Caf\u00e9-Photo.png'; // precomposed \u00e9 (NFC), space -> hyphen

      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/signed',
          requestId: 'req-1',
        })
      );
      // The server stores the asset under the sanitized name, so the canonical
      // listing reports it that way too.
      fetchWithToken.mockResolvedValueOnce(
        makeJsonResponse(200, {
          files: [
            {
              filename: sanitized,
              src: `https://assets.tina.io/test-client/__file/uploads/${sanitized}`,
            },
          ],
          directories: [],
          cursor: 0,
        })
      );
      stubFetchGlobal(200, {});

      const uploads: MediaUploadOptions[] = [
        {
          directory: 'uploads',
          file: new File(['x'], rawName, { type: 'image/png' }),
        },
      ];

      const persistPromise = store.persist(uploads);
      await vi.advanceTimersByTimeAsync(1100);
      const result = await persistPromise;

      // Upload URL uses the sanitized name, not the raw NFD/spaced one.
      const uploadUrl = fetchWithToken.mock.calls[0][0];
      expect(uploadUrl).toContain(`/upload_url/uploads/${sanitized}`);
      expect(uploadUrl).not.toContain(rawName);

      // And the uploaded item resolves back to the canonical entry.
      expect(result).toHaveLength(1);
      expect(result[0].filename).toBe(sanitized);
    });

    it('tries every file of a local upload and names the refused ones', async () => {
      const { store, fetchWithToken } = buildStore({ isLocalMode: true });
      store.fetchFunction = fetchWithToken;
      fetchWithToken.mockImplementation(async (url: string) =>
        url.endsWith('/b.png')
          ? makeJsonResponse(409, {
              message: "File already exists: 'b.png'",
            })
          : makeJsonResponse(200, { success: true })
      );

      const persistPromise = store.persist(
        ['a.png', 'b.png', 'c.png'].map((name) => ({
          directory: '',
          file: new File(['x'], name, { type: 'image/png' }),
        }))
      );

      await expect(persistPromise).rejects.toThrow(
        /^b\.png: File already exists: 'b\.png'$/
      );
      expect(fetchWithToken).toHaveBeenCalledTimes(3);
    });

    it('returns [] when not authenticated, without making upload calls', async () => {
      const { store, fetchWithToken } = buildStore({ authenticated: false });

      const uploads: MediaUploadOptions[] = [
        {
          directory: 'uploads',
          file: new File(['x'], 'llama.png', { type: 'image/png' }),
        },
      ];

      const result = await store.persist(uploads);
      expect(result).toEqual([]);
      expect(fetchWithToken).not.toHaveBeenCalled();
    });
  });
});

describe('TinaMediaStore — protected-branch interception', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts the server workflow before upload and waits for it after upload', async () => {
    const mediaBranch = 'tina/media-upload-uploads-blog-llama-png';

    const {
      store,
      fetchWithToken,
      startMediaEditorialWorkflow,
      waitForEditorialWorkflowStatus,
    } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads/blog',
        file: new File(['x'], 'llama.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    expect(startMediaEditorialWorkflow).toHaveBeenCalledWith({
      branchName: mediaBranch,
      baseBranch: 'main',
      prTitle: 'media upload uploads blog llama png (PR from TinaCMS)',
      operation: 'upload',
      repoPath: 'uploads/blog/llama.png',
    });

    const branchOrder = startMediaEditorialWorkflow.mock.invocationCallOrder[0];
    const uploadOrder = fetchWithToken.mock.invocationCallOrder[0];
    expect(uploadOrder).toBeGreaterThan(branchOrder);

    const workflowStatusOrder =
      waitForEditorialWorkflowStatus.mock.invocationCallOrder[0];
    expect(workflowStatusOrder).toBeGreaterThan(uploadOrder);
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalledWith(
      'media-workflow-1',
      expect.any(Function)
    );
    expect(fetchWithToken.mock.calls[0][0]).toContain(
      `&branch=${encodeURIComponent(mediaBranch)}`
    );
  });

  it('does not fail the completed upload when the server workflow reports an error', async () => {
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValue(
        new Error('There was an error creating a pull request')
      );

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });
    const onWorkflowError = vi.fn();
    const onWorkflowComplete = vi.fn();
    events.subscribe('media:workflow:error', onWorkflowError);
    events.subscribe('media:workflow:complete', onWorkflowComplete);

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);

    await expect(persistPromise).resolves.toEqual([]);
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalled();
    expect(onWorkflowError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'There was an error creating a pull request',
      })
    );
  });

  it('falls back to a stable branch slug when the media path has no branch-safe characters', async () => {
    const { store, fetchWithToken, startMediaEditorialWorkflow } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: '',
        file: new File(['x'], '!!!', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    const mediaBranch = startMediaEditorialWorkflow.mock.calls[0][0].branchName;
    expect(mediaBranch).toMatch(/^tina\/media-upload-asset-[a-z0-9]+$/);
    expect(fetchWithToken.mock.calls[0][0]).toContain(
      `&branch=${encodeURIComponent(mediaBranch)}`
    );
  });

  it('keeps media branch names distinct for case-only filename differences', async () => {
    const mediaBranches: string[] = [];
    const startMediaEditorialWorkflow = vi.fn(async ({ branchName }) => {
      mediaBranches.push(branchName);
      return {
        branchName,
        requestId: `media-workflow-${mediaBranches.length}`,
        status: 'queued',
      };
    });

    const { store, fetchWithToken } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
    });

    fetchWithToken
      .mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/hero-upper',
          requestId: 'r1',
        })
      )
      .mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      )
      .mockResolvedValueOnce(
        makeJsonResponse(200, {
          signedUrl: 'https://s3.example/hero-lower',
          requestId: 'r2',
        })
      )
      .mockResolvedValueOnce(
        makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
      );
    stubS3PutOk();

    const upperPersistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'Hero.PNG', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await upperPersistPromise;

    const lowerPersistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'hero.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await lowerPersistPromise;

    expect(mediaBranches[0]).toMatch(
      /^tina\/media-upload-uploads-hero-png-[a-z0-9]+$/
    );
    expect(mediaBranches[1]).toBe('tina/media-upload-uploads-hero-png');
  });

  it('uses the branch name confirmed by the media branch prompt', async () => {
    const selectedBranch = 'tina/custom-media-change';

    const { store, fetchWithToken, events, startMediaEditorialWorkflow } =
      buildStore({
        branch: 'main',
        usingProtectedBranch: true,
        autoConfirmMediaBranchPrompt: false,
      });

    events.subscribe('media:workflow:confirm-branch', (event) => {
      expect(event.branchName).toBe('media-upload-uploads-a-png');
      event.onConfirm(selectedBranch);
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    expect(startMediaEditorialWorkflow.mock.calls[0][0].branchName).toBe(
      selectedBranch
    );
    expect(fetchWithToken.mock.calls[0][0]).toContain(
      `&branch=${encodeURIComponent(selectedBranch)}`
    );
  });

  it('keeps the branch prompt retryable when branch preparation fails', async () => {
    const startMediaEditorialWorkflow = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('There was an error creating a new branch')
      )
      .mockResolvedValueOnce({
        branchName: 'tina/custom-media-change-2',
        requestId: 'media-workflow-2',
        status: 'queued',
      });

    const { store, events, fetchWithToken } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });
    const uploadFailure = vi.fn();
    events.subscribe('media:upload:failure', uploadFailure);

    const confirmEventPromise = new Promise<MediaWorkflowConfirmBranchEvent>(
      (resolve) => {
        events.subscribe('media:workflow:confirm-branch', resolve);
      }
    );

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);

    const event = await confirmEventPromise;
    const confirmPromise = event.onConfirm('tina/custom-media-change');
    await expect(confirmPromise).rejects.toThrow(
      'There was an error creating a new branch'
    );

    expect(uploadFailure).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        files: [
          {
            filename: 'a.png',
            src: 'https://assets.tina.io/test-client/__staging/tina/custom-media-change-2/__file/uploads/a.png',
          },
        ],
        directories: [],
        cursor: 0,
      })
    );
    stubS3PutOk();

    await expect(
      event.onConfirm('tina/custom-media-change-2')
    ).resolves.toBeUndefined();
    await expect(persistPromise).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filename: 'a.png',
        }),
      ])
    );
    expect(startMediaEditorialWorkflow).toHaveBeenCalledTimes(2);
    expect(fetchWithToken.mock.calls[0][0]).toContain(
      `&branch=${encodeURIComponent('tina/custom-media-change-2')}`
    );
  });

  it('continues on the protected branch when the overlay chooses that action', async () => {
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });

    events.subscribe('media:workflow:confirm-branch', (event) => {
      event.onSaveToProtectedBranch();
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken.mock.calls[0][0]).toContain('&branch=main');
  });

  it('fails fast on a protected branch when no media workflow overlay is mounted', async () => {
    // No `media:workflow:confirm-branch` subscriber is registered. Ambient
    // `'*'` listeners must not make this look handled, so the store should
    // surface a clear error rather than upload directly or hang.
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });

    await expect(
      store.persist([
        {
          directory: 'uploads',
          file: new File(['x'], 'a.png', { type: 'image/png' }),
        },
      ])
    ).rejects.toThrow(/no branch prompt is mounted/i);

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('does not mistake an ambient wildcard listener for a mounted overlay', async () => {
    // Mirrors production, where the alerts bridge subscribes to '*' on the
    // same bus: a wildcard listener must not satisfy the overlay requirement.
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });
    events.subscribe('*', vi.fn());

    await expect(
      store.persist([
        {
          directory: 'uploads',
          file: new File(['x'], 'a.png', { type: 'image/png' }),
        },
      ])
    ).rejects.toThrow(/no branch prompt is mounted/i);

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('resolves persist with [] when the user cancels the branch prompt', async () => {
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });

    events.subscribe('media:workflow:confirm-branch', (event) => {
      event.onCancel();
    });

    await expect(
      store.persist([
        {
          directory: 'uploads',
          file: new File(['x'], 'a.png', { type: 'image/png' }),
        },
      ])
    ).resolves.toEqual([]);

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('resolves delete cleanly when the user cancels the branch prompt', async () => {
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      autoConfirmMediaBranchPrompt: false,
    });

    events.subscribe('media:workflow:confirm-branch', (event) => {
      event.onCancel();
    });

    await expect(
      store.delete({
        directory: 'images',
        filename: 'a.png',
      } as Media)
    ).resolves.toBeUndefined();

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('does not create a media branch for an empty upload batch', async () => {
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken, authProvider } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
    });

    await expect(store.persist([])).resolves.toEqual([]);

    expect(authProvider.isAuthenticated).not.toHaveBeenCalled();
    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('skips branch preparation when not on a protected branch (regression)', async () => {
    const startMediaEditorialWorkflow = vi.fn();
    const { store, fetchWithToken } = buildStore({
      branch: 'main',
      usingProtectedBranch: false,
      startMediaEditorialWorkflow,
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
  });

  it('intercepts delete on a protected branch', async () => {
    const mediaBranch = 'tina/media-delete-images-a-png';

    const {
      store,
      fetchWithToken,
      startMediaEditorialWorkflow,
      waitForEditorialWorkflowStatus,
    } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { requestId: 'r-del' })
    );

    const deletePromise = store.delete({
      directory: 'images',
      filename: 'a.png',
    } as Media);
    await vi.advanceTimersByTimeAsync(1100);
    await deletePromise;

    expect(startMediaEditorialWorkflow).toHaveBeenCalledWith({
      branchName: mediaBranch,
      baseBranch: 'main',
      prTitle: 'media delete images a png (PR from TinaCMS)',
      operation: 'delete',
      repoPath: 'images/a.png',
    });
    expect(fetchWithToken.mock.calls[0][0]).toContain(
      `?branch=${encodeURIComponent(mediaBranch)}`
    );
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalledWith(
      'media-workflow-1',
      expect.any(Function)
    );
  });

  it('switches the React branch after the media request succeeds', async () => {
    const eventsLog: string[] = [];

    const startMediaEditorialWorkflow = vi.fn(async ({ branchName }) => {
      eventsLog.push('startMediaEditorialWorkflow');
      return {
        branchName,
        requestId: 'media-workflow-1',
        status: 'queued',
      };
    });
    const waitForEditorialWorkflowStatus = vi.fn(async () => {
      eventsLog.push('waitForEditorialWorkflowStatus');
      return {
        branchName: 'tina/media-upload-uploads-a-png',
        pullRequestUrl: 'https://github.com/x/y/pull/9',
      };
    });

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      startMediaEditorialWorkflow,
      waitForEditorialWorkflowStatus,
    });
    events.subscribe('media:workflow:complete', () => {
      eventsLog.push('media:workflow:complete');
    });

    fetchWithToken
      .mockImplementationOnce(async () => {
        eventsLog.push('upload_url');
        return makeJsonResponse(200, {
          signedUrl: 'https://s3.example/x',
          requestId: 'r1',
        });
      })
      .mockImplementationOnce(async () => {
        eventsLog.push('list');
        return makeJsonResponse(200, {
          files: [],
          directories: [],
          cursor: 0,
        });
      });
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    // The canonical list() runs only after the workflow has catalogued the
    // asset in the branch's media index (i.e. after
    // waitForEditorialWorkflowStatus resolves), while the branch override
    // still routes the list there.
    expect(eventsLog).toEqual([
      'startMediaEditorialWorkflow',
      'upload_url',
      'waitForEditorialWorkflowStatus',
      'list',
      'media:workflow:complete',
    ]);
  });

  it('resolves the canonical uploaded entry from the post-commit listing', async () => {
    const { store, fetchWithToken } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    // The list() that runs after the workflow commits returns the asset now
    // present on the branch.
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        files: [
          {
            filename: 'a.png',
            src: 'https://assets.example/uploads/a.png',
          },
        ],
        directories: [],
        cursor: 0,
      })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    const result = await persistPromise;

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      filename: 'a.png',
      directory: 'uploads',
      type: 'file',
      src: 'https://assets.example/uploads/a.png',
    });
  });

  it('reflects server workflow status updates in the media workflow steps', async () => {
    const waitForEditorialWorkflowStatus = vi.fn(
      async (_requestId, onStatus) => {
        onStatus({ status: 'creating_branch' });
        onStatus({ status: 'indexing' });
        onStatus({ status: 'creating_pr' });
        onStatus({ status: 'complete' });
        return {
          branchName: 'tina/media-upload-uploads-a-png',
          pullRequestUrl: 'https://github.com/x/y/pull/2',
        };
      }
    );

    const { store, fetchWithToken, events, getIndexStatus } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });
    const steps: number[] = [];
    events.subscribe('media:workflow:step', (event) => {
      steps.push(event.step);
    });

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);
    await persistPromise;

    expect(getIndexStatus).not.toHaveBeenCalled();
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalledWith(
      'media-workflow-1',
      expect.any(Function)
    );
    expect(steps).toEqual([1, 2, 3, 4]);
  });

  it('surfaces server workflow failures without breaking the completed upload', async () => {
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValue(new Error('Indexing failed'));

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });

    const onWorkflowError = vi.fn();
    const onWorkflowComplete = vi.fn();
    events.subscribe('media:workflow:error', onWorkflowError);
    events.subscribe('media:workflow:complete', onWorkflowComplete);

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);

    await expect(persistPromise).resolves.toEqual([]);

    expect(waitForEditorialWorkflowStatus).toHaveBeenCalled();
    expect(onWorkflowComplete).not.toHaveBeenCalled();
    expect(onWorkflowError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Indexing failed'),
      })
    );
  });

  it('surfaces workflow polling timeouts without breaking the completed upload', async () => {
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValue(new Error('Timed out waiting for workflow status'));

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });

    const onWorkflowError = vi.fn();
    const onWorkflowComplete = vi.fn();
    events.subscribe('media:workflow:error', onWorkflowError);
    events.subscribe('media:workflow:complete', onWorkflowComplete);

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, {
        signedUrl: 'https://s3.example/x',
        requestId: 'r1',
      })
    );
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );
    stubS3PutOk();

    const persistPromise = store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);
    await vi.advanceTimersByTimeAsync(1100);

    await expect(persistPromise).resolves.toEqual([]);
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalled();
    expect(onWorkflowComplete).not.toHaveBeenCalled();
    expect(onWorkflowError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'Timed out waiting for workflow status'
        ),
      })
    );
  });

  it('surfaces server workflow failures without breaking the completed delete', async () => {
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValue(new Error('Indexing failed'));

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });

    const onWorkflowError = vi.fn();
    const onWorkflowComplete = vi.fn();
    events.subscribe('media:workflow:error', onWorkflowError);
    events.subscribe('media:workflow:complete', onWorkflowComplete);

    // The DELETE against the workflow branch succeeds; only the cloud
    // workflow (indexing / PR) fails afterwards.
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { requestId: 'r-del' })
    );

    const deletePromise = store.delete({
      directory: 'images',
      filename: 'a.png',
    } as Media);
    await vi.advanceTimersByTimeAsync(1100);

    // The delete itself completed, so the store resolves; the failure is
    // surfaced through the workflow error event for the overlay to show.
    await expect(deletePromise).resolves.toBeUndefined();
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalled();
    expect(onWorkflowComplete).not.toHaveBeenCalled();
    expect(onWorkflowError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Indexing failed'),
      })
    );
  });

  it('carries the raw error so the CMS can write its own indexing copy', async () => {
    const indexingFailure = Object.assign(
      new Error('Failed to complete workflow: Unable to seed content/a.mdx'),
      { errorCode: 'INDEXING_FAILED', file: 'content/a.mdx' }
    );
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValue(indexingFailure);

    const { store, fetchWithToken, events } = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus,
    });

    const onWorkflowError = vi.fn();
    events.subscribe('media:workflow:error', onWorkflowError);

    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { requestId: 'r-del' })
    );

    const deletePromise = store.delete({
      directory: 'images',
      filename: 'a.png',
    } as Media);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(deletePromise).resolves.toBeUndefined();

    expect(onWorkflowError).toHaveBeenCalledWith(
      expect.objectContaining({ error: indexingFailure })
    );
  });

  it('allows a new media operation after a workflow failure (retry)', async () => {
    const waitForEditorialWorkflowStatus = vi
      .fn()
      .mockRejectedValueOnce(new Error('Indexing failed'))
      .mockResolvedValueOnce({
        branchName: 'tina/media-delete-images-a-png',
        pullRequestUrl: 'https://github.com/x/y/pull/3',
      });

    const { store, fetchWithToken, events, startMediaEditorialWorkflow } =
      buildStore({
        branch: 'main',
        usingProtectedBranch: true,
        waitForEditorialWorkflowStatus,
      });

    const onWorkflowComplete = vi.fn();
    events.subscribe('media:workflow:complete', onWorkflowComplete);

    // Each delete makes a single DELETE call against the workflow branch.
    fetchWithToken.mockResolvedValue(
      makeJsonResponse(200, { requestId: 'r-del' })
    );

    const media = { directory: 'images', filename: 'a.png' } as Media;

    const firstDelete = store.delete(media);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(firstDelete).resolves.toBeUndefined();
    expect(onWorkflowComplete).not.toHaveBeenCalled();

    // The failed workflow must have reset internal state, so a retry is not
    // blocked by "a media workflow is already in progress".
    const secondDelete = store.delete(media);
    await vi.advanceTimersByTimeAsync(1100);
    await expect(secondDelete).resolves.toBeUndefined();

    expect(startMediaEditorialWorkflow).toHaveBeenCalledTimes(2);
    expect(onWorkflowComplete).toHaveBeenCalledTimes(1);
  });
});

describe('TinaMediaStore — self-hosted repo media', () => {
  // Repo-backed media (`media.tina`) is served by TinaCloud's assets API.
  // A self-hosted site (a custom content API and not local mode) has no such
  // endpoint, so every operation should fail fast with a clear, actionable
  // message instead of a misleading TinaCloud/provider error.
  const expectSelfHostedError = (err: any) => {
    expect(err?.ERR_TYPE).toBe('MediaListError');
    expect(err?.title).toMatch(/self-host/i);
    // Must not surface the old misleading "route is missing or misconfigured"
    // message that blamed a provider the user never configured.
    expect(err?.message ?? '').not.toMatch(
      /route is missing or misconfigured/i
    );
    // Point the user at configuring an external media store.
    expect(err?.message ?? '').toMatch(/media store|provider/i);
    expect(typeof err?.docsLink).toBe('string');
  };

  it('list() fails fast when the content API is a relative self-hosted route', async () => {
    const { store, fetchWithToken } = buildStore({
      isCustomContentApi: true,
      contentApiUrl: '/api/tina/gql',
    });

    const err = await captureRejection(() =>
      store.list({ directory: '', thumbnailSizes: [] })
    );

    expectSelfHostedError(err);
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('list() replaces the misleading provider error for an absolute self-hosted origin', async () => {
    // Reproduces the reported case: an absolute override resolves to a live
    // fetch that 404s and previously surfaced "Bad Route — the Cloudinary API
    // route is missing or misconfigured."
    const { store, fetchWithToken } = buildStore({
      isCustomContentApi: true,
      contentApiUrl: 'https://my-self-hosted-site.com/api/tina/gql',
    });
    fetchWithToken.mockResolvedValue(makeJsonResponse(404, {}));

    const err = await captureRejection(() =>
      store.list({ directory: '', thumbnailSizes: [] })
    );

    expectSelfHostedError(err);
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('persist() fails fast without attempting an upload', async () => {
    const { store, fetchWithToken } = buildStore({
      isCustomContentApi: true,
      contentApiUrl: 'https://my-self-hosted-site.com/api/tina/gql',
    });

    const err = await captureRejection(() =>
      store.persist([
        {
          directory: 'images',
          file: new File(['x'], 'a.png', { type: 'image/png' }),
        } as MediaUploadOptions,
      ])
    );

    expectSelfHostedError(err);
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('delete() fails fast without attempting a request', async () => {
    const { store, fetchWithToken } = buildStore({
      isCustomContentApi: true,
      contentApiUrl: 'https://my-self-hosted-site.com/api/tina/gql',
    });

    const err = await captureRejection(() =>
      store.delete({ directory: 'images', filename: 'a.png' } as Media)
    );

    expectSelfHostedError(err);
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('does not fire for TinaCloud (custom content API not set)', async () => {
    const { store, fetchWithToken } = buildStore({ isCustomContentApi: false });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
    );

    await expect(
      store.list({ directory: '', thumbnailSizes: [] })
    ).resolves.toBeDefined();
    expect(fetchWithToken).toHaveBeenCalledTimes(1);
  });

  it('does not fire in local mode even with a custom content API', async () => {
    const { store } = buildStore({
      isLocalMode: true,
      isCustomContentApi: true,
      contentApiUrl: 'http://localhost:4001/graphql',
    });
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          makeJsonResponse(200, { files: [], directories: [], cursor: 0 })
        )
    );

    await expect(
      store.list({ directory: '', thumbnailSizes: [] })
    ).resolves.toBeDefined();

    vi.unstubAllGlobals();
  });
});

describe('TinaMediaStore — rename capability', () => {
  it('is exposed on a local instance', () => {
    const { store } = buildStore({
      isLocalMode: true,
      contentApiUrl: 'http://localhost:4001/graphql',
    });
    expect(typeof store.rename).toBe('function');
  });

  it('is exposed on a TinaCloud instance', () => {
    const { store } = buildStore();
    expect(typeof store.rename).toBe('function');
    // guards against re-adding it as a prototype method, which would
    // advertise support on every instance — including the ones below
    expect('rename' in Object.getPrototypeOf(store)).toBe(false);
  });

  it('is absent on a self-hosted repo-media instance', () => {
    const { store } = buildStore({
      isCustomContentApi: true,
      contentApiUrl: '/api/tina/gql',
    });
    expect(store.rename).toBeUndefined();
  });

  it('is absent on a static instance', () => {
    const events = new EventBus();
    const cms = {
      api: { tina: { isLocalMode: true } },
      events,
    } as unknown as TinaCMS;
    const store = new TinaMediaStore(cms, {
      '0': [
        {
          id: 'a.png',
          filename: 'a.png',
          src: '/uploads/a.png',
          directory: '',
          thumbnails: {
            '75x75': '/uploads/a.png',
            '400x400': '/uploads/a.png',
            '1000x1000': '/uploads/a.png',
          },
          type: 'file',
        },
      ],
    });

    expect(store.isStatic).toBe(true);
    expect(store.rename).toBeUndefined();
  });
});

describe('TinaMediaStore — local rename', () => {
  const buildLocalStore = () => {
    const built = buildStore({
      isLocalMode: true,
      contentApiUrl: 'http://localhost:4001/graphql',
    });
    built.api.schema.schema.config.media.tina = {
      mediaRoot: 'uploads',
      publicFolder: 'public',
    };
    const fetchFunction = vi.fn();
    built.store.fetchFunction = fetchFunction;
    return { ...built, fetchFunction };
  };

  it('POSTs from/to as JSON to the local rename route', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue(makeJsonResponse(200, { success: true }));

    await store.rename('products/old.png', 'products/new.png');

    expect(fetchFunction).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFunction.mock.calls[0];
    expect(url).toBe('http://localhost:4001/media/rename');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({
      from: 'products/old.png',
      to: 'products/new.png',
    });
  });

  it('resolves with a Media built from the media root', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue(makeJsonResponse(200, { success: true }));

    const result = await store.rename('products/old.png', 'products/new.png');

    expect(result).toEqual({
      type: 'file',
      id: 'new.png',
      filename: 'new.png',
      directory: 'products',
      src: '/uploads/products/new.png',
      thumbnails: {
        '75x75': '/uploads/products/new.png',
        '400x400': '/uploads/products/new.png',
        '1000x1000': '/uploads/products/new.png',
      },
    });
  });

  it('handles a file at the media root', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue(makeJsonResponse(200, { success: true }));

    const result = await store.rename('old.png', 'new.png');

    expect(result).toMatchObject({
      directory: '',
      filename: 'new.png',
      src: '/uploads/new.png',
    });
  });

  it('surfaces the backend error code so the UI can be specific', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue(
      makeJsonResponse(409, {
        code: 'NAME_COLLISION',
        message: '"new.png" already exists.',
      })
    );

    const error = await store.rename('old.png', 'new.png').catch((e) => e);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe('NAME_COLLISION');
    expect(error.message).toContain('already exists');
  });

  it('maps a NOT_FOUND response', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue(
      makeJsonResponse(404, { code: 'NOT_FOUND', message: 'gone' })
    );

    const error = await store.rename('old.png', 'new.png').catch((e) => e);

    expect(error.code).toBe('NOT_FOUND');
  });

  it('reports UNSUPPORTED when a CLI without the route answers 404', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue({
      ok: false,
      status: 404,
      json: vi.fn().mockRejectedValue(new Error('not json')),
    } as unknown as Response);

    const error = await store.rename('old.png', 'new.png').catch((e) => e);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe('UNSUPPORTED');
    expect(error.message).toContain('@tinacms/cli');
  });

  it('reports UNSUPPORTED when a CLI without the route serves the SPA with a 200', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new Error('not json')),
    } as unknown as Response);

    const error = await store.rename('old.png', 'new.png').catch((e) => e);

    expect(error.code).toBe('UNSUPPORTED');
  });

  it('falls back to BACKEND_FAILURE for an unstructured server error', async () => {
    const { store, fetchFunction } = buildLocalStore();
    fetchFunction.mockResolvedValue({
      ok: false,
      status: 500,
      json: vi.fn().mockRejectedValue(new Error('not json')),
    } as unknown as Response);

    const error = await store.rename('old.png', 'new.png').catch((e) => e);

    expect(error.code).toBe('BACKEND_FAILURE');
  });
});

describe('TinaMediaStore — extension filtering', () => {
  const listBody = (filenames: string[], directories: string[] = []) => ({
    files: filenames.map((filename) => ({
      filename,
      src: `/uploads/${filename}`,
    })),
    directories,
    cursor: 0,
  });

  it('sends ext as a comma-separated param to the cloud endpoint', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(makeJsonResponse(200, listBody([])));

    await store.list({
      directory: '',
      thumbnailSizes: [],
      ext: ['pdf', 'svg'],
    });

    expect(fetchWithToken.mock.calls[0][0]).toContain('&ext=pdf%2Csvg');
  });

  it('sends ext to the local dev server too', async () => {
    const built = buildStore({
      isLocalMode: true,
      contentApiUrl: 'http://localhost:4001/graphql',
    });
    const fetchFunction = vi.fn();
    built.store.fetchFunction = fetchFunction;
    fetchFunction.mockResolvedValueOnce(makeJsonResponse(200, listBody([])));

    await built.store.list({ directory: '', thumbnailSizes: [], ext: ['pdf'] });

    expect(fetchFunction.mock.calls[0][0]).toContain('&ext=pdf');
  });

  it('omits ext when empty', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(makeJsonResponse(200, listBody([])));

    await store.list({ directory: '', thumbnailSizes: [], ext: [] });

    expect(fetchWithToken.mock.calls[0][0]).not.toContain('ext=');
  });

  // Both endpoints filter before paginating, so re-filtering the page here
  // would only mask a server-side bug.
  it('does not re-filter what the server returned', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    fetchWithToken.mockResolvedValueOnce(
      makeJsonResponse(200, listBody(['report.pdf', 'photo.png']))
    );

    const { items } = await store.list({
      directory: '',
      thumbnailSizes: [],
      ext: ['pdf'],
    });

    expect(items.map((i) => i.filename)).toEqual(['report.pdf', 'photo.png']);
  });

  describe('extensionFilterable', () => {
    it('is advertised for cloud and local stores', () => {
      expect(buildStore({ branch: 'main' }).store.extensionFilterable).toBe(
        true
      );
      expect(buildStore({ isLocalMode: true }).store.extensionFilterable).toBe(
        true
      );
    });

    // A build-time snapshot has no filtering pass, and narrowing a single page
    // client-side would leave a near-empty grid.
    it('is withheld for a static store', () => {
      const { cms } = buildStore({});
      const store = new TinaMediaStore(cms, {
        '0': [],
      } as unknown as Parameters<typeof TinaMediaStore>[1]);
      expect(store.extensionFilterable).toBe(false);
    });
  });
});

describe('TinaMediaStore — cloud rename (direct)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const listBody = (files: { filename: string; src: string }[]) => ({
    cursor: null,
    directories: [],
    files,
  });

  /** Advances past the request-status poll's 1s sleep. */
  const renameSettled = async (
    store: TinaMediaStore,
    from = 'uploads/old.png',
    to = 'uploads/new.png'
  ): Promise<Media> => {
    const promise = store.rename!(from, to);
    // Mark it handled before advancing timers, otherwise a rejection that
    // lands during the flush is reported as an unhandled rejection.
    promise.catch(() => {});
    await vi.advanceTimersByTimeAsync(1100);
    return promise;
  };

  const renameRejection = (
    store: TinaMediaStore,
    from = 'uploads/old.png',
    to = 'uploads/new.png'
  ) => renameSettled(store, from, to).catch((error) => error);

  const buildCloudStore = ({
    renameResponse,
    listedFiles,
    ...options
  }: {
    renameResponse?: Response;
    listedFiles?: { filename: string; src: string }[];
  } & Parameters<typeof buildStore>[0] = {}) => {
    const built = buildStore(options);
    built.fetchWithToken.mockImplementation((url: string) => {
      if (String(url).includes('/rename')) {
        return Promise.resolve(
          renameResponse ??
            makeJsonResponse(200, {
              success: true,
              from: 'uploads/old.png',
              to: 'uploads/new.png',
              path: 'uploads/new.png',
              src: 'https://assets.tinajs.io/test-client/uploads/new.png',
              requestId: 'rename-1',
            })
        );
      }
      return Promise.resolve(
        makeJsonResponse(
          200,
          listBody(
            listedFiles ?? [
              {
                filename: 'new.png',
                src: 'https://assets.tinajs.io/test-client/uploads/new.png',
              },
            ]
          )
        )
      );
    });
    return built;
  };

  const renameCall = (fetchWithToken: FetchWithTokenMock) =>
    fetchWithToken.mock.calls.find(([url]) => String(url).includes('/rename'));

  it('POSTs from, to and the branch to the v1 assets rename route', async () => {
    const { store, fetchWithToken } = buildCloudStore();

    await renameSettled(store);

    const [url, init] = renameCall(fetchWithToken);
    expect(url).toBe('https://assets.tinajs.io/v1/test-client/rename');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      from: 'uploads/old.png',
      to: 'uploads/new.png',
      branch: 'main',
    });
  });

  it('sends a slash-containing branch raw, not URL-encoded', async () => {
    const { store, fetchWithToken } = buildCloudStore({
      branch: 'feat/my-branch',
    });

    await renameSettled(store);

    expect(JSON.parse(renameCall(fetchWithToken)[1].body).branch).toBe(
      'feat/my-branch'
    );
  });

  it.each(['undefined', ''])(
    'omits the branch when Client.branch is %o',
    async (branch) => {
      // Client.setBranch runs an unset branch through encodeURIComponent, so it
      // reaches the store as the literal string "undefined".
      const { store, fetchWithToken, api } = buildCloudStore();
      api.branch = branch;

      await renameSettled(store);

      expect('branch' in JSON.parse(renameCall(fetchWithToken)[1].body)).toBe(
        false
      );
    }
  );

  it('does not re-sanitise the target it was given', async () => {
    const { store, fetchWithToken } = buildCloudStore();

    // The rename UI already sanitises; a second pass here could disagree with
    // the value recorded on the workflow.
    await renameSettled(
      store,
      'uploads/old.png',
      'uploads/Already Sanitised.png'
    );

    expect(JSON.parse(renameCall(fetchWithToken)[1].body).to).toBe(
      'uploads/Already Sanitised.png'
    );
  });

  it('waits for the rename request status', async () => {
    const { store, api } = buildCloudStore();

    await renameSettled(store);

    expect(api.getRequestStatus).toHaveBeenCalledWith('rename-1');
  });

  it('resolves the canonical listed entry, including thumbnails', async () => {
    const { store } = buildCloudStore();

    const media = await renameSettled(store);

    expect(media).toMatchObject({
      type: 'file',
      filename: 'new.png',
      directory: 'uploads',
      src: 'https://assets.tinajs.io/test-client/uploads/new.png',
    });
    expect(media.thumbnails?.['400x400']).toContain('max-w=400');
  });

  it('resolves the entry named by the server-sanitised path', async () => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(200, {
        success: true,
        path: 'uploads/my-file-1.png',
        src: 'https://assets.tinajs.io/test-client/uploads/my-file-1.png',
        requestId: 'rename-1',
      }),
      listedFiles: [
        {
          filename: 'my-file-1.png',
          src: 'https://assets.tinajs.io/test-client/uploads/my-file-1.png',
        },
      ],
    });

    const media = await renameSettled(
      store,
      'uploads/old.png',
      'uploads/my file#1.png'
    );

    expect(media.filename).toBe('my-file-1.png');
  });

  it('falls back to the response fields when the listing does not contain the file', async () => {
    const { store } = buildCloudStore({ listedFiles: [] });

    const media = await renameSettled(store);

    expect(media).toMatchObject({
      type: 'file',
      id: 'new.png',
      filename: 'new.png',
      directory: 'uploads',
      src: 'https://assets.tinajs.io/test-client/uploads/new.png',
    });
    expect(Object.keys(media.thumbnails ?? {})).toEqual([
      '75x75',
      '400x400',
      '1000x1000',
    ]);
  });

  it('falls back to the response fields when the listing itself fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, fetchWithToken } = buildCloudStore();
    fetchWithToken.mockImplementation((url: string) =>
      String(url).includes('/rename')
        ? Promise.resolve(
            makeJsonResponse(200, {
              success: true,
              path: 'uploads/new.png',
              src: 'https://assets.tinajs.io/test-client/uploads/new.png',
              requestId: 'rename-1',
            })
          )
        : Promise.reject(new Error('listing unavailable'))
    );

    const media = await renameSettled(store);

    expect(media.filename).toBe('new.png');
    expect(media.src).toBe(
      'https://assets.tinajs.io/test-client/uploads/new.png'
    );
  });

  it('handles a file at the media root', async () => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(200, {
        success: true,
        path: 'new.png',
        src: 'https://assets.tinajs.io/test-client/new.png',
        requestId: 'rename-1',
      }),
      listedFiles: [
        {
          filename: 'new.png',
          src: 'https://assets.tinajs.io/test-client/new.png',
        },
      ],
    });

    const media = await renameSettled(store, 'old.png', 'new.png');

    expect(media).toMatchObject({ filename: 'new.png', directory: '' });
  });

  it.each([
    [400, 'INVALID_FILENAME', 'That filename is not allowed.'],
    [
      400,
      'UNSUPPORTED',
      "Renaming media on the protected branch 'main' requires the editorial workflow.",
    ],
    [403, 'INVALID_PATH', 'Path outside the media root.'],
    [404, 'NOT_FOUND', 'No such asset.'],
    [409, 'NAME_COLLISION', 'That name is taken.'],
    [500, 'BACKEND_FAILURE', 'Something broke.'],
  ])('maps %i %s and preserves the message', async (status, code, message) => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(status, { code, message }),
    });

    const error = await renameRejection(store);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe(code);
    expect(error.message).toBe(message);
  });

  // A bare 403 (token without write scope, or an edge/WAF rejection) must not
  // blame the filename, and a bare 404 means the asset is missing here — unlike
  // the local dev server, where it means the route is unavailable.
  it.each([
    [401, 'UNAUTHORIZED'],
    [403, 'UNAUTHORIZED'],
    [404, 'NOT_FOUND'],
    [409, 'NAME_COLLISION'],
    [502, 'BACKEND_FAILURE'],
  ])('falls back to a status-derived code for %i', async (status, code) => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(status, {}),
    });

    const error = await renameRejection(store);

    expect(error.code).toBe(code);
  });

  it('still honours an explicit INVALID_PATH code on a 403', async () => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(403, {
        code: 'INVALID_PATH',
        message: 'Path outside the media root.',
      }),
    });

    const error = await renameRejection(store);

    expect(error.code).toBe('INVALID_PATH');
    expect(error.message).toBe('Path outside the media root.');
  });

  it('maps an unknown backend code to BACKEND_FAILURE while keeping the message', async () => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(400, {
        code: 'SOMETHING_NEW',
        message: 'A code this client does not know.',
      }),
    });

    const error = await renameRejection(store);

    expect(error.code).toBe('BACKEND_FAILURE');
    expect(error.message).toBe('A code this client does not know.');
  });

  it('maps a 200 without success:true to BACKEND_FAILURE', async () => {
    const { store } = buildCloudStore({
      renameResponse: makeJsonResponse(200, { from: 'a', to: 'b' }),
    });

    const error = await renameRejection(store);

    expect(error.code).toBe('BACKEND_FAILURE');
  });

  it('maps an unparseable response body to BACKEND_FAILURE', async () => {
    const { store } = buildCloudStore({
      renameResponse: {
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new Error('not json')),
      } as unknown as Response,
    });

    const error = await renameRejection(store);

    expect(error.code).toBe('BACKEND_FAILURE');
  });

  it('reports an unconfirmed rename without claiming it failed', async () => {
    const { store, api } = buildCloudStore();
    api.getRequestStatus.mockResolvedValue({
      error: true,
      message: 'Commit failed',
    });

    const error = await renameRejection(store);

    expect(error.code).toBe('BACKEND_FAILURE');
    expect(error.message).toContain('may still have been renamed');
  });

  it('rejects with UNAUTHORIZED without calling the API when unauthenticated', async () => {
    const { store, fetchWithToken } = buildCloudStore({ authenticated: false });

    const error = await renameRejection(store);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe('UNAUTHORIZED');
    expect(fetchWithToken).not.toHaveBeenCalled();
  });
});

describe('TinaMediaStore — cloud rename routing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const buildRoutingStore = (
    options: Parameters<typeof buildStore>[0] = {}
  ) => {
    const built = buildStore(options);
    built.fetchWithToken.mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes('/rename')
          ? makeJsonResponse(200, {
              success: true,
              path: 'uploads/new.png',
              src: 'https://assets.tinajs.io/test-client/uploads/new.png',
              requestId: 'rename-1',
            })
          : makeJsonResponse(200, {
              cursor: null,
              directories: [],
              files: [
                {
                  filename: 'new.png',
                  src: 'https://assets.tinajs.io/test-client/uploads/new.png',
                },
              ],
            })
      )
    );
    return built;
  };

  const runRename = async (store: TinaMediaStore) => {
    const promise = store.rename!('uploads/old.png', 'uploads/new.png');
    promise.catch(() => {});
    await vi.advanceTimersByTimeAsync(1100);
    return promise;
  };

  it.each([
    ['an unprotected feature branch', 'feat/x'],
    ['an unprotected media branch', 'main'],
    ['an existing workflow branch', 'tina/media-rename-uploads-old-png'],
  ])('renames directly against %s', async (_name, branch) => {
    const { store, startMediaEditorialWorkflow, fetchWithToken } =
      buildRoutingStore({ branch, usingProtectedBranch: false });

    await runRename(store);

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    const renameBody = JSON.parse(
      fetchWithToken.mock.calls.find(([url]) =>
        String(url).includes('/rename')
      )[1].body
    );
    expect(renameBody.branch).toBe(branch);
  });

  it('routes a protected feature branch through the editorial workflow', async () => {
    const { store, startMediaEditorialWorkflow, events, fetchWithToken } =
      buildRoutingStore({
        branch: 'release',
        usingProtectedBranch: true,
      });
    const prompted = vi.fn();
    events.subscribe('media:workflow:confirm-branch', prompted);

    await runRename(store);

    expect(prompted).toHaveBeenCalledTimes(1);
    expect(startMediaEditorialWorkflow).toHaveBeenCalledTimes(1);
    // The workflow branches off the branch the editor is on, not the media branch.
    expect(startMediaEditorialWorkflow.mock.calls[0][0]).toMatchObject({
      baseBranch: 'release',
      operation: 'rename',
    });
    // Nothing is written before the workflow exists.
    const renameCallIndex = fetchWithToken.mock.calls.findIndex(([url]) =>
      String(url).includes('/rename')
    );
    expect(renameCallIndex).toBeGreaterThan(-1);
    expect(
      startMediaEditorialWorkflow.mock.invocationCallOrder[0]
    ).toBeLessThan(fetchWithToken.mock.invocationCallOrder[renameCallIndex]);
  });

  it('routes a protected media branch through the editorial workflow', async () => {
    const { store, startMediaEditorialWorkflow } = buildRoutingStore({
      branch: 'main',
      usingProtectedBranch: true,
    });

    await runRename(store);

    expect(startMediaEditorialWorkflow).toHaveBeenCalledTimes(1);
    expect(startMediaEditorialWorkflow.mock.calls[0][0]).toMatchObject({
      baseBranch: 'main',
      operation: 'rename',
    });
  });

  it('renames directly when editorial workflow is unavailable, letting the API decide', async () => {
    // usingProtectedBranch() is false without the feature, so the call goes
    // through and the assets API returns its own UNSUPPORTED message.
    const { store, startMediaEditorialWorkflow, fetchWithToken } =
      buildRoutingStore({
        branch: 'main',
        usingProtectedBranch: false,
      });
    fetchWithToken.mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes('/rename')
          ? makeJsonResponse(400, {
              code: 'UNSUPPORTED',
              message:
                "Renaming media on the protected branch 'main' requires the editorial workflow.",
            })
          : makeJsonResponse(200, { cursor: null, directories: [], files: [] })
      )
    );

    const error = await runRename(store).catch((e) => e);

    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(error.code).toBe('UNSUPPORTED');
    expect(error.message).toContain('requires the editorial workflow');
  });
});

describe('TinaMediaStore — cloud rename (protected-branch workflow)', () => {
  const WORKFLOW_BRANCH = 'tina/media-rename-uploads-old-png';

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const buildWorkflowStore = (
    options: Parameters<typeof buildStore>[0] = {}
  ) => {
    const built = buildStore({
      branch: 'main',
      usingProtectedBranch: true,
      ...options,
    });
    built.fetchWithToken.mockImplementation((url: string) => {
      if (String(url).includes('/rename')) {
        return Promise.resolve(
          makeJsonResponse(200, {
            success: true,
            path: 'uploads/new.png',
            src: `https://assets.tinajs.io/test-client/__staging/${WORKFLOW_BRANCH}/__file/uploads/new.png`,
            requestId: 'rename-request-1',
          })
        );
      }
      return Promise.resolve(
        makeJsonResponse(200, {
          cursor: null,
          directories: [],
          files: [
            {
              filename: 'new.png',
              src: `https://assets.tinajs.io/test-client/__staging/${WORKFLOW_BRANCH}/__file/uploads/new.png`,
            },
          ],
        })
      );
    });
    return built;
  };

  const runRename = async (store: TinaMediaStore) => {
    const promise = store.rename!('uploads/old.png', 'uploads/new.png');
    promise.catch(() => {});
    await vi.advanceTimersByTimeAsync(1100);
    return promise;
  };

  const renameRequest = (fetchWithToken: FetchWithTokenMock) =>
    JSON.parse(
      fetchWithToken.mock.calls.find(([url]) =>
        String(url).includes('/rename')
      )[1].body
    );

  it('starts a rename workflow with the source and target paths', async () => {
    const { store, startMediaEditorialWorkflow } = buildWorkflowStore();

    await runRename(store);

    expect(startMediaEditorialWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: 'rename',
        repoPath: 'uploads/old.png',
        targetRepoPath: 'uploads/new.png',
        baseBranch: 'main',
        branchName: expect.stringContaining('media-rename-uploads-old-png'),
      })
    );
  });

  it('renames against the server-formatted workflow branch, not the requested one', async () => {
    const startMediaEditorialWorkflow = vi.fn().mockResolvedValue({
      // The server lowercases and normalises whatever the client asked for.
      branchName: 'tina/media-rename-uploads-a-png',
      requestId: 'workflow-1',
      status: 'queued',
    });
    const { store, fetchWithToken } = buildWorkflowStore({
      startMediaEditorialWorkflow,
    });

    await runRename(store);

    expect(startMediaEditorialWorkflow.mock.calls[0][0].branchName).not.toBe(
      'tina/media-rename-uploads-a-png'
    );
    expect(renameRequest(fetchWithToken).branch).toBe(
      'tina/media-rename-uploads-a-png'
    );
  });

  it('polls the workflow request, not the rename request', async () => {
    const { store, api, waitForEditorialWorkflowStatus } = buildWorkflowStore();

    await runRename(store);

    expect(api.getRequestStatus).not.toHaveBeenCalled();
    expect(waitForEditorialWorkflowStatus).toHaveBeenCalledWith(
      'media-workflow-1',
      expect.any(Function)
    );
  });

  it('resolves the canonical entry once, while the branch override is active', async () => {
    const { store, fetchWithToken } = buildWorkflowStore();

    const media = await runRename(store);

    const listCalls = fetchWithToken.mock.calls.filter(([url]) =>
      String(url).includes('/list/')
    );
    expect(listCalls).toHaveLength(1);
    expect(String(listCalls[0][0])).toContain(
      `branch=${encodeURIComponent(WORKFLOW_BRANCH)}`
    );
    expect(media.src).toContain(`__staging/${WORKFLOW_BRANCH}/__file/`);
  });

  it('rejects rather than reporting success when the workflow fails', async () => {
    // finalizeMediaWorkflow reports the failure through an event instead of
    // throwing, so the rename must detect the missing result itself.
    const { store, api } = buildWorkflowStore({
      waitForEditorialWorkflowStatus: vi
        .fn()
        .mockRejectedValue(new Error('indexing failed')),
    });

    const error = await runRename(store).catch((e) => e);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe('BACKEND_FAILURE');
    expect(error.message).toContain('did not complete');
    expect(api.getRequestStatus).not.toHaveBeenCalled();
    expect(api.startMediaEditorialWorkflow).toHaveBeenCalledTimes(1);

    // Workflow state was released, so a retry is not blocked as "in progress".
    const second = await runRename(store).catch((e) => e);
    expect(second.message).toContain('did not complete');
    expect(api.startMediaEditorialWorkflow).toHaveBeenCalledTimes(2);
  });

  it('leaves the workflow error as the last event so the overlay keeps showing it', async () => {
    // The overlay maps `media:workflow:finish` back to idle, so a trailing
    // finish would dismiss the backend's message in favour of the generic one.
    const { store, events } = buildWorkflowStore({
      waitForEditorialWorkflowStatus: vi
        .fn()
        .mockRejectedValue(new Error('indexing failed')),
    });
    const seen: string[] = [];
    let workflowErrorMessage: string | undefined;
    events.subscribe<{ type: string; message: string }>(
      'media:workflow:error',
      (event) => {
        workflowErrorMessage = event.message;
      }
    );
    events.subscribe('*', (event) => {
      if (event.type.startsWith('media:workflow:')) seen.push(event.type);
    });

    await runRename(store).catch(() => {});

    expect(seen.at(-1)).toBe('media:workflow:error');
    expect(seen.filter((type) => type === 'media:workflow:finish')).toEqual([]);
    expect(workflowErrorMessage).toBe('indexing failed');
  });

  it('dismisses the progress overlay when the rename itself fails', async () => {
    // Nothing else takes the overlay out of executing: no workflow error fires.
    const { store, events, fetchWithToken } = buildWorkflowStore();
    fetchWithToken.mockImplementation((url: string) =>
      Promise.resolve(
        String(url).includes('/rename')
          ? makeJsonResponse(409, {
              code: 'NAME_COLLISION',
              message: 'That name is taken.',
            })
          : makeJsonResponse(200, { cursor: null, directories: [], files: [] })
      )
    );
    const seen: string[] = [];
    events.subscribe('*', (event) => {
      if (event.type.startsWith('media:workflow:')) seen.push(event.type);
    });

    const error = await runRename(store).catch((e) => e);

    expect(error.code).toBe('NAME_COLLISION');
    expect(error.message).toBe('That name is taken.');
    expect(seen.at(-1)).toBe('media:workflow:finish');
  });

  it('performs no rename when the editor cancels the branch prompt', async () => {
    const { store, fetchWithToken, startMediaEditorialWorkflow, events } =
      buildWorkflowStore({ autoConfirmMediaBranchPrompt: false });
    events.subscribe('media:workflow:confirm-branch', (event) => {
      event.onCancel();
    });

    const error = await runRename(store).catch((e) => e);

    expect(error.ERR_TYPE).toBe('MediaRenameCancelled');
    expect(startMediaEditorialWorkflow).not.toHaveBeenCalled();
    expect(fetchWithToken).not.toHaveBeenCalled();
  });

  it('asks the prompt to hide the direct escape hatch', async () => {
    const { store, events } = buildWorkflowStore({
      autoConfirmMediaBranchPrompt: false,
    });
    const prompt = vi.fn((event) => event.onCancel());
    events.subscribe('media:workflow:confirm-branch', prompt);

    await runRename(store).catch(() => {});

    expect(prompt.mock.calls[0][0].allowSaveToProtectedBranch).toBe(false);
  });
});

describe('TinaMediaStore — upload and delete prompt behaviour is unchanged', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('keeps the direct escape hatch available for an upload', async () => {
    const { store, fetchWithToken, events } = buildStore({
      usingProtectedBranch: true,
      autoConfirmMediaBranchPrompt: false,
    });
    const prompt = vi.fn((event) => event.onCancel());
    events.subscribe('media:workflow:confirm-branch', prompt);
    fetchWithToken.mockResolvedValue(makeJsonResponse(200, {}));

    await store.persist([
      {
        directory: 'uploads',
        file: new File(['x'], 'a.png', { type: 'image/png' }),
      },
    ]);

    expect(prompt.mock.calls[0][0].allowSaveToProtectedBranch).toBe(true);
  });

  it('keeps the direct escape hatch available for a delete', async () => {
    const { store, fetchWithToken, events } = buildStore({
      usingProtectedBranch: true,
      autoConfirmMediaBranchPrompt: false,
    });
    const prompt = vi.fn((event) => event.onCancel());
    events.subscribe('media:workflow:confirm-branch', prompt);
    fetchWithToken.mockResolvedValue(makeJsonResponse(200, {}));

    await store.delete({
      directory: 'uploads',
      filename: 'a.png',
    } as Media);

    expect(prompt.mock.calls[0][0].allowSaveToProtectedBranch).toBe(true);
  });
});

describe('TinaMediaStore — finding what was just uploaded', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const signedUrl = () =>
    makeJsonResponse(200, {
      signedUrl: 'https://s3.example/x',
      requestId: 'r1',
    });

  const page = (filenames: string[], cursor: string | number = 0) =>
    makeJsonResponse(200, {
      files: filenames.map((filename) => ({
        filename,
        src: `https://assets.example/${filename}`,
      })),
      directories: [],
      cursor,
    });

  const persistPng = async (store: TinaMediaStore) => {
    stubS3PutOk();
    const settled = store
      .persist([
        {
          directory: 'uploads',
          file: new File(['x'], 'My Photo.png', { type: 'image/png' }),
        },
      ])
      .then(
        (media) => ({ media, error: undefined }),
        (error: Error) => ({ media: undefined, error })
      );
    await vi.advanceTimersByTimeAsync(32_000);
    return settled;
  };

  const unshown = { title: 'Uploaded but not shown' };
  const unfinished = { title: 'May have been saved' };

  const notShown = `"My-Photo.png" was uploaded but couldn't be shown here. Refresh the media library and look for it.`;

  it.each([false, true])(
    'reads one page and names a file beyond it (branch workflow: %s)',
    async (usingProtectedBranch) => {
      const { store, fetchWithToken, alerts } = buildStore({
        usingProtectedBranch,
      });
      fetchWithToken
        .mockResolvedValueOnce(signedUrl())
        .mockResolvedValueOnce(page(['0.png'], 'next'));

      await expect(persistPng(store)).resolves.toEqual({ media: [] });

      expect(fetchWithToken).toHaveBeenCalledTimes(2);
      expect(alerts.error).toHaveBeenCalledExactlyOnceWith(notShown, unshown);
    }
  );

  it('names the file when the listing fails', async () => {
    const { store, fetchWithToken, alerts } = buildStore();
    fetchWithToken
      .mockResolvedValueOnce(signedUrl())
      .mockResolvedValueOnce(makeJsonResponse(404, {}));

    await expect(persistPng(store)).resolves.toEqual({ media: [] });

    expect(alerts.error).toHaveBeenCalledExactlyOnceWith(notShown, unshown);
  });

  const persistTwo = async (store: TinaMediaStore) => {
    stubS3PutOk();
    const settled = store.persist(
      ['My Photo.png', 'b.png'].map((name) => ({
        directory: 'uploads',
        file: new File(['x'], name, { type: 'image/png' }),
      }))
    );
    await vi.advanceTimersByTimeAsync(32_000);
    return settled;
  };

  it('names every file it cannot show in one dialog', async () => {
    const { store, fetchWithToken, alerts } = buildStore();
    fetchWithToken
      .mockResolvedValueOnce(signedUrl())
      .mockResolvedValueOnce(signedUrl())
      .mockResolvedValue(page([]));

    await persistTwo(store);

    expect(alerts.error).toHaveBeenCalledExactlyOnceWith(
      `"My-Photo.png", "b.png" were uploaded but couldn't be shown here. Refresh the media library and look for them.`,
      unshown
    );
  });

  it('returns the files it finds and names only the others', async () => {
    const { store, fetchWithToken, alerts } = buildStore();
    fetchWithToken
      .mockResolvedValueOnce(signedUrl())
      .mockResolvedValueOnce(signedUrl())
      .mockResolvedValue(page(['My-Photo.png']));

    await expect(persistTwo(store)).resolves.toMatchObject([
      { filename: 'My-Photo.png' },
    ]);

    expect(alerts.error).toHaveBeenCalledExactlyOnceWith(
      `"b.png" was uploaded but couldn't be shown here. Refresh the media library and look for it.`,
      unshown
    );
  });

  it.each([false, true])(
    'says a file may be saved when the transfer is rejected (branch workflow: %s)',
    async (usingProtectedBranch) => {
      const { store, fetchWithToken } = buildStore({ usingProtectedBranch });
      fetchWithToken.mockResolvedValueOnce(signedUrl());
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('Failed to fetch'))
      );

      const settled = store
        .persist([
          {
            directory: 'uploads',
            file: new File(['x'], 'My Photo.png', { type: 'image/png' }),
          },
        ])
        .catch((error: Error) => error);
      await vi.advanceTimersByTimeAsync(1_000);
      const error = await settled;

      expect(error).toBeInstanceOf(MediaUploadUnconfirmedError);
      expect(error).toMatchObject({
        message: 'Failed to fetch. "My-Photo.png" may still have been saved.',
      });
    }
  );

  it.each(['workflow failed', 'Timed out waiting for workflow status'])(
    'names every sent file when the branch workflow ends with "%s"',
    async (reason) => {
      const { store, fetchWithToken, alerts, events } = buildStore({
        usingProtectedBranch: true,
        waitForEditorialWorkflowStatus: vi
          .fn()
          .mockRejectedValue(new Error(reason)),
      });
      const onError = vi.fn();
      events.subscribe('media:workflow:error', onError);
      fetchWithToken.mockImplementation(async () => signedUrl());

      await expect(persistTwo(store)).resolves.toEqual([]);

      expect(onError).toHaveBeenCalledOnce();
      expect(alerts.error).toHaveBeenCalledExactlyOnceWith(
        `The branch workflow didn't finish. "My-Photo.png", "b.png" may have been saved.`,
        unfinished
      );
    }
  );

  it.each([
    [
      'times out',
      vi.fn().mockResolvedValue({}),
      'Time out waiting for upload to complete. "My-Photo.png" may still have been saved.',
      true,
    ],
    [
      'fails',
      vi.fn().mockRejectedValue(new Error('Failed to fetch')),
      'Failed to fetch. "My-Photo.png" may still have been saved.',
      true,
    ],
    [
      'reports a failed upload',
      vi.fn().mockResolvedValue({ error: true, message: 'Too large' }),
      'Too large',
      false,
    ],
  ])(
    'explains a direct upload whose status request %s',
    async (_, getRequestStatus, message, unconfirmed) => {
      const { store, fetchWithToken, api, alerts } = buildStore();
      api.getRequestStatus = getRequestStatus;
      fetchWithToken.mockResolvedValueOnce(signedUrl());

      const { error } = await persistPng(store);

      expect(error?.message).toBe(message);
      expect(isUploadUnconfirmed(error)).toBe(unconfirmed);
      expect(alerts.error).not.toHaveBeenCalled();
    }
  );

  const persistToTwoFolders = async (store: TinaMediaStore) => {
    stubS3PutOk();
    return store.persist(
      ['news', 'events/'].map((directory) => ({
        directory,
        file: new File(['x'], 'My Photo.png', { type: 'image/png' }),
      }))
    );
  };

  it.each([
    [
      'neither is shown',
      [],
      `"news/My-Photo.png", "events/My-Photo.png" were uploaded but couldn't be shown here. Refresh the media library and look for them.`,
    ],
    [
      'one is shown',
      ['My-Photo.png'],
      `"events/My-Photo.png" was uploaded but couldn't be shown here. Refresh the media library and look for it.`,
    ],
  ])(
    'tells same-named files in two folders apart when %s',
    async (_, inNews, warning) => {
      const { store, fetchWithToken, alerts } = buildStore();
      fetchWithToken
        .mockResolvedValueOnce(signedUrl())
        .mockResolvedValueOnce(signedUrl())
        .mockResolvedValueOnce(page(inNews))
        .mockResolvedValueOnce(page([]));

      const settled = persistToTwoFolders(store);
      await vi.advanceTimersByTimeAsync(32_000);
      await settled;

      expect(alerts.error).toHaveBeenCalledExactlyOnceWith(warning, unshown);
    }
  );

  it('gives both folders when the branch workflow does not finish', async () => {
    const { store, fetchWithToken, alerts } = buildStore({
      usingProtectedBranch: true,
      waitForEditorialWorkflowStatus: vi.fn().mockRejectedValue(new Error('x')),
    });
    fetchWithToken.mockImplementation(async () => signedUrl());

    await persistToTwoFolders(store);

    expect(alerts.error).toHaveBeenCalledExactlyOnceWith(
      `The branch workflow didn't finish. "news/My-Photo.png", "events/My-Photo.png" may have been saved.`,
      unfinished
    );
  });

  it('gives the folder of an unconfirmed file whose name is used twice', async () => {
    const { store, fetchWithToken } = buildStore();
    fetchWithToken.mockResolvedValueOnce(signedUrl());
    const put = vi.fn().mockRejectedValue(new Error('Failed to fetch'));
    const settled = persistToTwoFolders(store).catch((error: Error) => error);
    vi.stubGlobal('fetch', put);

    await expect(settled).resolves.toMatchObject({
      message:
        'Failed to fetch. "news/My-Photo.png" may still have been saved.',
    });
  });

  it('says nothing when the upload is cancelled', async () => {
    const { store, events, alerts } = buildStore({
      usingProtectedBranch: true,
      autoConfirmMediaBranchPrompt: false,
    });
    events.subscribe('media:workflow:confirm-branch', (event) =>
      event.onCancel()
    );

    await expect(persistPng(store)).resolves.toEqual({ media: [] });

    expect(alerts.error).not.toHaveBeenCalled();
  });

  const png = (body: string, name: string) =>
    new File([body], name, { type: 'image/png' });

  const hold = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  };

  const stubPut = () => {
    const put = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', put);
    return put;
  };

  const requestedUrls = (fetchWithToken: FetchWithTokenMock) =>
    fetchWithToken.mock.calls.map(([url]) => String(url));

  const changes = {
    'replaces the entry': (queue: MediaUploadOptions[]) => {
      queue[0] = { directory: 'events', file: png('B', 'B Photo.png') };
    },
    'edits the entry': (queue: MediaUploadOptions[]) => {
      queue[0].directory = 'events';
      queue[0].file = png('B', 'B Photo.png');
    },
    'removes the entry': (queue: MediaUploadOptions[]) => {
      queue.length = 0;
    },
  };

  const outcomes = [
    {
      outcome: 'a direct upload is confirmed',
      usingProtectedBranch: false,
      settle: (pending: ReturnType<typeof hold>) =>
        pending.resolve({ error: false }),
      lists: true,
      text: `"A-Photo.png" was uploaded but couldn't be shown here. Refresh the media library and look for it.`,
      options: unshown,
    },
    {
      outcome: 'the branch workflow finishes',
      usingProtectedBranch: true,
      settle: (pending: ReturnType<typeof hold>) =>
        pending.resolve({ branchName: 'tina/x' }),
      lists: true,
      text: `"A-Photo.png" was uploaded but couldn't be shown here. Refresh the media library and look for it.`,
      options: unshown,
    },
    {
      outcome: 'the branch workflow fails',
      usingProtectedBranch: true,
      settle: (pending: ReturnType<typeof hold>) =>
        pending.reject(new Error('workflow failed')),
      lists: false,
      text: `The branch workflow didn't finish. "A-Photo.png" may have been saved.`,
      options: unfinished,
    },
  ];

  describe.each(Object.entries(changes))(
    'when the caller %s during the upload',
    (_, change) => {
      it.each(outcomes)(
        'keeps to the file it was given when $outcome',
        async ({ usingProtectedBranch, settle, lists, text, options }) => {
          const pending = hold();
          const wait = vi.fn().mockReturnValue(pending.promise);
          const { store, fetchWithToken, api, alerts } = buildStore({
            usingProtectedBranch,
            waitForEditorialWorkflowStatus: wait,
          });
          api.getRequestStatus = wait;
          fetchWithToken
            .mockResolvedValueOnce(signedUrl())
            .mockResolvedValue(page([]));
          const put = stubPut();
          const file = png('A', 'A Photo.png');
          const queue = [{ directory: 'news', file }];

          const settled = store.persist(queue);
          await vi.advanceTimersByTimeAsync(1_000);
          expect(put.mock.calls[0]?.[1].body).toBe(file);
          change(queue);
          settle(pending);
          await settled;

          expect(
            requestedUrls(fetchWithToken).filter((url) =>
              url.includes('/list/')
            )
          ).toEqual(lists ? [expect.stringContaining('/list/news?')] : []);
          expect(alerts.error).toHaveBeenCalledExactlyOnceWith(text, options);
        }
      );
    }
  );

  it.each([false, true])(
    'sends and names every file of an array emptied right after the call (branch workflow: %s)',
    async (usingProtectedBranch) => {
      const { store, fetchWithToken, alerts } = buildStore({
        usingProtectedBranch,
      });
      fetchWithToken
        .mockResolvedValueOnce(signedUrl())
        .mockResolvedValueOnce(signedUrl())
        .mockResolvedValue(page([]));
      const put = stubPut();
      const files = [png('A', 'A Photo.png'), png('B', 'b.png')];
      const queue = files.map((file) => ({ directory: 'news', file }));

      const settled = store.persist(queue);
      queue.length = 0;
      await vi.advanceTimersByTimeAsync(32_000);
      await settled;

      expect(put.mock.calls.map(([, init]) => init.body)).toEqual(files);
      expect(
        requestedUrls(fetchWithToken).filter((url) => url.includes('/list/'))
      ).toEqual([expect.stringContaining('/list/news?')]);
      expect(alerts.error).toHaveBeenCalledExactlyOnceWith(
        `"A-Photo.png", "b.png" were uploaded but couldn't be shown here. Refresh the media library and look for them.`,
        unshown
      );
    }
  );

  it('names the file it was sending when storage never answers', async () => {
    const pending = hold();
    const { store, fetchWithToken } = buildStore();
    fetchWithToken.mockResolvedValueOnce(signedUrl());
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(pending.promise));
    const queue = [{ directory: 'news', file: png('A', 'A Photo.png') }];

    const settled = store.persist(queue).catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    changes['edits the entry'](queue);
    pending.reject(new Error('Failed to fetch'));

    await expect(settled).resolves.toMatchObject({
      message: 'Failed to fetch. "A-Photo.png" may still have been saved.',
    });
  });
});

describe('TinaMediaStore — local delete', () => {
  it.each([
    ['', 'upload#1.png', '/media/upload%231.png'],
    ['', 'upload%20one.png', '/media/upload%2520one.png'],
    ['cats', 'a?b.png', '/media/cats/a%3Fb.png'],
  ])('encodes each part of %s/%s', async (directory, filename, expected) => {
    const { store } = buildStore({ branch: 'main' });
    Object.assign(store, { isLocal: true, url: '/media' });
    const fetchFunction = vi.fn().mockResolvedValue(new Response());
    store.fetchFunction = fetchFunction;

    await store.delete({ type: 'file', id: filename, directory, filename });

    expect(fetchFunction.mock.calls[0][0]).toBe(expected);
  });
});

describe('TinaMediaStore — local folder names', () => {
  const localStore = (response: Response) => {
    const { store } = buildStore({ branch: 'main', isLocalMode: true });
    Object.assign(store, { isLocal: true, url: '/media' });
    const fetchFunction = vi.fn().mockResolvedValue(response);
    store.fetchFunction = fetchFunction;
    return { store, fetchFunction };
  };

  it.each([
    ['upload#2024', 'upload%232024'],
    ['upload%20one', 'upload%2520one'],
    ['100%', '100%25'],
    ['posts/cats', 'posts/cats'],
    ['', ''],
  ])('lists, uploads to and deletes in "%s"', async (directory, encoded) => {
    const prefix = encoded ? `${encoded}/` : '';
    const { store, fetchFunction } = localStore(
      new Response(JSON.stringify({ files: [], directories: [] }))
    );
    await store.list({ directory, thumbnailSizes: [] });
    expect(fetchFunction.mock.calls[0][0]).toContain(
      `/media/list/${encoded}?limit=20`
    );

    fetchFunction.mockResolvedValue(
      new Response(JSON.stringify({ success: true }))
    );
    const [media] = await store.persist([
      { directory, file: new File(['x'], 'a.png', { type: 'image/png' }) },
    ]);
    expect(fetchFunction.mock.calls[1][0]).toContain(
      `/media/upload/${prefix}a.png`
    );
    expect(media.directory).toBe(directory);
    expect(media.src).toBe(encoded ? `/${encoded}/a.png` : '/a.png');

    await store.delete(media);
    expect(fetchFunction.mock.calls[2][0]).toContain(`/media/${prefix}a.png`);
  });

  it.each([
    ['upload#2024', '/upload%232024'],
    ['upload%20one', '/upload%2520one'],
    ['what?', '/what%3F'],
    ['100%', '/100%25'],
    ['my cats', '/my cats'],
    ['é', '/é'],
    ['a&b+c', '/a&b+c'],
    ['posts/cats', '/posts/cats'],
    ['', ''],
  ])(
    'gives uploaded, listed and renamed files in "%s" one address',
    async (directory, folder) => {
      const prefix = directory ? `${directory}/` : '';
      const src = `${folder}/a.png`;
      const { store, fetchFunction } = localStore(
        new Response(JSON.stringify({ success: true }))
      );
      const [uploaded] = await store.persist([
        { directory, file: new File(['x'], 'a.png', { type: 'image/png' }) },
      ]);
      fetchFunction.mockResolvedValue(
        new Response(JSON.stringify({ success: true }))
      );
      const renamed = await store.rename!(`${prefix}b.png`, `${prefix}a.png`);
      fetchFunction.mockResolvedValue(
        new Response(
          JSON.stringify({
            files: [{ filename: 'a.png', src: `/${prefix}a.png` }],
            directories: [],
          })
        )
      );
      const { items } = await store.list({
        directory,
        thumbnailSizes: [{ w: 75, h: 75 }],
      });

      expect([uploaded.src, renamed.src, items[0].src]).toEqual([
        src,
        src,
        src,
      ]);
      expect(items[0].thumbnails).toEqual({ '75x75': src });
    }
  );

  it.each(['C#', 'a?b', 'my%20m', 'x/C#', 'uploads', ''])(
    'writes the media root "%s" as configured',
    async (mediaRoot) => {
      const root = mediaRoot ? `/${mediaRoot}` : '';
      const rootName = mediaRoot.split('/').pop()!;
      for (const directory of ['', 'upload#2024', 'posts/cats', rootName]) {
        const prefix = directory ? `${directory}/` : '';
        const folder = prefix.replace(/[%#?]/g, encodeURIComponent);
        const { store, fetchFunction } = localStore(
          new Response(JSON.stringify({ success: true }))
        );
        (store as any).cms.api.tina.schema = {
          schema: {
            config: {
              media: { tina: { mediaRoot, publicFolder: 'public' } },
            },
          },
        };
        const [uploaded] = await store.persist([
          { directory, file: new File(['x'], 'a.png', { type: 'image/png' }) },
        ]);
        fetchFunction.mockResolvedValue(
          new Response(JSON.stringify({ success: true }))
        );
        const renamed = await store.rename!(`${prefix}b.png`, `${prefix}a.png`);
        const listing = async (filename: string, search?: string) => {
          fetchFunction.mockResolvedValue(
            new Response(
              JSON.stringify({
                files: [{ filename, src: `${root}/${prefix}a.png` }],
                directories: [],
              })
            )
          );
          const { items } = await store.list({
            directory: search ? '' : directory,
            search,
            thumbnailSizes: [],
          });
          return items[0].src;
        };

        expect([
          uploaded.src,
          renamed.src,
          await listing('a.png'),
          await listing(`${prefix}a.png`, 'a'),
        ]).toEqual(Array(4).fill(`${root}/${folder}a.png`));
      }
    }
  );

  it.each([
    ['./posts', 'posts/'],
    ['posts/.', 'posts/'],
    ['.', ''],
    ['//', ''],
    ['//posts', 'posts/'],
  ])('lists "%s" with the address the server gave', async (directory, path) => {
    const { store } = localStore(
      new Response(
        JSON.stringify({
          files: [{ filename: 'a.png', src: `/C#/${path}a.png` }],
          directories: [],
        })
      )
    );

    const { items } = await store.list({ directory, thumbnailSizes: [] });

    expect(items[0].src).toBe(`/C#/${path}a.png`);
  });

  it('encodes the folders of a search hit but not its file name', async () => {
    const { store } = localStore(
      new Response(
        JSON.stringify({
          files: [
            { filename: 'upload#2024/a#1.png', src: '/upload#2024/a#1.png' },
          ],
          directories: [],
        })
      )
    );

    const { items } = await store.list({ search: 'a', thumbnailSizes: [] });

    expect(items[0]).toMatchObject({
      filename: 'upload#2024/a#1.png',
      src: '/upload%232024/a#1.png',
    });
  });

  it('leaves a TinaCloud address as it is', async () => {
    const { store, fetchWithToken } = buildStore({ branch: 'main' });
    const src = 'https://assets.tina.io/id/upload#2024/a.png';
    fetchWithToken.mockResolvedValue(
      new Response(
        JSON.stringify({
          files: [{ filename: 'a.png', src }],
          directories: [],
        })
      )
    );

    const { items } = await store.list({ thumbnailSizes: [] });

    expect(items[0].src).toBe(src);
  });

  it('shows a folder the server refuses as empty', async () => {
    const { store } = localStore(
      new Response(JSON.stringify({ error: 'no' }), { status: 403 })
    );

    await expect(
      store.list({ directory: 'a%2fb', thumbnailSizes: [] })
    ).resolves.toEqual({ items: [], nextOffset: 0 });
  });
});

describe('TinaMediaStore behind the manager — a taken name', () => {
  const listingOf = (...names: string[]) =>
    makeJsonResponse(200, {
      cursor: 0,
      directories: [],
      files: names.map((filename) => ({
        filename,
        src: `https://assets/${filename}`,
      })),
    });

  /**
   * A manager over the cloud store and the real `Client`, with only the network
   * faked. `held` gives a branch's files.
   */
  const behindManager = (
    held: (url: string) => string[],
    {
      protectedBranches = ['main'],
      autoConfirmMediaBranchPrompt = true,
    }: {
      protectedBranches?: string[];
      autoConfirmMediaBranchPrompt?: boolean;
    } = {}
  ) => {
    const client = new Client({
      clientId: 'test-client',
      branch: 'main',
      tokenStorage: 'MEMORY',
      tinaGraphQLVersion: '1.1',
    });
    client.usingEditorialWorkflow = true;
    client.protectedBranches = protectedBranches;
    const fetchWithToken: FetchWithTokenMock = vi.fn(async (url: string) =>
      url.includes('/upload_url/')
        ? makeJsonResponse(200, { signedUrl: 'https://s3', requestId: 'r' })
        : listingOf(...held(url))
    );
    const isAuthenticated = vi.fn().mockResolvedValue(true);
    Object.assign(client.authProvider, { fetchWithToken, isAuthenticated });
    const startMediaEditorialWorkflow = vi.fn(async ({ branchName }) => ({
      branchName,
      requestId: 'media-workflow-1',
      status: 'queued',
    }));
    Object.assign(client, {
      getRequestStatus: vi.fn().mockResolvedValue({ error: false }),
      startMediaEditorialWorkflow,
      // No branch in the answer, so the store uses the one it asked for.
      waitForEditorialWorkflowStatus: vi.fn().mockResolvedValue({}),
      schema: { schema: { config: { media: { tina: {} } } } },
    });
    stubS3PutOk();

    const events = new EventBus();
    if (autoConfirmMediaBranchPrompt) {
      events.subscribe('media:workflow:confirm-branch', (event) => {
        event.onConfirm(`tina/${event.branchName}`);
      });
    }
    const alerts = { warn: vi.fn(), success: vi.fn(), error: vi.fn() };
    const cms = { api: { tina: client }, events, alerts } as unknown as TinaCMS;
    const manager = new MediaManager(new TinaMediaStore(cms), events);
    const persist = (...names: string[]) =>
      manager.persist(
        names.map((name) => ({ directory: '', file: new File(['x'], name) }))
      );
    const sent = () =>
      fetchWithToken.mock.calls
        .map(([url]) => url as string)
        .filter((url) => url.includes('/upload_url/'))
        .map((url) => url.split('/upload_url/')[1].split('?')[0]);
    const replaceStore = () => {
      manager.store = new TinaMediaStore(cms);
    };
    return {
      persist,
      sent,
      replaceStore,
      client,
      events,
      fetchWithToken,
      isAuthenticated,
      startMediaEditorialWorkflow,
    };
  };

  type Built = ReturnType<typeof behindManager>;

  const listed = (fetchWithToken: FetchWithTokenMock) =>
    fetchWithToken.mock.calls
      .map(([url]) => url as string)
      .filter((url) => !url.includes('/upload_url/'))
      .map((url) => new URL(url).searchParams.get('branch'));

  const uploadedTo = (fetchWithToken: FetchWithTokenMock) =>
    fetchWithToken.mock.calls
      .map(([url]) => url as string)
      .filter((url) => url.includes('/upload_url/'))
      .map((url) => new URL(url).searchParams.get('branch'));

  const onOther = (url: string) =>
    url.includes('branch=other') ? ['photo.jpg'] : [];

  const stores = [
    { store: 'kept', replaced: false },
    { store: 'replaced', replaced: true },
  ];

  const moveToOther = (built: Built, replaced: boolean) => {
    built.client.setBranch('other');
    if (replaced) built.replaceStore();
  };

  /** Moves to `other` while the upload's first listing is still unanswered. */
  const switchDuringCheck = async (built: Built, replaced: boolean) => {
    const answer = built.fetchWithToken.getMockImplementation()!;
    let release = () => {};
    built.fetchWithToken.mockImplementationOnce(
      (url: string) =>
        new Promise((resolve) => {
          release = () => resolve(answer(url));
        })
    );

    const done = built.persist('photo.jpg').catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(0);
    moveToOther(built, replaced);
    release();
    await vi.runAllTimersAsync();
    return done;
  };

  /** Makes listings of `other` answer 500. */
  const breakOther = ({ fetchWithToken }: Built) => {
    const answer = fetchWithToken.getMockImplementation()!;
    fetchWithToken.mockImplementation(async (url: string) =>
      url.includes('branch=other') ? makeJsonResponse(500, {}) : answer(url)
    );
  };

  const unchecked =
    "Couldn't check the folder for files with the same name, so nothing was uploaded.";

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('names the new branch and the upload after the chosen name', async () => {
    const { persist, sent, startMediaEditorialWorkflow } = behindManager(() => [
      'photo.jpg',
    ]);

    const done = persist('photo.jpg');
    await vi.runAllTimersAsync();
    await done;

    expect(sent()).toEqual(['photo-1.jpg']);
    expect(startMediaEditorialWorkflow.mock.calls[0][0].branchName).toContain(
      'photo-1-jpg'
    );
  });

  it('sends two files of one drop under two names', async () => {
    const { persist, sent } = behindManager(() => []);

    const done = persist('a b.png', 'a-b.png');
    await vi.runAllTimersAsync();
    await done;

    expect(sent()).toEqual(['a-b.png', 'a-b-1.png']);
  });

  it('makes a queued upload check the branch the first one made', async () => {
    const { persist, sent } = behindManager((url) =>
      url.includes('branch=main') ? [] : ['photo.jpg']
    );

    const done = Promise.all([persist('photo.jpg'), persist('photo.jpg')]);
    await vi.runAllTimersAsync();
    await done;

    expect(sent()).toEqual(['photo.jpg', 'photo-1.jpg']);
  });

  it.each(stores)(
    'checks the new branch when it changes during the check, store $store',
    async ({ replaced }) => {
      const built = behindManager(onOther, { protectedBranches: [] });

      await switchDuringCheck(built, replaced);

      const urls = built.fetchWithToken.mock.calls.map(
        ([url]) => url as string
      );
      const upload = urls.findIndex((url) => url.includes('/upload_url/'));
      expect(urls[upload - 1]).toContain('branch=other');
      expect(built.sent()).toEqual(['photo-1.jpg']);
      expect(uploadedTo(built.fetchWithToken)).toEqual(['other']);
    }
  );

  it.each(stores)(
    'sends a free name whenever the branch changes after the listing, store $store',
    async ({ replaced }) => {
      const destinations = new Set<string>();
      for (let ticks = 0; ticks <= 20; ticks++) {
        const built = behindManager(onOther, { protectedBranches: [] });
        const answer = built.fetchWithToken.getMockImplementation()!;
        built.fetchWithToken.mockImplementationOnce(async (url: string) => {
          const response = await answer(url);
          const body = await response.json();
          const json = () => {
            let tick = Promise.resolve();
            for (let i = 0; i < ticks; i++) tick = tick.then(() => {});
            tick.then(() => moveToOther(built, replaced));
            return Promise.resolve(body);
          };
          return { ...response, json };
        });

        const done = built.persist('photo.jpg');
        await vi.runAllTimersAsync();
        await done;

        const branches = uploadedTo(built.fetchWithToken);
        expect(branches, `after ${ticks} ticks`).toHaveLength(1);
        expect(built.sent(), `after ${ticks} ticks`).toEqual([
          branches[0] === 'other' ? 'photo-1.jpg' : 'photo.jpg',
        ]);
        destinations.add(branches[0]!);
      }
      expect([...destinations].sort()).toEqual(['main', 'other']);
    }
  );

  it('reads every page again after the branch moves away and back', async () => {
    const built = behindManager(() => [], { protectedBranches: [] });
    const answer = built.fetchWithToken.getMockImplementation()!;
    const pages: string[] = [];
    built.fetchWithToken.mockImplementation(async (url: string) => {
      if (url.includes('/upload_url/')) return answer(url);
      const params = new URL(url).searchParams;
      const branch = params.get('branch')!;
      const second = params.has('cursor');
      pages.push(`${branch} ${second ? 2 : 1}`);
      if (pages.length === 1) moveToOther(built, true);
      if (pages.length === 2) {
        built.client.setBranch('main');
        built.replaceStore();
      }
      const files = second && branch === 'main' ? ['photo.jpg'] : [];
      const body = await listingOf(...files).json();
      return makeJsonResponse(200, { ...body, cursor: second ? 0 : 'next' });
    });

    const done = built.persist('photo.jpg');
    await vi.runAllTimersAsync();
    await done;

    expect(pages.slice(0, 4)).toEqual([
      'main 1',
      'other 2',
      'main 1',
      'main 2',
    ]);
    expect(built.sent()).toEqual(['photo-1.jpg']);
    expect(uploadedTo(built.fetchWithToken)).toEqual(['main']);
  });

  it('sends nothing when the new branch cannot be checked', async () => {
    const built = behindManager(() => [], { protectedBranches: [] });
    breakOther(built);

    const result = await switchDuringCheck(built, false);

    expect((result as Error).message).toBe(unchecked);
    expect(built.sent()).toEqual([]);
  });

  it('lists once when nothing changes, on a store not used before', async () => {
    const built = behindManager(() => [], { protectedBranches: [] });

    const done = built.persist('photo.jpg');
    await vi.runAllTimersAsync();
    await done;

    const urls = built.fetchWithToken.mock.calls.map(([url]) => url as string);
    expect(urls.findIndex((url) => url.includes('/upload_url/'))).toBe(1);
  });

  /** Lets `main` be listed, then holds the store's session check. */
  const holdSession = ({ isAuthenticated }: Built) => {
    let release = () => {};
    isAuthenticated.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve(true);
        })
    );
    return () => release();
  };

  const switchDuringSession = async (built: Built) => {
    const release = holdSession(built);
    const done = built.persist('photo.jpg').catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(0);
    built.client.setBranch('other');
    release();
    await vi.runAllTimersAsync();
    return done;
  };

  it('checks the new branch when it changes while the session is confirmed', async () => {
    const built = behindManager(onOther, { protectedBranches: [] });

    await switchDuringSession(built);

    expect(listed(built.fetchWithToken)).toContain('other');
    expect(built.sent()).toEqual(['photo-1.jpg']);
    expect(uploadedTo(built.fetchWithToken)).toEqual(['other']);
  });

  it('sends nothing when that branch cannot be checked', async () => {
    const built = behindManager(() => [], { protectedBranches: [] });
    breakOther(built);

    const result = await switchDuringSession(built);

    expect((result as Error).message).toBe(unchecked);
    expect(built.sent()).toEqual([]);
  });

  it('asks once, about the new branch, when that one is protected too', async () => {
    const built = behindManager(onOther, {
      protectedBranches: ['main', 'other'],
    });
    const prompts: string[] = [];
    built.events.subscribe('media:workflow:confirm-branch', (event) => {
      prompts.push(`${event.baseBranch} ${event.branchName}`);
    });

    await switchDuringSession(built);

    expect(prompts).toEqual([expect.stringMatching(/^other .*photo-1-jpg/)]);
    expect(built.sent()).toEqual(['photo-1.jpg']);
  });

  /** Moves to the unprotected `other` while the prompt for `main` is open. */
  const switchDuringPrompt = async (
    answer: (event: MediaWorkflowConfirmBranchEvent) => void
  ) => {
    const built = behindManager(onOther, {
      autoConfirmMediaBranchPrompt: false,
    });
    const prompts: MediaWorkflowConfirmBranchEvent[] = [];
    built.events.subscribe('media:workflow:confirm-branch', (event) => {
      prompts.push(event);
    });

    const done = built.persist('photo.jpg');
    await vi.advanceTimersByTimeAsync(0);
    built.client.setBranch('other');
    answer(prompts[0]);
    await vi.runAllTimersAsync();
    await done;
    return { ...built, prompts };
  };

  it('checks again when the upload is then saved to the protected branch', async () => {
    const { sent, fetchWithToken } = await switchDuringPrompt((prompt) =>
      prompt.onSaveToProtectedBranch()
    );

    expect(sent()).toEqual(['photo-1.jpg']);
    expect(uploadedTo(fetchWithToken)).toEqual(['other']);
  });

  it('keeps the name for the media branch cut from the one checked', async () => {
    const { sent, fetchWithToken, startMediaEditorialWorkflow, prompts } =
      await switchDuringPrompt((prompt) => prompt.onConfirm('tina/media'));

    expect(sent()).toEqual(['photo.jpg']);
    expect(uploadedTo(fetchWithToken)).toEqual(['tina/media']);
    expect(startMediaEditorialWorkflow.mock.calls[0][0]).toMatchObject({
      baseBranch: 'main',
    });
    expect(prompts).toHaveLength(1);
  });
});
