import {
  CONTENT_ROOT_PREFIX,
  INDEX_KEY_FIELD_SEPARATOR,
  SUBLEVEL_OPTIONS,
} from './database/level';
import { FOLDER_ROOT } from './database/datalayer';
import { readFile } from 'node:fs/promises';
import {
  buildASTSchema,
  parse,
  print,
  separateOperations,
  validate,
  validateSchema,
} from 'graphql';
import yaml from 'js-yaml';
import { MemoryLevel } from 'memory-level';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
  buildDotTinaFiles,
  buildV4GraphQL,
  createDatabaseInternal,
  createSchema,
  loadTinaLock,
  needsSchemaBuild,
  resolve,
} from './index';
import { visitReferences, MDX_SEGMENT } from './references/visit';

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
  expect(needsSchemaBuild(legacy)).toBe(false);
  expect(await loadTinaLock(legacy)).toBe(legacy);
  const { PostConnection, ...rest } = legacy.lookup;
  for (const lookup of [
    {},
    rest,
    {
      ...legacy.lookup,
      Post: { ...legacy.lookup.Post, createPost: undefined },
    },
    { ...legacy.lookup, PostAuthor: undefined },
    { ...legacy.lookup, PageBlocks: undefined },
    {
      ...legacy.lookup,
      PageBlocks: { ...legacy.lookup.PageBlocks, typeMap: {} },
    },
    { ...rest, PostConnection: { ...PostConnection, collection: 'author' } },
    { ...rest, PostConnection: legacy.lookup.Post },
  ]) {
    await expect(loadTinaLock({ ...legacy, lookup })).rejects.toThrow(/lookup/);
  }
});

it('checks the template map on a legacy collection', async () => {
  const {
    tinaSchema,
    graphQLSchema: graphql,
    lookup,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: {
        collections: [
          {
            name: 'post',
            path: 'posts',
            templates: [
              {
                name: 'article',
                label: 'Article',
                fields: [{ name: 'title', type: 'string' }],
              },
            ],
          },
        ],
      },
    },
  });
  const legacy = { schema: tinaSchema.schema, graphql, lookup };
  expect(await loadTinaLock(legacy)).toBe(legacy);
  await expect(
    loadTinaLock({
      ...legacy,
      lookup: { ...lookup, Post: { ...lookup.Post, typeMap: {} } },
    })
  ).rejects.toThrow(/lookup/);
});

it('preserves existing documents with a v3 template lock from b5180ca', async () => {
  const old = JSON.parse(
    await readFile(
      new URL('./test-fixtures/v3-template-b5180ca.json', import.meta.url),
      'utf8'
    )
  );
  old.graphql = parse(old.graphql, { noLocation: true });
  const raw = '---\n_template: article\ntitle: Original\n---\n';
  const { database, readFile: stored } = await indexDocument(
    old,
    'posts/post.md',
    raw
  );
  const duplicate = await resolve({
    database,
    variables: {},
    silenceErrors: true,
    query:
      'mutation{createPost(relativePath:"post.md",params:{article:{title:"New"}}){__typename}}',
  });
  expect(duplicate.errors?.[0].message).toMatch(/already exists/);
  expect(stored()).toBe(raw);
  const update = await resolve({
    database,
    variables: {},
    query:
      'mutation{updatePost(relativePath:"post.md",params:{article:{title:"Edited"}}){__typename}}',
  });
  expect(update.errors).toBeUndefined();
  expect(stored()).toContain('title: Edited');
});

it('rejects a malformed legacy document before indexing', async () => {
  await expect(
    loadTinaLock({
      schema: { collections: [post] },
      lookup: {},
      graphql: { kind: 'Document', definitions: [null] },
    })
  ).rejects.toThrow();
});

it('indexes and queries a serialized v4 schema with the generated lookup', async () => {
  expect(needsSchemaBuild(lock)).toBe(true);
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

const lockWithField = (field: unknown) => ({
  ...lock,
  schema: { collections: [{ ...post, fields: [field] }] },
});
it.each([
  [{ ...lock, version: 6 }, /"version"/],
  [{ ...lock, lookup: {} }, /"lookup"/],
  [{ ...lock, graphql: {} }, /"graphql"/],
  [
    { ...lock, primitives: { ...lock.primitives, string: 2 } },
    /"primitives",\s*"string"/,
  ],
  [
    { ...lock, primitives: {} },
    /Missing or unsupported contract for string at post.title/,
  ],
  [{ ...lock, schema: { collections: [] } }, /"collections"/],
  [
    { ...lock, schema: { collections: [post, post] } },
    /Duplicate collection name/,
  ],
  [
    lockWithField({ name: 'a', type: 'array', templates: [{ name: 'b' }] }),
    /"templates",\s*0,\s*"fields"/,
  ],
  [lockWithField({ name: 'a', type: 'array', fields: [null] }), /"post.a"/],
  [
    lockWithField({ name: 'a', type: 'string', fields: post.fields }),
    /Invalid child fields at post.a/,
  ],
  [
    lockWithField({
      name: 'a',
      type: 'array',
      templates: [
        { name: 'b', fields: [post.fields[0]] },
        { name: 'b', fields: [post.fields[0]] },
      ],
    }),
    /Duplicate template at post.a/,
  ],
  [
    lockWithField({ name: 'status', type: 'select' }),
    /Missing options at post.status/,
  ],
  [lockWithField({ name: '__hidden', type: 'string' }), /"post",\s*"name"/],
  [{ schema: { collections: [post] } }, /"graphql"/],
  [
    lockWithField({ name: 'stars', type: 'rating', storageType: 'number' }),
    /Missing or unsupported contract for rating at post.stars/,
  ],
] as const)(
  'rejects malformed or unsupported lock %#',
  async (input, reason) => {
    await expect(loadTinaLock(input)).rejects.toThrow(reason);
  }
);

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

it('keeps supported nested fields locally and requires complete lock support', async () => {
  const collections = [
    {
      ...post,
      fields: [
        {
          name: 'seo',
          type: 'object',
          fields: [
            { name: 'title', type: 'string' },
            { name: 'stars', type: 'rating', options: ['star'] },
          ],
        },
        {
          name: 'blocks',
          type: 'array',
          templates: [
            {
              name: 'hero',
              fields: [
                { name: 'title', type: 'string' },
                { name: 'stars', type: 'rating', options: ['star'] },
              ],
            },
          ],
        },
      ],
    },
  ];
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  const { graphQLSchema } = await buildV4GraphQL(collections);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('post.seo.stars'));
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining('post.blocks.hero.stars')
  );
  expect(validateSchema(buildASTSchema(graphQLSchema))).toEqual([]);
  expect(
    validate(
      buildASTSchema(graphQLSchema),
      parse('{ post(relativePath:"example.json") { seo { title } } }')
    )
  ).toEqual([]);
  await expect(
    loadTinaLock({
      ...lock,
      primitives: { object: 1 },
      schema: { collections },
    })
  ).rejects.toThrow(/rating.*post.seo.stars/);
});

it('rejects missing reference targets, duplicate nested fields and collections without usable fields', async () => {
  const title = { name: 'title', type: 'string' };
  const build = (fields: unknown[]) => buildV4GraphQL([{ ...post, fields }]);
  await expect(
    build([{ name: 'author', type: 'reference', collections: ['unknown'] }])
  ).rejects.toThrow(/Unknown reference target/);
  await expect(
    build([{ name: 'seo', type: 'object', fields: [title, title] }])
  ).rejects.toThrow(/Duplicate field/);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  await expect(
    build([
      {
        name: 'seo',
        type: 'object',
        fields: [{ name: 'stars', type: 'rating' }],
      },
    ])
  ).rejects.toThrow(/No supported fields/);
});

it('accepts an explicit repository root for a v4 collection', async () => {
  const collections = [{ ...post, path: '' }];
  const local = await buildV4GraphQL(collections);
  expect(local.tinaSchema.getCollection('post').path).toBe('');
  const { database } = await indexDocument(
    { ...lock, schema: { collections } },
    'root.json',
    '{"title":"Root"}'
  );
  const result = await resolve({
    database,
    variables: {},
    query: '{post(relativePath:"root.json"){title}}',
    silenceErrors: true,
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.post.title).toBe('Root');
});

it.each([undefined, null, '   ', '\t'])(
  'requires a collection path for v4 input %#',
  async (path) => {
    const collections = [{ ...post, path }];
    await expect(
      loadTinaLock({ ...lock, schema: { collections } })
    ).rejects.toThrow(/path/);
    await expect(buildV4GraphQL(collections)).rejects.toThrow(/path/);
  }
);

it('rejects distinct objects with conflicting generated type names', async () => {
  const meta = {
    name: 'meta',
    type: 'object',
    fields: [{ name: 'description', type: 'string' }],
  };
  const fields = [
    { ...meta, name: 'seoMeta', fields: [post.fields[0]] },
    { name: 'seo', type: 'object', fields: [meta] },
  ];
  await expect(
    loadTinaLock({
      ...lock,
      primitives: { object: 1, string: 1 },
      schema: { collections: [{ ...post, fields }] },
    })
  ).rejects.toThrow(/PostSeoMeta/);
});

it.each(['relatedConnection', 'relatedConnectionEdges'])(
  'rejects an object colliding with a reference type named %s',
  async (name) => {
    const fields = [
      {
        name: 'related',
        type: 'array',
        of: { name: 'target', type: 'reference', collections: ['post'] },
      },
      { name, type: 'object', fields: [post.fields[0]] },
    ];
    await expect(
      loadTinaLock({
        ...lock,
        primitives: { array: 1, reference: 1, object: 1, string: 1 },
        schema: { collections: [{ ...post, fields }] },
      })
    ).rejects.toThrow(/Conflicting GraphQL type PostRelated/);
  }
);

it('checks scalar filter names only when both filters are emitted', async () => {
  const number = {
    ...post,
    name: 'number',
    path: 'numbers',
    fields: [post.fields[0]],
  };
  const scored = { ...post, fields: [{ name: 'score', type: 'number' }] };
  const load = (collections: unknown[]) =>
    loadTinaLock({
      ...lock,
      primitives: { number: 1, string: 1 },
      schema: { collections },
    });
  await expect(load([number])).resolves.toBeDefined();
  await expect(load([number, scored])).rejects.toThrow(/NumberFilter/);
  await expect(load([scored, number])).rejects.toThrow(/NumberFilter/);
});

it.each(['pageInfo', 'systemInfo', 'node', 'documentConnection', 'string'])(
  'rejects a collection named after the built-in type %s',
  async (name) => {
    const collections = [{ ...post, name, fields: [post.fields[0]] }];
    await expect(
      loadTinaLock({ ...lock, schema: { collections } })
    ).rejects.toThrow(/Conflicting GraphQL type .*built-in/);
  }
);

it.each([
  ['documentUpdate', 'DocumentUpdateMutation'],
  ['documentMutation', 'DocumentMutation'],
  ['documentUpdateMutation', 'DocumentUpdateMutation'],
])(
  'rejects %s when it conflicts with the generic document mutation input',
  async (name, type) => {
    const collections = [{ ...post, name, fields: [post.fields[0]] }];
    await expect(
      loadTinaLock({ ...lock, schema: { collections } })
    ).rejects.toThrow('Conflicting GraphQL type ' + type);
  }
);

it('checks nested object names against generated mutation inputs', async () => {
  const fields = ['seo', 'seoMutation'].map((name) => ({
    name,
    type: 'object',
    fields: [post.fields[0]],
  }));
  await expect(buildV4GraphQL([{ ...post, fields }])).rejects.toThrow(
    /Conflicting GraphQL type PostSeoMutation/
  );
});

it('reserves the template discriminator inside v4 blocks', async () => {
  await expect(
    loadTinaLock(
      lockWithField({
        name: 'blocks',
        type: 'array',
        templates: [
          { name: 'hero', fields: [{ name: '_template', type: 'string' }] },
        ],
      })
    )
  ).rejects.toThrow(/post.blocks.hero._template/);
});

it('rejects generated query collisions while loading v4 collections', async () => {
  const fields = [post.fields[0]];
  const collections = [
    { ...post, fields },
    { ...post, name: 'postConnection', path: 'connections', fields },
  ];
  await expect(
    loadTinaLock({ ...lock, schema: { collections } })
  ).rejects.toThrow(/Conflicting GraphQL type PostConnection/);
});

it.each([
  'id',
  '_sys',
  '_values',
  '_collection',
  '_id',
  '_relativePath',
  '_template',
  '_keepTemplateKey',
  '_rawData',
])('reserves %s on v4 documents and their templates', async (name) => {
  const field = { name, type: 'string' };
  await expect(loadTinaLock(lockWithField(field))).rejects.toThrow(
    `Reserved document field at post.${name}`
  );
  const collections = [
    {
      ...post,
      fields: undefined,
      templates: [{ name: 'article', fields: [field] }],
    },
  ];
  await expect(
    loadTinaLock({ ...lock, schema: { collections } })
  ).rejects.toThrow(`Reserved document field at post.article.${name}`);
});

it('allows id within a v4 object', async () => {
  const input = lockWithField({
    name: 'seo',
    type: 'object',
    fields: [{ name: 'id', type: 'string' }],
  });
  const { graphql } = await loadTinaLock({
    ...input,
    primitives: { string: 1, object: 1 },
  });
  expect(validateSchema(buildASTSchema(graphql))).toEqual([]);
});

it('validates nested field names while loading a lock', async () => {
  const collections = [
    {
      ...post,
      fields: [
        {
          name: 'seo',
          type: 'object',
          fields: [{ name: 'og-image', type: 'string' }],
        },
      ],
    },
  ];
  await expect(
    loadTinaLock({
      ...lock,
      primitives: { object: 1 },
      schema: { collections },
    })
  ).rejects.toThrow(/post.seo/);
});

const divider = {
  name: 'Divider',
  key: 'Divider',
  label: 'Divider',
  fields: [],
};
const body = {
  name: 'body',
  type: 'rich-text',
  isBody: true,
  templates: [divider],
};
const richPost = { ...post, format: 'mdx', fields: [body] };
const richLock = {
  version: 5,
  schema: { collections: [richPost] },
  primitives: { 'rich-text': 1 },
};

it('accepts a prop-free MDX component but requires fields on array templates', async () => {
  const loaded = await loadTinaLock(richLock);
  expect(loaded.schema.collections[0].fields).toMatchObject([
    { templates: [divider] },
  ]);
  const blocks = { name: 'blocks', type: 'array', templates: [divider] };
  await expect(
    loadTinaLock({
      ...lock,
      schema: { collections: [{ ...post, fields: [blocks] }] },
    })
  ).rejects.toThrow(/Empty array template at post.blocks/);
});

const notes = {
  name: 'notes',
  type: 'array',
  of: { name: 'note', type: 'rich-text' },
};

it('builds filters through mutual references when only one collection has a scalar', async () => {
  const { graphql } = await loadTinaLock({
    version: 5,
    primitives: { reference: 1, string: 1 },
    schema: {
      collections: [
        {
          name: 'post',
          path: 'posts',
          format: 'json',
          fields: [
            { name: 'author', type: 'reference', collections: ['author'] },
            { name: 'title', type: 'string' },
          ],
        },
        {
          name: 'author',
          path: 'authors',
          format: 'json',
          fields: [{ name: 'post', type: 'reference', collections: ['post'] }],
        },
      ],
    },
  });
  const api = buildASTSchema(graphql);
  expect(validateSchema(api)).toEqual([]);
  expect(
    validate(
      api,
      parse(
        '{ authorConnection(filter:{ post:{ post:{ title:{eq:"Title"} } } }) { totalCount } }'
      )
    )
  ).toEqual([]);
});

it('omits rich-text lists and prop-free component filters from connections and generated queries', async () => {
  const { schema } = await loadTinaLock({
    ...richLock,
    primitives: { 'rich-text': 1, array: 1 },
    schema: { collections: [{ ...richPost, fields: [body, notes] }] },
  });
  const { graphQLSchema, queryDoc, fragDoc } = await buildDotTinaFiles({
    config: {
      build: { outputFolder: 'admin', publicFolder: 'public' },
      schema: {
        collections: [
          ...schema.collections,
          {
            name: 'page',
            path: 'pages',
            fields: [
              { name: 'title', type: 'string' },
              { name: 'related', type: 'reference', collections: ['post'] },
              ...schema.collections[0].fields,
            ],
          },
        ],
      },
    },
  });
  const api = buildASTSchema(graphQLSchema);
  expect(validateSchema(api)).toEqual([]);
  expect(validate(api, parse(queryDoc + fragDoc))).toEqual([]);
  expect(api.getType('PostFilter')).toBeUndefined();
  expect(
    validate(
      api,
      parse('{ pageConnection(filter:{ title:{eq:"Title"} }) { totalCount } }')
    )
  ).toEqual([]);
  expect(
    validate(
      api,
      parse('{ pageConnection(filter:{ body:{eq:"Body"} }) { totalCount } }')
    )
  ).toHaveLength(1);
  expect(
    validate(
      api,
      parse('{ pageConnection(filter:{ notes:{eq:"First"} }) { totalCount } }')
    )
  ).toHaveLength(1);
});

it.each([
  { kind: 'plain', templates: undefined, predicate: 'eq:"Welcome"' },
  {
    kind: 'component',
    templates: [
      {
        name: 'Callout',
        key: 'Callout',
        label: 'Callout',
        fields: [{ name: 'title', type: 'string' }],
      },
    ],
    predicate: 'Callout:{title:{eq:"Welcome"}}',
  },
])(
  'omits $kind v4 rich-text filters while keeping body queries and scalar filters',
  async ({ templates, predicate }) => {
    const content = {
      name: 'body',
      type: 'rich-text',
      isBody: true,
      templates,
    };
    const { graphql } = await loadTinaLock({
      ...richLock,
      primitives: { 'rich-text': 1, string: 1 },
      schema: {
        collections: [
          { ...richPost, fields: [content] },
          {
            ...richPost,
            name: 'page',
            path: 'pages',
            fields: [post.fields[0], content],
          },
        ],
      },
    });
    const api = buildASTSchema(graphql);
    expect(validateSchema(api)).toEqual([]);
    expect(api.getType('PostFilter')).toBeUndefined();
    expect(
      validate(
        api,
        parse(`{ pageConnection(filter:{body:{${predicate}}}){totalCount} }`)
      )
    ).toHaveLength(1);
    expect(
      validate(
        api,
        parse(
          '{ pageConnection(filter:{title:{eq:"Welcome"}}){edges{node{body}}} }'
        )
      )
    ).toEqual([]);
  }
);

async function indexDocument(
  lock: unknown,
  path: string,
  raw: string,
  targets: Record<string, string> = {}
) {
  const { schema, graphql, lookup } = await loadTinaLock(lock);
  const level = new MemoryLevel<string, Record<string, unknown>>({
    valueEncoding: 'json',
  });
  const database = createDatabaseInternal({
    level,
    tinaDirectory: 'tina',
    onPut: async (_, text) => {
      raw = text;
    },
    bridge: {
      rootPath: '',
      glob: async (prefix) =>
        [path, ...Object.keys(targets)].filter((file) =>
          file.startsWith(prefix)
        ),
      get: async (file) => (file === path ? raw : targets[file]),
      put: async (_, text) => {
        raw = text;
      },
      delete: async () => {},
    },
  });
  onTestFinished(() => level.close());
  await database.indexContent({
    tinaSchema: await createSchema({
      schema: JSON.parse(JSON.stringify(schema)),
    }),
    graphQLSchema: graphql,
    lookup,
  });
  return { database, readFile: () => raw };
}

it.each([
  'updatePost(relativePath:"select.json",params:$params)',
  'updateDocument(collection:"post",relativePath:"select.json",params:{post:$params})',
])('checks submitted v4 select options through %s', async (mutation) => {
  const status = {
    name: 'status',
    type: 'select',
    options: [{ value: 'draft', label: 'Draft' }],
  };
  const fields = [
    post.fields[0],
    status,
    {
      name: 'states',
      type: 'array',
      of: status,
      validators: [{ name: 'required' }],
    },
    {
      name: 'choices',
      type: 'array',
      of: { ...status, validators: [{ name: 'required' }] },
    },
  ];
  const original = JSON.stringify({
    title: 'Old',
    status: 'removed',
    states: ['draft'],
  });
  const { database, readFile } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, fields }] } },
    'posts/select.json',
    original
  );
  const save = (params: Record<string, unknown>) =>
    resolve({
      database,
      variables: { params: { title: 'Edited', ...params } },
      query: `mutation($params: PostMutation!) { saved: ${mutation} { ... on Post { title states choices } } }`,
      silenceErrors: true,
    });
  for (const params of [
    { status: 'removed' },
    { status: 'Draft' },
    { states: ['draft', 'removed'] },
  ]) {
    expect((await save(params)).errors?.[0].message).toContain(
      'listed options'
    );
    expect(readFile()).toBe(original);
  }
  for (const [params, reason] of [
    [{ choices: ['draft', null] }, /choices.*not to be null/],
    [{ choices: ['draft', ''] }, /Required select: choices/],
    [{ states: null }, /Required select: states/],
    [{ states: [] }, /Required select: states/],
  ] as const) {
    expect((await save(params)).errors?.[0].message).toMatch(reason);
    expect(readFile()).toBe(original);
  }
  expect((await save({})).errors).toBeUndefined();
  expect(JSON.parse(readFile()).status).toBe('removed');
  expect(
    (await save({ status: 'draft', states: ['draft'] })).errors
  ).toBeUndefined();
  expect(JSON.parse(readFile()).status).toBe('draft');
  expect((await save({ status: null })).errors).toBeUndefined();
  expect(JSON.parse(readFile()).status ?? null).toBeNull();
  const lists = { states: ['draft', null], choices: null };
  const result = await save(lists);
  expect(result.errors).toBeUndefined();
  expect(result.data?.saved).toMatchObject(lists);
  expect(JSON.parse(readFile()).states).toEqual(lists.states);
  const cleared = await save({ choices: [] });
  expect(cleared.errors).toBeUndefined();
  expect(JSON.parse(readFile()).choices).toEqual([]);
});

