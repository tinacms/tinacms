/**

*/

import { JSONPath } from 'jsonpath-plus';
import sha from 'js-sha1';
import {
  ARRAY_ITEM_VALUE_SEPARATOR,
  BatchOp,
  CONTENT_ROOT_PREFIX,
  FOLDER_KEY_PREFIX,
  INDEX_KEY_FIELD_SEPARATOR,
  Level,
  SUBLEVEL_OPTIONS,
} from './level';
import type {
  Collectable,
  Collection,
  TinaSchema,
} from '@tinacms/schema-tools';
import { encodeLocator, visitReferences } from '../references/visit';
import path from 'path';
import { normalizePath } from './util';

export enum OP {
  EQ = 'eq',
  GT = 'gt',
  LT = 'lt',
  GTE = 'gte',
  LTE = 'lte',
  STARTS_WITH = 'startsWith',
  IN = 'in',
  EXISTS = 'exists',
}

export type BinaryFilter = {
  pathExpression: string;
  rightOperand: FilterOperand;
  operator: OP;
  type: string;
  pad?: PadDefinition;
  list: boolean;
};
export type TernaryFilter = {
  pathExpression: string;
  leftOperand: FilterOperand;
  rightOperand: FilterOperand;
  leftOperator: OP.GTE | OP.GT;
  rightOperator: OP.LT | OP.LTE;
  type: string;
  pad?: PadDefinition;
  list: boolean;
};
export type IndexDefinition = {
  fields: {
    bodyTemplates?: string[];
    name: string;
    type?: string;
    pad?: PadDefinition;
    list: boolean;
  }[];
};

export type PadDefinition = {
  fillString: string;
  maxLength: number;
  decimalPrecision?: number;
};

export type FilterOperand = string | number | boolean | string[] | number[];
export type FilterCondition = {
  filterExpression: Record<string, FilterOperand>;
  filterPath: string;
};
type StringEscaper = <T extends string | string[]>(input: T) => T;

export const DEFAULT_COLLECTION_SORT_KEY = '__filepath__';
export const REFS_COLLECTIONS_SORT_KEY = '__refs__';
export const REFS_REFERENCE_FIELD = '__tina_ref__';
export const REFS_PATH_FIELD = '__tina_ref_path__';
export const DEFAULT_NUMERIC_LPAD = 4;
export const DEFAULT_NUMERIC_DECIMAL_PRECISION = 3;
export const DEFAULT_NUMERIC_PAD: PadDefinition = {
  fillString: '0',
  maxLength: DEFAULT_NUMERIC_LPAD + 1 + DEFAULT_NUMERIC_DECIMAL_PRECISION,
  decimalPrecision: DEFAULT_NUMERIC_DECIMAL_PRECISION,
};

export const ensureUTC = (value: string): string => {
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/i.test(s)) {
    return `${s}Z`;
  }
  return s;
};

// Persisted sort keys and v3 scalar comparisons must match existing indexes.
const indexDate = (value: string) =>
  value.includes('T') && !/[Zz]|[+-]\d{2}:\d{2}$/.test(value)
    ? `${value}Z`
    : value;

// `/[\r\n]+$/` takes seconds on a long run of line breaks inside a body.
const trimLineBreaks = (value: string) => {
  const isBreak = (index: number) =>
    value[index] === '\r' || value[index] === '\n';
  let start = 0;
  let end = value.length;
  while (start < end && isBreak(start)) start++;
  while (end > start && isBreak(end - 1)) end--;
  return value.slice(start, end);
};

// `useISO` picks how a date without a zone is read. `numericStrings` reads "1704067200000" as milliseconds.
const parseDatetimeUTC = (
  value: unknown,
  useISO = false,
  numericStrings = !useISO
): string => {
  const n = !numericStrings && typeof value === 'string' ? NaN : Number(value);
  const d = Number.isNaN(n)
    ? new Date(useISO ? ensureUTC(String(value)) : indexDate(String(value)))
    : new Date(n);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
};

// YAML and TOML parse an unquoted date into a Date, whatever the field's type.
const dateToISOString = (value: unknown): unknown =>
  value instanceof Date ? value.toISOString() : value;

const padValue = (val: any, pad: PadDefinition): string => {
  if (pad.decimalPrecision !== undefined) {
    const n = Number(val);
    if (!Number.isNaN(n)) {
      return n
        .toFixed(pad.decimalPrecision)
        .padStart(pad.maxLength, pad.fillString);
    }
  }
  return String(val).padStart(pad.maxLength, pad.fillString);
};

const applyPadding = (input: any, pad?: PadDefinition) => {
  if (pad) {
    if (Array.isArray(input)) {
      return (input as any[]).map((val) => padValue(val, pad));
    } else {
      return padValue(input, pad);
    }
  }
  return input;
};

