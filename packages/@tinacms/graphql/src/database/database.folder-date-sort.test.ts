import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryLevel } from 'memory-level';
import { buildSchema, createDatabaseInternal, resolve } from '..';
import { InMemoryBridge } from '../../tests/in-memory-bridge';
import type { Schema } from '@tinacms/schema-tools';
import { makeFilterChain } from './datalayer';
import { buildV4GraphQL } from '../build-v4-graphql';
import {
  FOLDER_KEY_PREFIX,
  INDEX_KEY_FIELD_SEPARATOR,
  SUBLEVEL_OPTIONS,
} from './level';
import type { QueryOptions } from '.';

// Orders keys by their percent-encoded form, as the Upstash store does.
class EncodedKeyLevel<K, V> extends MemoryLevel<K, V> {
  constructor(options: object) {
    super({ ...options, storeEncoding: 'utf8' });
  }
}

const encode = (key: string) =>
  // A range's upper bound ends in U+FFFF, which has to stay above every key.
  key.endsWith('\uFFFF')
    ? `${encodeURIComponent(key.slice(0, -1))}\uFFFF`
    : encodeURIComponent(key);

// Spread keeps the symbol properties the store puts on its options.
const encodeRange = (options: Record<string, unknown>) => {
  const encoded = { ...options };
  for (const bound of ['gt', 'gte', 'lt', 'lte']) {
    const key = options[bound];
    if (typeof key === 'string') {
      encoded[bound] = encode(key);
    }
  }
  return encoded;
};

const decodeKeys = (iterator: any, decode: (entry: any) => unknown) => {
  for (const method of ['_nextv', '_all']) {
    const original = iterator[method].bind(iterator);
    iterator[method] = (...args: any[]) => {
      const done = args.pop();
      original(...args, (error: unknown, entries?: unknown[]) =>
        done(error, entries?.map(decode))
      );
    };
  }
  const next = iterator._next.bind(iterator);
  iterator._next = (done: any) =>
    next((error: unknown, key?: string, value?: unknown) =>
      done(error, key === undefined ? key : decodeURIComponent(key), value)
    );
  return iterator;
};

const encodedKeys = EncodedKeyLevel.prototype as any;
const memory = MemoryLevel.prototype as any;
for (const method of ['_put', '_get', '_del']) {
  encodedKeys[method] = function (key: string, ...rest: unknown[]) {
    return memory[method].call(this, encode(key), ...rest);
  };
}
encodedKeys._batch = function (operations: any[], ...rest: unknown[]) {
  return memory._batch.call(
    this,
    operations.map((op) => ({ ...op, key: encode(op.key) })),
    ...rest
  );
};
encodedKeys._keys = function (options: Record<string, unknown>) {
  return decodeKeys(
    memory._keys.call(this, encodeRange(options)),
    decodeURIComponent
  );
};
encodedKeys._iterator = function (options: Record<string, unknown>) {
  return decodeKeys(
    memory._iterator.call(this, encodeRange(options)),
    ([key, value]) => [decodeURIComponent(key), value]
  );
};

const testSchema: Schema = {
  collections: [
    {
      name: 'post',
      label: 'Post',
      path: 'content/posts',
      format: 'json',
      fields: [
        { name: 'title', label: 'Title', type: 'string' },
        { name: 'when', label: 'When', type: 'datetime' },
        { name: 'dates', label: 'Dates', type: 'datetime', list: true },
      ],
      indexes: [
        { name: 'whenTitle', fields: [{ name: 'when' }, { name: 'title' }] },
        { name: 'titleWhen', fields: [{ name: 'title' }, { name: 'when' }] },
      ],
    },
  ],
};

const year = (y: number) => `${y}-01-01T00:00:00.000Z`;

const at = (name: string) => `content/posts/${name}.json`;

const doc = (when?: string, title = 'T') =>
  JSON.stringify(when === undefined ? { title } : { title, when });

const PLACEHOLDER = JSON.stringify({ _is_tina_folder_placeholder: true });

const DOCS: Record<string, string> = {
  'root-old': doc(year(2000)),
  'root-new': doc(year(2030)),
  'root-tie': doc(year(2023)),
  'root-undated': doc(),
  'a/1': doc(year(2021)),
  'a/deep/2': doc(year(2029)),
  'ab/1': doc(year(2015)),
  'b/1': doc(year(2023)),
  '日本/記事': doc(year(2024)),
  'c/1': doc(year(2022)),
  'c/2': doc(year(2022)),
  'e/.gitkeep': PLACEHOLDER,
  'z/1': doc(),
};

const OLDEST_FIRST = [
  'e',
  'z',
  'root-old',
  'ab',
  'c',
  'b',
  'root-tie',
  '日本',
  'a',
  'root-new',
];

const NEWEST_FIRST = [...OLDEST_FIRST].reverse();

async function setup(
  docs: Record<string, string> = DOCS,
  schema: Schema = testSchema,
  Level: typeof MemoryLevel = MemoryLevel,
  pathOf = at
) {
  const bridge = new InMemoryBridge();
  for (const [name, content] of Object.entries(docs)) {
    bridge.seed(pathOf(name), content);
  }
  const level = new Level<string, Record<string, any>>({
    valueEncoding: 'json',
  });
  const database = createDatabaseInternal({
    bridge,
    level,
    tinaDirectory: 'tina',
  });
  await database.indexContent(await buildSchema({ schema }));

  const query = async (options: Partial<QueryOptions> = {}) => {
    const { edges, pageInfo } = await database.query(
      {
        collection: 'post',
        folder: '~',
        sort: 'when',
        filterChain: [],
        ...options,
      },
      async (path: string) => {
        const record = await database.get<{ __folderBasename?: string }>(path);
        return (
          record.__folderBasename ??
          path.slice('content/posts/'.length, -'.json'.length)
        );
      }
    );
    return { rows: edges.map((edge) => edge.node as string), pageInfo };
  };

  const pageThrough = async (
    direction: 'first' | 'last',
    size: number,
    options: Partial<QueryOptions> = {}
  ) => {
    const rows: string[] = [];
    let cursor: string | undefined;
    let more = true;
    while (more) {
      const page = await query({
        ...options,
        [direction]: size,
        [direction === 'first' ? 'after' : 'before']: cursor,
      });
      // An empty page has no cursor, so going on would start again.
      expect(page.rows).not.toEqual([]);
      rows.push(...page.rows);
      cursor = page.pageInfo.endCursor;
      more =
        direction === 'first'
          ? page.pageInfo.hasNextPage
          : page.pageInfo.hasPreviousPage;
    }
    return rows;
  };

  return { database, bridge, level, query, pageThrough };
}

const prototypeWith = (instance: object, method: string) => {
  let prototype = Object.getPrototypeOf(instance);
  while (!Object.hasOwn(prototype, method)) {
    prototype = Object.getPrototypeOf(prototype);
  }
  return prototype;
};

