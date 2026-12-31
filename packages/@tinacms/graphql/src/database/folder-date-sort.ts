import type { Collection } from '@tinacms/schema-tools';
import sha from 'js-sha1';
import {
  folderNamesForDocument,
  folderRecordPath,
  type IndexDefinition,
  type makeIndexSublevel,
} from './datalayer';
import { FOLDER_KEY_PREFIX, INDEX_KEY_FIELD_SEPARATOR } from './level';

type IndexSublevel = ReturnType<typeof makeIndexSublevel>;

type IndexRange = {
  gt?: string;
  gte?: string;
  lt?: string;
  lte?: string;
  reverse: boolean;
};

type KeyRange = Pick<IndexRange, 'gte' | 'lt'>;

type FolderView = {
  folder: string;
  collection: Collection<true>;
  indexDefinition: IndexDefinition;
  folderIndex: IndexSublevel;
  collectionIndex: IndexSublevel;
  records: IndexSublevel;
  range: IndexRange;
};

type Subfolder = { key: string; recordPath: string };

// Sorts above the text before it followed by a separator.
const AFTER_KEY = '\x1E';

// Under the 1 MB DynamoDB returns in one query, unless paths are much over 100
// characters.
const KEY_PAGE_SIZE = 1500;

const RECORD_READS_AT_ONCE = 50;

// What Upstash returns in one request.
const SHORT_READ = 50;

const SUBFOLDER_KEYS = {
  gte: FOLDER_KEY_PREFIX,
  lt: INDEX_KEY_FIELD_SEPARATOR,
};

const MINUTE_LENGTH = 'YYYY-MM-DDTHH:mm'.length;

// The index keeps a date with a compact offset, `+0200` or `+02`, as written.
const INDEXED_DATE =
  /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:Z|([+-]\d{2})(\d{2})?)$/;

// A blank date is indexed as the epoch and an invalid one as its own text.
const isFolderDate = (value: string) => {
  const [, time, hours, minutes = '00'] = INDEXED_DATE.exec(value) ?? [];
  return !!time && !!Date.parse(time + (hours ? `${hours}:${minutes}` : 'Z'));
};

const firstValue = (key: string) => key.split(INDEX_KEY_FIELD_SEPARATOR, 1)[0];

const pathInKey = (key: string) =>
  key.slice(key.lastIndexOf(INDEX_KEY_FIELD_SEPARATOR) + 1);

// Without a limit, Upstash sends one request per 50 keys. TinaCloud's keys()
// also returns the upper bound, so every read here uses iterator().
async function* readKeyPagesFromEnd(
  index: IndexSublevel,
  { gte = '', ...upper }: KeyRange,
  firstLimit = KEY_PAGE_SIZE
) {
  let limit = firstLimit;
  let isFullPage: boolean;
  let end: Pick<IndexRange, 'lt' | 'lte'> = upper;
  do {
    const range = { gte, ...end, reverse: true, values: false, limit };
    const page = (await index.iterator(range).all()).map(([key]) => key);
    yield page.filter((key) => key !== end.lte);
    // Not `lt`: TinaCloud's store counts an excluded key towards the limit, and
    // reads a second page to make up for it.
    end = { lte: page[page.length - 1] };
    isFullPage = page.length === limit;
    limit = KEY_PAGE_SIZE;
  } while (isFullPage);
}

async function* keysOf(entries: AsyncIterable<[string, unknown]>) {
  for await (const [key] of entries) {
    yield key;
  }
}

