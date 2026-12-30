import { AbstractIterator, AbstractKeyIterator } from 'abstract-level';
import { MemoryLevel } from 'memory-level';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildSchema, createDatabaseInternal, type Database } from '..';
import { InMemoryBridge } from '../../tests/in-memory-bridge';

const QUERY_BYTES = 1024 * 1024;

// One DynamoDB query returns up to 1 MB of whole items, or `limit` of them, and
// counts a key at an excluded bound before dropping it.
class QueryIterator extends AbstractIterator<any, string, string> {
  private entries: [string, string][] = [];
  private isDone = false;
  private items: any;

  constructor(
    private level: TinaCloudLevel,
    private options: any,
    private open: () => any
  ) {
    super(level, options);
  }

  private async runQuery() {
    // Nothing is sent before the first read, so an open iterator sees a later save.
    this.items ??= this.open();
    const { gt, lt, limit } = this.options;
    let bytes = 0;
    let seen = 0;
    while (bytes < QUERY_BYTES && !(limit > 0 && seen >= limit)) {
      const [entry] = await this.items.nextv(1);
      if (!entry) {
        this.isDone = true;
        break;
      }
      const [key, value] = entry;
      // Each item stores its key three times, beside about 225 bytes of its own.
      bytes += 3 * key.length + value.length + 225;
      seen++;
      if (key !== gt && key !== lt) {
        this.entries.push(entry);
      }
    }
    this.level.queries++;
    this.level.bytes += bytes;
    this.level.keysRead += seen;
  }

  async _next(callback: any) {
    while (!this.entries.length && !this.isDone) {
      await this.runQuery();
    }
    const [key, value] = this.entries.shift() ?? [];
    callback(null, key, value);
  }

  _close(callback: any) {
    if (this.items) {
      this.items.close(callback);
    } else {
      this.level.nextTick(callback);
    }
  }
}

class QueryKeyIterator extends AbstractKeyIterator<any, string> {
  constructor(
    level: TinaCloudLevel,
    options: any,
    private entries: QueryIterator
  ) {
    super(level, options);
  }

  _next(callback: any) {
    this.entries._next((error: unknown, key?: string) => callback(error, key));
  }

  _close(callback: any) {
    this.entries._close(callback);
  }
}

const memory = MemoryLevel.prototype as any;

// Reads as TinaCloud's store does: keys() also returns the upper bound and the
// keys that start with it, iterator() doesn't.
class TinaCloudLevel extends MemoryLevel<string, any> {
  queries = 0;
  bytes = 0;
  keysRead = 0;
  private isClearing = false;

  constructor() {
    super({ valueEncoding: 'json', storeEncoding: 'utf8' });
  }

  // The memory store clears a range through its own _keys().
  _clear(options: any, callback: any) {
    this.isClearing = true;
    memory._clear.call(this, options, callback);
    this.isClearing = false;
  }

  _keys({ lt, lte, ...options }: any) {
    if (this.isClearing) {
      return memory._keys.call(this, { ...options, lt, lte });
    }
    const entries = this._iterator({ ...options, lte: `${lt ?? lte}\xFF` });
    return new QueryKeyIterator(this, options, entries);
  }

  _iterator({ gt, gte, lt, lte, ...options }: any) {
    const open = () =>
      memory._iterator.call(this, {
        ...options,
        gte: gt ?? gte,
        lte: lt ?? lte,
        limit: -1,
        values: true,
      });
    return new QueryIterator(this, { ...options, gt, lt }, open);
  }
}

const when = (hours: number) =>
  new Date(Date.UTC(2000, 0, 1) + hours * 3_600_000).toISOString();

const setup = async (dates: Record<string, string | undefined>) => {
  const bridge = new InMemoryBridge();
  for (const [name, date] of Object.entries(dates)) {
    bridge.seed(
      `content/posts/${name}.json`,
      JSON.stringify({ title: 'T', when: date })
    );
  }
  const level = new TinaCloudLevel();
  const database = createDatabaseInternal({
    bridge,
    level: level as any,
    tinaDirectory: 'tina',
  });
  await database.indexContent(
    await buildSchema({
      schema: {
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
              {
                name: 'whenTitle',
                fields: [{ name: 'when' }, { name: 'title' }],
              },
            ],
          },
        ],
      },
    })
  );
  return { database, level };
};

