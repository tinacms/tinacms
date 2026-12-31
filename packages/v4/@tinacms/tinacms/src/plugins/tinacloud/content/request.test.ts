import { afterEach, describe, expect, it, vi } from 'vitest';
import { TinaCloudError, createTinaCloudClient } from '../client';
import {
  LIST_PAGE_SIZE,
  TinaCloudGraphQLError,
  contentUrl,
  fetchDocument,
  fetchDocumentPage,
  updateDocument,
} from './request';

const client = createTinaCloudClient({
  clientId: 'abc',
  getToken: async () => 'secret',
});

const stubFetch = (...responses: Response[]) => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return next;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const sentBody = (fetchMock: ReturnType<typeof stubFetch>) =>
  JSON.parse(String(fetchMock.mock.calls[0][1]?.body));

const sentHeaders = (fetchMock: ReturnType<typeof stubFetch>) =>
  Object.fromEntries(
    [...new Headers(fetchMock.mock.calls[0][1]?.headers)].map(
      ([name, value]) => [name.toLowerCase(), value]
    )
  );

const flat = (query: string) => query.replace(/\s+/g, ' ');

const CONTRACT_HEADERS = {
  authorization: 'Bearer secret',
  'content-type': 'application/json',
  'x-tina-content-contract': '4',
};

const hello = {
  _sys: { path: 'content/posts/hello.mdx', revision: 'r1' },
  _values: { title: 'Hello' },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('contentUrl', () => {
  it('builds the branch endpoint with the version segment', () => {
    expect(contentUrl('abc', 'feat/x')).toBe(
      'https://content.tinajs.io/4.0/content/abc/github/feat%2Fx'
    );
  });
});

describe('fetchDocument', () => {
  it('posts the query with a bearer token and returns the document', async () => {
    const fetchMock = stubFetch(Response.json({ data: { document: hello } }));
    expect(
      await fetchDocument(client, 'main', 'post', 'content/posts/hello.mdx')
    ).toEqual(hello);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(contentUrl('abc', 'main'));
    expect(init?.method).toBe('POST');
    expect(sentHeaders(fetchMock)).toEqual(CONTRACT_HEADERS);
    const { query, variables } = sentBody(fetchMock);
    expect(flat(query)).toBe(
      'query($collection: String!, $path: String!) { document(collection: $collection, path: $path) { _sys { path revision } _values } }'
    );
    expect(variables).toEqual({
      collection: 'post',
      path: 'content/posts/hello.mdx',
    });
  });

  it('returns null for a missing document', async () => {
    stubFetch(Response.json({ data: { document: null } }));
    expect(await fetchDocument(client, 'main', 'post', 'x.mdx')).toBeNull();
  });

  it('throws the GraphQL errors of the response', async () => {
    const errors = [
      { message: 'Title is required.', extensions: { code: 'VALIDATION' } },
    ];
    stubFetch(Response.json({ data: null, errors }));
    const failure = await fetchDocument(client, 'main', 'post', 'x.mdx').catch(
      (cause: unknown) => cause
    );
    expect(failure).toBeInstanceOf(TinaCloudGraphQLError);
    expect(failure).toMatchObject({ errors, message: 'Title is required.' });
  });

  it.each([
    ['no revision', {}],
    ['a null revision', { revision: null }],
    ['a blank revision', { revision: '' }],
  ])(
    'rejects a document with %s, on a read and on an update',
    async (_name, given) => {
      const document = { _sys: { path: 'x.mdx', ...given }, _values: {} };
      const unknown = { message: expect.stringContaining('unknown format') };
      stubFetch(Response.json({ data: { document } }));
      await expect(
        fetchDocument(client, 'main', 'post', 'x.mdx')
      ).rejects.toMatchObject(unknown);
      stubFetch(Response.json({ data: { updateDocument: document } }));
      await expect(
        updateDocument(client, 'main', 'post', 'x.mdx', {})
      ).rejects.toMatchObject(unknown);
    }
  );

  it('rejects a response in an unknown format', async () => {
    stubFetch(Response.json({ data: { document: { _values: {} } } }));
    const failure = await fetchDocument(client, 'main', 'post', 'x.mdx').catch(
      (cause: unknown) => cause
    );
    expect(failure).toBeInstanceOf(TinaCloudError);
    expect(failure).not.toBeInstanceOf(TinaCloudGraphQLError);
    expect(failure).toMatchObject({
      message: expect.stringContaining('unknown format'),
    });
  });
});

describe('fetchDocumentPage', () => {
  it('asks for one page after the cursor', async () => {
    const documents = {
      edges: [
        {
          node: {
            _sys: {
              path: 'content/posts/a.mdx',
              relativePath: 'a.mdx',
              title: 'A',
            },
          },
        },
        {
          node: {
            _sys: {
              path: 'content/posts/b.mdx',
              relativePath: 'b.mdx',
              title: null,
            },
          },
        },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    };
    const fetchMock = stubFetch(
      Response.json({ data: { collection: { documents } } })
    );
    expect(await fetchDocumentPage(client, 'main', 'post', 'c1')).toEqual(
      documents
    );
    expect(sentHeaders(fetchMock)).toEqual(CONTRACT_HEADERS);
    const { query, variables } = sentBody(fetchMock);
    expect(flat(query)).toBe(
      'query($collection: String!, $first: Float!, $after: String) { collection(collection: $collection) { documents(first: $first, after: $after) { edges { node { ... on Document { _sys { path relativePath title } } } } pageInfo { hasNextPage endCursor } } } }'
    );
    expect(variables).toEqual({
      collection: 'post',
      first: LIST_PAGE_SIZE,
      after: 'c1',
    });
  });
});

describe('updateDocument', () => {
  it('sends the values as params and returns the saved document', async () => {
    const fetchMock = stubFetch(
      Response.json({ data: { updateDocument: hello } })
    );
    expect(
      await updateDocument(
        client,
        'main',
        'post',
        'content/posts/hello.mdx',
        { title: 'Hello' },
        'r1',
        { '/blocks': [1, null] }
      )
    ).toEqual(hello);
    expect(sentHeaders(fetchMock)).toEqual(CONTRACT_HEADERS);
    const { query, variables } = sentBody(fetchMock);
    expect(flat(query)).toBe(
      'mutation($collection: String!, $path: String!, $params: JSON!, $baseRef: String, $blockOrigins: JSON) { updateDocument(collection: $collection, path: $path, params: $params, baseRef: $baseRef, blockOrigins: $blockOrigins) { _sys { path revision } _values } }'
    );
    expect(variables).toEqual({
      collection: 'post',
      path: 'content/posts/hello.mdx',
      params: { title: 'Hello' },
      baseRef: 'r1',
      blockOrigins: { '/blocks': [1, null] },
    });
  });
});