// The folder's own index, in the store's order. All its subfolder keys come out
// as one FOLDER_KEY_PREFIX, where the store keeps them.
async function* readFolderIndex({ folderIndex, range }: FolderView) {
  const { gt, gte, ...upper } = range;
  const { lt, lte, ...lower } = range;
  const above = { ...upper, gte: INDEX_KEY_FIELD_SEPARATOR, values: false };
  const below = { ...lower, lt: FOLDER_KEY_PREFIX, values: false };
  if ((gt ?? lt)?.startsWith(FOLDER_KEY_PREFIX)) {
    // Only one side of the subfolders is left.
    const isSubfoldersFirst = !!gt !== range.reverse;
    if (isSubfoldersFirst) {
      yield FOLDER_KEY_PREFIX;
    }
    yield* keysOf(folderIndex.iterator(gt ? above : below));
    if (!isSubfoldersFirst) {
      yield FOLDER_KEY_PREFIX;
    }
    return;
  }
  const entries = folderIndex.iterator({ ...range, values: false });
  // Opened with the first read, so stores that snapshot then give both reads the
  // same version of the index.
  const beyondSubfolders = folderIndex.iterator(range.reverse ? below : above);
  try {
    let walked = 0;
    for await (const key of keysOf(entries)) {
      if (!key.startsWith(FOLDER_KEY_PREFIX)) {
        yield key;
        continue;
      }
      if (!walked++) {
        yield FOLDER_KEY_PREFIX;
      }
      if (walked === SHORT_READ) {
        yield* keysOf(beyondSubfolders);
        break;
      }
    }
  } finally {
    await beyondSubfolders.close();
  }
}

// Where the store puts a cursor among the collection index's keys, given that
// a subfolder comes before the documents of its date.
const splitAtCursor = ({ gt, lt }: IndexRange) => {
  const cursor = gt ?? lt;
  if (!cursor) {
    return;
  }
  const [date] = cursor.split(FOLDER_KEY_PREFIX, 1);
  return isFolderDate(date)
    ? cursor.replace(FOLDER_KEY_PREFIX, INDEX_KEY_FIELD_SEPARATOR)
    : `${firstValue(cursor)}${AFTER_KEY}`;
};

const makeSubfolderLookup = ({ folder, collection }: FolderView) => {
  const names = new Map<string, string>();
  const recordPaths = new Map<string, string>();
  // The subfolder a document is in, however deep.
  const subfolderOf = (documentPath: string) => {
    const folders = folderNamesForDocument(documentPath, collection.path || '');
    const depth = folders.indexOf(folder);
    const name = depth === -1 ? undefined : folders[depth + 1];
    if (!name) {
      return;
    }
    let recordPath = recordPaths.get(name);
    if (!recordPath) {
      recordPath = folderRecordPath(collection, sha.hex(name));
      recordPaths.set(name, recordPath);
      names.set(recordPath, name);
    }
    const pathInside = documentPath
      .split('/')
      .slice(depth + 1 - folders.length)
      .join('/');
    return { recordPath, pathInside };
  };
  return { names, subfolderOf };
};

type Lookup = ReturnType<typeof makeSubfolderLookup>;

// What reading down the collection index says about date values. Stores disagree
// on where text sorts among dates, so text counts as the date right below it.
const makeDates = ({ collectionIndex }: FolderView) => {
  const datesRead = new Map<string, number>();
  const datesBelow = new Map<string, string>();
  let waiting: string[] = [];
  const place = (texts: string[], date: string) => {
    for (const text of texts) {
      datesBelow.set(text, date);
    }
    return date;
  };
  // Called with each value in turn. A text waits for the next date.
  const passValue = (value: string) => {
    if (!isFolderDate(value)) {
      waiting.push(value);
      return false;
    }
    if (!datesRead.has(value)) {
      datesRead.set(value, datesRead.size);
    }
    place(waiting, value);
    waiting = [];
    return true;
  };
  // The first date among the index values below `end`, or '' with none.
  const findDate = async (value: string, end: string) => {
    const known = datesBelow.get(value);
    if (known !== undefined) {
      return known;
    }
    const passed = [value];
    const pages = readKeyPagesFromEnd(collectionIndex, { lt: end }, SHORT_READ);
    for await (const page of pages) {
      for (const below of page.map(firstValue)) {
        const date = isFolderDate(below) ? below : datesBelow.get(below);
        if (date !== undefined) {
          return place(passed, date);
        }
        passed.push(below);
      }
    }
    return place(passed, '');
  };
  const dateOrDateBelow = async (value: string) =>
    isFolderDate(value) ? value : findDate(value, value);
  const placeWaiting = async () => {
    if (waiting.length) {
      place(waiting, await dateOrDateBelow(waiting[waiting.length - 1]));
    }
  };
  // Upstash sorts `12:00-0500` above `12:00:30`, other stores below it, so
  // within such a minute the order they were read in decides.
  const isStoreOrdered = (date: string, other: string) =>
    date.slice(0, MINUTE_LENGTH) === other.slice(0, MINUTE_LENGTH) &&
    [date, other].some((value) => value[MINUTE_LENGTH] === '-');
  // `date` has been passed. `other` may not be: a document saved through an
  // overlapping collection has no key here, so it counts as the date the store
  // puts at or below it.
  const isNewer = async (date: string, other: string) => {
    const held =
      isStoreOrdered(date, other) && !datesRead.has(other)
        ? await findDate(other, `${other}${AFTER_KEY}`)
        : other;
    return isStoreOrdered(date, held)
      ? (datesRead.get(date) ?? Infinity) < (datesRead.get(held) ?? Infinity)
      : date > held;
  };
  return { passValue, placeWaiting, dateOrDateBelow, isNewer };
};