const getFilterOperator = (
  expression: Record<string, FilterOperand>,
  operand: string
) => {
  return (expression[operand] || expression[operand] === 0) && operand;
};

const inferOperatorFromFilter = (filterOperator: string) => {
  switch (filterOperator) {
    case 'after':
      return OP.GT;

    case 'before':
      return OP.LT;

    case 'eq':
      return OP.EQ;

    case 'startsWith':
      return OP.STARTS_WITH;

    case 'lt':
      return OP.LT;

    case 'lte':
      return OP.LTE;

    case 'gt':
      return OP.GT;

    case 'gte':
      return OP.GTE;

    case 'in':
      return OP.IN;
    case 'exists':
      return OP.EXISTS;

    default:
      throw new Error(`unsupported filter condition: '${filterOperator}'`);
  }
};

export const INDEX_FIELD_MAX_LENGTH = 100;

export const makeKeyForField = <T extends object>(
  definition: IndexDefinition,
  data: T,
  stringEscaper: StringEscaper,
  maxStringLength: number = INDEX_FIELD_MAX_LENGTH
): string | null => {
  const valueParts = [];
  for (const field of definition.fields) {
    const key = field.bodyTemplates?.includes(data['_template'])
      ? '$_body'
      : field.name;
    const rawValue = Object.hasOwn(data, key) ? data[key] : undefined;
    if (rawValue != null) {
      let resolvedValue: string;
      if (field.type === 'datetime') {
        // Deletes read JSON, so use the same representation for parsed YAML dates.
        resolvedValue = parseDatetimeUTC(
          Array.isArray(rawValue) ? rawValue.map(dateToISOString) : rawValue
        );
      } else {
        if (field.type === 'string') {
          const stringValue = Array.isArray(rawValue)
            ? rawValue.filter((item) => item != null).map(dateToISOString)
            : dateToISOString(rawValue);
          const escapedString = stringEscaper(stringValue as string | string[]);
          if (Array.isArray(escapedString)) {
            resolvedValue = escapedString
              .sort()
              .join(ARRAY_ITEM_VALUE_SEPARATOR);
          } else {
            resolvedValue = escapedString;
          }
        } else {
          resolvedValue = String(rawValue);
        }
      }
      // A save and a reindex can read the same body with different outer line breaks.
      if (key === '$_body' && typeof rawValue === 'string')
        resolvedValue = trimLineBreaks(resolvedValue);
      valueParts.push(
        applyPadding(resolvedValue.substring(0, maxStringLength), field.pad)
      );
    } else {
      return null; // tell caller that one of the fields is missing and we can't index
    }
  }

  return valueParts.join(INDEX_KEY_FIELD_SEPARATOR);
};

// A query operand and the stored value it is compared with must parse the same way.
const parseFilterDate = (
  value: unknown,
  isList: boolean,
  legacyScalars: boolean
) => parseDatetimeUTC(value, isList || !legacyScalars, legacyScalars);

export const coerceFilterChainOperands = (
  filterChain: (BinaryFilter | TernaryFilter)[],
  escapeString: StringEscaper = stringEscaper,
  legacyScalars = true
) => {
  const result: (BinaryFilter | TernaryFilter)[] = [];
  if (filterChain.length) {
    // convert operands by type
    for (const filter of filterChain) {
      if ('operator' in filter && filter.operator === OP.EXISTS) {
        result.push(filter);
        continue;
      }
      const dataType: string = filter.type;
      if (dataType === 'datetime') {
        const parseDate = (value: unknown) => {
          if (value == null)
            throw new Error(
              'Expected a non-null datetime. Use exists to check presence.'
            );
          return parseFilterDate(value, filter.list, legacyScalars);
        };
        const { rightOperand } = filter;
        result.push({
          ...filter,
          ...('leftOperand' in filter && {
            leftOperand: parseDate(filter.leftOperand),
          }),
          rightOperand: Array.isArray(rightOperand)
            ? rightOperand.map(parseDate)
            : parseDate(rightOperand),
        });
      } else if (dataType === 'string') {
        const encode = (value: FilterOperand) =>
          applyPadding(escapeString(value as string | string[]), filter.pad);
        result.push({
          ...filter,
          ...('leftOperand' in filter && {
            leftOperand: encode(filter.leftOperand),
          }),
          rightOperand: encode(filter.rightOperand),
        });
      } else {
        result.push({ ...filter });
      }
    }
  }

  return result;
};

