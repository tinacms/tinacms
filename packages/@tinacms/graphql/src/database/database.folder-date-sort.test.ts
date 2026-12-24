import { describe, expect, it, vi } from 'vitest';
import { MemoryLevel } from 'memory-level';
import { buildSchema, createDatabaseInternal } from '..';
import { InMemoryBridge } from './in-memory-bridge';
import type { Schema } from '@tinacms/schema-tools';
import { makeFilterChain } from './datalayer';
import { INDEX_KEY_FIELD_SEPARATOR, SUBLEVEL_OPTIONS } from './level';
import type { QueryOptions } from '.';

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
  schema: Schema = testSchema
) {
  const bridge = new InMemoryBridge();
  for (const [name, content] of Object.entries(docs)) {
    bridge.seed(at(name), content);
  }
  const level = new MemoryLevel<string, Record<string, any>>({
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

  return { database, bridge, level, query };
}

describe('date sort in the folder view', () => {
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
      const { query } = await setup();
      const expected = direction === 'first' ? OLDEST_FIRST : NEWEST_FIRST;

      expect((await query({ [direction]: -1 })).rows).toEqual(expected);

      for (const size of [1, 2, 3]) {
        const rows: string[] = [];
        let cursor: string | undefined;
        let more = true;
        while (more) {
          const page = await query({
            [direction]: size,
            [direction === 'first' ? 'after' : 'before']: cursor,
          });
          rows.push(...page.rows);
          cursor = page.pageInfo.endCursor;
          more =
            direction === 'first'
              ? page.pageInfo.hasNextPage
              : page.pageInfo.hasPreviousPage;
        }
        expect(rows).toEqual(expected);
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

  it('counts an old entry only while its document exists', async () => {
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
    expect((await query()).rows).toEqual(['gone', 'mid-doc']);

    await database.put(at('gone/2'), { title: 'T' }, 'post');
    expect((await query({ last: 50 })).rows).toEqual(['mid-doc', 'gone']);
  });

  it.each([1001, 2000])(
    'reads %i index entries 1,000 at a time',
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
      let prototype = Object.getPrototypeOf(level);
      while (!Object.hasOwn(prototype, 'keys')) {
        prototype = Object.getPrototypeOf(prototype);
      }
      const keys = vi.spyOn(prototype, 'keys');

      expect((await query({ last: -1 })).rows).toEqual([...names].reverse());
      expect(keys.mock.calls.length).toBeGreaterThan(0);
      for (const [options] of keys.mock.calls) {
        expect(options).toMatchObject({ limit: 1000 });
      }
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
    const { query } = await setup({ ...TIED, 'a/deep/3': doc(year(2000)) });
    const oldestFirst = ['deep', 'a/Ａ', 'a/📌'];

    for (const [direction, cursorArg, expected] of [
      ['first', 'after', oldestFirst],
      ['last', 'before', [...oldestFirst].reverse()],
    ] as const) {
      const rows: string[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < expected.length; i++) {
        const page = await query({
          folder: '~/a',
          [direction]: 1,
          [cursorArg]: cursor,
        });
        rows.push(...page.rows);
        cursor = page.pageInfo.endCursor;
      }
      expect(rows).toEqual(expected);
    }
  });

  it('pages past a text date, and past a deleted cursor row', async () => {
    const { database, query } = await setup({
      ...DOCS,
      'root-text': doc('à venir'),
    });
    const oldestFirst = [...OLDEST_FIRST, 'root-text'];

    for (const size of [1, 3]) {
      const rows: string[] = [];
      let cursor: string | undefined;
      let more = true;
      while (more) {
        const page = await query({ first: size, after: cursor });
        rows.push(...page.rows);
        cursor = page.pageInfo.endCursor;
        more = page.pageInfo.hasNextPage;
      }
      expect(rows).toEqual(oldestFirst);
    }

    const page = await query({ first: 3 });
    await database.delete(at('root-old'));
    expect((await query({ after: page.pageInfo.endCursor })).rows).toEqual(
      oldestFirst.slice(3)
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
        const { query } = await setup(seed);
        for (const [direction, cursorArg, expected] of [
          ['first', 'after', oldestFirst],
          ['last', 'before', [...oldestFirst].reverse()],
        ] as const) {
          const rows: string[] = [];
          let cursor: string | undefined;
          for (let i = 0; i < expected.length; i++) {
            const page = await query({
              folder: '~/a',
              [direction]: 1,
              [cursorArg]: cursor,
            });
            rows.push(...page.rows);
            cursor = page.pageInfo.endCursor;
          }
          expect(rows).toEqual(expected);
          expect(
            (await query({ folder: '~/a', [direction]: -1 })).rows
          ).toEqual(expected);
        }
      }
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
});