type Dates = ReturnType<typeof makeDates>;

// A subfolder to list, or with none, how far down the dates have been read.
type Step = { date: string; subfolder?: Subfolder };

/**
 * The dated subfolders on the wanted side of the cursor, in row order. Reading
 * the collection index from its newest end, a subfolder's first document is its
 * newest. Each page is read through before any of it is handed over.
 */
async function* readDatedSteps(
  { collectionIndex, range }: FolderView,
  { subfolderOf }: Lookup,
  { passValue, placeWaiting }: Dates,
  dated: Set<string>
): AsyncGenerator<Step> {
  const split = splitAtCursor(range);
  const reads: KeyRange[] = split
    ? [{ gte: split }, ...(range.lt ? [{ lt: split }] : [])]
    : [{}];
  let steps: Step[] = [];
  let reached: string | undefined;
  for (const read of reads) {
    const isWanted = read === reads[reads.length - 1];
    for await (const page of readKeyPagesFromEnd(collectionIndex, read)) {
      for (const documentKey of page) {
        const date = firstValue(documentKey);
        // Also for text dates: it names the subfolder.
        const subfolder = subfolderOf(pathInKey(documentKey));
        if (!passValue(date)) {
          continue;
        }
        reached = date;
        if (!subfolder || dated.has(subfolder.recordPath)) {
          continue;
        }
        const { recordPath, pathInside } = subfolder;
        dated.add(recordPath);
        // The key ends at the subfolder, so renaming the document keeps it.
        const key = documentKey.slice(0, -pathInside.length);
        const isCursorRow =
          !!split &&
          pathInKey(key) === pathInKey(split) &&
          date === firstValue(split);
        if (isWanted && !isCursorRow) {
          const rowKey = key.replace(
            INDEX_KEY_FIELD_SEPARATOR,
            FOLDER_KEY_PREFIX
          );
          steps.push({ date, subfolder: { key: rowKey, recordPath } });
        }
      }
      // Oldest first turns the whole read round, so it waits for the end.
      if (range.reverse && reached) {
        yield* steps;
        yield { date: reached };
        steps = [];
      }
    }
  }
  await placeWaiting();
  yield* steps.reverse();
}

const makeDatedSubfolders = async (
  view: FolderView,
  lookup: Lookup,
  dates: Dates
) => {
  const dated = new Set<string>();
  const steps = readDatedSteps(view, lookup, dates, dated);
  // Every page needs the first read, and it places most text dates.
  let step = await steps.next();

  // The next subfolders to list before a document of this date, or all of them.
  async function* takeBefore(date?: string) {
    const isDue = async (other: string) =>
      date === undefined ||
      (await dates.isNewer(other, date)) === view.range.reverse;
    while (step.done !== true && (await isDue(step.value.date))) {
      if (step.value.subfolder) {
        yield step.value.subfolder;
      }
      step = await steps.next();
    }
  }

  return { dated, takeBefore };
};