it('preserves nullable string lists and matches later entries after reindexing', async () => {
  const tags = [null, 'zebra', 'alpha'];
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      schema: { collections: [{ ...post, fields: [post.fields[2]] }] },
    },
    'posts/tags.json',
    JSON.stringify({ tags })
  );
  const query = async () =>
    resolve({
      database,
      variables: {},
      query: `{
    post(relativePath:"tags.json"){ tags }
    sorted:postConnection(sort:"tags",filter:{tags:{eq:"zebra"}}){totalCount}
    matching:postConnection(filter:{tags:{startsWith:"z"}}){totalCount}
  }`,
    });
  const first = await query();
  expect(first.errors).toBeUndefined();
  expect(first.data).toEqual({
    post: { tags },
    sorted: { totalCount: 1 },
    matching: { totalCount: 1 },
  });
  const changed = ['alpha', null, 'zebra'];
  const save = await resolve({
    database,
    variables: { tags: changed },
    query:
      'mutation($tags:[String]){ updatePost(relativePath:"tags.json",params:{tags:$tags}) { tags } }',
  });
  expect(save.errors).toBeUndefined();
  expect(JSON.parse(readFile()).tags).toEqual(changed);
  await database.indexContentByPaths(['posts/tags.json']);
  expect((await query()).data).toEqual({
    ...first.data,
    post: { tags: changed },
  });
});

it('compares a legacy scalar tag as a single list entry', async () => {
  const { database } = await indexDocument(
    {
      ...lock,
      schema: { collections: [{ ...post, fields: [post.fields[2]] }] },
    },
    'posts/old.json',
    '{"tags":"news"}',
    { 'posts/current.json': '{"tags":[null,"news"]}' }
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{postConnection(sort:"tags",filter:{tags:{eq:"news"}}){totalCount}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.postConnection.totalCount).toBe(2);
});

it('requires the selected block template before checking for a missing field', async () => {
  const fields = [
    {
      name: 'blocks',
      type: 'array',
      templates: [
        {
          name: 'hero',
          fields: [
            { name: 'title', type: 'string' },
            { name: 'subtitle', type: 'string' },
          ],
        },
        { name: 'gallery', fields: [post.fields[0]] },
      ],
    },
  ];
  const { database } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, fields }] } },
    'posts/hero.json',
    '{"blocks":[{"_template":"hero","title":"Welcome"}]}',
    {
      'posts/gallery.json':
        '{"blocks":[{"_template":"gallery","title":"Gallery"}]}',
      'posts/empty.json': '{"blocks":[]}',
      'posts/mixed.json':
        '{"blocks":[{"_template":"hero","title":"Welcome","subtitle":"Here"},{"_template":"hero","title":"Other"}]}',
      'posts/full.json': '{"blocks":[{"_template":"hero","subtitle":"Here"}]}',
    }
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{same:postConnection(filter:{blocks:{hero:{title:{eq:"Welcome"},subtitle:{exists:false}}}}){edges{node{id}}} all:postConnection(filter:{blocks:{hero:{}}}){totalCount} postConnection(filter:{blocks:{hero:{subtitle:{exists:false}}}}){edges{node{id}}}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.all.totalCount).toBe(5);
  expect(result.data?.same.edges).toEqual([
    { node: { id: 'posts/hero.json' } },
  ]);
  expect(result.data?.postConnection.edges).toEqual([
    { node: { id: 'posts/hero.json' } },
    { node: { id: 'posts/mixed.json' } },
  ]);
});

it('checks absence on actual object list entries', async () => {
  const { database } = await indexDocument(
    {
      ...lock,
      schema: { collections: [{ ...post, fields: [post.fields[3]] }] },
    },
    'posts/mixed.json',
    '{"authors":[{"score":5},{}]}',
    { 'posts/empty.json': '{"authors":[]}' }
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{postConnection(filter:{authors:{score:{exists:false}}}){edges{node{id}}}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.postConnection.edges).toEqual([
    { node: { id: 'posts/mixed.json' } },
  ]);
});

it('keeps a single sorted result when a list has no non-null entries', async () => {
  const path = 'posts/tags.json';
  const { database } = await indexDocument(
    {
      ...lock,
      schema: { collections: [{ ...post, fields: [post.fields[2]] }] },
    },
    path,
    JSON.stringify({ tags: ['news'] })
  );
  const check = async (tags: (string | null)[]) => {
    const result = await resolve({
      database,
      variables: {},
      query: '{postConnection(sort:"tags"){edges{node{tags}}}}',
    });
    expect(result.errors).toBeUndefined();
    expect(result.data?.postConnection).toEqual({
      edges: [{ node: { tags } }],
    });
  };
  for (const tags of [[null], [], ['edited']]) {
    const saved = await resolve({
      database,
      variables: { tags },
      query:
        'mutation($tags:[String]){updatePost(relativePath:"tags.json",params:{tags:$tags}){tags}}',
    });
    expect(saved.errors).toBeUndefined();
    await check(tags);
    await database.indexContentByPaths([path]);
    await check(tags);
  }
});

it('includes empty strings in sorted presence filters', async () => {
  const { database } = await indexDocument(
    {
      ...lock,
      schema: {
        collections: [
          { ...post, fields: [{ name: 'subtitle', type: 'string' }] },
        ],
      },
    },
    'posts/z.json',
    '{"subtitle":""}',
    { 'posts/a.json': '{"subtitle":"Ada"}', 'posts/missing.json': '{}' }
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{postConnection(sort:"subtitle",filter:{subtitle:{exists:true}}){edges{node{subtitle}}}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.postConnection).toEqual({
    edges: [{ node: { subtitle: '' } }, { node: { subtitle: 'Ada' } }],
  });
});

it.each([
  'updatePost(relativePath:"dates.json",params:$params)',
  'updateDocument(collection:"post",relativePath:"dates.json",params:{post:$params})',
])('handles null scalar dates through %s', async (mutation) => {
  const fields = [
    { name: 'publishDate', type: 'datetime' },
    { name: 'created', type: 'datetime', validators: [{ name: 'required' }] },
  ];
  const original = JSON.stringify({
    publishDate: '2026-04-03',
    created: '2026-04-01',
  });
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { datetime: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/dates.json',
    original
  );
  const save = (params: Record<string, unknown>) =>
    resolve({
      database,
      variables: { params },
      silenceErrors: true,
      query: `mutation($params:PostMutation!){saved:${mutation}{... on Post{publishDate created}}}`,
    });
  expect((await save({ created: null })).errors?.[0].message).toContain(
    'created'
  );
  expect(readFile()).toBe(original);
  const saved = await save({ publishDate: null });
  expect(saved.errors).toBeUndefined();
  expect(saved.data?.saved).toMatchObject({ publishDate: null });
  expect(JSON.parse(readFile()).publishDate).toBeNull();
  const filtered = await resolve({
    database,
    variables: {},
    query: `{
    epoch:postConnection(filter:{publishDate:{eq:"1970-01-01"}}){totalCount}
    missing:postConnection(filter:{publishDate:{exists:false}}){totalCount}
    present:postConnection(filter:{publishDate:{exists:true}}){totalCount}
  }`,
  });
  expect(filtered.errors).toBeUndefined();
  expect(filtered.data).toEqual({
    epoch: { totalCount: 0 },
    missing: { totalCount: 1 },
    present: { totalCount: 0 },
  });
});

it('round-trips a zone-free v4 date as UTC', async () => {
  vi.stubEnv('TZ', 'Australia/Sydney');
  onTestFinished(() => vi.unstubAllEnvs());
  const fields = [{ name: 'publishDate', type: 'datetime' }];
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { datetime: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/date.json',
    JSON.stringify({ publishDate: '2026-04-03T12:30:00' })
  );
  const before = await resolve({
    database,
    variables: {},
    query: '{post(relativePath:"date.json"){publishDate}}',
  });
  const saved = await resolve({
    database,
    variables: { params: before.data?.post },
    query:
      'mutation($params:PostMutation!){updatePost(relativePath:"date.json",params:$params){publishDate}}',
  });
  expect(saved.errors).toBeUndefined();
  expect(JSON.parse(readFile()).publishDate).toBe('2026-04-03T12:30:00.000Z');
});

it('matches v4 compact offsets before and after an edit', async () => {
  const fields = [{ name: 'publishDate', type: 'datetime' }];
  const date = '2024-06-30T12:00:00+0200';
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { datetime: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/date.json',
    JSON.stringify({ publishDate: date })
  );
  const check = async () => {
    for (const sort of [undefined, 'publishDate']) {
      const result = await resolve({
        database,
        variables: { date, sort },
        query:
          'query($date:String!,$sort:String){postConnection(sort:$sort,filter:{publishDate:{eq:$date}}){totalCount}}',
      });
      expect(result.errors).toBeUndefined();
      expect(result.data?.postConnection).toEqual({ totalCount: 1 });
    }
  };
  await check();
  const saved = await resolve({
    database,
    variables: { date },
    query:
      'mutation($date:String!){updatePost(relativePath:"date.json",params:{publishDate:$date}){publishDate}}',
  });
  expect(saved.errors).toBeUndefined();
  await check();
});

it.each(['md', 'mdx'])(
  'keeps undeclared %s body text on partial edits',
  async (format) => {
    const { database, readFile } = await indexDocument(
      {
        ...lock,
        schema: {
          collections: [{ ...post, format, fields: [post.fields[0]] }],
        },
      },
      'posts/main.' + format,
      '---\ntitle: Old\n---\n\nKeep me\n'
    );
    const saved = await resolve({
      database,
      variables: { path: 'main.' + format },
      query:
        'mutation($path:String!){updatePost(relativePath:$path,params:{title:"Edited"}){title}}',
    });
    expect(saved.errors).toBeUndefined();
    expect(readFile()).toBe('---\ntitle: Edited\n---\n\nKeep me\n');
  }
);

it('rejects null members before comparing date lists', async () => {
  const fields = [
    { name: 'dates', type: 'array', of: { name: 'date', type: 'datetime' } },
  ];
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { array: 1, datetime: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/date.json',
    JSON.stringify({ dates: ['2026-04-03', '1970-01-01'] })
  );
  const result = await resolve({
    database,
    variables: {},
    silenceErrors: true,
    query: '{postConnection(filter:{dates:{in:[null]}}){totalCount}}',
  });
  expect(result.errors?.[0].message).toContain(
    'Expected non-null entries for the in filter on dates'
  );
  for (const sort of [null, 'dates']) {
    const compared = await resolve({
      database,
      variables: { date: null, sort },
      silenceErrors: true,
      query:
        'query($date:String,$sort:String){postConnection(sort:$sort,filter:{dates:{eq:$date}}){totalCount}}',
    });
    expect(compared.errors?.[0].message).toContain(
      'Expected a non-null datetime'
    );
  }
});

it('clears an omitted optional scalar date on a v3 editor save', async () => {
  const {
    graphQLSchema: graphql,
    tinaSchema,
    lookup,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: {
        collections: [
          {
            name: 'post',
            path: 'posts',
            format: 'json',
            fields: [
              { name: 'title', type: 'string' },
              { name: 'publishDate', type: 'datetime', required: false },
            ],
          },
        ],
      },
    },
  });
  const { database, readFile } = await indexDocument(
    { schema: tinaSchema.schema, graphql, lookup },
    'posts/old.json',
    JSON.stringify({ title: 'Old', publishDate: '2026-04-01' })
  );
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation { updateDocument(collection:"post",relativePath:"old.json",params:{post:{title:"Edited"}}){... on Post{title publishDate}} }',
  });
  expect(saved.errors).toBeUndefined();
  expect(JSON.parse(readFile())).toEqual({ title: 'Edited' });
});

