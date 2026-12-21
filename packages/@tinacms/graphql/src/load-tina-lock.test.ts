import { readFile } from 'node:fs/promises';
import { MemoryLevel } from 'memory-level';
import { expect, it } from 'vitest';
import {
  createDatabaseInternal,
  createSchema,
  loadTinaLock,
  resolve,
} from './index';

const post = {
  name: 'post',
  path: 'posts',
  format: 'json',
  fields: [
    { name: 'title', type: 'string', validators: [{ name: 'required' }] },
    { name: 'status', type: 'select', options: [{ value: 'draft' }] },
    { name: 'tags', type: 'array', of: { name: 'tag', type: 'string' } },
    {
      name: 'authors',
      type: 'array',
      fields: [{ name: 'score', type: 'number' }],
    },
    {
      name: 'blocks',
      type: 'array',
      templates: [
        { name: 'hero', fields: [{ name: 'title', type: 'string' }] },
      ],
    },
  ],
};
const lock = {
  version: 5,
  schema: { collections: [post] },
  primitives: { string: 1, select: 1, array: 1 },
};

it('keeps the generated v3 schema, lookup and document intact', async () => {
  const file = new URL(
    '../../../../examples/next/kitchen-sink/tina/tina-lock.json',
    import.meta.url
  );
  const legacy = JSON.parse(await readFile(file, 'utf8'));
  expect(await loadTinaLock(legacy)).toBe(legacy);
});

it('indexes and queries a serialized v4 schema with the generated lookup', async () => {
  const loaded = await loadTinaLock(lock);
  expect(loaded.schema.version?.fullVersion).toBeTruthy();
  expect(loaded.schema.meta?.flags).toContain('experimentalData');
  const { schema, graphql, lookup } = JSON.parse(JSON.stringify(loaded));
  const level = new MemoryLevel<string, Record<string, unknown>>({
    valueEncoding: 'json',
  });
  const database = createDatabaseInternal({
    level,
    tinaDirectory: 'tina',
    bridge: {
      rootPath: '',
      glob: async () => ['posts/hello.json'],
      get: async () =>
        JSON.stringify({
          title: 'Hello',
          status: 'draft',
          tags: ['news'],
          authors: [{ score: 3 }],
          blocks: [{ _template: 'hero', title: 'Welcome' }],
        }),
      put: async () => {},
      delete: async () => {},
    },
  });
  try {
    await database.indexContent({
      tinaSchema: await createSchema({ schema, flags: schema.meta.flags }),
      graphQLSchema: graphql,
      lookup,
    });
    const result = await resolve({
      database,
      variables: {},
      query:
        '{ post(relativePath:"hello.json") { title status tags authors { score } blocks { ... on PostBlocksHero { title } } } }',
    });
    expect(result.errors).toBeUndefined();
    expect(result.data?.post).toEqual({
      title: 'Hello',
      status: 'draft',
      tags: ['news'],
      authors: [{ score: 3 }],
      blocks: [{ title: 'Welcome' }],
    });
  } finally {
    await level.close();
  }
});

it.each([
  { ...lock, version: 6 },
  { ...lock, lookup: {} },
  { ...lock, primitives: { ...lock.primitives, string: 2 } },
  { ...lock, primitives: {} },
  {
    ...lock,
    schema: {
      collections: [
        {
          ...post,
          fields: [{ name: 'a', type: 'array', templates: [{ name: 'b' }] }],
        },
      ],
    },
  },
  {
    ...lock,
    schema: {
      collections: [
        { ...post, fields: [{ name: 'a', type: 'array', fields: [null] }] },
      ],
    },
  },
  { schema: { collections: [post] } },
])('rejects malformed or unsupported lock %#', async (input) => {
  await expect(loadTinaLock(input)).rejects.toThrow();
});

it('identifies unsupported custom fields without dropping the collection', async () => {
  await expect(
    loadTinaLock({
      ...lock,
      primitives: { rating: 1 },
      schema: {
        collections: [{ ...post, fields: [{ name: 'stars', type: 'rating' }] }],
      },
    })
  ).rejects.toThrow(/rating.*post.stars/);
});