function operatorMatchesBinaryFilter(
  operator: OP,
  operands: FilterOperand[],
  filter: BinaryFilter | TernaryFilter
) {
  const right = filter.rightOperand;
  return operands.some((value) => {
    switch (operator) {
      case OP.EQ:
        return value === right;
      case OP.GT:
        return value > right;
      case OP.LT:
        return value < right;
      case OP.GTE:
        return value >= right;
      case OP.LTE:
        return value <= right;
      case OP.IN:
        return (right as FilterOperand[]).indexOf(value) >= 0;
      case OP.STARTS_WITH:
        return typeof value === 'string' && value.startsWith(right as string);
      default:
        throw new Error(`unexpected operator ${operator}`);
    }
  });
}

function operatorMatchesTernaryFilter(
  operands: FilterOperand[],
  filter: TernaryFilter
) {
  const { leftOperator, leftOperand, rightOperator, rightOperand } = filter;
  return operands.some(
    (value) =>
      (leftOperator === OP.GTE ? value >= leftOperand : value > leftOperand) &&
      (rightOperator === OP.LTE ? value <= rightOperand : value < rightOperand)
  );
}

export const makeFilter = ({
  filterChain,
  legacyScalars = false,
}: {
  legacyScalars?: boolean;
  filterChain?: (BinaryFilter | TernaryFilter)[];
}): ((values: Record<string, object | FilterOperand>) => boolean) => {
  // Each list selector starts a scope where all sibling predicates must match the same item.
  const groups = new Map<string, (BinaryFilter | TernaryFilter)[]>();
  const fields: (BinaryFilter | TernaryFilter)[] = [];
  for (const filter of filterChain ?? []) {
    const path = filter.pathExpression;
    const end = path.indexOf('].');
    if (end < 0) {
      fields.push(filter);
      continue;
    }
    const selector = path.slice(0, end + 1);
    const group = groups.get(selector) ?? [];
    group.push({ ...filter, pathExpression: path.slice(end + 2) });
    groups.set(selector, group);
  }
  const lists = Array.from(groups, ([path, children]) => ({
    path,
    matches: makeFilter({ filterChain: children, legacyScalars }),
  }));
  return (values: Record<string, object>) => {
    for (const { path, matches } of lists) {
      if (
        !JSONPath({ path, json: values }).some(
          (item: Record<string, object>) => item != null && matches(item)
        )
      )
        return false;
    }
    for (const filter of fields) {
      const dataType = filter.type;
      const isList = filter.list;
      const matchesAtPath = JSONPath({
        path: filter.pathExpression,
        json: values,
      });
      if ('operator' in filter && filter.operator === OP.EXISTS) {
        if (
          matchesAtPath.some((value: unknown) => value != null) !==
          filter.rightOperand
        )
          return false;
        continue;
      }
      // Legacy list fields may contain a single scalar.
      const resolvedValues = (
        isList ? matchesAtPath.flat() : matchesAtPath
      ).filter(
        (value: unknown) =>
          value != null ||
          (legacyScalars &&
            !isList &&
            (dataType === 'number' ||
              dataType === 'boolean' ||
              (dataType === 'string' &&
                'operator' in filter &&
                filter.operator === OP.EQ &&
                filter.rightOperand === null)))
      );
      if (!resolvedValues.length) return false;
      let operands: FilterOperand[];
      if (
        dataType === 'string' ||
        dataType === 'image' ||
        dataType === 'reference'
      ) {
        operands = resolvedValues;
      } else if (dataType === 'number') {
        operands = resolvedValues.map(Number);
      } else if (dataType === 'datetime') {
        operands = resolvedValues.map((value) =>
          parseFilterDate(value, isList, legacyScalars)
        );
      } else if (dataType === 'boolean') {
        operands = resolvedValues.map(
          (value) => value === true || value === 'true' || value === '1'
        );
      } else {
        throw new Error(`Unexpected datatype ${dataType}`);
      }

      const matches =
        'operator' in filter
          ? operatorMatchesBinaryFilter(filter.operator, operands, filter)
          : operatorMatchesTernaryFilter(operands, filter);
      if (!matches) {
        return false;
      }
    }
    return true;
  };
};