it('checks required v4 fields before writing and accepts explicit clears of optional objects', async () => {
  const fields = [
    post.fields[0],
    { name: 'seo', type: 'object', fields: [post.fields[0]] },
  ];
  const original = JSON.stringify({ title: 'Old', seo: { title: 'Meta' } });
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, object: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/old.json',
    original
  );
  const run = (mutation: string) =>
    resolve({
      database,
      variables: {},
      silenceErrors: true,
      query: `mutation { ${mutation} {id} }`,
    });
  for (const mutation of [
    'updatePost(relativePath:"old.json",params:{title:null})',
    'updatePost(relativePath:"old.json",params:{title:""})',
    'updatePost(relativePath:"old.json",params:{seo:{title:null}})',
    'createPost(relativePath:"new.json",params:{})',
  ]) {
    expect((await run(mutation)).errors?.[0].message).toContain(
      'Required string: title'
    );
    expect(readFile()).toBe(original);
    expect(await database.documentExists('posts/new.json')).toBe(false);
  }
  const cleared = await run(
    'updatePost(relativePath:"old.json",params:{seo:null})'
  );
  expect(cleared.errors).toBeUndefined();
  expect(JSON.parse(readFile())).toEqual({ title: 'Old', seo: null });
  await database.indexContentByPaths(['posts/old.json']);
  const loaded = await resolve({
    database,
    variables: {},
    query: '{post(relativePath:"old.json"){title seo{title}}}',
  });
  expect(loaded.errors).toBeUndefined();
  expect(loaded.data?.post).toEqual({ title: 'Old', seo: null });
});

it('reads YAML timestamps as ISO strings and preserves omitted raw values', async () => {
  const fields = [
    post.fields[0],
    post.fields[2],
    { name: 'subtitle', type: 'string' },
  ];
  const { database, readFile } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, format: 'yaml', fields }] } },
    'posts/post.yaml',
    'title: 2026-04-01\ntags: [2026-04-01, null, news]\n'
  );
  const read = await resolve({
    database,
    variables: {},
    query: '{post(relativePath:"post.yaml"){title tags}}',
  });
  expect(read.errors).toBeUndefined();
  const iso = '2026-04-01T00:00:00.000Z';
  expect(read.data?.post).toEqual({ title: iso, tags: [iso, null, 'news'] });
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation {updatePost(relativePath:"post.yaml",params:{subtitle:"Edited"}){title tags}}',
  });
  expect(saved.errors).toBeUndefined();
  expect(yaml.safeLoad(readFile())).toEqual({
    title: new Date(iso),
    tags: [new Date(iso), null, 'news'],
    subtitle: 'Edited',
  });
});

it('preserves YAML timestamps and quoted strings on partial updates', async () => {
  const fields = [
    post.fields[0],
    { name: 'publishDate', type: 'datetime' },
    { name: 'quoted', type: 'datetime' },
  ];
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, datetime: 1 },
      schema: { collections: [{ ...post, format: 'yaml', fields }] },
    },
    'posts/post.yaml',
    "title: Old\npublishDate: 2026-04-01\nquoted: '2026-04-01T00:00:00.000Z'\n"
  );
  database.bridge = undefined;
  for (const title of ['Edited', 'Again']) {
    const saved = await resolve({
      database,
      variables: { title },
      query:
        'mutation($title:String!){updatePost(relativePath:"post.yaml",params:{title:$title}){title}}',
    });
    expect(saved.errors).toBeUndefined();
    expect(yaml.safeLoad(readFile())).toEqual({
      title,
      publishDate: new Date('2026-04-01'),
      quoted: '2026-04-01T00:00:00.000Z',
    });
  }
});

it.each([
  ['md', ''],
  ['md', '\n'],
  ['md', '---\nSection\n---\n'],
  ['mdx', ''],
  ['mdx', '\n'],
])(
  'preserves %s timestamps and body spacing across reindexing (%j)',
  async (format, spacing) => {
    const fields = [
      post.fields[0],
      { name: 'publishDate', type: 'datetime' },
      { name: 'body', type: 'rich-text', isBody: true },
    ];
    const path = 'posts/post.' + format;
    const { database, readFile } = await indexDocument(
      {
        ...lock,
        primitives: { string: 1, datetime: 1, 'rich-text': 1 },
        schema: { collections: [{ ...post, format, fields }] },
      },
      path,
      `---\ntitle: Old\npublishDate: 2026-04-01\n---\n${spacing}Hello\n`
    );
    const indexes = await database.getIndexDefinitions(database.contentLevel);
    expect(indexes.post.body?.fields[0]?.name).not.toBe('$_body');
    for (const title of ['Edited', 'Again']) {
      const saved = await resolve({
        database,
        variables: { title },
        query:
          'mutation($title:String!){updatePost(relativePath:"post.' +
          format +
          '",params:{title:$title}){title}}',
      });
      expect(saved.errors).toBeUndefined();
      const [, front, ...body] = readFile().split('---\n');
      expect(yaml.safeLoad(front)).toEqual({
        title,
        publishDate: new Date('2026-04-01'),
      });
      expect(body.join('---\n')).toBe(spacing + 'Hello\n');
      await database.indexContentByPaths([path]);
    }
  }
);

it('preserves nested key order on partial updates', async () => {
  const fields = [
    {
      name: 'seo',
      type: 'object',
      fields: [{ name: 'description', type: 'string' }, post.fields[0]],
    },
  ];
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, object: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/post.json',
    '{"seo":{"title":"Old","legacyDescription":"Retired","description":"Keep"}}'
  );
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation{updatePost(relativePath:"post.json",params:{seo:{title:"Edited"}}){seo{title}}}',
  });
  expect(saved.errors).toBeUndefined();
  expect(JSON.parse(readFile()).seo.legacyDescription).toBe('Retired');
  expect(Object.keys(JSON.parse(readFile()).seo)).toEqual([
    'title',
    'legacyDescription',
    'description',
  ]);
});

it('keeps existing v4 JSON keys in file order before adding new keys', async () => {
  const fields = ['subtitle', 'title', 'author', 'category'].map((name) => ({
    name,
    type: 'string',
  }));
  const { database, readFile } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, fields }] } },
    'posts/post.json',
    '{"title":"Old","legacy":1,"author":"Ada","subtitle":"Intro"}'
  );
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation{updatePost(relativePath:"post.json",params:{title:"Edited",category:"News"}){title}}',
  });
  expect(saved.errors).toBeUndefined();
  expect(Object.keys(JSON.parse(readFile()))).toEqual([
    'title',
    'legacy',
    'author',
    'subtitle',
    'category',
  ]);
});

it('keeps the layout of a replacement body with retired front matter', async () => {
  const fields = [{ name: 'body', type: 'string', isBody: true }];
  const { database, readFile } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, format: 'md', fields }] } },
    'posts/main.md',
    '---\nretired: kept\n---\nOld\n'
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      'mutation{updatePost(relativePath:"main.md",params:{body:"New"}){id}}',
  });
  expect(result.errors).toBeUndefined();
  expect(readFile()).toBe('---\nretired: kept\n---\n\nNew\n');
});

it.each(['md', 'mdx'])(
  'clears an optional v4 string body in %s',
  async (format) => {
    const fields = [
      post.fields[0],
      { name: 'body', type: 'string', isBody: true },
    ];
    const path = 'posts/main.' + format;
    const { database, readFile } = await indexDocument(
      { ...lock, schema: { collections: [{ ...post, format, fields }] } },
      path,
      '---\ntitle: Hello\n---\n\nOld body\n'
    );
    const replaced = await resolve({
      database,
      variables: { path: 'main.' + format },
      query:
        'mutation($path:String!){updatePost(relativePath:$path,params:{body:"New"}){title}}',
    });
    expect(replaced.errors).toBeUndefined();
    expect(readFile()).toBe('---\ntitle: Hello\n---\n\nNew\n');
    const result = await resolve({
      database,
      variables: { path: 'main.' + format },
      query:
        'mutation($path:String!){updatePost(relativePath:$path,params:{body:null}){title}}',
    });
    expect(result.errors).toBeUndefined();
    expect(readFile().trim()).toBe('---\ntitle: Hello\n---');
  }
);

it.each(['v3', 'v4'])('filters blank %s YAML scalars', async (version) => {
  const fields = [
    { name: 'subtitle', type: 'string' as const },
    { name: 'draft', type: 'boolean' as const },
    { name: 'score', type: 'number' as const },
  ];
  const collections = [
    { name: 'post', path: 'posts', format: 'yaml' as const, fields },
  ];
  const {
    graphQLSchema: graphql,
    tinaSchema,
    lookup,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: { collections },
    },
  });
  const input =
    version === 'v3'
      ? { schema: tinaSchema.schema, graphql, lookup }
      : {
          version: 5,
          primitives: { number: 1, boolean: 1, string: 1 },
          schema: { collections },
        };
  const { database } = await indexDocument(
    input,
    'posts/main.yaml',
    'draft:\nscore:\nsubtitle:\n',
    { 'posts/missing.yaml': '{}', 'posts/five.yaml': 'score: 5' }
  );
  const result = await resolve({
    database,
    variables: { scores: [null, 5] },
    query:
      'query($scores:[Float]){membership:postConnection(filter:{score:{in:$scores}}){totalCount} subtitles:postConnection(filter:{subtitle:{eq:null}}){totalCount} drafts:postConnection(filter:{draft:{eq:false}}){totalCount} scores:postConnection(filter:{score:{eq:0}}){totalCount}}',
  });
  expect(result.errors).toBeUndefined();
  const totalCount = version === 'v3' ? 1 : 0;
  expect(result.data).toEqual({
    membership: { totalCount: 1 },
    subtitles: { totalCount },
    drafts: { totalCount },
    scores: { totalCount },
  });
});

it.each(['md', 'mdx'] as const)(
  'checks presence of v3 %s bodies by their stored key',
  async (format) => {
    const {
      graphQLSchema: graphql,
      tinaSchema,
      lookup,
    } = await buildDotTinaFiles({
      config: {
        build: { publicFolder: 'public', outputFolder: 'admin' },
        schema: {
          collections: [
            {
              name: 'post',
              path: 'posts',
              format,
              fields: [
                { name: 'subtitle', type: 'string' },
                { name: 'body', type: 'rich-text', isBody: true },
              ],
            },
          ],
        },
      },
    });
    const { database } = await indexDocument(
      { schema: tinaSchema.schema, graphql, lookup },
      'posts/main.' + format,
      '---\nsubtitle: Intro\n---\nHello'
    );
    const result = await resolve({
      database,
      variables: {},
      query:
        '{present:postConnection(filter:{body:{exists:true}}){totalCount} absent:postConnection(filter:{body:{exists:false}}){totalCount}}',
    });
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      present: { totalCount: 1 },
      absent: { totalCount: 0 },
    });
    const invalid = await resolve({
      database,
      variables: { present: null },
      silenceErrors: true,
      query:
        'query($present:Boolean){postConnection(filter:{subtitle:{exists:$present}}){totalCount}}',
    });
    expect(invalid.errors?.[0].message).toContain(
      'Expected a boolean for the exists filter on subtitle'
    );
  }
);

it('requires scalar dates on v4 creation and preserves omitted dates on updates', async () => {
  const fields = [
    post.fields[0],
    {
      name: 'publishDate',
      type: 'datetime',
      validators: [{ name: 'required' }],
    },
  ];
  const original = JSON.stringify({ title: 'Old', publishDate: '2026-04-01' });
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { datetime: 1, string: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/old.json',
    original
  );
  const run = (query: string) =>
    resolve({ database, variables: {}, silenceErrors: true, query });
  for (const mutation of [
    'createPost(relativePath:"new.json",params:{title:"New"}){title}',
    'createDocument(collection:"post",relativePath:"new.json",params:{post:{title:"New"}}){... on Post{title}}',
  ]) {
    const result = await run(`mutation { ${mutation} }`);
    expect(result.errors?.[0].message).toContain(
      'Required datetime: publishDate'
    );
    expect(readFile()).toBe(original);
    expect(await database.documentExists('posts/new.json')).toBe(false);
  }
  const saved = await run(
    'mutation {updatePost(relativePath:"old.json",params:{title:"Edited"}){title publishDate}}'
  );
  expect(saved.errors).toBeUndefined();
  expect(JSON.parse(readFile())).toEqual({
    title: 'Edited',
    publishDate: '2026-04-01',
  });
});

