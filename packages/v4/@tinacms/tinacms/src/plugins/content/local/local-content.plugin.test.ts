import { afterEach, describe, expect, it, vi } from 'vitest';
import { toUserId } from '../../../core/auth/contract';
import type {
  ContentSlice,
  DocumentEntry,
  DocumentConnection,
} from '../../../core/content/contract';
import type { SliceSet, SliceState } from '../../../core/plugin';
import { localContentPlugin } from './local-content.plugin';

const ENTRIES: DocumentEntry[] = [
  { path: 'content/posts/hello.mdx', document: { title: 'Hello' } },
  { path: 'content/posts/second.mdx', document: { title: 'Second' } },
];

const SUMMARIES: DocumentConnection = {
  edges: ENTRIES.map(({ path }) => ({ node: { path }, cursor: path })),
  pageInfo: { hasNextPage: false, endCursor: null },
  totalCount: ENTRIES.length,
  folders: [],
};

const signedInAs = (token: string, sendsTokenToSite = true): SliceState => ({
  sendsTokenToSite,
  status: 'signed-in',
  user: { id: toUserId('ada') },
  roles: ['editor'],
  getToken: async () => token,
  login: async () => {},
  logout: async () => {},
});

const createSliceHarness = async (
  responseBody: unknown,
  ok = true,
  auth?: SliceState
) => {
  const requests: unknown[] = [];
  const authorizations: (string | null)[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(JSON.parse(init.body as string));
      authorizations.push(new Headers(init.headers).get('authorization'));
      return {
        ok,
        status: ok ? 200 : 500,
        text: async () => 'boom',
        json: async () => responseBody,
      };
    })
  );
  const manifest = localContentPlugin({ url: '/test/content' });
  const clientModule = await manifest.client?.();
  const sliceCreator = clientModule?.default.slice;
  if (!sliceCreator) throw new Error('local-content plugin has no slice');
  let state: SliceState = {};
  const set: SliceSet = (partial) => {
    state = {
      ...state,
      ...(typeof partial === 'function' ? partial(state) : partial),
    };
  };
  state = sliceCreator(set, () => ({
    content: state,
    ...(auth ? { auth } : {}),
  }));
  return {
    requests,
    authorizations,
    slice: () => state as unknown as ContentSlice,
  };
};

afterEach(() => vi.unstubAllGlobals());

