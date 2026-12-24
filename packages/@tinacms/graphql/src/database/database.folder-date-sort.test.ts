import { describe, expect, it } from 'vitest';
import { MemoryLevel } from 'memory-level';
import { buildSchema, createDatabaseInternal } from '..';
import type { Bridge } from './bridge';
import type { Schema } from '@tinacms/schema-tools';
import { makeFilterChain } from './datalayer';
import { CONTENT_ROOT_PREFIX, SUBLEVEL_OPTIONS } from './level';
import type { QueryOptions } from '.';

class InMemoryBridge implements Bridge {
  rootPath = '';
  private files: Map<string, string> = new Map();

  seed(filepath: string, content: string) {
    this.files.set(filepath, content);
    return this;
  }
  async glob(pattern: string, extension: string): Promise<string[]> {
    return Array.from(this.files.keys()).filter(
      (p) => p.startsWith(pattern) && p.endsWith(`.${extension}`)
    );
  }
  async get(filepath: string): Promise<string> {
    const content = this.files.get(filepath);
    if (content === undefined)
      throw new Error(`InMemoryBridge: file not found: ${filepath}`);
    return content;
  }
  async put(filepath: string, data: string): Promise<void> {
    this.files.set(filepath, data);
  }
  async delete(filepath: string): Promise<void> {
    this.files.delete(filepath);
  }
}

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
  'a',
  'c',
  'b',
  'root-tie',
  '日本',
  'root-new',
];

const NEWEST_FIRST = [
  'root-new',
  'a',
  '日本',
  'root-tie',
  'b',
  'c',
  'ab',
  'root-old',
  'z',
  'e',
];

async function setup(docs: Record<string, string> = DOCS) {
  const bridge = new InMemoryBridge();
  for (const [name, content] of Object.entries(docs)) {
    bridge.seed(at(name), content);
  }
  const database = createDatabaseInternal({
    bridge,
    level: new MemoryLevel<string, Record<string, any>>({
      valueEncoding: 'json',
    }),
    tinaDirectory: 'tina',
  });
  await database.indexContent(await buildSchema({ schema: testSchema }));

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
    return {
      rows: edges.map((edge) => edge.node as string),
      cursors: edges.map((edge) => edge.cursor),
      pageInfo,
    };
  };

  return { database, bridge, query };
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
      'a',
      'c',
      'root-tie',
      '日本',
      'root-new',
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
      'untitled/1': doc(year(2050), ''),
    });

    expect((await query({ sort: 'whenTitle' })).rows).toEqual([
      'e',
      'untitled',
      'z',
      ...OLDEST_FIRST.slice(2),
    ]);
    expect((await query({ sort: 'whenTitle', last: 50 })).rows).toEqual([
      ...NEWEST_FIRST.slice(0, -2),
      'z',
      'untitled',
      'e',
    ]);
  });

  it('places empty and invalid dates like the flat index, and survives a leftover entry', async () => {
    const { database, query } = await setup({
      'root/x': doc(year(2000)),
      'mid-doc': doc(year(2001)),
      'blank/1': doc(''),
      'word/1': doc('TBD'),
      'gone/1': doc(year(1990)),
      'gone/2': doc(year(2002)),
    });

    await database
      .contentLevel!.sublevel(CONTENT_ROOT_PREFIX, SUBLEVEL_OPTIONS)
      .del(at('gone/1'));

    const flat = await query({ folder: undefined });
    expect(flat.rows.at(-1)).toEqual('word/1');
    expect((await query()).rows).toEqual([
      'blank',
      'gone',
      'root',
      'mid-doc',
      'word',
    ]);
  });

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