it('checks all required references before deleting and removes repeated targets together', async () => {
  const validators = [{ name: 'required' }];
  const related = {
    name: 'related',
    type: 'array',
    validators,
    of: {
      name: 'target',
      type: 'reference',
      collections: ['post'],
      validators,
    },
  };
  const fields = [post.fields[0], related];
  const ada = 'posts/ada.json',
    bob = 'posts/bob.json';
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, array: 1, reference: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/main.json',
    JSON.stringify({ title: 'Main', related: [ada, bob, ada] }),
    {
      [ada]: '{"title":"Ada"}',
      [bob]: '{"title":"Bob"}',
      'posts/first.json': JSON.stringify({
        title: 'First',
        related: [bob, 'posts/main.json'],
      }),
    }
  );
  const remove = (path: string) =>
    resolve({
      database,
      variables: { path },
      silenceErrors: true,
      query:
        'mutation($path:String!){deleteDocument(collection:"post", relativePath:$path){__typename}}',
    });
  expect((await remove('ada.json')).errors).toBeUndefined();
  expect(JSON.parse(readFile()).related).toEqual([bob]);
  expect((await remove('bob.json')).errors?.[0].message).toContain(
    'Required list: related'
  );
  expect(await database.documentExists(bob)).toBe(true);
  expect(JSON.parse(readFile()).related).toEqual([bob]);
  expect(await database.get('posts/first.json')).toMatchObject({
    related: [bob, 'posts/main.json'],
  });
});

it('rejects an overlapping patch on the same post and allows a retry', async () => {
  const { database } = await indexDocument(
    lock,
    'posts/main.json',
    '{"title":"Old"}'
  );
  const edit = (params: Record<string, string>) =>
    resolve({
      database,
      variables: { params },
      silenceErrors: true,
      query:
        'mutation($params:PostMutation!){updatePost(relativePath:"main.json",params:$params){title}}',
    });
  const put = database.put.bind(database);
  let conflict: string | undefined;
  vi.spyOn(database, 'put').mockImplementationOnce(async (...args) => {
    conflict = (await edit({ status: 'draft' })).errors?.[0].message;
    return put(...args);
  });
  expect((await edit({ title: 'New' })).errors).toBeUndefined();
  expect(conflict).toContain('retry');
  expect((await edit({ status: 'draft' })).errors).toBeUndefined();
  expect(await database.get('posts/main.json')).toMatchObject({
    title: 'New',
    status: 'draft',
  });
});

it('rejects an overlapping edit while removing required references', async () => {
  const validators = [{ name: 'required' }];
  const related = {
    name: 'related',
    type: 'array',
    validators,
    of: {
      name: 'target',
      type: 'reference',
      collections: ['post'],
      validators,
    },
  };
  const ada = 'posts/ada.json',
    bob = 'posts/bob.json';
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, array: 1, reference: 1 },
      schema: { collections: [{ ...post, fields: [post.fields[0], related] }] },
    },
    'posts/main.json',
    JSON.stringify({ title: 'Main', related: [ada, bob] }),
    { [ada]: '{"title":"Ada"}', [bob]: '{"title":"Bob"}' }
  );
  const edit = (target: string) =>
    resolve({
      database,
      variables: { params: { related: [target] } },
      silenceErrors: true,
      query:
        'mutation($params:PostMutation!){updatePost(relativePath:"main.json",params:$params){title}}',
    });
  const remove = database.delete.bind(database);
  let conflict: string | undefined;
  vi.spyOn(database, 'delete').mockImplementationOnce(async (path) => {
    conflict = (await edit(ada)).errors?.[0].message;
    return remove(path);
  });
  const result = await resolve({
    database,
    variables: {},
    silenceErrors: true,
    query:
      'mutation{deleteDocument(collection:"post",relativePath:"ada.json"){__typename}}',
  });
  expect(result.errors).toBeUndefined();
  expect(conflict).toContain('retry');
  expect(await database.get('posts/main.json')).toMatchObject({
    related: [bob],
  });
  expect((await edit(bob)).errors).toBeUndefined();
});

it('resolves ordered reference lists and nested targets before and after mutation', async () => {
  const title = { name: 'title', type: 'string' };
  const related = {
    name: 'related',
    type: 'array',
    of: { name: 'target', type: 'reference', collections: ['post', 'author'] },
  };
  const collections = [
    {
      ...post,
      fields: [
        title,
        related,
        { name: 'meta', type: 'object', fields: [related] },
      ],
    },
    { name: 'author', path: 'authors', format: 'json', fields: [title] },
  ];
  const author = 'authors/ada.json',
    other = 'posts/other.json';
  const v4 = {
    version: 5,
    primitives: { array: 1, reference: 1, object: 1, string: 1 },
    schema: { collections },
  };
  const api = buildASTSchema((await loadTinaLock(v4)).graphql);
  expect(
    validate(
      api,
      parse(
        '{post(relativePath:"main.json"){related(first:1,sort:"title"){totalCount}}}'
      )
    )[0]?.message
  ).toContain('Unknown argument "sort"');
  expect(
    validate(api, parse('{postConnection(sort:"title"){totalCount}}'))
  ).toEqual([]);
  const { database, readFile } = await indexDocument(
    v4,
    'posts/main.json',
    JSON.stringify({
      related: [author, other, author],
      meta: { related: [other] },
    }),
    { [author]: '{"title":"Ada"}', [other]: '{"title":"Other"}' }
  );
  const fields =
    'related { totalCount edges { node { __typename ... on Author { title } ... on Post { title } } } }';
  const read = () =>
    resolve({
      database,
      variables: {},
      query: `{post(relativePath:"main.json"){${fields} meta{${fields}}}}`,
    });
  const ada = { node: { __typename: 'Author', title: 'Ada' } },
    postEdge = { node: { __typename: 'Post', title: 'Other' } };
  const nested = await resolve({
    database,
    variables: {},
    query: `{post(relativePath:"other.json"){_sys{collection{documents{totalCount}}} related{totalCount pageInfo{hasNextPage hasPreviousPage startCursor endCursor}}}}`,
  });
  expect(nested.errors).toBeUndefined();
  expect(nested.data?.post).toEqual({
    _sys: { collection: { documents: { totalCount: 2 } } },
    related: {
      totalCount: 0,
      pageInfo: {
        hasNextPage: false,
        hasPreviousPage: false,
        startCursor: '',
        endCursor: '',
      },
    },
  });
  const initial = await read();
  expect(initial.errors).toBeUndefined();
  expect(initial.data?.post).toEqual({
    related: { totalCount: 3, edges: [ada, postEdge, ada] },
    meta: { related: { totalCount: 1, edges: [postEdge] } },
  });
  const page = async (params: string) => {
    const result = await resolve({
      database,
      variables: {},
      query: `{post(relativePath:"main.json"){related${params}{
        pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
        edges { cursor node { __typename } }
      }}}`,
    });
    expect(result.errors).toBeUndefined();
    const post = result.data?.post as {
      related: { edges: { cursor: string }[]; pageInfo: unknown };
    };
    return post.related;
  };
  const all = await page('');
  const [first, middle, last] = all.edges;
  expect(new Set([first.cursor, middle.cursor, last.cursor]).size).toBe(3);
  expect(all.pageInfo).toEqual({
    hasNextPage: false,
    hasPreviousPage: false,
    startCursor: first.cursor,
    endCursor: last.cursor,
  });
  expect(await page(`(first:1,after:"${first.cursor}")`)).toEqual({
    edges: [middle],
    pageInfo: {
      hasNextPage: true,
      hasPreviousPage: true,
      startCursor: middle.cursor,
      endCursor: middle.cursor,
    },
  });
  expect(await page(`(last:1,before:"${middle.cursor}")`)).toEqual({
    edges: [first],
    pageInfo: {
      hasNextPage: true,
      hasPreviousPage: false,
      startCursor: first.cursor,
      endCursor: first.cursor,
    },
  });
  const params = { related: [other, author], meta: { related: [author] } };
  const save = await resolve({
    database,
    variables: { params },
    query: `mutation($params:PostMutation!){updatePost(relativePath:"main.json",params:$params){${fields} meta{${fields}}}}`,
  });
  expect(save.errors).toBeUndefined();
  expect(JSON.parse(readFile())).toMatchObject(params);
  await database.indexContentByPaths(['posts/main.json']);
  expect((await read()).data?.post).toEqual({
    related: { totalCount: 2, edges: [postEdge, ada] },
    meta: { related: { totalCount: 1, edges: [ada] } },
  });
});

it('generates and executes a v3 SDK query for a reference list', async () => {
  const {
    graphQLSchema: graphql,
    tinaSchema,
    lookup,
    queryDoc,
    fragDoc,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: {
        collections: [
          {
            name: 'story',
            path: 'stories',
            format: 'json',
            fields: [
              {
                name: 'writers',
                type: 'reference',
                collections: ['writer'],
                list: true,
              },
            ],
          },
          {
            name: 'writer',
            path: 'writers',
            format: 'json',
            fields: [{ name: 'name', type: 'string' }],
          },
        ],
      },
    },
  });
  await expect(
    loadTinaLock({
      schema: tinaSchema.schema,
      graphql,
      lookup: {
        ...lookup,
        StoryWritersConnection: {
          ...lookup.StoryWritersConnection,
          collections: [],
        },
      },
    })
  ).rejects.toThrow(/lookup for StoryWritersConnection/);
  const api = buildASTSchema(graphql);
  expect(validate(api, parse(queryDoc + fragDoc))).toEqual([]);
  const { database } = await indexDocument(
    { schema: tinaSchema.schema, graphql, lookup },
    'stories/demo.json',
    '{"writers":["writers/ada.json"]}',
    { 'writers/ada.json': '{"name":"Ada"}' }
  );
  const response = await resolve({
    database,
    variables: { relativePath: 'demo.json' },
    query: print(separateOperations(parse(queryDoc + fragDoc)).story),
  });
  expect(response.errors).toBeUndefined();
  expect(response.data?.story).toMatchObject({
    writers: { edges: [{ node: { name: 'Ada' } }] },
  });
});

it('uses Markdown inside an object in a block in an md collection', async () => {
  const blocks = {
    name: 'blocks',
    type: 'array',
    templates: [
      {
        name: 'hero',
        fields: [
          {
            name: 'inner',
            type: 'object',
            fields: [{ name: 'deep', type: 'rich-text' }],
          },
        ],
      },
    ],
  };
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: { array: 1, object: 1, 'rich-text': 1 },
      schema: {
        collections: [
          {
            ...post,
            format: 'md',
            fields: [blocks, { name: 'body', type: 'rich-text', isBody: true }],
          },
        ],
      },
    },
    'posts/article.md',
    '---\nblocks:\n  - _template: hero\n    inner:\n      deep: Line one<br>Line two\n---\n\nLine one<br>Line two'
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{post(relativePath:"article.md"){body blocks{... on PostBlocksHero {inner {deep}}}}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.post).toMatchObject({
    body: { children: [{ type: 'p' }] },
    blocks: [{ inner: { deep: { children: [{ type: 'p' }] } } }],
  });
});

it('finds missing fields when a v3 custom sort index omits the document', async () => {
  const {
    graphQLSchema: graphql,
    tinaSchema,
    lookup,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: {
        collections: [
          {
            name: 'post',
            path: 'posts',
            format: 'json',
            fields: [
              { name: 'title', type: 'string' },
              { name: 'subtitle', type: 'string' },
            ],
            indexes: [
              { name: 'bySubtitle', fields: [{ name: 'subtitle' }] },
              {
                name: 'byBoth',
                fields: [{ name: 'title' }, { name: 'subtitle' }],
              },
            ],
          },
        ],
      },
    },
  });
  const { database } = await indexDocument(
    { schema: tinaSchema.schema, graphql, lookup },
    'posts/missing.json',
    '{"title":"Missing"}',
    {
      'posts/other.json': '{"title":"Other","subtitle":"Set"}',
      'posts/z.json': '{"title":"Ada"}',
    }
  );
  for (const sort of ['subtitle', 'bySubtitle']) {
    const result = await resolve({
      database,
      variables: { sort },
      query:
        'query($sort:String){postConnection(sort:$sort,filter:{subtitle:{exists:false}}){edges{node{id}}}}',
    });
    expect(result.errors).toBeUndefined();
    expect(result.data?.postConnection.edges).toEqual([
      { node: { id: 'posts/missing.json' } },
      { node: { id: 'posts/z.json' } },
    ]);
  }
  const page = (after?: string) =>
    resolve({
      database,
      variables: { after },
      query:
        'query($after:String){postConnection(sort:"byBoth",first:1,after:$after,filter:{subtitle:{exists:false}}){pageInfo{endCursor} edges{node{title}}}}',
    });
  const first = await page();
  expect(first.data?.postConnection.edges).toEqual([
    { node: { title: 'Ada' } },
  ]);
  const next = await page(first.data?.postConnection.pageInfo.endCursor);
  expect(next.data?.postConnection.edges).toEqual([
    { node: { title: 'Missing' } },
  ]);
});

it('filters stored image paths and distinguishes missing images', async () => {
  const image = { name: 'hero', type: 'image' };
  const fields = [image, { name: 'gallery', type: 'array', of: image }];
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { array: 1, image: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/main.json',
    JSON.stringify({
      hero: 'posts/hero.png',
      gallery: [null, 'a.png', 'posts/detail.png'],
    }),
    {
      'posts/missing.json': '{}',
    }
  );
  const invalid = await resolve({
    database,
    variables: { paths: null },
    silenceErrors: true,
    query:
      'query($paths:[String]){postConnection(filter:{hero:{in:$paths}}){totalCount}}',
  });
  expect(invalid.errors?.[0].message).toContain(
    'Expected a list for the in filter on hero'
  );
  const result = await resolve({
    database,
    variables: { path: null },
    silenceErrors: true,
    query: `query($path:String){
    nullPath:postConnection(filter:{gallery:{eq:$path}}){totalCount}
    hasGallery:postConnection(filter:{gallery:{exists:true}}){totalCount}
    sorted:postConnection(sort:"hero",filter:{hero:{eq:"posts/hero.png"}}){totalCount}
    prefix:postConnection(filter:{gallery:{startsWith:"posts/"}}){totalCount}
    included:postConnection(filter:{gallery:{in:["posts/detail.png"]}}){totalCount}
    absent:postConnection(sort:"hero",filter:{hero:{exists:false}}){edges{node{id}}}
    present:postConnection(filter:{hero:{exists:true}}){edges{node{id}}}
  }`,
  });
  expect(result.errors).toBeUndefined();
  expect(result.data).toEqual({
    nullPath: { totalCount: 0 },
    hasGallery: { totalCount: 1 },
    sorted: { totalCount: 1 },
    prefix: { totalCount: 1 },
    included: { totalCount: 1 },
    absent: { edges: [{ node: { id: 'posts/missing.json' } }] },
    present: { edges: [{ node: { id: 'posts/main.json' } }] },
  });
});

it('compares full image paths when sorted keys have the same prefix', async () => {
  const prefix = 'x'.repeat(100);
  const hero = prefix + '/hero.png';
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { image: 1 },
      schema: {
        collections: [{ ...post, fields: [{ name: 'hero', type: 'image' }] }],
      },
    },
    'posts/hero.json',
    JSON.stringify({ hero }),
    { 'posts/other.json': JSON.stringify({ hero: prefix + '/other.png' }) }
  );
  const result = await resolve({
    database,
    variables: { hero, prefix },
    query: `query($hero:String!,$prefix:String!){
    plain:postConnection(filter:{hero:{eq:$hero}}){edges{node{id}}}
    sorted:postConnection(sort:"hero",filter:{hero:{eq:$hero}}){edges{node{id}}}
    exact:postConnection(sort:"hero",filter:{hero:{eq:$prefix}}){totalCount}
  }`,
  });
  expect(result.errors).toBeUndefined();
  const match = { edges: [{ node: { id: 'posts/hero.json' } }] };
  expect(result.data).toEqual({
    plain: match,
    sorted: match,
    exact: { totalCount: 0 },
  });
});