describe('content slice', () => {
  it('posts a list op and returns the summaries', async () => {
    const harness = await createSliceHarness(SUMMARIES);
    const listed = await harness.slice().list('post');
    expect(harness.requests).toEqual([{ op: 'list', collection: 'post' }]);
    expect(listed).toEqual(SUMMARIES);
  });

  it('posts the list query with the list op', async () => {
    const harness = await createSliceHarness(SUMMARIES);
    await harness.slice().list('post', {
      folder: 'a/b',
      filter: 'x',
      sort: { by: 'updatedAt', direction: 'desc' },
      first: 50,
    });
    expect(harness.requests).toEqual([
      {
        op: 'list',
        collection: 'post',
        query: {
          folder: 'a/b',
          filter: 'x',
          sort: { by: 'updatedAt', direction: 'desc' },
          first: 50,
        },
      },
    ]);
  });

  it('posts a get op for one document', async () => {
    const harness = await createSliceHarness(ENTRIES[0]);
    const entry = await harness.slice().get('post', 'content/posts/hello.mdx');
    expect(harness.requests).toEqual([
      { op: 'get', collection: 'post', path: 'content/posts/hello.mdx' },
    ]);
    expect(entry).toEqual(ENTRIES[0]);
  });

  it('posts an update op and returns the persisted entry', async () => {
    const persisted: DocumentEntry = {
      path: 'content/posts/hello.mdx',
      document: { title: 'Renamed', category: 'not-in-schema' },
    };
    const harness = await createSliceHarness(persisted);
    const saved = await harness
      .slice()
      .update('post', 'content/posts/hello.mdx', { title: 'Renamed' });
    expect(harness.requests).toEqual([
      {
        op: 'update',
        collection: 'post',
        path: 'content/posts/hello.mdx',
        value: { title: 'Renamed' },
      },
    ]);
    expect(saved).toEqual(persisted);
  });

  it('surfaces a failed request as a rejection (form stays dirty)', async () => {
    const harness = await createSliceHarness(null, false);
    await expect(
      harness.slice().update('post', 'content/posts/hello.mdx', {})
    ).rejects.toThrow(/update failed \(500\): boom/);
  });

  it("surfaces a refused write with the server's message", async () => {
    const harness = await createSliceHarness(null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          { error: { code: 'write-refused', message: 'Repair the file.' } },
          { status: 400 }
        )
      )
    );
    await expect(
      harness.slice().update('post', 'content/posts/hello.mdx', {})
    ).rejects.toMatchObject({
      code: 'write-refused',
      message: 'Repair the file.',
    });
  });

  it('reads a 409 conflict refusal of a save into a ContentError with the conflict code', async () => {
    const harness = await createSliceHarness(null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'conflict',
              message: 'Someone else saved this document first.',
            },
          },
          { status: 409 }
        )
      )
    );
    await expect(
      harness.slice().update('post', 'content/posts/hello.mdx', {})
    ).rejects.toMatchObject({ name: 'ContentError', code: 'conflict' });
  });

  it('reads a validation refusal of a save into a ContentError with its field errors', async () => {
    const harness = await createSliceHarness(null);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json(
          {
            error: {
              code: 'validation',
              message: 'Some fields are not valid. Fix them and try again.',
              fieldErrors: { title: ['title is required'] },
            },
          },
          { status: 422 }
        )
      )
    );
    await expect(
      harness.slice().update('post', 'content/posts/hello.mdx', {})
    ).rejects.toMatchObject({
      name: 'ContentError',
      code: 'validation',
      fieldErrors: { title: ['title is required'] },
    });
  });

  it.each(['name-taken', 'invalid-path', 'folder-not-owned', 'forbidden'])(
    'reads a %s refusal of a structural write into a ContentError with that code',
    async (code) => {
      const harness = await createSliceHarness(null);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          Response.json(
            { error: { code, message: 'Refused.' } },
            { status: 422 }
          )
        )
      );
      await expect(
        harness
          .slice()
          .rename?.('post', 'content/posts/a.mdx', 'content/posts/b.mdx')
      ).rejects.toMatchObject({
        name: 'ContentError',
        code,
      });
    }
  );

  it('posts a delete op and resolves with nothing', async () => {
    const harness = await createSliceHarness(null);
    await expect(
      harness.slice().delete?.('post', 'content/posts/hello.mdx')
    ).resolves.toBeUndefined();
    expect(harness.requests).toEqual([
      { op: 'delete', collection: 'post', path: 'content/posts/hello.mdx' },
    ]);
  });

  it('writes no store state, because it holds no cache', async () => {
    const harness = await createSliceHarness(ENTRIES);
    await harness.slice().list('post');
    expect(Object.keys(harness.slice())).toEqual([
      'local',
      'templateSaves',
      'list',
      'get',
      'update',
      'create',
      'rename',
      'delete',
      'referrers',
      'createFolder',
      'renameFolder',
      'deleteFolder',
    ]);
  });
});

describe('content slice with an auth plugin', () => {
  it('sends the bearer token on a read and a save', async () => {
    const harness = await createSliceHarness(
      ENTRIES[0],
      true,
      signedInAs('tok')
    );
    await harness.slice().get('post', 'content/posts/hello.mdx');
    await harness.slice().update('post', 'content/posts/hello.mdx', {});
    expect(harness.authorizations).toEqual(['Bearer tok', 'Bearer tok']);
  });

  it('sends no authorization header with no auth plugin', async () => {
    const harness = await createSliceHarness(ENTRIES[0]);
    await harness.slice().get('post', 'content/posts/hello.mdx');
    expect(harness.authorizations).toEqual([null]);
  });

  it('sends no token when the auth plugin has no server segment', async () => {
    const harness = await createSliceHarness(
      ENTRIES[0],
      true,
      signedInAs('tok', false)
    );
    await harness.slice().get('post', 'content/posts/hello.mdx');
    expect(harness.authorizations).toEqual([null]);
  });
});