export const makeFilterChain = ({
  conditions,
}: {
  conditions: FilterCondition[];
}) => {
  const filterChain: (BinaryFilter | TernaryFilter)[] = [];
  if (!conditions) {
    return filterChain;
  }

  for (const condition of conditions) {
    const { filterPath, filterExpression } = condition;
    const { _type, _list, ...keys } = filterExpression;
    const [key1, key2, ...extraKeys] = Object.keys(keys);
    if (extraKeys.length) {
      throw new Error(
        `Unexpected keys: [${extraKeys.join(',')}] in filter expression`
      );
    }

    if ('exists' in keys && typeof keys.exists !== 'boolean')
      throw new Error(
        `Expected a boolean for the exists filter on ${filterPath}`
      );
    if (key1 && !key2) {
      if (key1 === 'in') {
        if (!Array.isArray(filterExpression.in))
          throw new Error(`Expected a list for the in filter on ${filterPath}`);
        if (
          _type !== 'number' &&
          filterExpression.in.some((value) => value == null)
        )
          throw new Error(
            `Expected non-null entries for the in filter on ${filterPath}`
          );
      }
      filterChain.push({
        list: _list as boolean,
        pathExpression: filterPath,
        rightOperand: filterExpression[key1],
        operator: inferOperatorFromFilter(key1),
        type: _type as string,
        pad: _type === 'number' ? DEFAULT_NUMERIC_PAD : undefined,
      });
    } else if (key1 && key2) {
      const leftFilterOperator =
        getFilterOperator(filterExpression, 'gt') ||
        getFilterOperator(filterExpression, 'gte') ||
        getFilterOperator(filterExpression, 'after') ||
        undefined;

      const rightFilterOperator =
        getFilterOperator(filterExpression, 'lt') ||
        getFilterOperator(filterExpression, 'lte') ||
        getFilterOperator(filterExpression, 'before') ||
        undefined;

      let leftOperand: FilterOperand;
      let rightOperand: FilterOperand;
      if (rightFilterOperator && leftFilterOperator) {
        if (key1 === leftFilterOperator) {
          leftOperand = filterExpression[key1];
          rightOperand = filterExpression[key2];
        } else {
          rightOperand = filterExpression[key1];
          leftOperand = filterExpression[key2];
        }

        filterChain.push({
          list: _list as boolean,
          pathExpression: filterPath,
          rightOperand,
          leftOperand,
          leftOperator: inferOperatorFromFilter(leftFilterOperator) as
            | OP.GT
            | OP.GTE,
          rightOperator: inferOperatorFromFilter(rightFilterOperator) as
            | OP.LT
            | OP.LTE,
          type: _type as string,
          pad: _type === 'number' ? DEFAULT_NUMERIC_PAD : undefined,
        });
      } else {
        throw new Error(
          `Filter on field '${filterPath}' has invalid combination of conditions: '${key1}, ${key2}'`
        );
      }
    }
  }
  return filterChain;
};

export const makeFilterSuffixes = (
  filterChain: (BinaryFilter | TernaryFilter)[],
  index: IndexDefinition
): { left?: string; right?: string } | undefined => {
  if (filterChain && filterChain.length) {
    const indexFields = index.fields.map((field) => field.name);
    const orderedFilterChain = [];
    for (const filter of filterChain) {
      // A list has a single sort key. A later item may match even when
      // the key prefix does not. A body key drops the outer line breaks.
      if (filter.list || filter.pathExpression === '$_body') return;
      // Reverse references store full paths only in the index, never on the document.
      if (
        filter.pathExpression !== REFS_REFERENCE_FIELD &&
        typeof filter.rightOperand === 'string' &&
        filter.rightOperand.length >= INDEX_FIELD_MAX_LENGTH
      )
        return;
      const idx = indexFields.indexOf(filter.pathExpression);
      if (idx === -1) {
        // filter chain path expression not present on index
        return;
      }

      if (
        'operator' in filter &&
        (filter.operator === OP.IN || filter.operator === OP.EXISTS)
      ) {
        // Neither predicate describes a single index range.
        return;
      }

      orderedFilterChain[idx] = filter;
    }

    const baseFragments = [];
    let rightSuffix;
    let leftSuffix;
    let ternaryFilter = false;
    if (
      orderedFilterChain[filterChain.length - 1] &&
      !orderedFilterChain[filterChain.length - 1].operator
    ) {
      ternaryFilter = true;
    }
    for (let i = 0; i < orderedFilterChain.length; i++) {
      const filter = orderedFilterChain[i];
      if (!filter) {
        // ensure no gaps in the prefix
        return;
      }

      if (Number(i) < indexFields.length - 1) {
        if (!(filter as BinaryFilter).operator) {
          // Lower order fields can not use TernaryFilter
          return;
        }

        // Lower order fields must use equality operator
        const binaryFilter: BinaryFilter = filter as BinaryFilter;
        if (binaryFilter.operator !== OP.EQ) {
          return;
        }

        baseFragments.push(
          applyPadding(
            orderedFilterChain[i].rightOperand,
            orderedFilterChain[i].pad
          )
        );
      } else {
        if (ternaryFilter) {
          leftSuffix = applyPadding(
            orderedFilterChain[i].leftOperand,
            orderedFilterChain[i].pad
          );
          rightSuffix = applyPadding(
            orderedFilterChain[i].rightOperand,
            orderedFilterChain[i].pad
          );
        } else {
          const op = orderedFilterChain[i].operator;
          const operand = applyPadding(
            orderedFilterChain[i].rightOperand,
            orderedFilterChain[i].pad
          );
          if (op === OP.LT || op === OP.LTE) {
            rightSuffix = operand;
          } else if (op === OP.GT || op === OP.GTE) {
            leftSuffix = operand;
          } else {
            // STARTS_WITH or EQ
            rightSuffix = operand;
            leftSuffix = operand;
          }
        }
      }
    }

    if (
      orderedFilterChain.length < indexFields.length &&
      !index.fields
        .slice(0, orderedFilterChain.length)
        .some((field) => field.list)
    ) {
      const prefix = baseFragments.join(INDEX_KEY_FIELD_SEPARATOR);
      return {
        left: prefix,
        right: prefix,
      };
    }

    return {
      left:
        (leftSuffix &&
          [...baseFragments, leftSuffix].join(INDEX_KEY_FIELD_SEPARATOR)) ||
        undefined,
      right:
        (rightSuffix &&
          [...baseFragments, rightSuffix].join(INDEX_KEY_FIELD_SEPARATOR)) ||
        undefined,
    };
  } else {
    return {};
  }
};