it('lists, opens and saves a post from the barebones project', async () => {
  const fixture = (file: string) =>
    readFile(
      new URL('../../../v4/examples/barebones/' + file, import.meta.url),
      'utf8'
    );
  const input = JSON.parse(await fixture('tina/tina-lock.json'));
  const path = 'content/posts/hello-world.mdx';
  const { database, readFile: stored } = await indexDocument(
    input,
    path,
    await fixture(path),
    { 'content/pages/test.mdx': await fixture('content/pages/test.mdx') }
  );
  const query = () =>
    resolve({
      database,
      variables: {},
      query:
        '{postConnection(filter:{heroImage:{eq:"posts/llama.avif"}}){edges{node{stars}}} post(relativePath:"hello-world.mdx"){title featured heroImage stars authors{name} status seo{title description} body}}',
    });
  const before = await query();
  expect(before.errors).toBeUndefined();
  expect(before.data).toMatchObject({
    postConnection: { edges: [{ node: { stars: 4 } }] },
    post: { stars: 4, title: 'Hello World' },
  });
  const edit = await resolve({
    database,
    variables: {},
    query:
      'mutation {updatePost(relativePath:"hello-world.mdx",params:{title:"Edited"}){title}}',
  });
  expect(edit.errors).toBeUndefined();
  await database.indexContentByPaths([path]);
  expect((await query()).data?.post).toEqual({
    ...before.data?.post,
    title: 'Edited',
  });
  expect(stored()).toContain('pages: content/pages/test.mdx');
  const save = await resolve({
    database,
    variables: {
      params: {
        ...before.data?.post,
        stars: 5,
        pages: 'content/pages/test.mdx',
      },
    },
    query:
      'mutation($params:PostMutation!){updatePost(relativePath:"hello-world.mdx",params:$params){stars}}',
  });
  expect(save.errors).toBeUndefined();
  expect(stored()).toContain('stars: 5');
  await database.indexContentByPaths([path]);
  expect((await query()).data?.post).toEqual({
    ...before.data?.post,
    stars: 5,
  });
});

it('tracks, renames and removes references by rich-text list position', async () => {
  const link = {
    name: 'LinkCard',
    fields: [{ name: 'target', type: 'reference', collections: ['post'] }],
  };
  const { tinaSchema } = await buildV4GraphQL([
    {
      ...richPost,
      fields: [
        { ...notes, of: { ...notes.of, templates: [link] } },
        { name: 'title', type: 'string' },
      ],
    },
  ]);
  const data = { notes: ['First', null, '<LinkCard target="posts/a.mdx" />'] };
  const collection = tinaSchema.getCollection('post');
  const rewrite = (from: string, to: string | null) =>
    visitReferences(data, collection, tinaSchema, (ref) => {
      expect(ref.locator).toEqual([
        'notes',
        2,
        MDX_SEGMENT,
        0,
        'props',
        'target',
      ]);
      if (ref.value === from) ref.replace(to);
    });
  expect(rewrite('posts/a.mdx', 'posts/b.mdx')).toBe(true);
  expect(rewrite('posts/b.mdx', null)).toBe(true);
  expect(data.notes.slice(0, 2)).toEqual(['First', null]);
  expect(data.notes[2]).not.toContain('posts/');
});

it('reads stored Slate JSON list items alongside empty entries', async () => {
  const { schema, graphql, lookup } = await loadTinaLock({
    ...richLock,
    primitives: { 'rich-text': 1, array: 1 },
    schema: { collections: [{ ...post, fields: [notes] }] },
  });
  const field = schema.collections[0].fields[0];
  if (field.type !== 'rich-text') throw new Error('Expected rich text');
  field.parser = { type: 'slatejson' };
  const tree = {
    type: 'root',
    children: [{ type: 'p', children: [{ text: 'Hello' }] }],
  };
  const data = { notes: [tree, null] };
  const { database } = await indexDocument(
    { schema, graphql, lookup },
    'posts/article.json',
    JSON.stringify(data)
  );
  const result = await resolve({
    database,
    variables: {},
    query: '{ post(relativePath:"article.json") { notes } }',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.post).toEqual(data);
});

it('reads a configured Markdown shortcode as a component locally and from a lock', async () => {
  const match = { start: '{{<', end: '>}}', name: 'pin' };
  const templates = [
    {
      name: 'Pin',
      key: 'Pin',
      match,
      fields: [{ name: 'kind', type: 'string' }],
    },
  ];
  const collections = [
    {
      ...post,
      format: 'md',
      fields: [{ name: 'body', type: 'rich-text', isBody: true, templates }],
    },
  ];
  for (const config of [{ start: '(' }, { end: '*' }, { name: '?' }]) {
    const input = structuredClone(collections);
    Object.assign(input[0].fields[0].templates[0].match, config);
    await expect(
      loadTinaLock({
        ...lock,
        primitives: { string: 1, 'rich-text': 1 },
        schema: { collections: input },
      })
    ).rejects.toThrow(/match/);
  }
  const bracketed = structuredClone(collections);
  bracketed[0].fields[0].templates[0].match = {
    start: '[',
    end: ']',
    name: 'recent-posts',
  };
  await expect(buildV4GraphQL(bracketed)).resolves.toBeDefined();
  bracketed[0].format = 'mdx';
  await expect(buildV4GraphQL(bracketed)).rejects.toThrow(/match/);
  const local = await buildV4GraphQL(collections);
  expect(local.tinaSchema.getCollection('post').fields[0]).toMatchObject({
    templates: [{ match }],
  });
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { string: 1, 'rich-text': 1 },
      schema: { collections },
    },
    'posts/post.md',
    '---\n---\n\n{{< pin kind="featured" >}}\n'
  );
  const result = await resolve({
    database,
    variables: {},
    query: '{post(relativePath:"post.md"){body}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.post.body.children[0]).toMatchObject({
    type: 'mdxJsxFlowElement',
    name: 'Pin',
    props: { kind: 'featured' },
  });
});

it('round-trips preserved Markdown source in a v4 rich-text list', async () => {
  const source = '<Greeting message={isOpen ? "Open" : "Closed"} />';
  const templates = [
    {
      name: 'Greeting',
      inline: true,
      fields: [{ type: 'string', name: 'message' }],
    },
  ];
  const fields = [post.fields[0], { ...notes, of: { ...notes.of, templates } }];
  const { database, readFile } = await indexDocument(
    {
      ...richLock,
      primitives: { array: 1, 'rich-text': 1, string: 1 },
      schema: { collections: [{ ...post, format: 'md', fields }] },
    },
    'posts/post.md',
    "---\ntitle: Old\nnotes:\n  - '" + source + "'\n---\n"
  );
  const raw = {
    type: 'root',
    children: [
      {
        type: 'invalid_markdown',
        value: source,
        children: [{ type: 'text', text: '' }],
      },
    ],
  };
  const saved = await resolve({
    database,
    variables: { params: { notes: [raw], title: 'Edited' } },
    query:
      'mutation($params:PostMutation!){updatePost(relativePath:"post.md",params:$params){title}}',
  });
  expect(saved.errors).toBeUndefined();
  expect(yaml.safeLoad(readFile().split('---')[1])).toEqual({
    title: 'Edited',
    notes: [source],
  });
});

it.each(['md', 'mdx'])(
  'clears a v4 rich-text summary in %s front matter',
  async (format) => {
    const fields = [post.fields[0], { name: 'summary', type: 'rich-text' }];
    const { database, readFile } = await indexDocument(
      {
        ...richLock,
        primitives: { 'rich-text': 1, string: 1 },
        schema: { collections: [{ ...post, format, fields }] },
      },
      'posts/post.' + format,
      '---\ntitle: Old\nsummary: Hello\n---\n\nBody\n'
    );
    const saved = await resolve({
      database,
      variables: { path: 'post.' + format },
      query:
        'mutation($path:String!){updatePost(relativePath:$path,params:{summary:null}){title}}',
    });
    expect(saved.errors).toBeUndefined();
    expect(yaml.safeLoad(readFile().split('---')[1])).toEqual({
      title: 'Old',
      summary: null,
    });
  }
);

it('queries and updates rich-text array items independently', async () => {
  const { database, readFile } = await indexDocument(
    {
      ...richLock,
      primitives: { 'rich-text': 1, array: 1 },
      schema: { collections: [{ ...richPost, fields: [body, notes] }] },
    },
    'posts/post.mdx',
    '---\nnotes:\n  - First\n  -\n  - Second\n---\n\n<Divider />\n'
  );
  const read = () =>
    resolve({
      database,
      variables: {},
      query: '{ post(relativePath:"post.mdx") { body notes } }',
    });
  const before = await read();
  expect(before.errors).toBeUndefined();
  const paragraph = (text: string) => ({
    type: 'root',
    children: [{ type: 'p', children: [{ text }] }],
  });
  expect(before.data?.post).toMatchObject({
    body: { type: 'root', children: [{ name: 'Divider' }] },
    notes: [paragraph('First'), null, paragraph('Second')],
  });
  const changed = [paragraph('Edited'), null, paragraph('Second')];
  const save = (notes: typeof changed | null) =>
    resolve({
      database,
      variables: { params: { notes } },
      query:
        'mutation($params: PostMutation!) { updatePost(relativePath:"post.mdx",params:$params) { notes } }',
    });
  const result = await save(changed);
  expect(result.errors).toBeUndefined();
  expect(readFile()).toContain('Edited');
  expect(readFile()).toContain('Second');
  await database.indexContentByPaths(['posts/post.mdx']);
  expect((await read()).data?.post).toMatchObject({ notes: changed });
  const cleared = await save(null);
  expect(cleared.errors).toBeUndefined();
  expect(cleared.data?.updatePost).toEqual({ notes: null });
  await database.indexContentByPaths(['posts/post.mdx']);
  expect((await read()).data?.post).toMatchObject({ notes: null });
});

it.each([{}, { notes: [null, 'A', 42] }])(
  'reads legacy required rich-text lists and preserves the source on a title edit %#',
  async (initial) => {
    const validators = [{ name: 'required' }];
    const field = { ...notes, validators, of: { ...notes.of, validators } };
    const { database, readFile } = await indexDocument(
      {
        ...richLock,
        primitives: { array: 1, 'rich-text': 1, string: 1 },
        schema: {
          collections: [
            { ...post, fields: [field, { name: 'title', type: 'string' }] },
          ],
        },
      },
      'posts/article.json',
      JSON.stringify({ ...initial, title: 'Old' })
    );
    const response = await resolve({
      database,
      variables: {},
      query:
        'mutation{updatePost(relativePath:"article.json",params:{title:"Edited"}){title notes}}',
    });
    expect(response.errors).toBeUndefined();
    const empty = { type: 'root', children: [] };
    expect(response.data?.updatePost).toMatchObject({
      title: 'Edited',
      notes:
        'notes' in initial
          ? [empty, { type: 'root', children: [{ type: 'p' }] }, empty]
          : [],
    });
    expect(JSON.parse(readFile())).toEqual({ ...initial, title: 'Edited' });
  }
);

it('supports optional entries in a required rich-text list', async () => {
  const { database } = await indexDocument(
    {
      ...richLock,
      primitives: { array: 1, 'rich-text': 1 },
      schema: {
        collections: [
          {
            ...post,
            fields: [{ ...notes, validators: [{ name: 'required' }] }],
          },
        ],
      },
    },
    'posts/article.json',
    JSON.stringify({ notes: [null, 'A'] })
  );
  const result = await resolve({
    database,
    variables: {},
    query: '{ post(relativePath:"article.json") { notes } }',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.post).toMatchObject({ notes: [null, { type: 'root' }] });
});

it.each([true, false])(
  'enforces rich-text list and entry nullability before writing (required list: %s)',
  async (required) => {
    const validators = [{ name: 'required' }];
    const field = required
      ? { ...notes, validators }
      : { ...notes, of: { ...notes.of, validators } };
    const { database, readFile } = await indexDocument(
      {
        ...richLock,
        primitives: { array: 1, 'rich-text': 1, string: 1 },
        schema: {
          collections: [
            { ...post, fields: [field, { name: 'title', type: 'string' }] },
          ],
        },
      },
      'posts/article.json',
      JSON.stringify({ notes: ['A'], title: 'Old' })
    );
    const mutate = (query: string) =>
      resolve({ database, variables: {}, silenceErrors: true, query });
    const input = required ? 'null' : '[null]';
    const original = readFile();
    const invalid = [
      `mutation { updatePost(relativePath:"article.json",params:{notes:${input}}){title} }`,
      `mutation { updateDocument(collection:"post",relativePath:"article.json",params:{post:{notes:${input}}}){ ... on Post { notes } } }`,
    ];
    for (const query of invalid) {
      const result = await mutate(query);
      expect(result.errors?.[0]?.message).toMatch(
        required ? /Required list/ : /RichText!/
      );
      expect(readFile()).toBe(original);
    }
    const partial = await mutate(
      'mutation { updatePost(relativePath:"article.json",params:{title:"Edited"}){title notes} }'
    );
    expect(partial.errors).toBeUndefined();
    expect(JSON.parse(readFile())).toEqual({ notes: ['A'], title: 'Edited' });
    const valid = await mutate(
      `mutation { updatePost(relativePath:"article.json",params:{notes:${required ? '[null]' : 'null'}}){notes} }`
    );
    expect(valid.errors).toBeUndefined();
    expect(valid.data?.updatePost).toEqual({ notes: required ? [null] : null });
  }
);

it('requires content in each required rich-text entry', async () => {
  const field = {
    ...notes,
    of: { ...notes.of, validators: [{ name: 'required' }] },
  };
  const original = '---\nnotes:\n  - Old\n---\n\nBody\n';
  const { database, readFile } = await indexDocument(
    {
      ...richLock,
      primitives: { array: 1, 'rich-text': 1 },
      schema: { collections: [{ ...richPost, fields: [body, field] }] },
    },
    'posts/article.mdx',
    original
  );
  const save = (children: unknown[]) =>
    resolve({
      database,
      silenceErrors: true,
      variables: { params: { notes: [{ type: 'root', children }] } },
      query:
        'mutation($params:PostMutation!){updatePost(relativePath:"article.mdx",params:$params){notes}}',
    });
  for (const children of [
    [{ type: 'invalid_markdown', value: '' }],
    [{ type: 'invalid_markdown', value: '   ' }],
    [{ type: 'invalid_markdown' }],
    [],
    [{ type: 'p', children: [{ text: '' }] }],
    [{ type: 'p', children: [{ type: 'text', text: '' }] }],
  ]) {
    expect((await save(children)).errors?.[0].message).toMatch(
      /each item in notes/
    );
    expect(readFile()).toBe(original);
  }
  expect(
    (
      await save([
        { type: 'p', children: [{ text: 'New' }] },
        { type: 'p', children: [{ text: '' }] },
      ])
    ).errors
  ).toBeUndefined();
  expect(readFile()).toContain('New');
});

it('keeps legacy datetime sort keys through incremental indexing and deletion', async () => {
  const path = 'posts/legacy.json';
  const date = '2024-06-30T12:00:00+0200';
  const {
    graphQLSchema: graphql,
    tinaSchema,
    lookup,
  } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: {
        collections: [
          {
            name: 'post',
            path: 'posts',
            format: 'json',
            fields: [
              { name: 'date', type: 'datetime' },
              { name: 'dates', type: 'datetime', list: true },
            ],
          },
        ],
      },
    },
  });
  const { database } = await indexDocument(
    { schema: tinaSchema.schema, graphql, lookup },
    path,
    JSON.stringify({ date, dates: [date] })
  );
  const keys = async (collection: string, sort: string) =>
    database
      .contentLevel!.sublevel(collection, SUBLEVEL_OPTIONS)
      .sublevel(sort, SUBLEVEL_OPTIONS)
      .keys()
      .all();
  const check = async () => {
    for (const sort of ['date', 'dates']) {
      for (const collection of ['post', `post_${FOLDER_ROOT}`])
        expect(await keys(collection, sort)).toEqual([
          date + INDEX_KEY_FIELD_SEPARATOR + path,
        ]);
      const result = await resolve({
        database,
        variables: {
          date: sort === 'date' ? date : '2024-06-30T10:00:00.000Z',
        },
        query: `query($date:String!) { postConnection(sort:"${sort}",filter:{${sort}:{eq:$date}}){totalCount} }`,
      });
      expect(result.errors).toBeUndefined();
      expect(result.data?.postConnection).toEqual({ totalCount: 1 });
    }
  };
  await check();
  await database.indexContentByPaths([path]);
  await check();
  await database.deleteContentByPaths([path]);
  for (const sort of ['date', 'dates'])
    for (const collection of ['post', `post_${FOLDER_ROOT}`])
      expect(await keys(collection, sort)).toEqual([]);
});