describe('date sort in the folder view', () => {
  // A spy left on a shared prototype by a failed test would be wrapped by the
  // next one.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('orders folders and documents together by date, in both directions', async () => {
    const { query } = await setup();

    expect((await query()).rows).toEqual(OLDEST_FIRST);
    expect((await query({ last: 50 })).rows).toEqual(NEWEST_FIRST);
  });

  it('counts nested documents towards every ancestor folder', async () => {
    const { query } = await setup();

    expect((await query({ folder: '~/a' })).rows).toEqual(['a/1', 'deep']);
    expect((await query({ folder: '~/a', last: 50 })).rows).toEqual([
      'deep',
      'a/1',
    ]);
    expect((await query({ folder: '~/a/deep' })).rows).toEqual(['a/deep/2']);
  });

  it.each(['first', 'last'] as const)(
    'returns each row once when paging with %s',
    async (direction) => {
      const { query, pageThrough } = await setup();
      const expected = direction === 'first' ? OLDEST_FIRST : NEWEST_FIRST;

      expect((await query({ [direction]: -1 })).rows).toEqual(expected);
      for (const size of [1, 2, 3]) {
        expect(await pageThrough(direction, size)).toEqual(expected);
      }
    }
  );

  it.each(['first', 'last'] as const)(
    'goes back a page after paging with %s',
    async (direction) => {
      const { query } = await setup();
      const forward = direction === 'first' ? 'after' : 'before';
      const [back, bound] =
        direction === 'first'
          ? (['last', 'before'] as const)
          : (['first', 'after'] as const);

      for (const size of [1, 2, 3]) {
        let page = await query({ [direction]: size });
        while (
          direction === 'first'
            ? page.pageInfo.hasNextPage
            : page.pageInfo.hasPreviousPage
        ) {
          const next = await query({
            [direction]: size,
            [forward]: page.pageInfo.endCursor,
          });
          const previous = await query({
            [back]: size,
            [bound]: next.pageInfo.startCursor,
          });
          expect(previous.rows).toEqual([...page.rows].reverse());
          page = next;
        }
      }
    }
  );

  it('moves a folder after a partial reindex, and keeps it once undated', async () => {
    const { database, bridge, query } = await setup();

    bridge.seed(at('c/1'), doc(year(2040)));
    await database.indexContentByPaths([at('c/1')]);

    expect((await query({ last: 50 })).rows).toEqual([
      'c',
      ...NEWEST_FIRST.filter((row) => row !== 'c'),
    ]);

    await database.delete(at('b/1'));

    expect((await query()).rows).toEqual([
      'b',
      'e',
      'z',
      'root-old',
      'ab',
      'root-tie',
      '日本',
      'a',
      'root-new',
      'c',
    ]);
  });

  it('ignores a folder that is not indexed yet, and returns nothing for a missing one', async () => {
    const { database, query } = await setup();

    await database.put(at('new/1'), { title: 'T', when: year(2010) }, 'post');

    const page = await query({ first: 4 });
    expect(page.rows).toEqual(OLDEST_FIRST.slice(0, 4));
    expect((await query()).rows).toEqual(OLDEST_FIRST);
    expect((await query({ folder: '~/nope' })).rows).toEqual([]);
  });

  it('leaves a filtered folder query unchanged', async () => {
    const { query } = await setup();

    const filtered = await query({
      filterChain: makeFilterChain({
        conditions: [
          {
            filterPath: 'when',
            filterExpression: { after: year(2000), _type: 'datetime' },
          },
        ],
      }),
    });

    expect(filtered.rows).toEqual(['root-tie', 'root-new']);
  });

  it('gives a query filtered by template no folder date order', async () => {
    const [post] = testSchema.collections;
    const { database } = await setup(
      {
        'a/1': JSON.stringify({ _template: 'note', when: year(2030) }),
        loose: JSON.stringify({ _template: 'note', when: year(2010) }),
      },
      {
        collections: [
          {
            name: 'post',
            label: 'Post',
            path: post.path,
            format: 'json',
            templates: [{ name: 'note', label: 'Note', fields: post.fields }],
          },
        ],
      }
    );

    const { edges } = await database.query(
      {
        collection: 'post',
        folder: '~',
        sort: 'when',
        filterChain: [],
        templateFilters: [['note', []]],
      },
      async (path: string) => path
    );

    expect(edges.map((edge) => edge.node)).toEqual([at('loose')]);
    expect(Buffer.from(edges[0].cursor, 'base64').toString()).toBe(
      `${year(2010)}${INDEX_KEY_FIELD_SEPARATOR}${at('loose')}`
    );
  });

  it('orders folders by the date field of a v4 lock', async () => {
    const { graphQLSchema, tinaSchema, lookup } = await buildV4GraphQL([
      {
        name: 'post',
        path: 'content/posts',
        format: 'json',
        fields: [{ name: 'when', type: 'datetime' }],
      },
    ]);
    const bridge = new InMemoryBridge();
    bridge.seed(at('a/1'), doc(year(2030)));
    bridge.seed(at('b/1'), doc(year(2000)));
    bridge.seed(at('loose'), doc(year(2010)));
    const database = createDatabaseInternal({
      bridge,
      level: new MemoryLevel({ valueEncoding: 'json' }),
      tinaDirectory: 'tina',
    });
    await database.indexContent({ graphQLSchema, tinaSchema, lookup });

    const { edges } = await database.query(
      {
        collection: 'post',
        folder: '~',
        sort: 'when',
        filterChain: [],
      },
      async (path: string) => path
    );

    expect(edges.map((edge) => edge.node)).toEqual([
      expect.stringMatching(/[0-9a-f]{40}\.json$/),
      at('loose'),
      expect.stringMatching(/[0-9a-f]{40}\.json$/),
    ]);
  });

  it('follows the date in a multi-field index that starts with one', async () => {
    const { query } = await setup({
      ...DOCS,
      'empty-second/1': doc(year(2050), ''),
      'line-break/1': doc(year(2051), 'two\nlines'),
      'no-second/1': JSON.stringify({ when: year(2052) }),
      'null-second/1': JSON.stringify({ title: null, when: year(2054) }),
      'root-empty-second': doc(year(2053), ''),
    });
    const oldestFirst = [
      'e',
      'no-second',
      'null-second',
      ...OLDEST_FIRST.slice(1),
      'empty-second',
      'line-break',
      'root-empty-second',
    ];

    expect((await query({ sort: 'whenTitle' })).rows).toEqual(oldestFirst);
    expect((await query({ sort: 'whenTitle', last: 50 })).rows).toEqual(
      [...oldestFirst].reverse()
    );
  });

  it.each(['dates', 'titleWhen'])(
    'keeps folders first, by name, when sorting by %s',
    async (sort) => {
      const { query } = await setup({
        'a/1': JSON.stringify({ title: 'T', dates: [year(2030)] }),
        'b/1': JSON.stringify({ title: 'T', dates: [year(2000)] }),
      });

      expect((await query({ sort })).rows).toEqual(['a', 'b']);
      expect((await query({ sort, last: 50 })).rows).toEqual(['b', 'a']);
    }
  );

  it('places a folder by its eligible dates only', async () => {
    const { query } = await setup({
      'mid-doc': doc(year(2001)),
      'blank/1': doc(''),
      'epoch/1': doc(year(1970)),
      'mixed-blank/1': doc(year(2025)),
      'mixed-blank/2': doc(''),
      'mixed-word/1': doc(year(2000)),
      'mixed-word/2': doc('TBD'),
      'word/1': doc('TBD'),
      'far/1': doc('+012025-01-01T00:00:00.000Z'),
      // Indexed as 2025-03-01, as in the query without `folder`.
      'rolled/1': doc('2025-02-29'),
    });
    const oldestFirst = [
      'blank',
      'epoch',
      'far',
      'word',
      'mixed-word',
      'mid-doc',
      'mixed-blank',
      'rolled',
    ];

    expect((await query()).rows).toEqual(oldestFirst);
    expect((await query({ last: 50 })).rows).toEqual(
      [...oldestFirst].reverse()
    );
  });

  it('counts an old entry until all content is indexed again', async () => {
    const { database, query } = await setup({
      'gone/1': doc(year(1990)),
      'gone/2': doc(year(2002)),
      'mid-doc': doc(year(2010)),
    });
    await database
      .contentLevel!.sublevel('post', SUBLEVEL_OPTIONS)
      .sublevel('when', SUBLEVEL_OPTIONS)
      .put(`${year(2040)}${INDEX_KEY_FIELD_SEPARATOR}${at('gone/1')}`, {});

    expect((await query()).rows).toEqual(['mid-doc', 'gone']);

    await database.delete(at('gone/1'));
    expect((await query()).rows).toEqual(['mid-doc', 'gone']);
    expect((await query({ last: 50 })).rows).toEqual(['gone', 'mid-doc']);

    await database.indexContent(await buildSchema({ schema: testSchema }));
    expect((await query()).rows).toEqual(['gone', 'mid-doc']);
  });

  // A page starts at the last key of the one before it.
  it.each([1500, 2999])(
    'reads %i index entries 1,500 at a time',
    async (count) => {
      const names = Array.from({ length: count }, (_, i) =>
        String(i).padStart(4, '0')
      );
      const { level, query } = await setup(
        Object.fromEntries(
          names.map((name, i) => [
            `${name}/1`,
            doc(new Date(Date.UTC(2000, 0, 1) + i * 60_000).toISOString()),
          ])
        )
      );
      const keys = vi.spyOn(prototypeWith(level, 'iterator'), 'iterator');

      expect((await query({ last: -1 })).rows).toEqual([...names].reverse());
      // Calls on the sublevels, not the ones they pass down to the store.
      const ranges = keys.mock.calls
        .map(([options]) => options)
        .filter((options) => !('keyEncoding' in options));
      // Every read of a whole index is limited. The folder's own rows are
      // not, and that read continues past the subfolder keys.
      expect(ranges.filter((range) => range.limit === undefined)).toEqual([
        { reverse: true, gte: '', values: false },
        { reverse: true, gte: '', lt: FOLDER_KEY_PREFIX, values: false },
      ]);
      expect(new Set(ranges.map((range) => range.limit))).toEqual(
        new Set([undefined, 1, 1500])
      );
      keys.mockRestore();
    },
    60_000
  );

  it('lists a document saved through an overlapping collection', async () => {
    const { database, query } = await setup(
      { 'a/1': doc(year(2000)) },
      {
        collections: [
          ...testSchema.collections,
          { ...testSchema.collections[0], name: 'all', path: 'content' },
        ],
      }
    );

    await database.put(at('new'), { title: 'T', when: year(2010) }, 'all');

    expect((await query()).rows).toEqual(['a', 'new']);
  });

  // The store orders these two names by bytes, JavaScript the other way round.
  const TIED = { 'a/📌': doc(year(2000)), 'a/Ａ': doc(year(2000)) };

  it.each([
    {
      direction: 'first',
      cursorArg: 'after',
      added: 2010,
      page1: 'a/Ａ',
      rest: ['a/📌', 'deep'],
    },
    {
      direction: 'last',
      cursorArg: 'before',
      added: 1990,
      page1: 'a/📌',
      rest: ['a/Ａ', 'deep'],
    },
  ] as const)(
    'keeps tied documents in order when a first subfolder appears while paging with $direction',
    async ({ direction, cursorArg, added, page1, rest }) => {
      const { database, bridge, query } = await setup(TIED);
      const page = await query({ folder: '~/a', [direction]: 1 });
      expect(page.rows).toEqual([page1]);

      bridge.seed(at('a/deep/3'), doc(year(added)));
      await database.indexContentByPaths([at('a/deep/3')]);

      const next = await query({
        folder: '~/a',
        [direction]: 50,
        [cursorArg]: page.pageInfo.endCursor,
      });
      expect(next.rows).toEqual(rest);
    }
  );

  it('puts a subfolder before documents of the same date, oldest first', async () => {
    const { pageThrough } = await setup({
      ...TIED,
      'a/deep/3': doc(year(2000)),
    });
    const oldestFirst = ['deep', 'a/Ａ', 'a/📌'];
    const options = { folder: '~/a' };

    expect(await pageThrough('first', 1, options)).toEqual(oldestFirst);
    expect(await pageThrough('last', 1, options)).toEqual(
      [...oldestFirst].reverse()
    );
  });

  it.each([
    ['name', 'when', (_name: string) => 'T'],
    ['title', 'whenTitle', (name: string) => name],
  ])(
    'skips no tied document by %s when the cursor row is deleted',
    async (_, sort, title) => {
      for (const [direction, cursorArg, rest] of [
        ['first', 'after', ['a/📌', 'deep']],
        ['last', 'before', ['a/Ａ', 'a/q']],
      ] as const) {
        const { database, query } = await setup({
          'a/q': doc(year(2000), '0'),
          'a/Ａ': doc(year(2000), title('Ａ')),
          'a/📌': doc(year(2000), title('📌')),
          'a/deep/3': doc(year(2010)),
        });
        const options = { folder: '~/a', sort };
        const page = await query({ ...options, [direction]: 2 });
        await database.delete(at(page.rows[1]));

        const next = await query({
          ...options,
          [direction]: 50,
          [cursorArg]: page.pageInfo.endCursor,
        });
        expect(next.rows).toEqual(rest);
      }
    }
  );

  it('skips no tied folder when the cursor folder moves to another date', async () => {
    const { database, bridge, query } = await setup({
      'Ａ/1': doc(year(2000)),
      '📌/1': doc(year(2000)),
    });
    const page = await query({ first: 1 });
    expect(page.rows).toEqual(['Ａ']);

    bridge.seed(at('Ａ/1'), doc(year(1990)));
    await database.indexContentByPaths([at('Ａ/1')]);

    const next = await query({ after: page.pageInfo.endCursor });
    expect(next.rows).toEqual(['📌']);
  });

  it.each([
    ['TBD', ['a/1', 'a/text'], ['none', 'a/1', 'deep', 'a/text']],
    ['à venir', ['a/1', 'a/text'], ['none', 'a/1', 'deep', 'a/text']],
    ['\tTBD', ['a/text', 'a/1'], ['a/text', 'none', 'a/1', 'deep']],
  ])(
    'lists a document dated %j, with or without a subfolder',
    async (text, alone, besideFolders) => {
      const docs = { 'a/text': doc(text), 'a/1': doc(year(2000)) };
      for (const [seed, oldestFirst] of [
        [docs, alone],
        [
          { ...docs, 'a/deep/3': doc(year(2010)), 'a/none/1': doc() },
          besideFolders,
        ],
      ] as const) {
        const { query, pageThrough } = await setup(seed);
        for (const [direction, expected] of [
          ['first', oldestFirst],
          ['last', [...oldestFirst].reverse()],
        ] as const) {
          const options = { folder: '~/a' };
          expect(await pageThrough(direction, 1, options)).toEqual(expected);
          expect((await query({ ...options, [direction]: -1 })).rows).toEqual(
            expected
          );
        }
      }
    }
  );

  it('answers a folder query with an empty sort', async () => {
    const { query } = await setup();

    expect((await query({ sort: '', first: 2 })).rows).toHaveLength(2);
  });

  it.each([
    ['when', 'first', {}],
    ['when', 'last', {}],
    ['whenTitle', 'first', { title: '\x1C' }],
    ['whenTitle', 'last', { title: '\x1C' }],
  ] as const)(
    'gives the hydrator the index entry of each folder, sorting by %s with %s',
    async (sort, direction, otherFields) => {
      const { database } = await setup({
        'a/1': doc(year(2030)),
        'b/1': doc(),
        loose: doc(year(2010)),
      });

      const { edges } = await database.query(
        {
          collection: 'post',
          folder: '~',
          sort,
          filterChain: [],
          [direction]: -1,
        },
        async (path: string, value: Record<string, unknown>) => ({
          path,
          value: { ...value },
        })
      );

      const folderRecord = (placeholder: string) => ({
        when: placeholder,
        ...otherFields,
        _filepath_: expect.stringMatching(/^content\/posts\/[0-9a-f]+\.json$/),
      });
      const oldestFirst = [
        folderRecord('\x1C'),
        expect.objectContaining({ _filepath_: at('loose') }),
        folderRecord('\x1C'),
      ];
      expect(edges.map(({ node }) => node.value)).toEqual(
        direction === 'first' ? oldestFirst : oldestFirst.reverse()
      );
      for (const { node } of edges) {
        expect(node.value._filepath_).toBe(node.path);
      }
      const datedFolder = edges[direction === 'first' ? 2 : 0];
      const cursor = Buffer.from(datedFolder.cursor, 'base64').toString();
      expect(cursor.startsWith(year(2030))).toBe(true);
    }
  );

  it('keeps other sorts and queries without a folder as they were', async () => {
    const { query } = await setup();
    const foldersByName = ['a', 'ab', 'b', 'c', 'e', 'z', '日本'];
    const rootDocuments = ['root-new', 'root-old', 'root-tie', 'root-undated'];

    for (const sort of ['title', 'titleWhen']) {
      expect((await query({ sort })).rows.slice(0, 7)).toEqual(foldersByName);
    }
    expect((await query({ sort: undefined })).rows.sort()).toEqual(
      [...foldersByName, ...rootDocuments].sort()
    );
    expect((await query({ folder: undefined })).rows).toEqual([
      'root-old',
      'ab/1',
      'a/1',
      'c/1',
      'c/2',
      'b/1',
      'root-tie',
      '日本/記事',
      'a/deep/2',
      'root-new',
    ]);
  });

  it.each([
    ['first', 'after', 2, 'one', ['two']],
    ['last', 'before', 1, 'two', ['one', 'deep']],
  ] as const)(
    'skips no tied row on a store that encodes keys, paging with %s',
    async (direction, cursorArg, size, deleted, rest) => {
      const { database, query } = await setup(
        {
          one: doc(year(2000), 'é'),
          two: doc(year(2000), 'z'),
          'deep/1': doc(),
        },
        testSchema,
        EncodedKeyLevel
      );
      const page = await query({ sort: 'whenTitle', [direction]: size });
      expect(page.rows.at(-1)).toBe(deleted);

      await database.delete(at(deleted));

      const next = await query({
        sort: 'whenTitle',
        [direction]: 50,
        [cursorArg]: page.pageInfo.endCursor,
      });
      expect(next.rows).toEqual(rest);
    }
  );

  it('keeps a text date in place when a first subfolder appears, on a store that encodes keys', async () => {
    const { database, bridge, query } = await setup(
      { text: doc('à venir'), dated: doc(year(2000)) },
      testSchema,
      EncodedKeyLevel
    );
    const page = await query({ first: 1 });
    expect(page.rows).toEqual(['text']);

    bridge.seed(at('deep/1'), doc(year(2020)));
    await database.indexContentByPaths([at('deep/1')]);

    expect((await query({ after: page.pageInfo.endCursor })).rows).toEqual([
      'dated',
      'deep',
    ]);
    expect((await query()).rows).toEqual(['text', 'dated', 'deep']);
    expect((await query({ last: 50 })).rows).toEqual(['deep', 'dated', 'text']);
  });

  it.each([
    ['first', 'after', 'last', 'before'],
    ['last', 'before', 'first', 'after'],
  ] as const)(
    'stops at an undated folder when paging with %s and turning back',
    async (direction, cursorArg, back, backArg) => {
      const { query } = await setup({
        'a/1': doc(),
        'b/1': doc(),
        'c/1': doc(),
        'root-doc': doc(year(2000)),
      });
      const all = (await query({ [direction]: -1 })).rows;
      const middle = all.indexOf('b');
      const { pageInfo } = await query({ [direction]: middle + 1 });

      expect(
        (await query({ [back]: 50, [backArg]: pageInfo.endCursor })).rows
      ).toEqual(all.slice(0, middle).reverse());
      expect(
        (await query({ [direction]: 50, [backArg]: pageInfo.endCursor })).rows
      ).toEqual(all.slice(0, middle));
    }
  );

  it.each([
    ['first', 'after', 'when', MemoryLevel],
    ['last', 'before', 'when', MemoryLevel],
    ['first', 'after', 'when', EncodedKeyLevel],
    ['last', 'before', 'when', EncodedKeyLevel],
    ['first', 'after', 'whenTitle', MemoryLevel],
    ['last', 'before', 'whenTitle', MemoryLevel],
  ] as const)(
    'lists a folder once when its newest document is renamed or joined by one of the same date, with %s, %s, %s, %o',
    async (direction, cursorArg, sort, Level) => {
      const { database, bridge, query } = await setup(
        {
          'a/m': doc(year(2020)),
          'b/deep/m': doc(year(2020)),
          'b-c/m': doc(year(2020)),
          'c/m': doc(year(2020)),
        },
        testSchema,
        Level
      );
      const all = (await query({ sort, [direction]: -1 })).rows;
      const page = await query({ sort, [direction]: 2 });
      const rest = async () =>
        (
          await query({
            sort,
            [direction]: 50,
            [cursorArg]: page.pageInfo.endCursor,
          })
        ).rows;

      for (const folder of ['a', 'b/deep', 'b-c', 'c']) {
        for (const name of ['z', '0']) {
          bridge.seed(at(`${folder}/${name}`), doc(year(2020)));
          await database.indexContentByPaths([at(`${folder}/${name}`)]);
          expect(await rest()).toEqual(all.slice(2));
        }
        await database.delete(at(`${folder}/m`));
        await database.delete(at(`${folder}/z`));
        expect(await rest()).toEqual(all.slice(2));
      }
      expect((await query({ sort, [direction]: -1 })).rows).toEqual(all);
    }
  );

  it.each([
    ['first', 'after'],
    ['last', 'before'],
  ] as const)(
    'lists the folder ending a page once when a second field changes, with %s',
    async (direction, cursorArg) => {
      for (const title of ['A', 'Z']) {
        const { database, bridge, query } = await setup({
          'a/m': doc(year(2020), 'M'),
          'b/m': doc(year(2020), 'M'),
          'c/m': doc(year(2020), 'M'),
        });
        const sort = 'whenTitle';
        const { rows, pageInfo } = await query({ sort, [direction]: 2 });
        expect(rows.at(-1)).toBe('b');

        bridge.seed(at('b/m'), doc(year(2020), title));
        await database.indexContentByPaths([at('b/m')]);

        expect(
          (
            await query({
              sort,
              [direction]: 50,
              [cursorArg]: pageInfo.endCursor,
            })
          ).rows
        ).toEqual([direction === 'first' ? 'c' : 'a']);
      }
    }
  );

  it('stops where a deleted undated folder was, after a full reindex', async () => {
    const { database, query } = await setup({
      'a/1': doc(),
      'b/1': doc(),
      'c/1': doc(),
      'd/1': doc(),
      'dated/1': doc(year(2000)),
    });
    const { pageInfo } = await query({ first: 2 });

    await database.delete(at('b/1'));
    await database.indexContent(await buildSchema({ schema: testSchema }));

    const cursor = pageInfo.endCursor;
    const rows = async (options: Partial<QueryOptions>) =>
      (await query(options)).rows;
    expect(await rows({ first: 50, before: cursor })).toEqual(['a']);
    expect(await rows({ last: 50, before: cursor })).toEqual(['a']);
    expect(await rows({ first: 50, after: cursor })).toEqual([
      'c',
      'd',
      'dated',
    ]);
    expect(await rows({ last: 50, after: cursor })).toEqual([
      'dated',
      'd',
      'c',
    ]);
  });

  it('lists a document once when a save moves its date during the read', async () => {
    const names = Array.from(
      { length: 1030 },
      (_, i) => `p${String(i).padStart(4, '0')}`
    );
    const { database, level, query } = await setup({
      'deep/1': doc(year(2005)),
      ...Object.fromEntries(
        names.map((name, i) => [
          name,
          doc(new Date(Date.UTC(2006, 0, 1 + i)).toISOString()),
        ])
      ),
    });
    let saved = false;
    const saveAfterFirstRead = (method: 'keys' | 'iterator') => {
      const prototype = prototypeWith(level, method);
      const open = prototype[method];
      return vi.spyOn(prototype, method).mockImplementation(function (
        this: MemoryLevel,
        ...args: unknown[]
      ) {
        const iterator = open.apply(this, args);
        const ownIndex = this.prefixKey('', 'utf8').includes('post_~');
        for (const read of ['next', 'all']) {
          const original = iterator[read].bind(iterator);
          iterator[read] = async (...readArgs: unknown[]) => {
            const result = await original(...readArgs);
            const text = JSON.stringify(result) ?? '';
            if (!saved && ownIndex && text.includes('/p0990.json')) {
              saved = true;
              await database.put(
                at('p0990'),
                { title: 'T', when: year(2040) },
                'post'
              );
            }
            return result;
          };
        }
        return iterator;
      });
    };
    const spies = [saveAfterFirstRead('keys'), saveAfterFirstRead('iterator')];

    const { rows } = await query({ last: 50 });
    for (const spy of spies) {
      spy.mockRestore();
    }

    expect(saved).toBe(true);
    expect(new Set(rows).size).toBe(50);
    expect((await query({ last: 1 })).rows).toEqual(['p0990']);
  }, 60_000);

  const FIFTY = Array.from(
    { length: 50 },
    (_, i) => `f${String(i).padStart(2, '0')}`
  );
  const BOTH_STORES = [
    ['bytes', MemoryLevel],
    ['percent-encoded keys', EncodedKeyLevel],
  ] as const;
  // Saving through this collection leaves `when` text out of the post index.
  const OVERLAPPING: Schema = {
    collections: [
      ...testSchema.collections,
      {
        ...testSchema.collections[0],
        name: 'all',
        path: 'content',
        fields: [
          { name: 'title', label: 'Title', type: 'string' },
          { name: 'when', label: 'When', type: 'string' },
        ],
      },
    ],
  };

  describe.each(BOTH_STORES)(
    'on a store ordering by %s',
    (_, Level) => {
      it.each([
        ['???', 'when', 1],
        ['[pending]', 'whenTitle', 50],
        ['<pending>', 'when', 50],
        ['à venir', 'whenTitle', 1],
      ] as const)(
        'places the text %j, missing from the collection index, under %s, paging by %i',
        async (text, sort, size) => {
          const docs = {
            ...Object.fromEntries(
              FIFTY.map((name, i) => [`${name}/1`, doc(year(1990 + i))])
            ),
            loose: doc(year(2045)),
            'undated/1': doc(),
          };
          const { database, query, pageThrough } = await setup(
            docs,
            OVERLAPPING,
            Level
          );
          await database.put(at('text'), { title: 'T', when: text }, 'all');
          const indexed = await setup(
            { ...docs, text: doc(text) },
            testSchema,
            Level
          );
          const expected = (await indexed.query({ sort, first: -1 })).rows;

          expect((await query({ sort, first: -1 })).rows).toEqual(expected);
          expect(await pageThrough('first', size, { sort })).toEqual(expected);
          expect(await pageThrough('last', size, { sort })).toEqual(
            [...expected].reverse()
          );
        }
      );

      it.each([
        ['first', 'after'],
        ['last', 'before'],
      ] as const)(
        'keeps undated folders in name order across partial builds, paging with %s',
        async (direction, cursorArg) => {
          const { database, bridge, query } = await setup(
            {
              ...Object.fromEntries(
                FIFTY.slice(1).map((name, i) => [name, doc(year(1990 + i))])
              ),
              'm/1': doc(),
              'z/1': doc(),
            },
            testSchema,
            Level
          );
          const build = async (folders: string[], title: string) => {
            const paths = folders.map((folder) => at(`${folder}/1`));
            for (const path of paths) {
              bridge.seed(path, doc(undefined, title));
            }
            await database.indexContentByPaths(paths);
          };
          await build(['a', 'b'], 'T');
          const all = (await query({ [direction]: -1 })).rows;
          const byName = ['a', 'b', 'm', 'z'];
          const undated =
            direction === 'first' ? byName : [...byName].reverse();
          expect(all.filter((row) => byName.includes(row))).toEqual(undated);

          // A page ending at each undated folder, the last build adding folders.
          for (const [round, added] of [
            [],
            [],
            [],
            ['0', 'n', 'zz'],
          ].entries()) {
            const size = all.indexOf(undated[round]) + 1;
            const page = await query({ [direction]: size });
            const before = (await query({ [direction]: -1 })).rows;
            await build(['a', 'b', 'm', ...added], `build ${round}`);
            const next = await query({
              [direction]: -1,
              [cursorArg]: page.pageInfo.endCursor,
            });
            expect(next.rows.filter((row) => !added.includes(row))).toEqual(
              before.slice(before.indexOf(page.rows.at(-1)) + 1)
            );
          }
        }
      );

      it.each([
        ['first', 'after'],
        ['last', 'before'],
      ] as const)(
        'keeps emptied and placeholder folders in place, paging with %s',
        async (direction, cursorArg) => {
          const { database, query } = await setup(
            {
              'a/1': doc(),
              'b/1': doc(),
              'c/.gitkeep': PLACEHOLDER,
              '日本/1': doc(),
              'dated/1': doc(year(2000)),
            },
            testSchema,
            Level
          );
          const all = (await query({ [direction]: -1 })).rows;
          const cursors: string[] = [];
          for (let size = 1; size <= all.length; size++) {
            cursors.push(
              (await query({ [direction]: size })).pageInfo.endCursor
            );
          }

          await database.delete(at('b/1'));
          await database.delete(at('日本/1'));

          for (const [i, cursor] of cursors.entries()) {
            expect(
              (await query({ [direction]: -1, [cursorArg]: cursor })).rows
            ).toEqual(all.slice(i + 1));
          }
        }
      );
    },
    60_000
  );

  it.each([
    ['first', 'after'],
    ['last', 'before'],
  ] as const)(
    'finishes a list opened before folders had a date order, paging with %s',
    async (direction, cursorArg) => {
      for (const docs of [
        Object.fromEntries(
          Array.from({ length: 51 }, (_, i) => [
            `f${String(i).padStart(2, '0')}/1`,
            doc(year(1980 + i)),
          ])
        ),
        {
          ...Object.fromEntries(
            Array.from({ length: 60 }, (_, i) => [`p${i}`, doc(year(1970 + i))])
          ),
          ...Object.fromEntries(
            Array.from({ length: 8 }, (_, i) => [
              `g${i}/1`,
              doc(i < 6 ? year(1985 + 7 * i) : undefined),
            ])
          ),
        },
      ]) {
        const { database, query } = await setup(docs);
        // Before folders had a date order, a list was the stored keys, and a key
        // was its own cursor.
        const stored = await database.contentLevel
          .sublevel('post_~', SUBLEVEL_OPTIONS)
          .sublevel('when', SUBLEVEL_OPTIONS)
          .keys({ reverse: direction === 'last', limit: 50 })
          .all();
        const one: string[] = [];
        for (const key of stored) {
          const path = key.split(INDEX_KEY_FIELD_SEPARATOR).at(-1);
          const record = await database.get<{ __folderBasename?: string }>(
            path
          );
          one.push(
            record.__folderBasename ??
              path.slice('content/posts/'.length, -'.json'.length)
          );
        }

        const next = await query({
          [direction]: 50,
          [cursorArg]: Buffer.from(stored.at(-1)).toString('base64'),
        });

        expect([...one, ...next.rows].sort()).toEqual(
          (await query({ first: -1 })).rows.sort()
        );
      }
    }
  );

  it.each(['first', 'last'] as const)(
    'lists a folder name before a longer one that starts with it, paging with %s',
    async (direction) => {
      const { query, pageThrough } = await setup({
        'a/1': doc(),
        'a\tb/1': doc(),
        'ab/1': doc(),
        'dated/1': doc(year(2000)),
      });
      const oldestFirst = ['a', 'a\tb', 'ab', 'dated'];
      const expected =
        direction === 'first' ? oldestFirst : [...oldestFirst].reverse();

      expect((await query({ [direction]: -1 })).rows).toEqual(expected);
      expect(await pageThrough(direction, 1)).toEqual(expected);
    }
  );

  it.each([
    ['first', 1],
    ['last', 1],
    ['first', 60],
    ['last', 60],
  ] as const)(
    'lists a text date once when it is corrected during a read, with %s and %i subfolders',
    async (direction, subfolders) => {
      const { database, level, query } = await setup({
        loose: doc(year(2002)),
        corrected: doc('\tTBD'),
        ...Object.fromEntries(
          Array.from({ length: subfolders }, (_, i) => [
            `f${i}/1`,
            doc(i % 2 ? year(2001) : undefined),
          ])
        ),
      });
      const prototype = prototypeWith(level, 'iterator');
      const open = prototype.iterator;
      let saved = false;
      const spy = vi.spyOn(prototype, 'iterator').mockImplementation(function (
        this: MemoryLevel,
        ...args: unknown[]
      ) {
        const iterator = open.apply(this, args);
        if (this.prefixKey('', 'utf8').includes('post_~')) {
          const next = iterator.next.bind(iterator);
          iterator.next = async () => {
            const key = await next();
            if (!saved) {
              saved = true;
              await database.put(
                at('corrected'),
                { title: 'T', when: year(2025) },
                'post'
              );
            }
            return key;
          };
        }
        return iterator;
      });

      const { rows } = await query({ [direction]: -1 });
      spy.mockRestore();

      expect(saved).toBe(true);
      expect(rows.filter((row) => row === 'corrected')).toHaveLength(1);
      expect((await query({ last: 1 })).rows).toEqual(['corrected']);
    }
  );

  it.each([
    ['holding only a placeholder', 3000, '.gitkeep', 3051],
    ['emptied by delete', 120, '1', 171],
  ])(
    'reads few records at a time for folders %s',
    async (_, count, name, most) => {
      const folders = Array.from({ length: count }, (_, i) => `e${i}`);
      const { database, level } = await setup({
        ...Object.fromEntries(
          folders.map((folder) => [
            `${folder}/${name}`,
            name === '.gitkeep' ? PLACEHOLDER : doc(),
          ])
        ),
        ...Object.fromEntries(FIFTY.map((post) => [post, doc(year(2000))])),
      });
      if (name !== '.gitkeep') {
        for (const folder of folders) {
          await database.delete(at(`${folder}/${name}`));
        }
      }
      const prototype = prototypeWith(level, 'get');
      const get = prototype.get;
      let reads = 0;
      let open = 0;
      let peak = 0;
      const spy = vi.spyOn(prototype, 'get').mockImplementation(async function (
        this: MemoryLevel,
        ...args: unknown[]
      ) {
        // The record sublevel's own call, not the one it passes down.
        if (!(this as { prefix?: string }).prefix?.endsWith('~\x1D')) {
          return get.apply(this, args);
        }
        reads++;
        peak = Math.max(peak, ++open);
        try {
          return await get.apply(this, args);
        } finally {
          open--;
        }
      });

      const readPage = (page: Partial<QueryOptions>) =>
        database.query(
          {
            collection: 'post',
            folder: '~',
            sort: 'when',
            filterChain: [],
            ...page,
          },
          // Rows' own records are the hydrator's to read, so none are counted.
          async (path: string) => path
        );

      const dated = await readPage({ last: 49 });
      expect(dated.edges).toHaveLength(49);
      expect(reads).toBe(0);

      const undated = await readPage({ first: 50 });
      spy.mockRestore();
      expect(undated.edges).toHaveLength(50);
      expect(reads).toBeLessThanOrEqual(most);
      expect(peak).toBeLessThanOrEqual(50);
    },
    60_000
  );

  it('leaves no read open when a page ends among undated folders', async () => {
    const { level, query } = await setup({
      'a/1': doc(),
      'b/1': doc(),
      'c/1': doc(),
      'dated/1': doc(year(2000)),
    });
    const prototype = prototypeWith(level, 'iterator');
    const open = prototype.iterator;
    const opened: any[] = [];
    const closed = new Set<unknown>();
    const spy = vi.spyOn(prototype, 'iterator').mockImplementation(function (
      this: MemoryLevel,
      ...args: unknown[]
    ) {
      const iterator = open.apply(this, args);
      for (const method of ['close', 'all']) {
        const original = iterator[method].bind(iterator);
        iterator[method] = (...readArgs: unknown[]) => {
          closed.add(iterator);
          return original(...readArgs);
        };
      }
      opened.push(iterator);
      return iterator;
    });

    const { pageInfo } = await query({ first: 1 });
    await query({ first: 1, after: pageInfo.endCursor });
    spy.mockRestore();

    expect(opened.filter((iterator) => !closed.has(iterator))).toEqual([]);
  });

  describe.each(['+0200', '-0500', '+02', '-05'])(
    'with a compact offset %s',
    (offset) => {
      it.each(['when', 'whenTitle'])(
        'dates a folder by it, sorting by %s',
        async (sort) => {
          const { query, pageThrough } = await setup({
            'old/1': doc(year(2020)),
            'seconds/1': doc(`2024-06-30T12:00:00${offset}`),
            'seconds/2': doc(year(2021)),
            'minutes/1': doc(`2023-06-30T12:00${offset}`),
            'fraction/1': doc(`2022-06-30T12:00:00.5${offset}`),
            loose: doc(`2024-06-30T12:00:00${offset}`),
            'new/1': doc(year(2025)),
            'text/1': doc(`2026-06-30T12:00:00${offset}0`),
            'epoch/1': doc(`1970-01-01T00:00:00${offset.slice(0, 1)}00`),
          });
          const oldestFirst = [
            'epoch',
            'text',
            'old',
            'fraction',
            'minutes',
            'seconds',
            'loose',
            'new',
          ];

          expect((await query({ sort })).rows).toEqual(oldestFirst);
          for (const size of [1, 2, 3]) {
            expect(await pageThrough('first', size, { sort })).toEqual(
              oldestFirst
            );
            expect(await pageThrough('last', size, { sort })).toEqual(
              [...oldestFirst].reverse()
            );
          }
        }
      );
    }
  );

  it('dates a folder by a compact offset in Markdown', async () => {
    const schema: Schema = {
      collections: [{ ...testSchema.collections[0], format: 'md' }],
    };
    const { query } = await setup(
      Object.fromEntries(
        [
          ['old', year(2020)],
          ['minutes', '2022-06-30T12:00-05'],
          ['seconds', '2024-06-30T12:00:00+0200'],
          ['new', year(2025)],
        ].map(([name, date]) => [`${name}/1`, `---\nwhen: ${date}\n---\n`])
      ),
      schema,
      MemoryLevel,
      (name) => `content/posts/${name}.md`
    );

    const oldestFirst = ['old', 'minutes', 'seconds', 'new'];
    expect((await query()).rows).toEqual(oldestFirst);
    expect((await query({ last: 50 })).rows).toEqual(
      [...oldestFirst].reverse()
    );
  });

  it.each([
    ['by bytes', MemoryLevel, ['zone', 'half']],
    ['percent-encoded', EncodedKeyLevel, ['half', 'zone']],
  ])(
    'keeps the order of a store that sorts keys %s within one minute',
    async (_, Level, oldestFirst) => {
      const { query, pageThrough } = await setup(
        {
          'zone/1': doc('2024-06-30T12:00-0500'),
          half: doc('2024-06-30T12:00:30.000Z'),
        },
        testSchema,
        Level
      );

      expect((await query({ folder: undefined })).rows).toHaveLength(2);
      expect((await query()).rows).toEqual(oldestFirst);
      expect(await pageThrough('first', 1)).toEqual(oldestFirst);
      expect(await pageThrough('last', 1)).toEqual([...oldestFirst].reverse());
    }
  );

  const ZONE = '2024-06-30T12:00-0500';
  const HALF = '2024-06-30T12:00:30.000Z';
  it.each([
    ['bytes', ZONE, HALF, MemoryLevel, ['zone', 'half']],
    ['percent-encoded keys', ZONE, HALF, EncodedKeyLevel, ['half', 'zone']],
    ['bytes', HALF, ZONE, MemoryLevel, ['half', 'zone']],
    ['percent-encoded keys', HALF, ZONE, EncodedKeyLevel, ['zone', 'half']],
    ...BOTH_STORES.flatMap(([store, Level]) => [
      [
        store,
        `${ZONE.slice(0, 16)}-04`,
        `${ZONE.slice(0, 16)}-05`,
        Level,
        ['zone', 'half'],
      ] as const,
      [
        store,
        `${ZONE.slice(0, 16)}-05`,
        `${ZONE.slice(0, 16)}-04`,
        Level,
        ['half', 'zone'],
      ] as const,
    ]),
  ] as const)(
    'ordering by %s, places a folder dated %j around a date %j missing from the collection index',
    async (_, folderDate, looseDate, Level, middle) => {
      const { database, query, pageThrough } = await setup(
        {
          'old/1': doc(year(2001)),
          'zone/1': doc(folderDate),
          'new/1': doc(year(2030)),
        },
        {
          collections: [
            ...testSchema.collections,
            { ...testSchema.collections[0], name: 'all', path: 'content' },
          ],
        },
        Level
      );
      await database.put(at('half'), { title: 'T', when: looseDate }, 'all');
      const oldestFirst = ['old', ...middle, 'new'];
      const newestFirst = [...oldestFirst].reverse();

      for (const sort of ['when', 'whenTitle']) {
        expect((await query({ sort })).rows).toEqual(oldestFirst);
        expect((await query({ sort, last: 50 })).rows).toEqual(newestFirst);
        for (const size of [1, 2, 3]) {
          expect(await pageThrough('first', size, { sort })).toEqual(
            oldestFirst
          );
          expect(await pageThrough('last', size, { sort })).toEqual(
            newestFirst
          );
        }
      }
    }
  );
});