export const FOLDER_ROOT = '~';
type FolderTree = Record<string, Set<string>>;

const stripCollectionFromPath = (collectionPath: string, path: string) => {
  const collectionPathParts = collectionPath.split('/');
  const pathParts = path.split('/');
  const strippedPathParts = pathParts.slice(collectionPathParts.length);
  return strippedPathParts.join('/');
};

export class FolderTreeBuilder {
  _tree: FolderTree;

  constructor() {
    this._tree = {
      [FOLDER_ROOT]: new Set<string>(),
    };
  }

  get tree() {
    return this._tree;
  }

  update(documentPath: string, collectionPath: string) {
    const folders = folderNamesForDocument(documentPath, collectionPath);
    folders.forEach((folder, index) => {
      this._tree[folder] ??= new Set<string>();
      const child = folders[index + 1];
      if (child) {
        this._tree[folder].add(child);
      }
    });

    const current = folders[folders.length - 1];
    return current === FOLDER_ROOT ? FOLDER_ROOT : sha.hex(current);
  }
}

// The folders holding a document, outermost first: ['~', '~/a', '~/a/deep'].
const folderNamesForDocument = (
  documentPath: string,
  collectionPath: string
) => {
  let folderPath = path.dirname(normalizePath(documentPath));
  if (folderPath === '.') {
    folderPath = '';
  }
  if (collectionPath) {
    folderPath = stripCollectionFromPath(collectionPath, folderPath);
  }
  const folders = [FOLDER_ROOT];
  for (const part of folderPath.split('/').filter((part) => part.length)) {
    folders.push(normalizePath(path.join(folders[folders.length - 1], part)));
  }
  return folders;
};

const folderRecordPath = (collection: Collection<true>, folderHash: string) =>
  `${collection.path}/${folderHash}.${collection.format}`;

const pathInKey = (key: string) =>
  key.slice(key.lastIndexOf(INDEX_KEY_FIELD_SEPARATOR) + 1);

type IndexSublevel = ReturnType<typeof makeIndexSublevel>;

type IndexRange = {
  gt?: string;
  gte?: string;
  lt?: string;
  lte?: string;
  reverse: boolean;
};

type KeyRange = Pick<IndexRange, 'gte' | 'lt'>;

type Side = 'before' | 'after';

// Sorts above the text before it followed by a separator.
const AFTER_KEY = '\x1E';

const DATE_LENGTH = 'YYYY-MM-DDTHH:mm:ss.sssZ'.length;

const KEY_PAGE_SIZE = 1000;

const RECORD_READS_AT_ONCE = 50;

// What Upstash returns in one request.
const SUBFOLDER_KEYS_TO_WALK = 50;

// Without a limit, Upstash sends one request per 50 keys.
async function* readKeys(index: IndexSublevel, { gte, lt }: KeyRange = {}) {
  const end = lt === undefined ? {} : { lt };
  let start: { gt?: string; gte?: string } = gte === undefined ? {} : { gte };
  let page: string[];
  do {
    page = await index.keys({ ...start, ...end, limit: KEY_PAGE_SIZE }).all();
    yield* page;
    start = { gt: page[page.length - 1] };
  } while (page.length === KEY_PAGE_SIZE);
}

// A blank date is indexed as the epoch and an invalid one as its own text.
const isEligibleFolderDate = (value: string) => {
  const time = Date.parse(value);
  return (
    !!time &&
    value.length === DATE_LENGTH &&
    new Date(time).toISOString() === value
  );
};

const firstValue = (key: string) =>
  key.slice(0, key.indexOf(INDEX_KEY_FIELD_SEPARATOR));

// A subfolder's cursor key is generated, so its row also carries its own key.
type FolderRow = [key: string, value: undefined, subfolderKey?: string];