it('replaces the YAML datetime list sort entry on update', async () => {
  const fields = [
    { name: 'dates', type: 'array', of: { name: 'date', type: 'datetime' } },
  ];
  const path = 'posts/dates.yaml';
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: { array: 1, datetime: 1 },
      schema: { collections: [{ ...post, format: 'yaml', fields }] },
    },
    path,
    'dates: [2026-04-01, 2026-04-02]\n'
  );
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation {updatePost(relativePath:"dates.yaml",params:{dates:["2026-04-03"]}){dates}}',
  });
  expect(saved.errors).toBeUndefined();
  const result = await resolve({
    database,
    variables: {},
    query: '{postConnection(sort:"dates"){totalCount}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.postConnection).toEqual({ totalCount: 1 });
});

it('saves, reindexes and filters datetime arrays', async () => {
  const dates = {
    name: 'dates',
    type: 'array',
    of: { name: 'date', type: 'datetime' },
  };
  const { database, readFile } = await indexDocument(
    {
      version: 5,
      primitives: { array: 1, datetime: 1 },
      schema: { collections: [{ ...post, fields: [dates] }] },
    },
    'posts/dates.json',
    '{"dates":[]}'
  );
  const save = (dates: string[] | null) =>
    resolve({
      database,
      variables: { params: { dates } },
      silenceErrors: true,
      query:
        'mutation($params: PostMutation!) { updatePost(relativePath:"dates.json",params:$params) { dates } }',
    });
  const first = '2025-05-03T12:30:00.000Z';
  const second = '2024-06-30T10:00:00.000Z';
  const matchingDates = async (sort?: string, date = second) => {
    const result = await resolve({
      database,
      variables: { sort, date },
      silenceErrors: true,
      query:
        'query($sort:String, $date:String!) { postConnection(sort:$sort, filter:{ dates:{eq:$date} }) { totalCount } }',
    });
    expect(result.errors).toBeUndefined();
    return result.data?.postConnection;
  };
  vi.stubEnv('TZ', 'Australia/Sydney');
  onTestFinished(() => vi.unstubAllEnvs());
  for (const [input, values] of [
    [[first], [first]],
    [['Sat, 03 May 2025 12:30:00 GMT'], [first]],
    [['Sat May 03 2025 22:30:00 GMT+1000'], [first]],
    [['2024-06-30T12:00:00+0200'], [second]],
    [
      ['2025-05-03T12:30', '2024-06-30T12:00:00+02:00'],
      [first, second],
    ],
    [[], []],
  ]) {
    const result = await save(input);
    expect(result.errors).toBeUndefined();
    expect(result.data?.updatePost).toEqual({ dates: values });
    expect(JSON.parse(readFile()).dates).toEqual(values);
    await database.indexContentByPaths(['posts/dates.json']);
    const read = await resolve({
      database,
      variables: {},
      query: '{ post(relativePath:"dates.json") { dates } }',
    });
    expect(read.data?.post).toEqual({ dates: values });
    if (values.length === 2) {
      expect(await matchingDates()).toEqual({ totalCount: 1 });
      expect(await matchingDates('dates')).toEqual({ totalCount: 1 });
    }
  }
  expect((await save(['2026'])).errors).toBeUndefined();
  expect(await matchingDates('dates', '2026')).toEqual({ totalCount: 1 });
  expect(await matchingDates(undefined, '2026')).toEqual({ totalCount: 1 });
  const cleared = await save(null);
  expect(cleared.errors).toBeUndefined();
  expect(cleared.data?.updatePost).toEqual({ dates: null });
  expect(JSON.parse(readFile()).dates ?? null).toBeNull();
  await database.indexContentByPaths(['posts/dates.json']);
  expect(await matchingDates()).toEqual({ totalCount: 0 });
  const previous = readFile();
  expect((await save([first, 'not-a-date'])).errors).toBeDefined();
  expect(readFile()).toBe(previous);
});

it.each([false, true])(
  'keeps a templated rich-text list on partial updates (required: %s)',
  async (required) => {
    const fields = [
      { name: 'title', type: 'string' },
      { ...notes, validators: required ? [{ name: 'required' }] : [] },
    ];
    const initial = {
      _template: 'article',
      title: 'Before',
      notes: ['**Keep**'],
    };
    const { database, readFile } = await indexDocument(
      {
        version: 5,
        primitives: { string: 1, array: 1, 'rich-text': 1 },
        schema: {
          collections: [
            {
              name: 'post',
              path: 'posts',
              format: 'json',
              templates: [{ name: 'article', fields }],
            },
          ],
        },
      },
      'posts/post.json',
      JSON.stringify(initial)
    );
    const duplicate = await resolve({
      database,
      variables: {},
      silenceErrors: true,
      query:
        'mutation { createPost(relativePath:"post.json",params:{article:{title:"Replacement",notes:[{type:"root",children:[{type:"p",children:[{text:"Text"}]}]}]}}){__typename} }',
    });
    expect(duplicate.errors?.[0].message).toMatch(/already exists/);
    expect(JSON.parse(readFile())).toEqual(initial);
    for (const [title, query] of [
      [
        'First',
        'mutation { updatePost(relativePath:"post.json",params:{article:{title:"First"}}){ __typename } }',
      ],
      [
        'Second',
        'mutation { updateDocument(collection:"post",relativePath:"post.json",params:{post:{article:{title:"Second"}}}){ __typename } }',
      ],
    ]) {
      const result = await resolve({
        database,
        variables: {},
        query,
        silenceErrors: true,
      });
      expect(result.errors).toBeUndefined();
      expect(JSON.parse(readFile())).toEqual({ ...initial, title });
      expect(Object.keys(JSON.parse(readFile()))).toEqual(Object.keys(initial));
    }
  }
);

const indexDates = (required: boolean) => {
  const dates = {
    name: 'dates',
    type: 'array',
    validators: required ? [{ name: 'required' }] : [],
    of: { name: 'date', type: 'datetime' },
  };
  return indexDocument(
    {
      version: 5,
      primitives: { array: 1, datetime: 1, string: 1 },
      schema: {
        collections: [
          { ...post, fields: [{ name: 'title', type: 'string' }, dates] },
        ],
      },
    },
    'posts/dates.json',
    JSON.stringify({ title: 'Dates', dates: [null, '2026-04-03'] })
  );
};

it('skips null datetime entries with and without an explicit sort', async () => {
  const { database } = await indexDates(true);
  for (const sort of [undefined, 'dates']) {
    for (const [date, totalCount] of [
      ['1970-01-01', 0],
      ['2026-04-03', 1],
    ] as const) {
      const result = await resolve({
        database,
        variables: { sort, date },
        query:
          'query($sort:String, $date:String!) { postConnection(sort:$sort, filter:{ dates:{eq:$date} }) { totalCount } }',
      });
      expect(result.errors).toBeUndefined();
      expect(result.data?.postConnection).toEqual({ totalCount });
    }
  }
});

it.each([
  'updatePost(relativePath:"dates.json",params:$params)',
  'updateDocument(collection:"post",relativePath:"dates.json",params:{post:$params})',
])('round-trips nullable datetime entries through %s', async (mutation) => {
  const { database, readFile } = await indexDates(false);
  const read = async () =>
    resolve({
      database,
      variables: {},
      query: '{ post(relativePath:"dates.json") { title dates } }',
    });
  const original = await read();
  expect(original.data?.post).toMatchObject({ dates: [null, '2026-04-03'] });
  const result = await resolve({
    database,
    variables: { params: { ...original.data?.post, title: 'Edited' } },
    query: `mutation($params: PostMutation!) { saved: ${mutation} { ... on Post { title dates } } }`,
    silenceErrors: true,
  });
  const expected = {
    title: 'Edited',
    dates: [null, '2026-04-03T00:00:00.000Z'],
  };
  expect(result.errors).toBeUndefined();
  expect(result.data?.saved).toEqual(expected);
  expect(JSON.parse(readFile())).toMatchObject(expected);
  await database.indexContentByPaths(['posts/dates.json']);
  expect((await read()).data?.post).toEqual(expected);
});

it.each([
  'updatePost(relativePath:"dates.json",params:$params)',
  'updateDocument(collection:"post",relativePath:"dates.json",params:{post:$params})',
])(
  'checks list and item requirements independently through %s',
  async (mutation) => {
    const validators = [{ name: 'required' }];
    const date = { name: 'date', type: 'datetime' };
    const tag = { name: 'tag', type: 'string' };
    const fields = [
      ...['number', 'boolean', 'image'].flatMap((type) => {
        const item = { name: 'value', type };
        return [
          { name: type + 'Items', type: 'array', of: { ...item, validators } },
          { name: type + 'List', type: 'array', of: item, validators },
        ];
      }),
      { name: 'tags', type: 'array', of: { ...tag, validators } },
      { name: 'requiredTags', type: 'array', of: tag, validators },
      { name: 'title', type: 'string' },
      { ...notes, validators },
      { name: 'dates', type: 'array', of: date, validators },
      { name: 'optionalDates', type: 'array', of: { ...date, validators } },
    ];
    const original = JSON.stringify({
      title: 'Old',
      numberList: [0, null],
      booleanList: [false, null],
      imageList: ['a.png', null],
      tags: ['news'],
      requiredTags: [null, 'news'],
      notes: ['Hello'],
      dates: ['2026-04-03'],
    });
    const { database, readFile } = await indexDocument(
      {
        version: 5,
        primitives: {
          array: 1,
          number: 1,
          boolean: 1,
          image: 1,
          datetime: 1,
          string: 1,
          'rich-text': 1,
        },
        schema: { collections: [{ ...post, fields }] },
      },
      'posts/dates.json',
      original
    );
    const save = (params: Record<string, unknown>) =>
      resolve({
        database,
        variables: { params },
        query: `mutation($params: PostMutation!) { saved: ${mutation} { ... on Post { title dates tags requiredTags numberList booleanList imageList numberItems booleanItems imageItems } } }`,
        silenceErrors: true,
      });
    for (const [params, reason] of [
      [
        { optionalDates: [null, '2026-04-03'] },
        /optionalDates.*not to be null/,
      ],
      [{ numberItems: [1, null] }, /numberItems.*not to be null/],
      [{ booleanItems: [true, null] }, /booleanItems.*not to be null/],
      [{ imageItems: ['a.png', null] }, /imageItems.*not to be null/],
      [{ numberList: [] }, /Required list: numberList/],
      [{ booleanList: [] }, /Required list: booleanList/],
      [{ imageList: [] }, /Required list: imageList/],
      [{ tags: ['news', null] }, /tags.*not to be null/],
      [{ tags: [''] }, /each item in tags/],
      [{ requiredTags: [] }, /Required list: requiredTags/],
      [{ dates: null }, /Required list: dates/],
      [{ dates: [] }, /Required list: dates/],
      [{ notes: [] }, /Required list: notes/],
    ] as const) {
      expect((await save(params)).errors?.[0].message).toMatch(reason);
      expect(readFile()).toBe(original);
    }
    expect((await save({ title: 'Edited' })).errors).toBeUndefined();
    expect(JSON.parse(readFile())).toEqual({
      ...JSON.parse(original),
      title: 'Edited',
    });
    const saved = await save({
      dates: [null, '2026-04-03'],
      optionalDates: [],
      numberItems: [0],
      booleanItems: [false],
      imageItems: [],
      numberList: [null, 1],
      booleanList: [null, true],
      imageList: [null, 'b.png'],
      tags: [],
      requiredTags: ['edited', null],
    });
    expect(saved.errors).toBeUndefined();
    expect(saved.data?.saved).toMatchObject({
      numberItems: [0],
      booleanItems: [false],
      imageItems: [],
      numberList: [null, 1],
      booleanList: [null, true],
      imageList: [null, 'b.png'],
      tags: [],
      requiredTags: ['edited', null],
      dates: [null, '2026-04-03T00:00:00.000Z'],
    });
    expect(JSON.parse(readFile()).optionalDates).toEqual([]);
  }
);

it.each([
  'updatePost(relativePath:"lists.json",params:$params)',
  'updateDocument(collection:"post",relativePath:"lists.json",params:{post:$params})',
])(
  'checks required reference and object arrays through %s',
  async (mutation) => {
    const validators = [{ name: 'required' }];
    const fields = [
      post.fields[0],
      { ...post.fields[3], validators },
      { ...post.fields[4], validators },
      {
        name: 'related',
        type: 'array',
        validators,
        of: {
          name: 'target',
          type: 'reference',
          collections: ['post'],
          validators,
        },
      },
    ];
    const original = {
      title: 'Old',
      authors: [{ score: 0 }],
      blocks: [{ _template: 'hero', title: 'Hi' }],
      related: ['posts/lists.json'],
    };
    const { database, readFile } = await indexDocument(
      {
        ...lock,
        primitives: { ...lock.primitives, reference: 1, number: 1 },
        schema: { collections: [{ ...post, fields }] },
      },
      'posts/lists.json',
      JSON.stringify(original)
    );
    const save = (params: Record<string, unknown>) =>
      resolve({
        database,
        variables: { params },
        silenceErrors: true,
        query: `mutation($params: PostMutation!) { saved: ${mutation} { ... on Post { title } } }`,
      });
    for (const name of ['related', 'authors', 'blocks']) {
      for (const value of [[], null]) {
        expect((await save({ [name]: value })).errors?.[0].message).toContain(
          'Required list: ' + name
        );
        expect(readFile()).toBe(JSON.stringify(original));
      }
    }
    expect((await save({ related: [null] })).errors?.[0].message).toMatch(
      /related.*not to be null/
    );
    expect((await save({ title: 'New' })).errors).toBeUndefined();
    expect(JSON.parse(readFile())).toEqual({ ...original, title: 'New' });
  }
);