const readUndatedRecordPaths = async (
  { folderIndex }: FolderView,
  dated: Set<string>
) => {
  const undated = new Set<string>();
  for await (const page of readKeyPagesFromEnd(folderIndex, SUBFOLDER_KEYS)) {
    for (const recordPath of page.map(pathInKey)) {
      undated.add(recordPath);
    }
  }
  return [...undated].filter((recordPath) => !dated.has(recordPath));
};

// The collection index doesn't name a folder with no indexed document.
const readMissingNames = async (
  { records }: FolderView,
  { names }: Lookup,
  recordPaths: string[]
) => {
  const unnamed = recordPaths.filter((recordPath) => !names.has(recordPath));
  for (let i = 0; i < unnamed.length; i += RECORD_READS_AT_ONCE) {
    await Promise.all(
      unnamed.slice(i, i + RECORD_READS_AT_ONCE).map(async (recordPath) => {
        const record = await records.get(recordPath);
        names.set(recordPath, record?.__folderPath ?? recordPath);
      })
    );
  }
};

/**
 * The subfolders with no date, by name, as a full index lists them. Their key
 * holds the name, and a NUL, which no name has, so `a` sorts before `a<tab>b`.
 */
const readUndatedSubfolders = async (
  view: FolderView,
  lookup: Lookup,
  dated: Set<string>
) => {
  const recordPaths = await readUndatedRecordPaths(view, dated);
  await readMissingNames(view, lookup, recordPaths);
  const { gt, lt, reverse } = view.range;
  const cursor = gt ?? lt;
  const subfolders = recordPaths
    .map((recordPath): Subfolder => {
      const name = `${FOLDER_KEY_PREFIX}${lookup.names.get(recordPath)}\0`;
      const key = [name, recordPath].join(INDEX_KEY_FIELD_SEPARATOR);
      return { key, recordPath };
    })
    .filter(
      ({ key }) =>
        !cursor?.startsWith(FOLDER_KEY_PREFIX) ||
        (gt ? key > cursor : key < cursor)
    )
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  return reverse ? subfolders.reverse() : subfolders;
};

// Lets the resolver reuse a folder record `Database.query` read, keyed by the
// hydrator's index entry. Set only when `get` would read the same store.
export const folderRecords = new WeakMap<object, Record<string, any>>();

// The third value is the index key that `Database.query` reads a subfolder's
// path, and the record it gives the hydrator, from.
type FolderRow = [key: string, value: undefined, subfolderKey?: string];

/**
 * Rows of a folder view sorted by date. The store orders and bounds the
 * documents, and each subfolder is slotted in at the date of its newest one.
 * Returns undefined for a folder without subfolders.
 */
export const makeDateSortedFolderRows = async (view: FolderView) => {
  const anySubfolder = await view.folderIndex
    .iterator({ ...SUBFOLDER_KEYS, values: false, limit: 1 })
    .all();
  if (!anySubfolder.length) {
    return;
  }
  const lookup = makeSubfolderLookup(view);
  const dates = makeDates(view);
  const values = view.indexDefinition.fields.map(() => FOLDER_KEY_PREFIX);
  const toRow = ({ key, recordPath }: Subfolder): FolderRow => [
    key,
    undefined,
    [...values, recordPath].join(INDEX_KEY_FIELD_SEPARATOR),
  ];

  return (async function* (): AsyncGenerator<FolderRow> {
    const { dated, takeBefore } = await makeDatedSubfolders(
      view,
      lookup,
      dates
    );
    for await (const key of readFolderIndex(view)) {
      const isDocument = key !== FOLDER_KEY_PREFIX;
      const date = isDocument
        ? await dates.dateOrDateBelow(firstValue(key))
        : '';
      for await (const subfolder of takeBefore(date)) {
        yield toRow(subfolder);
      }
      if (isDocument) {
        yield [key, undefined];
      } else {
        yield* (await readUndatedSubfolders(view, lookup, dated)).map(toRow);
      }
    }
    for await (const subfolder of takeBefore()) {
      yield toRow(subfolder);
    }
  })();
};