type Direction = 'first' | 'last';

const readPage = async (
  database: Database,
  direction: Direction,
  size: number,
  { sort = 'when', folder = '~', cursor = undefined as string | undefined } = {}
) => {
  const { edges, pageInfo } = await database.query(
    {
      collection: 'post',
      sort,
      folder,
      filterChain: [],
      [direction]: size,
      [direction === 'first' ? 'after' : 'before']: cursor,
    },
    async (path: string) =>
      (await database.get<{ __folderPath?: string }>(path)).__folderPath ??
      path.slice('content/posts/'.length, -'.json'.length)
  );
  return {
    rows: edges.map((edge) => edge.node as string),
    start: pageInfo.startCursor,
    end: pageInfo.endCursor,
    more:
      direction === 'first' ? pageInfo.hasNextPage : pageInfo.hasPreviousPage,
  };
};

describe("date sort in the folder view on TinaCloud's store", () => {
  it.each(['when', 'whenTitle'])(
    'pages to the end past rows tied on a date, sorting by %s',
    async (sort) => {
      const { database } = await setup({
        'old/1': when(1),
        'tie/1': when(2),
        doc: when(2),
        'new/1': when(3),
        'none/1': undefined,
        'nest/old/1': when(-9),
        'nest/tie/1': when(-8),
        'nest/doc': when(-8),
      });
      const lists = {
        '~': ['~/none', '~/nest', '~/old', '~/tie', 'doc', '~/new'],
        '~/nest': ['~/nest/old', '~/nest/tie', 'nest/doc'],
      };
      for (const [folder, oldestFirst] of Object.entries(lists)) {
        for (const direction of ['first', 'last'] as const) {
          for (const size of [1, 2, 3]) {
            const rows: string[] = [];
            let cursor: string | undefined;
            let more = true;
            while (more && rows.length <= oldestFirst.length) {
              const page = await readPage(database, direction, size, {
                sort,
                folder,
                cursor,
              });
              if (rows.length) {
                const back = await readPage(
                  database,
                  direction === 'first' ? 'last' : 'first',
                  size,
                  { sort, folder, cursor: page.start }
                );
                expect(back.rows.reverse()).toEqual(rows.slice(-size));
              }
              rows.push(...page.rows);
              ({ end: cursor, more } = page);
            }
            expect(rows).toEqual(
              direction === 'first' ? oldestFirst : [...oldestFirst].reverse()
            );
          }
        }
      }
    }
  );

  it.each([1, 7, 50])(
    'pages to the end of 71 subfolders and 40 documents, %i rows at a time',
    async (size) => {
      const names = [
        ...Array.from({ length: 71 }, (_, i) => `~/f${100 + i}`),
        ...Array.from({ length: 40 }, (_, i) => `d${100 + i}`),
      ];
      // Every date holds a subfolder and most a document too; 11 have none.
      const dateOf = (name: string) =>
        name.startsWith('~/f16') || name === '~/f170'
          ? undefined
          : when(Number(name.slice(-3)));
      const { database } = await setup(
        Object.fromEntries(
          names.map((name) => [
            name.startsWith('~/') ? `${name.slice(2)}/1` : name,
            dateOf(name),
          ])
        )
      );
      const oldestFirst = [
        ...names.filter((name) => !dateOf(name)),
        ...names
          .filter((name) => dateOf(name))
          .sort((a, b) =>
            a.slice(-3) === b.slice(-3)
              ? Number(a.startsWith('d')) - Number(b.startsWith('d'))
              : a.slice(-3).localeCompare(b.slice(-3))
          ),
      ];
      for (const direction of ['first', 'last'] as const) {
        const rows: string[] = [];
        let cursor: string | undefined;
        let more = true;
        while (more && rows.length <= names.length) {
          const page = await readPage(database, direction, size, { cursor });
          rows.push(...page.rows);
          ({ end: cursor, more } = page);
        }
        expect(rows).toEqual(
          direction === 'first' ? oldestFirst : [...oldestFirst].reverse()
        );
      }
    },
    20_000
  );

  it.each(['first', 'last'] as const)(
    'finishes a read (%s) while a text date is saved',
    async (direction) => {
      const { database, level } = await setup({
        'a/1': when(1),
        'b/1': when(3),
        doc: when(2),
        note: 'TBD',
      });
      const folderIndex = '\x1Dpost_~\x1D\x1Dwhen\x1D';
      let saves = 0;
      const open = level._iterator.bind(level);
      level._iterator = (options: any) => {
        const isFolderIndex = String(options.gte ?? options.gt).includes(
          folderIndex
        );
        const iterator = open(options);
        const next = iterator._next.bind(iterator);
        iterator._next = async (callback: any) => {
          // Right before the folder's own rows, which no limit applies to.
          if (
            isFolderIndex &&
            !(options.limit > 0 && options.limit < Infinity) &&
            !saves++
          ) {
            await database.put(
              'content/posts/note.json',
              { title: 'T', when: 'TBD later' },
              'post'
            );
          }
          next(callback);
        };
        return iterator;
      };

      const { rows } = await readPage(database, direction, 50);

      expect(saves).toBeGreaterThan(0);
      expect(rows.filter((row) => row === 'note')).toHaveLength(1);
      level._iterator = open;
      expect((await readPage(database, 'first', 50)).rows).toEqual([
        '~/a',
        'doc',
        '~/b',
        'note',
      ]);
    }
  );

  it.each(['first', 'last'] as const)(
    'looks up a page of text dates (%s) together',
    async (direction) => {
      const { database, level } = await setup({
        ...Object.fromEntries(
          Array.from({ length: 200 }, (_, i) => [
            `note-${i}`,
            `TBD ${'x'.repeat(i)}`,
          ])
        ),
        'a/1': when(1),
        'b/1': when(2),
      });
      const { end } = await readPage(database, direction, 60);
      level.queries = 0;

      const { rows } = await readPage(database, direction, 50, { cursor: end });

      expect(rows).toHaveLength(50);
      expect(level.queries).toBeLessThanOrEqual(6);
    }
  );

  describe('with 10,000 documents', () => {
    let site: Awaited<ReturnType<typeof setup>>;

    beforeAll(async () => {
      const dates = Array.from({ length: 10_000 }, (_, i) => {
        const id = String(i).padStart(5, '0');
        const name = i < 9990 ? `post-${id}` : `small/${i % 2 ? 's' : 'p'}${i}`;
        return [
          i < 9990 || i % 2 ? `${name}/index` : name,
          when((i * 7919) % 10_000),
        ];
      });
      site = await setup(Object.fromEntries(dates));
    }, 60_000);

    // TinaCloud pays for each query and for the whole items it reads.
    it.each([
      ['newest first', 'last', '~', 1, 3, 2],
      ['newest first', 'last', '~', 2, 4, 2],
      ['newest first', 'last', '~', 20, 4, 2.5],
      ['newest first', 'last', '~/small', 1, 10, 4.8],
      ['oldest first', 'first', '~', 1, 17, 10.8],
      ['oldest first', 'first', '~', 2, 9, 4.8],
      ['newest first', 'last', '~/small', 2, 11, 4.8],
      ['oldest first', 'first', '~/small', 1, 10, 4.8],
      ['oldest first', 'first', '~/small', 2, 10, 4.8],
    ] as const)(
      'reads %s (%s) in %s, page %i, in %i queries and %f MB',
      async (_, direction, folder, page, queries, megabytes) => {
        const { database, level } = site;
        // The nested folder has 10 rows, so its second page takes pages of 5.
        const size = folder !== '~' && page > 1 ? 5 : 50;
        let cursor: string | undefined;
        if (page > 1) {
          const before = await readPage(
            database,
            direction,
            size * (page - 1),
            {
              folder,
            }
          );
          cursor = before.end;
        }
        level.queries = 0;
        level.bytes = 0;

        const { rows } = await readPage(database, direction, size, {
          folder,
          cursor,
        });

        expect(rows).toHaveLength(folder === '~' ? 50 : Math.min(size, 10));
        expect(level.queries).toBeLessThanOrEqual(queries);
        expect(level.bytes / QUERY_BYTES).toBeLessThanOrEqual(megabytes);
      },
      20_000
    );
  });
});