// The folder's own index, in the store's order, with the undated subfolders
// yielded together where the store keeps the subfolder keys.
async function* readFolderIndex(
  index: IndexSublevel,
  range: IndexRange,
  undated: string[]
) {
  const { gt, gte, ...upper } = range;
  const { lt, lte, ...lower } = range;
  const above = { ...upper, gte: INDEX_KEY_FIELD_SEPARATOR };
  const below = { ...lower, lt: FOLDER_KEY_PREFIX };
  if ((gt ?? lt)?.startsWith(FOLDER_KEY_PREFIX)) {
    const undatedFirst = !!gt !== range.reverse;
    if (undatedFirst) {
      yield* undated;
    }
    yield* index.keys(gt ? above : below);
    if (!undatedFirst) {
      yield* undated;
    }
    return;
  }
  const keys = index.keys(range);
  // Opened with the first read, so both see the same version of the index.
  const beyondSubfolders = index.keys(range.reverse ? below : above);
  try {
    let subfolders = 0;
    for await (const key of keys) {
      if (!key.startsWith(FOLDER_KEY_PREFIX)) {
        yield key;
        continue;
      }
      subfolders++;
      if (subfolders === 1) {
        yield* undated;
      }
      if (subfolders === SUBFOLDER_KEYS_TO_WALK) {
        return yield* beyondSubfolders;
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
  return cursor.startsWith(FOLDER_KEY_PREFIX, DATE_LENGTH)
    ? cursor.replace(FOLDER_KEY_PREFIX, INDEX_KEY_FIELD_SEPARATOR)
    : `${firstValue(cursor)}${AFTER_KEY}`;
};

/**
 * Rows of a folder view sorted by date. The store orders and bounds the
 * documents, and each subfolder is slotted in at its newest eligible date.
 * Returns undefined for a folder without subfolders.
 */
export const makeDateSortedFolderRows = async ({
  folder,
  collection,
  folderIndex,
  collectionIndex,
  records,
  range,
}: {
  folder: string;
  collection: Collection<true>;
  folderIndex: IndexSublevel;
  collectionIndex: IndexSublevel;
  records: IndexSublevel;
  range: IndexRange;
}) => {
  const ownKeys = new Map<string, string>();
  for await (const key of readKeys(folderIndex, {
    gte: FOLDER_KEY_PREFIX,
    lt: INDEX_KEY_FIELD_SEPARATOR,
  })) {
    // Partial reindexes can store a folder under several keys. The callback gets
    // the highest, whichever the store returns first.
    if (!(ownKeys.get(pathInKey(key)) > key)) {
      ownKeys.set(pathInKey(key), key);
    }
  }
  if (!ownKeys.size) {
    return;
  }

  // Each subfolder's name by its record path, and the subfolder of each document.
  const names = new Map<string, string>();
  const recordPaths = new Map<string, string>();
  const subfolders = new Map<string, { path: string; pathInFolder: string }>();
  // Records include folder placeholders, which no index lists.
  const contentRange = collection.path
    ? { gte: `${collection.path}/`, lt: `${collection.path}0` }
    : {};
  for await (const documentPath of readKeys(records, contentRange)) {
    const folders = folderNamesForDocument(documentPath, collection.path || '');
    const depth = folders.indexOf(folder);
    const child = depth === -1 ? undefined : folders[depth + 1];
    if (!child) {
      continue;
    }
    let path = recordPaths.get(child);
    if (!path) {
      path = folderRecordPath(collection, sha.hex(child));
      recordPaths.set(child, path);
      names.set(path, child);
    }
    const pathInFolder = documentPath
      .split('/')
      .slice(depth + 1 - folders.length)
      .join('/');
    subfolders.set(documentPath, { path, pathInFolder });
  }
  // A folder emptied since the last full index has its name in its record only.
  const unnamed = [...ownKeys.keys()].filter((path) => !names.has(path));
  for (let i = 0; i < unnamed.length; i += RECORD_READS_AT_ONCE) {
    await Promise.all(
      unnamed.slice(i, i + RECORD_READS_AT_ONCE).map(async (path) => {
        const record = await records.get(path);
        if (record?.__folderPath) {
          names.set(path, record.__folderPath);
        }
      })
    );
  }

  const dated = new Map<string, { key: string; date: string; side: Side }>();
  // Stores disagree on where text sorts among dates, so note the date it follows.
  const dateBeforeText = new Map<string, string>();
  let date = '';
  const split = splitAtCursor(range);
  const sides: [Side, KeyRange][] = split
    ? [
        ['before', { lt: split }],
        ['after', { gte: split }],
      ]
    : [[range.reverse ? 'before' : 'after', {}]];
  for (const [side, keys] of sides) {
    for await (const key of readKeys(collectionIndex, keys)) {
      const value = firstValue(key);
      if (!isEligibleFolderDate(value)) {
        dateBeforeText.set(value, date);
        continue;
      }
      date = value;
      const subfolder = subfolders.get(pathInKey(key));
      if (!subfolder) {
        continue;
      }
      // Deleting first keeps the map in the order of each newest date.
      dated.delete(subfolder.path);
      dated.set(subfolder.path, {
        // The key ends at the subfolder, so renaming the document keeps it.
        key: key.slice(0, -subfolder.pathInFolder.length),
        date,
        side,
      });
    }
  }

  // By name, as a full index lists them, whatever order they were indexed in.
  // No name holds a NUL, so one that starts with another sorts after it.
  const undatedKey = (path: string) =>
    `${FOLDER_KEY_PREFIX}${names.get(path) ?? path}\0${INDEX_KEY_FIELD_SEPARATOR}${path}`;
  const cursor = range.gt ?? range.lt;
  const undated = [...ownKeys.keys()]
    .filter((path) => !dated.has(path))
    .map(undatedKey)
    .filter(
      (key) =>
        !cursor?.startsWith(FOLDER_KEY_PREFIX) ||
        (range.gt ? key > cursor : key < cursor)
    )
    .sort();
  if (range.reverse) {
    undated.reverse();
  }

  const wanted: Side =
    range.gt || (!range.reverse && !range.lt) ? 'after' : 'before';
  const isCursorRow = ({ key, date }: { key: string; date: string }) =>
    !!split &&
    pathInKey(key) === pathInKey(split) &&
    date === firstValue(split);
  const queue = [...dated]
    .filter(
      ([path, row]) =>
        ownKeys.has(path) && row.side === wanted && !isCursorRow(row)
    )
    .map(([path, { key, date }]) => ({
      ownKey: ownKeys.get(path),
      date,
      key: key.replace(INDEX_KEY_FIELD_SEPARATOR, FOLDER_KEY_PREFIX),
    }));
  if (range.reverse) {
    queue.reverse();
  }

  const dateOrDateBefore = async (key: string): Promise<string> => {
    const value = firstValue(key);
    if (isEligibleFolderDate(value)) {
      return value;
    }
    if (!dateBeforeText.has(value)) {
      // Text saved through another collection isn't in the collection index, so
      // ask the store which key it would follow there.
      const [previous] = await collectionIndex
        .keys({ lt: key, reverse: true, limit: 1 })
        .all();
      dateBeforeText.set(
        value,
        previous === undefined ? '' : await dateOrDateBefore(previous)
      );
    }
    return dateBeforeText.get(value);
  };

  return (async function* (): AsyncGenerator<FolderRow> {
    for await (const key of readFolderIndex(folderIndex, range, undated)) {
      const isSubfolder = key.startsWith(FOLDER_KEY_PREFIX);
      const rowDate = isSubfolder ? '' : await dateOrDateBefore(key);
      while (queue.length && queue[0].date <= rowDate !== range.reverse) {
        const { ownKey, key } = queue.shift();
        yield [key, undefined, ownKey];
      }
      yield [
        key,
        undefined,
        isSubfolder ? ownKeys.get(pathInKey(key)) : undefined,
      ];
    }
    for (const { ownKey, key } of queue) {
      yield [key, undefined, ownKey];
    }
  })();
};

export const makeFolderOpsForCollection = <T extends object>(
  folderTree: FolderTree,
  collection: Collection<true>,
  indexDefinitions: Record<string, IndexDefinition>,
  opType: 'put' | 'del',
  level: Level,
  escapeStr: StringEscaper = stringEscaper
): BatchOp[] => {
  const result: BatchOp[] = [];

  const data: any = {};
  const indexedValues: Record<string, string | null> = {};
  for (const [sort, indexDefinition] of Object.entries(indexDefinitions)) {
    for (const field of indexDefinition.fields) {
      data[field.name] = FOLDER_KEY_PREFIX;
    }
    indexedValues[sort] = makeKeyForField<T>(indexDefinition, data, escapeStr);
  }
  const baseCharacter = 'a'.charCodeAt(0);

  for (const [folderName, folder] of Object.entries(folderTree)) {
    const parentFolderKey =
      folderName === FOLDER_ROOT ? FOLDER_ROOT : sha.hex(folderName);
    const folderCollectionSublevel = level.sublevel(
      `${collection.name}_${parentFolderKey}`,
      SUBLEVEL_OPTIONS
    );
    let folderSortingIdx = 0;
    for (const path of Array.from(folder).sort()) {
      for (const [sort] of Object.entries(indexDefinitions)) {
        const indexSublevel = makeIndexSublevel(folderCollectionSublevel, sort);
        const subFolderKey = sha.hex(path);
        if (sort === DEFAULT_COLLECTION_SORT_KEY) {
          result.push({
            type: opType,
            key: folderRecordPath(collection, subFolderKey),
            sublevel: indexSublevel,
            value: {} as T,
          });
        } else {
          // generate index value with sort by folderIdx regardless of the index
          const indexValue = `${FOLDER_KEY_PREFIX}${String.fromCharCode(
            baseCharacter + folderSortingIdx
          )}${indexedValues[sort].substring(1)}`;
          result.push({
            type: opType,
            key: `${indexValue}${INDEX_KEY_FIELD_SEPARATOR}${folderRecordPath(collection, subFolderKey)}`,
            sublevel: indexSublevel,
            value: {} as T,
          });
        }
      }
      folderSortingIdx++;
    }

    if (folderName !== FOLDER_ROOT) {
      result.push({
        type: 'put',
        key: folderRecordPath(collection, parentFolderKey),
        value: {
          __collection: collection.name,
          __folderBasename: path.basename(folderName),
          __folderPath: folderName,
        },
        sublevel: level.sublevel<string, Record<string, any>>(
          CONTENT_ROOT_PREFIX,
          SUBLEVEL_OPTIONS
        ),
      });
    }
  }

  return result;
};

// Every write, read and delete sweep of a sort index goes through here, so all
// of them address the same sublevel.
export const makeIndexSublevel = (collectionSublevel: Level, sort: string) =>
  collectionSublevel.sublevel(sort, SUBLEVEL_OPTIONS);

export const makeIndexOpsForDocument = <T extends object>(
  filepath: string,
  collection: string | undefined,
  indexDefinitions: Record<string, IndexDefinition>,
  data: T,
  opType: 'put' | 'del',
  level: Level,
  escapeStr: StringEscaper = stringEscaper
): BatchOp[] => {
  const result: BatchOp[] = [];

  if (collection) {
    const collectionSublevel = level.sublevel(collection, SUBLEVEL_OPTIONS);
    for (const [sort, definition] of Object.entries(indexDefinitions)) {
      const indexedValue = makeKeyForField<T>(definition, data, escapeStr);
      const indexSublevel = makeIndexSublevel(collectionSublevel, sort);
      if (sort === DEFAULT_COLLECTION_SORT_KEY) {
        result.push({
          type: opType,
          key: filepath,
          sublevel: indexSublevel,
          value: opType === 'put' ? ({} as T) : undefined,
        });
      } else {
        if (indexedValue !== null) {
          result.push({
            type: opType,
            key: `${indexedValue}${INDEX_KEY_FIELD_SEPARATOR}${filepath}`,
            sublevel: indexSublevel,
            value: opType === 'put' ? ({} as T) : undefined,
          });
        }
      }
    }
  }
  return result;
};

export const makeRefOpsForDocument = <T extends object>(
  filepath: string,
  collectionName: string | undefined,
  tinaSchema: TinaSchema | undefined,
  data: T,
  opType: 'put' | 'del',
  level: Level
): BatchOp[] => {
  const result: BatchOp[] = [];
  if (!collectionName || !tinaSchema) {
    return result;
  }

  let collection: Collectable;
  try {
    collection = tinaSchema.getCollection(collectionName);
  } catch {
    return result;
  }

  const byCollection = new Map<string, { ref: string; locator: string }[]>();
  visitReferences(
    data as Record<string, unknown>,
    collection,
    tinaSchema,
    ({ value, collections, locator }) => {
      const encoded = encodeLocator(locator);
      for (const target of collections) {
        const entries = byCollection.get(target) ?? [];
        entries.push({ ref: value, locator: encoded });
        byCollection.set(target, entries);
      }
    }
  );

  for (const [target, entries] of byCollection) {
    const refSublevel = makeIndexSublevel(
      level.sublevel(target, SUBLEVEL_OPTIONS),
      REFS_COLLECTIONS_SORT_KEY
    );
    for (const { ref, locator } of entries) {
      result.push({
        type: opType,
        key: `${ref}${INDEX_KEY_FIELD_SEPARATOR}${locator}${INDEX_KEY_FIELD_SEPARATOR}${filepath}`,
        sublevel: refSublevel,
        value: opType === 'put' ? ({} as T) : undefined,
      });
    }
  }
  return result;
};

export const makeStringEscaper = (
  regex: RegExp,
  replacement: string
): StringEscaper => {
  return <T extends string | string[]>(input: T): T => {
    if (Array.isArray(input)) {
      return (input as string[]).map((val) =>
        val.replace(regex, replacement)
      ) as T;
    } else {
      if (typeof input === 'string') {
        return (input as string).replace(regex, replacement) as T;
      } else {
        return input as T;
      }
    }
  };
};

export const stringEscaper = makeStringEscaper(
  new RegExp(INDEX_KEY_FIELD_SEPARATOR, 'gm'),
  encodeURIComponent(INDEX_KEY_FIELD_SEPARATOR)
);