it('distinguishes null list entries from zero and false in collection filters', async () => {
  const fields = [
    { name: 'scores', type: 'array', of: { name: 'score', type: 'number' } },
    { name: 'flags', type: 'array', of: { name: 'flag', type: 'boolean' } },
  ];
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { array: 1, number: 1, boolean: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/null.json',
    JSON.stringify({ scores: [null, 1], flags: [null, true] }),
    {
      'posts/match.json': JSON.stringify({
        scores: [1, 0],
        flags: [true, false],
      }),
    }
  );
  const result = await resolve({
    database,
    variables: {},
    query: `{
    sortedScores:postConnection(sort:"scores",filter:{scores:{eq:0}}){edges{node{id}}}
    sortedFlags:postConnection(sort:"flags",filter:{flags:{eq:false}}){edges{node{id}}}
    scores:postConnection(filter:{scores:{eq:0}}){edges{node{id}}}
    flags:postConnection(filter:{flags:{eq:false}}){edges{node{id}}}
  }`,
  });
  expect(result.errors).toBeUndefined();
  const match = { edges: [{ node: { id: 'posts/match.json' } }] };
  expect(result.data).toEqual({
    scores: match,
    flags: match,
    sortedScores: match,
    sortedFlags: match,
  });
});

it('filters by the submitted reference target before counting and paging', async () => {
  const title = { name: 'title', type: 'string' };
  const target = {
    name: 'target',
    type: 'reference',
    collections: ['page', 'author'],
  };
  const fields = [
    { name: 'related', type: 'array', of: target },
    { ...target, name: 'writer' },
  ];
  const collections = [
    { ...post, fields },
    { name: 'page', path: 'pages', format: 'json', fields: [notes] },
    {
      name: 'author',
      path: 'authors',
      format: 'json',
      fields: [title, { name: 'score', type: 'number' }],
    },
  ];
  const ada = 'authors/ada.json';
  const other = 'authors/other.json';
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: {
        number: 1,
        array: 1,
        reference: 1,
        string: 1,
        'rich-text': 1,
      },
      schema: { collections },
    },
    'posts/main.json',
    JSON.stringify({ related: [other, ada, ada], writer: ada }),
    {
      [ada]: '{"title":"Ada","score":-1}',
      [other]: '{"title":"Other"}',
      'posts/other.json': JSON.stringify({ related: [other], writer: other }),
    }
  );
  const query = vi.spyOn(database, 'query');
  const result = await resolve({
    database,
    variables: {},
    silenceErrors: true,
    query: `{
    post(relativePath:"main.json"){
      related(first:1,filter:{author:{title:{eq:"Ada"}}}){
        totalCount pageInfo{hasNextPage} edges{node{... on Author{title}}}
      }
    }
    matching:postConnection(filter:{related:{author:{title:{eq:"Ada"}}}}){edges{node{id}}}
    negative:postConnection(filter:{writer:{author:{score:{eq:-1}}}}){edges{node{id}}}
    writer:postConnection(filter:{writer:{author:{title:{eq:"Ada"}}}}){edges{node{id}}}
  }`,
  });
  expect(result.errors).toBeUndefined();
  const match = { edges: [{ node: { id: 'posts/main.json' } }] };
  expect(result.data).toEqual({
    post: {
      related: {
        totalCount: 2,
        pageInfo: { hasNextPage: true },
        edges: [{ node: { title: 'Ada' } }],
      },
    },
    matching: match,
    writer: match,
    negative: match,
  });
  expect(query).toHaveBeenCalledWith(
    expect.objectContaining({ collection: 'author', sort: 'title' }),
    expect.any(Function)
  );
  query.mockClear();
  const list = () =>
    resolve({
      database,
      variables: {},
      query:
        '{postConnection{edges{node{related(first:1,filter:{author:{score:{gte:-1}}}){totalCount}}}}}',
    });
  for (const count of [1, 2]) {
    const response = await list();
    expect(response.errors).toBeUndefined();
    expect(
      response.data?.postConnection.edges.map(
        (edge) => edge.node.related.totalCount
      )
    ).toEqual([2, 0]);
    expect(
      query.mock.calls.filter(([options]) => options.collection === 'author')
    ).toHaveLength(count);
  }
});

it('matches the referenced template before counting and paging', async () => {
  const fields = [{ name: 'title', type: 'string' }];
  const page = {
    name: 'page',
    path: 'pages',
    format: 'json',
    templates: [
      {
        name: 'article',
        fields: [...fields, { name: 'subtitle', type: 'string' }],
      },
      { name: 'gallery', fields },
    ],
  };
  const related = {
    name: 'related',
    type: 'array',
    of: { name: 'target', type: 'reference', collections: ['page'] },
  };
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: { array: 1, reference: 1, string: 1 },
      schema: { collections: [{ ...post, fields: [related] }, page] },
    },
    'posts/main.json',
    JSON.stringify({ related: ['pages/gallery.json', 'pages/article.json'] }),
    {
      'pages/z.json': JSON.stringify({ _template: 'gallery', title: 'Alpha' }),
      'pages/no-title.json': JSON.stringify({
        _template: 'article',
        subtitle: 'Other',
      }),
      'pages/gallery.json': JSON.stringify({
        _template: 'gallery',
        title: 'Welcome',
      }),
      'pages/article.json': JSON.stringify({
        _template: 'article',
        title: 'Welcome',
      }),
    }
  );
  const result = await resolve({
    database,
    variables: {},
    query: `{
    mixed:pageConnection(first:2,sort:"title",filter:{article:{title:{exists:false}},gallery:{title:{exists:true}}}){pageInfo{endCursor hasNextPage} edges{node{... on PageGallery{title}}}}
    selected:pageConnection(first:1,filter:{article:{title:{eq:"Welcome"}},gallery:{title:{eq:"Other"}}}){edges{node{__typename}}}
    pageConnection(filter:{article:{subtitle:{exists:false}}}){edges{node{__typename}}}
    post(relativePath:"main.json"){
      related(first:1,filter:{page:{article:{title:{eq:"Welcome"}}}}){
        totalCount pageInfo{hasNextPage} edges{node{__typename}}
      }
      both:related(filter:{page:{article:{title:{eq:"Welcome"}},gallery:{title:{eq:"Other"}}}}){totalCount}
    }
  }`,
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.mixed.edges.map((edge) => edge.node.title)).toEqual([
    undefined,
    'Alpha',
  ]);
  expect(result.data?.mixed.pageInfo.hasNextPage).toBe(true);
  const next = await resolve({
    database,
    variables: { after: result.data?.mixed.pageInfo.endCursor },
    query:
      'query($after:String!){pageConnection(after:$after,sort:"title",filter:{article:{title:{exists:false}},gallery:{title:{exists:true}}}){edges{node{... on PageGallery{title}}}}}',
  });
  expect(next.errors).toBeUndefined();
  expect(next.data?.pageConnection.edges).toEqual([
    { node: { title: 'Welcome' } },
  ]);
  expect(result.data?.selected).toEqual(result.data?.pageConnection);
  expect(result.data?.pageConnection).toEqual({
    edges: [{ node: { __typename: 'PageArticle' } }],
  });
  expect(result.data?.post).toEqual({
    related: {
      totalCount: 1,
      pageInfo: { hasNextPage: false },
      edges: [{ node: { __typename: 'PageArticle' } }],
    },
    both: { totalCount: 1 },
  });
  await database.contentLevel
    .sublevel(CONTENT_ROOT_PREFIX, SUBLEVEL_OPTIONS)
    .del('pages/z.json');
  const remaining = await resolve({
    database,
    variables: {},
    query:
      '{pageConnection(sort:"title",filter:{gallery:{title:{exists:true}}}){edges{node{... on PageGallery{title}}}}}',
  });
  expect(remaining.errors).toBeUndefined();
  expect(remaining.data?.pageConnection.edges).toEqual([
    { node: { title: 'Welcome' } },
  ]);
});

it('reads missing required v4 lists before and after partial edits', async () => {
  const types = ['string', 'datetime', 'boolean', 'number', 'image'];
  const fields = [
    post.fields[0],
    ...types.map((type) => ({
      name: type + 'List',
      type: 'array',
      validators: [{ name: 'required' }],
      of: { name: 'item', type },
    })),
  ];
  const { database, readFile } = await indexDocument(
    {
      ...lock,
      primitives: {
        ...lock.primitives,
        datetime: 1,
        boolean: 1,
        number: 1,
        image: 1,
      },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/main.json',
    '{"title":"Old"}'
  );
  const selection = types.map((type) => type + 'List').join(' ');
  for (const query of [
    `{doc:post(relativePath:"main.json"){${selection}}}`,
    `mutation{doc:updatePost(relativePath:"main.json",params:{title:"New"}){${selection}}}`,
    `mutation{doc:updateDocument(collection:"post",relativePath:"main.json",params:{post:{title:"Edited"}}){...on Post{${selection}}}}`,
  ]) {
    const result = await resolve({ database, variables: {}, query });
    expect(result.errors).toBeUndefined();
    expect(result.data?.doc).toEqual(
      Object.fromEntries(types.map((type) => [type + 'List', []]))
    );
  }
  expect(JSON.parse(readFile())).toEqual({ title: 'Edited' });
});

it('sorts matching Markdown posts by their stored body', async () => {
  const fields = [
    post.fields[0],
    { name: 'body', type: 'string', isBody: true },
  ];
  const { database } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, format: 'md', fields }] } },
    'posts/main.md',
    '---\ntitle: Z\n---\nHello\n',
    { 'posts/other.md': '---\ntitle: A\n---\nBye\n' }
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{postConnection(sort:"body",filter:{body:{exists:true}}){totalCount edges{node{title}}}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data?.postConnection).toEqual({
    totalCount: 2,
    edges: [{ node: { title: 'A' } }, { node: { title: 'Z' } }],
  });
});

it('checks required v4 fields against submitted values', async () => {
  const fields = [{ ...post.fields[0], name: 'toString' }];
  const { database, readFile } = await indexDocument(
    { ...lock, schema: { collections: [{ ...post, fields }] } },
    'posts/main.json',
    '{}'
  );
  const result = await resolve({
    database,
    variables: {},
    query: 'mutation{createPost(relativePath:"new.json",params:{}){id}}',
  });
  expect(result.errors?.[0].message).toMatch(/required/i);
  expect(readFile()).toBe('{}');
});

it('compares custom numeric values at their stored precision', async () => {
  const fields = [{ name: 'score', type: 'rating', storageType: 'number' }];
  const { database } = await indexDocument(
    {
      ...lock,
      primitives: { rating: 1 },
      schema: { collections: [{ ...post, fields }] },
    },
    'posts/main.json',
    '{"score":1.2341}'
  );
  const result = await resolve({
    database,
    variables: {},
    query:
      '{exact:postConnection(sort:"score",filter:{score:{eq:1.2341}}){totalCount} rounded:postConnection(sort:"score",filter:{score:{eq:1.234}}){totalCount}}',
  });
  expect(result.errors).toBeUndefined();
  expect(result.data).toEqual({
    exact: { totalCount: 1 },
    rounded: { totalCount: 0 },
  });
});

it.each([true, false])(
  'sorts v3 Markdown by each template’s body storage (article first: %s)',
  async (articleFirst) => {
    const template = (name: string, isBody: boolean) => ({
      name,
      label: name,
      fields: [{ name: 'body', type: 'string' as const, isBody }],
    });
    const templates = [template('article', true), template('gallery', false)];
    const {
      tinaSchema,
      graphQLSchema: graphql,
      lookup,
    } = await buildDotTinaFiles({
      config: {
        build: { publicFolder: 'public', outputFolder: 'admin' },
        schema: {
          collections: [
            {
              name: 'page',
              path: 'pages',
              format: 'md',
              templates: articleFirst ? templates : templates.reverse(),
            },
          ],
        },
      },
    });
    const { database } = await indexDocument(
      { schema: tinaSchema.schema, graphql, lookup },
      'pages/a.md',
      '---\n_template: gallery\nbody: Zebra\n---\n',
      {
        'pages/b.md': '---\n_template: gallery\nbody: Apple\n---\n',
        'pages/c.md': '---\n_template: article\n---\nPear\n',
      }
    );
    const result = await resolve({
      database,
      variables: {},
      query:
        '{pageConnection(sort:"body"){edges{node{...on PageGallery{body} ...on PageArticle{body}}}}}',
    });
    expect(result.errors).toBeUndefined();
    expect(
      result.data?.pageConnection.edges.map(({ node }) => node.body.trim())
    ).toEqual(['Apple', 'Pear', 'Zebra']);
  }
);

async function indexV3(
  collections: any[],
  path: string,
  raw: string,
  targets: Record<string, string> = {}
) {
  const { tinaSchema, graphQLSchema, lookup } = await buildDotTinaFiles({
    config: {
      build: { publicFolder: 'public', outputFolder: 'admin' },
      schema: { collections },
    },
  });
  const indexed = await indexDocument(
    { schema: tinaSchema.schema, graphql: graphQLSchema, lookup },
    path,
    raw,
    targets
  );
  const run = async (
    query: string,
    variables: Record<string, unknown> = {}
  ) => {
    const result = await resolve({
      database: indexed.database,
      query,
      variables,
    });
    expect(result.errors).toBeUndefined();
    return result.data;
  };
  return { ...indexed, run };
}

const datetime = { name: 'date', type: 'datetime' };
const datetimeList = { name: 'dates', type: 'datetime', list: true };
const newYear = '2024-01-01T00:00:00.000Z';
const newYearMs = '1704067200000';

it.each([
  ['eq', { eq: newYearMs }, 1],
  ['ISO eq', { eq: newYear }, 1],
  ['before', { before: '1704067200001' }, 1],
  ['ISO before', { before: '2024-01-01T00:00:00.001Z' }, 1],
  ['after', { after: '1704067200001' }, 0],
  ['ISO after', { after: '2024-01-01T00:00:00.001Z' }, 0],
  ['in', { in: [newYearMs] }, 1],
  ['range', { after: '1704067199999', before: '1704067200001' }, 1],
  ['year eq', { eq: '2024' }, 0],
])(
  'reads numeric strings as milliseconds in v3 date list %s filters',
  async (_, filter, totalCount) => {
    const { run } = await indexV3(
      [{ name: 'post', path: 'posts', format: 'json', fields: [datetimeList] }],
      'posts/a.json',
      JSON.stringify({ dates: [newYear] })
    );
    for (const sort of [undefined, 'dates'])
      expect(
        await run(
          'query($sort:String,$filter:PostFilter){postConnection(sort:$sort,filter:$filter){totalCount}}',
          { sort, filter: { dates: filter } }
        )
      ).toEqual({ postConnection: { totalCount } });
  }
);

it.each([
  ['a stored millisecond string', [newYearMs], newYear],
  ['a stored number', [Number(newYearMs)], newYearMs],
  ['a later list item', ['2023-05-05T00:00:00.000Z', newYear], newYearMs],
  ['GMT date text', ['Mon, 01 Jan 2024 00:00:00 GMT'], newYear],
])('matches v3 date lists holding %s', async (_, dates, eq) => {
  const { run } = await indexV3(
    [{ name: 'post', path: 'posts', format: 'json', fields: [datetimeList] }],
    'posts/a.json',
    JSON.stringify({ dates })
  );
  for (const sort of [undefined, 'dates'])
    expect(
      await run(
        'query($sort:String,$eq:String){postConnection(sort:$sort,filter:{dates:{eq:$eq}}){totalCount}}',
        { sort, eq }
      )
    ).toEqual({ postConnection: { totalCount: 1 } });
});