describe('folder rows through GraphQL', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const posts = (options: object): Schema => ({
    collections: [{ ...testSchema.collections[0], ...options }],
  });

  const folderPage = async (
    database: Awaited<ReturnType<typeof setup>>['database'],
    args: string
  ) => {
    const { data, errors } = await resolve({
      database,
      query: `{ collection(collection: "post") {
        documents(folder: "~", sort: "when", ${args}) {
          pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
          edges { cursor node {
            ... on Folder { name path }
            ... on Document { id }
          } }
        }
      } }`,
      variables: {},
      verbose: false,
    });
    expect(errors).toBeUndefined();
    return (data as any).collection.documents;
  };

  const rowsOf = (page: { edges: { node: any }[] }) =>
    page.edges.map(({ node }) => node.name ?? node.id);

  // The store gets a key prefixed by its sublevels.
  const isFolderRecord = (key: unknown) =>
    /content\/posts\/[0-9a-f]{40}\.json$/.test(String(key));

  const readable = (cursor: string) =>
    Buffer.from(cursor, 'base64')
      .toString()
      .replace(/[\x00-\x1F]/g, (char) => `<${char.charCodeAt(0)}>`);

  const sixtyFolders = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [`f${i}/index`, doc(year(2000 + i))])
  );

  it.each([
    ['a collection', {}],
    ['a detached collection', { isDetached: true }],
    ['a collection with match', { match: { include: '**/index' } }],
  ])('reads each folder record of %s once', async (_, options) => {
    const { database, level } = await setup(sixtyFolders, posts(options));
    // `get` is replayed while a sublevel opens, so count what reaches the store.
    const get = vi.spyOn(prototypeWith(level, '_get'), '_get');

    for (const direction of ['first', 'last']) {
      get.mockClear();
      const page = await folderPage(database, `${direction}: 50`);

      expect(page.edges).toHaveLength(50);
      const reads = get.mock.calls.filter(([key]) => isFolderRecord(key));
      expect(reads.length).toBeLessThanOrEqual(51);
    }
  });

  it('keeps the rows, cursors and page flags of a mixed view', async () => {
    const { database } = await setup();
    await database.put(at('new/1'), { title: 'T', when: year(2010) }, 'post');

    const pages: unknown[] = [];
    for (const direction of ['first', 'last'] as const) {
      let after: string | undefined;
      let more = true;
      while (more) {
        const bound = direction === 'first' ? 'after' : 'before';
        const page = await folderPage(
          database,
          `${direction}: 4${after ? `, ${bound}: "${after}"` : ''}`
        );
        const { pageInfo } = page;
        pages.push({
          rows: rowsOf(page),
          cursors: page.edges.map(({ cursor }) => readable(cursor)),
          hasNextPage: pageInfo.hasNextPage,
          hasPreviousPage: pageInfo.hasPreviousPage,
        });
        expect([pageInfo.startCursor, pageInfo.endCursor]).toEqual([
          page.edges[0].cursor,
          page.edges.at(-1).cursor,
        ]);
        after = pageInfo.endCursor;
        more =
          direction === 'first'
            ? pageInfo.hasNextPage
            : pageInfo.hasPreviousPage;
      }
    }
    expect(pages).toMatchInlineSnapshot(`
      [
        {
          "cursors": [
            "<28>~/e<0><29>content/posts/dd303c82de6e1a7fe4ab05e2031ec75b73ad58e5.json<31>",
            "<28>~/z<0><29>content/posts/173e474cbfd566267bbd0e029329ba71ea982e83.json<31>",
            "2000-01-01T00:00:00.000Z<29>content/posts/root-old.json<31>",
            "2015-01-01T00:00:00.000Z<28>content/posts/ab/<31>",
          ],
          "hasNextPage": true,
          "hasPreviousPage": false,
          "rows": [
            "e",
            "z",
            "content/posts/root-old.json",
            "ab",
          ],
        },
        {
          "cursors": [
            "2022-01-01T00:00:00.000Z<28>content/posts/c/<31>",
            "2023-01-01T00:00:00.000Z<28>content/posts/b/<31>",
            "2023-01-01T00:00:00.000Z<29>content/posts/root-tie.json<31>",
            "2024-01-01T00:00:00.000Z<28>content/posts/日本/<31>",
          ],
          "hasNextPage": true,
          "hasPreviousPage": false,
          "rows": [
            "c",
            "b",
            "content/posts/root-tie.json",
            "日本",
          ],
        },
        {
          "cursors": [
            "2029-01-01T00:00:00.000Z<28>content/posts/a/<31>",
            "2030-01-01T00:00:00.000Z<29>content/posts/root-new.json<31>",
          ],
          "hasNextPage": false,
          "hasPreviousPage": false,
          "rows": [
            "a",
            "content/posts/root-new.json",
          ],
        },
        {
          "cursors": [
            "2030-01-01T00:00:00.000Z<29>content/posts/root-new.json<31>",
            "2029-01-01T00:00:00.000Z<28>content/posts/a/<31>",
            "2024-01-01T00:00:00.000Z<28>content/posts/日本/<31>",
            "2023-01-01T00:00:00.000Z<29>content/posts/root-tie.json<31>",
          ],
          "hasNextPage": false,
          "hasPreviousPage": true,
          "rows": [
            "content/posts/root-new.json",
            "a",
            "日本",
            "content/posts/root-tie.json",
          ],
        },
        {
          "cursors": [
            "2023-01-01T00:00:00.000Z<28>content/posts/b/<31>",
            "2022-01-01T00:00:00.000Z<28>content/posts/c/<31>",
            "2015-01-01T00:00:00.000Z<28>content/posts/ab/<31>",
            "2000-01-01T00:00:00.000Z<29>content/posts/root-old.json<31>",
          ],
          "hasNextPage": false,
          "hasPreviousPage": true,
          "rows": [
            "b",
            "c",
            "ab",
            "content/posts/root-old.json",
          ],
        },
        {
          "cursors": [
            "<28>~/z<0><29>content/posts/173e474cbfd566267bbd0e029329ba71ea982e83.json<31>",
            "<28>~/e<0><29>content/posts/dd303c82de6e1a7fe4ab05e2031ec75b73ad58e5.json<31>",
          ],
          "hasNextPage": false,
          "hasPreviousPage": false,
          "rows": [
            "z",
            "e",
          ],
        },
      ]
    `);
  });

  it('skips the folders of a detached collection with match', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { database } = await setup(
      { index: doc(year(2000)), 'a/index': doc(year(2001)) },
      posts({ isDetached: true, match: { include: '**/index' } })
    );

    const page = await folderPage(database, 'first: 50');

    expect(rowsOf(page)).toEqual([at('index')]);
    expect(
      warn.mock.calls.filter(([message]) =>
        String(message).includes('its index entry has no record')
      )
    ).toHaveLength(1);
  });

  it('skips folders whose record belongs to another detached collection', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [post] = posts({ match: { include: '**/index' } }).collections;
    const { database } = await setup(
      { index: doc(year(2000)), 'x/index': doc(year(2001)) },
      {
        collections: [
          {
            ...post,
            name: 'content',
            path: 'content',
            match: undefined,
            isDetached: true,
          },
          post,
        ],
      }
    );

    const page = await folderPage(database, 'first: 50');

    expect(rowsOf(page)).toEqual([at('index')]);
  });

  it('lists a document saved at a folder record path', async () => {
    const { database } = await setup({ 'a/1': doc(year(2030)) });
    const { edges } = await database.query(
      { collection: 'post', folder: '~', sort: 'when', filterChain: [] },
      async (path: string) => path
    );
    const [recordPath] = edges.map(({ node }) => node as string);
    await database.put(recordPath, { title: 'T' }, 'post');

    const page = await folderPage(database, 'first: 50');

    expect(rowsOf(page)).toContain(recordPath);
  });

  it('gives a custom query callback two arguments', async () => {
    const { database } = await setup({ 'a/1': doc(year(2030)) });

    const { edges } = await database.query(
      { collection: 'post', folder: '~', sort: 'when', filterChain: [] },
      async (...args: unknown[]) => args.length
    );

    expect(edges.map(({ node }) => node)).toEqual([2]);
  });

  it('lists a folder whose record is deleted while its page loads', async () => {
    const { database, level } = await setup({ 'a/1': doc(year(2030)) });
    const prototype = prototypeWith(level, 'get');
    const get = prototype.get;
    vi.spyOn(prototype, 'get').mockImplementation(async function (
      this: MemoryLevel,
      ...args: unknown[]
    ) {
      const value = await get.apply(this, args);
      if (isFolderRecord(args[0])) {
        await this.del(args[0] as string);
      }
      return value;
    });

    const page = await folderPage(database, 'first: 50');

    expect(page.edges.map(({ node }) => node)).toEqual([
      { name: 'a', path: '~/a' },
    ]);
  });
});