it('keeps v3 scalar date filters on millisecond strings', async () => {
  const { run } = await indexV3(
    [{ name: 'post', path: 'posts', format: 'json', fields: [datetime] }],
    'posts/a.json',
    JSON.stringify({ date: newYear })
  );
  for (const sort of [undefined, 'date'])
    for (const [filter, totalCount] of [
      [{ eq: newYearMs }, 1],
      [{ before: '1704067200001' }, 1],
      [{ after: '1704067200001' }, 0],
    ] as const)
      expect(
        await run(
          'query($sort:String,$filter:PostFilter){postConnection(sort:$sort,filter:$filter){totalCount}}',
          { sort, filter: { date: filter } }
        )
      ).toEqual({ postConnection: { totalCount } });
});

it('reads millisecond strings in templated v3 date list filters', async () => {
  const { run } = await indexV3(
    [
      {
        name: 'page',
        path: 'pages',
        format: 'json',
        templates: [
          { name: 'event', label: 'Event', fields: [datetimeList] },
          { name: 'note', label: 'Note', fields: [datetimeList] },
        ],
      },
    ],
    'pages/a.json',
    JSON.stringify({ _template: 'event', dates: [newYear] })
  );
  for (const sort of [undefined, 'dates'])
    expect(
      await run(
        `query($sort:String){pageConnection(sort:$sort,filter:{event:{dates:{eq:"${newYearMs}"}}}){totalCount}}`,
        { sort }
      )
    ).toEqual({ pageConnection: { totalCount: 1 } });
});

it('reads millisecond strings when filtering through a v3 reference', async () => {
  const { run } = await indexV3(
    [
      {
        name: 'post',
        path: 'posts',
        format: 'json',
        fields: [{ name: 'event', type: 'reference', collections: ['event'] }],
      },
      { name: 'event', path: 'events', format: 'json', fields: [datetimeList] },
    ],
    'posts/a.json',
    JSON.stringify({ event: 'events/a.json' }),
    { 'events/a.json': JSON.stringify({ dates: [newYear] }) }
  );
  expect(
    await run(
      `{postConnection(filter:{event:{event:{dates:{eq:"${newYearMs}"}}}}){totalCount}}`
    )
  ).toEqual({ postConnection: { totalCount: 1 } });
});

it('matches a v4 scalar year', async () => {
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: { datetime: 1 },
      schema: {
        collections: [{ ...post, fields: [datetime] }],
      },
    },
    'posts/a.json',
    '{}'
  );
  const saved = await resolve({
    database,
    variables: {},
    query:
      'mutation{updatePost(relativePath:"a.json",params:{date:"2026"}){date}}',
  });
  expect(saved.errors).toBeUndefined();
  for (const sort of [undefined, 'date']) {
    const result = await resolve({
      database,
      variables: { sort },
      query:
        'query($sort:String){postConnection(sort:$sort,filter:{date:{eq:"2026"}}){totalCount}}',
    });
    expect(result.data?.postConnection).toEqual({ totalCount: 1 });
  }
});

const stringBody = { name: 'body', type: 'string', isBody: true };
const title = { name: 'title', type: 'string' };
const markdown = (title: string, body: string, eol = '\n') =>
  ['---', `title: ${title}`, '---', body].join(eol);

async function indexBodies(
  bodies: Record<string, string>,
  { format = 'md', eol = '\n' } = {}
) {
  const [[path, raw], ...rest] = Object.entries(bodies).map(
    ([name, body]) =>
      [`posts/${name}.${format}`, markdown(name, body, eol)] as const
  );
  const indexed = await indexV3(
    [
      {
        name: 'post',
        path: 'posts',
        format,
        fields: [title, stringBody],
        indexes: [
          { name: 'byBody', fields: [{ name: 'body' }, { name: 'title' }] },
        ],
      },
    ],
    path,
    raw,
    Object.fromEntries(rest)
  );
  return { ...indexed, path };
}

const orderQuery = '{postConnection(sort:"body"){edges{node{_sys{filename}}}}}';
const filenames = (data: any) =>
  data.postConnection.edges.map(({ node }) => node._sys.filename);
const update =
  'mutation($path:String!,$params:PostMutation!){updatePost(relativePath:$path,params:$params){body}}';
const read = 'query($path:String!){post(relativePath:$path){body}}';

// The saved document is the first entry, the only one the test bridge rewrites.
it.each([
  {
    name: 'its current body',
    bodies: { b: 'Pear\n', c: 'Apple\n', a: 'Zebra\n' },
    order: ['c', 'b', 'a'],
  },
  {
    name: 'no final line break',
    bodies: { b: 'Pear\n', c: 'Apple\n', a: 'Zebra\n' },
    order: ['c', 'b', 'a'],
    submit: 'Pear',
  },
  {
    name: 'a longer body starting with the same line',
    bodies: { b: 'Pear\n', a: 'Pear\nx\n' },
    order: ['a', 'b'],
    submit: 'Pear',
  },
  {
    name: 'an empty body',
    bodies: { b: '', a: 'Apple\n' },
    order: ['b', 'a'],
  },
  {
    name: 'CRLF line endings',
    bodies: { b: 'Pear\r\n', c: 'Apple\r\n', a: 'Zebra\r\n' },
    order: ['c', 'b', 'a'],
    format: 'mdx',
    eol: '\r\n',
  },
  {
    name: 'a difference at the 100th character',
    bodies: { b: `${'x'.repeat(99)}b\n`, a: `${'x'.repeat(99)}a\n` },
    order: ['a', 'b'],
  },
])(
  'keeps the body sort place after saving $name and reindexing',
  async ({ bodies, order, submit, format = 'md', eol }) => {
    const { database, run, path } = await indexBodies(bodies, { format, eol });
    const relativePath = path.slice('posts/'.length);
    expect(filenames(await run(orderQuery))).toEqual(order);
    for (let round = 0; round < 2; round++) {
      const current = await run(read, { path: relativePath });
      await run(update, {
        path: relativePath,
        params: { title: 'b', body: submit ?? current.post.body },
      });
      expect(filenames(await run(orderQuery))).toEqual(order);
      await database.indexContentByPaths([path]);
      expect(filenames(await run(orderQuery))).toEqual(order);
    }
  }
);

it.each([
  ['its current body', undefined],
  ['no final line break', 'Pear'],
])('keeps the v4 body sort place after saving %s', async (_, submit) => {
  const path = 'posts/b.md';
  const { database } = await indexDocument(
    {
      version: 5,
      primitives: { string: 1 },
      schema: {
        collections: [{ ...post, format: 'md', fields: [title, stringBody] }],
      },
    },
    path,
    markdown('b', 'Pear\n'),
    {
      'posts/c.md': markdown('c', 'Apple\n'),
      'posts/a.md': markdown('a', 'Zebra\n'),
    }
  );
  const run = async (query: string, variables = {}) => {
    const result = await resolve({ database, query, variables });
    expect(result.errors).toBeUndefined();
    return result.data as any;
  };
  const current = await run(read, { path: 'b.md' });
  await run(update, {
    path: 'b.md',
    params: { title: 'b', body: submit ?? current.post.body },
  });
  expect(filenames(await run(orderQuery))).toEqual(['c', 'b', 'a']);
  await database.indexContentByPaths([path]);
  expect(filenames(await run(orderQuery))).toEqual(['c', 'b', 'a']);
});

it('filters stored bodies the same way sorted and unsorted', async () => {
  const { run } = await indexBodies({
    c: 'Apple\n',
    b: '\nPear\n',
    a: 'Zebra\n',
  });
  const query =
    'query($sort:String,$filter:PostFilter,$first:Float){postConnection(sort:$sort,filter:$filter,first:$first){totalCount edges{node{_sys{filename}}}}}';
  for (const sort of [undefined, 'body'])
    for (const body of [
      { eq: '\nPear\n' },
      { startsWith: '\nPe' },
      { in: ['\nPear\n'] },
    ]) {
      const data = await run(query, { sort, filter: { body } });
      expect(filenames(data)).toEqual(['b']);
    }
  expect(
    filenames(
      await run(query, {
        sort: 'byBody',
        filter: { body: { eq: '\nPear\n' } },
      })
    )
  ).toEqual(['b']);
  expect(
    filenames(
      await run(query, {
        sort: 'body',
        first: 1,
        filter: { body: { eq: 'Zebra\n' } },
      })
    )
  ).toEqual(['a']);
});

it('filters a body containing the index separator', async () => {
  const separator = INDEX_KEY_FIELD_SEPARATOR;
  const { run } = await indexBodies({
    b: `Pear${encodeURIComponent(separator)}pie\n`,
    a: `Pear${separator}pie\n`,
  });
  const query =
    'query($sort:String,$filter:PostFilter){postConnection(sort:$sort,filter:$filter){edges{node{_sys{filename}}}}}';
  for (const sort of [undefined, 'body'])
    for (const body of [
      { eq: `Pear${separator}pie\n` },
      { startsWith: `Pear${separator}` },
    ])
      expect(filenames(await run(query, { sort, filter: { body } }))).toEqual([
        'a',
      ]);
});

it('moves and removes a single body sort key', async () => {
  const { database, run, path } = await indexBodies({
    b: 'Pear\n',
    a: 'Mango\n',
  });
  const keys = async () => {
    const all: string[][] = [];
    for (const collection of ['post', `post_${FOLDER_ROOT}`])
      all.push(
        await database
          .contentLevel!.sublevel(collection, SUBLEVEL_OPTIONS)
          .sublevel('body', SUBLEVEL_OPTIONS)
          .keys()
          .all()
      );
    return all;
  };
  const key = (value: string, file: string) =>
    value + INDEX_KEY_FIELD_SEPARATOR + `posts/${file}.md`;
  const save = (body: string) =>
    run(update, { path: 'b.md', params: { title: 'b', body } });
  await save('Pear');
  await database.indexContentByPaths([path]);
  await save('Apple');
  for (const found of await keys())
    expect(found).toEqual([key('Apple', 'b'), key('Mango', 'a')]);
  await database.deleteContentByPaths([path]);
  for (const found of await keys()) expect(found).toEqual([key('Mango', 'a')]);
});

it('keeps the saved file and returned body, and drops an omitted v3 body', async () => {
  const { run, readFile } = await indexBodies({ b: 'Pear\n' });
  await run(update, { path: 'b.md', params: { title: 'b', body: '\nPear' } });
  expect(readFile()).toBe('---\ntitle: b\n---\n\n\nPear\n');
  expect((await run(read, { path: 'b.md' })).post.body).toBe('\nPear');
  await run(update, { path: 'b.md', params: { title: 'b' } });
  expect(readFile()).toBe('---\ntitle: b\n---\n\n');
});

it('keeps the templated body sort place after a save and reindex', async () => {
  const template = (name: string, isBody: boolean) => ({
    name,
    label: name,
    fields: [{ name: 'body', type: 'string', isBody }],
  });
  const { database, run } = await indexV3(
    [
      {
        name: 'page',
        path: 'pages',
        format: 'md',
        templates: [template('article', true), template('gallery', false)],
      },
    ],
    'pages/c.md',
    '---\n_template: article\n---\nPear\n',
    {
      'pages/b.md': '---\n_template: gallery\nbody: Apple\n---\n',
      'pages/a.md': '---\n_template: gallery\nbody: Zebra\n---\n',
    }
  );
  const order = async () =>
    (
      await run(
        '{pageConnection(sort:"body"){edges{node{...on PageArticle{_sys{filename}} ...on PageGallery{_sys{filename}}}}}}'
      )
    ).pageConnection.edges.map(({ node }) => node._sys.filename);
  const current = await run(
    '{page(relativePath:"c.md"){...on PageArticle{body}}}'
  );
  await run(
    'mutation($body:String){updatePage(relativePath:"c.md",params:{article:{body:$body}}){__typename}}',
    { body: current.page.body }
  );
  expect(await order()).toEqual(['b', 'c', 'a']);
  await database.indexContentByPaths(['pages/c.md']);
  expect(await order()).toEqual(['b', 'c', 'a']);
});

const x98 = 'x'.repeat(98);

it.each([
  ['z.md', 'z'],
  ['a.md', 'a'],
])(
  'keeps a paragraph break at the body key cut after saving %s',
  async (saved, other) => {
    const bodies = { z: `${x98}\n\nZ\n`, a: `${x98}\nA\n` };
    const { database, run, path } = await indexBodies({
      [saved.slice(0, -3)]: bodies[saved.slice(0, -3)],
      [other === 'z' ? 'a' : 'z']: bodies[other === 'z' ? 'a' : 'z'],
    });
    expect(filenames(await run(orderQuery))).toEqual(['z', 'a']);
    const current = await run(read, { path: saved });
    await run(update, {
      path: saved,
      params: { title: 'b', body: current.post.body },
    });
    expect(filenames(await run(orderQuery))).toEqual(['z', 'a']);
    await database.indexContentByPaths([path]);
    expect(filenames(await run(orderQuery))).toEqual(['z', 'a']);
  }
);

it('keeps a body starting with an emoji in every sorted list', async () => {
  const { database, run, path } = await indexBodies({
    a: '\n🎉 Party\n',
    b: 'Apple\n',
    c: 'Zebra\n',
  });
  const page =
    'query($sort:String,$filter:PostFilter,$first:Float,$last:Float,$after:String){postConnection(sort:$sort,filter:$filter,first:$first,last:$last,after:$after){pageInfo{hasNextPage endCursor} edges{node{_sys{filename}}}}}';
  const check = async () => {
    expect(filenames(await run(orderQuery))).toEqual(['b', 'c', 'a']);
    expect(filenames(await run(page, { sort: 'byBody' }))).toEqual([
      'b',
      'c',
      'a',
    ]);
    const folder = await run(
      '{collection(collection:"post"){documents(folder:"~",sort:"body"){edges{node{...on Document{_sys{filename}}}}}}}'
    );
    expect(filenames({ postConnection: folder.collection.documents })).toEqual([
      'b',
      'c',
      'a',
    ]);
    const first = await run(page, { sort: 'body', first: 2 });
    expect(filenames(first)).toEqual(['b', 'c']);
    expect(first.postConnection.pageInfo.hasNextPage).toBe(true);
    const next = await run(page, {
      sort: 'body',
      after: first.postConnection.pageInfo.endCursor,
    });
    expect(filenames(next)).toEqual(['a']);
    expect(filenames(await run(page, { sort: 'body', last: 1 }))).toEqual([
      'a',
    ]);
    const { body } = (await run(read, { path: 'a.md' })).post;
    for (const sort of [undefined, 'body'])
      for (const filter of [
        { eq: body },
        { in: [body] },
        { startsWith: body.slice(0, body.indexOf('🎉') + '🎉'.length) },
      ])
        expect(
          filenames(await run(page, { sort, filter: { body: filter } }))
        ).toEqual(['a']);
  };
  await check();
  const current = await run(read, { path: 'a.md' });
  await run(update, {
    path: 'a.md',
    params: { title: 'b', body: current.post.body },
  });
  await check();
  await database.indexContentByPaths([path]);
  await check();
});

it('lists titles starting with an emoji when sorted by title', async () => {
  const { run } = await indexV3(
    [{ name: 'post', path: 'posts', format: 'json', fields: [title] }],
    'posts/b.json',
    JSON.stringify({ title: '🎉x' }),
    { 'posts/a.json': JSON.stringify({ title: 'a' }) }
  );
  const query =
    'query($sort:String,$filter:PostFilter){postConnection(sort:$sort,filter:$filter){edges{node{_sys{filename}}}}}';
  expect(filenames(await run(query, { sort: 'title' }))).toEqual(['a', 'b']);
  for (const sort of [undefined, 'title'])
    for (const filter of [{ eq: '🎉x' }, { startsWith: '🎉' }])
      expect(
        filenames(await run(query, { sort, filter: { title: filter } }))
      ).toEqual(['b']);
});
