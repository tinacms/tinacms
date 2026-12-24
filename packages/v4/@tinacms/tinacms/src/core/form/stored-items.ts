import { isPlainObject, isRecord } from '../../utils/is-record';
import type { BlockOrigins } from '../content/contract';
import {
  ABSENT_OBJECT_KEY,
  fieldsetOf,
  fieldsOf,
  STORED_ITEM_KEY,
  TEMPLATE_KEY,
} from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { jsonEqual } from './deep-equal';

// ADR-017 rejects machine ids in content, so the place an item was read from
// travels beside it: under STORED_ITEM_KEY in form state, which drafts keep as
// JSON, and under this symbol in the document that `beforeSave` hooks see. A
// hook that spreads an item keeps the symbol. JSON never holds it.
const PLACE: unique symbol = Symbol('tina.storedItem');

type Fields = readonly FieldSchema[];

interface ItemList {
  node: FieldSchema;
  /** The JSON Pointer of the list, relative to the value that holds it. */
  pointer: string;
  items: unknown[];
}

const pointerTo = (key: string): string =>
  `/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;

const holdsObjects = (node: FieldSchema): boolean =>
  fieldsOf(node) !== undefined || node.templates !== undefined;

// The object lists of one value: its own and those of its object fields, but
// not those inside a list item. A rich-text value is not a list, so its embeds
// stay out.
const listsOf = (value: unknown, fields: Fields): ItemList[] => {
  if (!isRecord(value)) return [];
  return fields.flatMap((node) => {
    const child = value[node.name];
    const pointer = pointerTo(node.name);
    if (Array.isArray(child)) {
      return holdsObjects(node) ? [{ node, pointer, items: child }] : [];
    }
    return listsOf(child, fieldsetOf(node, child) ?? []).map((list) => ({
      ...list,
      pointer: `${pointer}${list.pointer}`,
    }));
  });
};

const mapLists = (
  value: TinaDocument,
  fields: Fields,
  convert: (items: unknown[], node: FieldSchema, pointer: string) => unknown[],
  pointer = ''
): TinaDocument => {
  const out = { ...value };
  for (const node of fields) {
    const child = value[node.name];
    const at = `${pointer}${pointerTo(node.name)}`;
    if (Array.isArray(child)) {
      if (holdsObjects(node)) out[node.name] = convert(child, node, at);
      continue;
    }
    const nested = fieldsetOf(node, child);
    if (nested && isPlainObject(child)) {
      out[node.name] = mapLists(child, nested, convert, at);
    }
  }
  return out;
};

const placeOf = (item: unknown): string | undefined => {
  if (!isRecord(item)) return undefined;
  const place =
    PLACE in item ? Reflect.get(item, PLACE) : item[STORED_ITEM_KEY];
  return typeof place === 'string' ? place : undefined;
};

const placeAt = (revision: string, pointer: string) => `${revision}#${pointer}`;

/** Marks each list item with the place it has in the stored document at `revision`. */
export const markStoredItems = (
  values: TinaDocument,
  fields: Fields,
  revision: string
): TinaDocument =>
  mapLists(values, fields, function mark(items, node, pointer): unknown[] {
    return items.map((item, index) => {
      if (!isPlainObject(item)) return item;
      const at = `${pointer}/${index}`;
      return {
        ...mapLists(item, fieldsetOf(node, item) ?? [], mark, at),
        [STORED_ITEM_KEY]: placeAt(revision, at),
      };
    });
  });

// Returns the same value when nothing in it changes.
const mapRecords = (
  value: unknown,
  convert: (record: Record<string, unknown>) => Record<string, unknown>
): unknown => {
  if (Array.isArray(value)) {
    const items = value.map((item) => mapRecords(item, convert));
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!isPlainObject(value)) return value;
  let out = value;
  for (const [key, entry] of Object.entries(value)) {
    const next = mapRecords(entry, convert);
    if (next === entry) continue;
    if (out === value) out = { ...value };
    out[key] = next;
  }
  return convert(out);
};

const mapDocument = (
  document: TinaDocument,
  convert: (record: Record<string, unknown>) => Record<string, unknown>
): TinaDocument => {
  const mapped = mapRecords(document, convert);
  return isPlainObject(mapped) ? mapped : document;
};

const withoutMark = (item: Record<string, unknown>) => {
  if (!(STORED_ITEM_KEY in item)) return item;
  const { [STORED_ITEM_KEY]: _place, ...rest } = item;
  return rest;
};

/** A list item without its own mark. */
export const withoutStoredItemMark = (item: unknown): unknown =>
  isPlainObject(item) ? withoutMark(item) : item;

/** A form value without the marks, at any depth. */
export const withoutStoredItemMarks = (value: unknown): unknown =>
  mapRecords(value, withoutMark);

/** Moves the marks of a digested document out of its keys, so no write holds them. */
export const hideStoredItemMarks = (document: TinaDocument): TinaDocument =>
  mapDocument(document, (item) => {
    const place = item[STORED_ITEM_KEY];
    return place === undefined
      ? item
      : { ...withoutMark(item), [PLACE]: place };
  });

/** The document that a write sends: no marks, visible or hidden. */
export const withoutHiddenMarks = (document: TinaDocument): TinaDocument =>
  mapDocument(document, (item) =>
    PLACE in item ? Object.fromEntries(Object.entries(item)) : item
  );

/** Gives a document that has no marks hidden ones that name its own places. */
export const markOwnItems = (
  document: TinaDocument,
  fields: Fields
): TinaDocument => hideStoredItemMarks(markStoredItems(document, fields, ''));

/**
 * The document after the `beforeSave` hooks, where each field that a hook
 * copied without a change is the original again. A deep copy drops the marks.
 */
export const keepUnchangedFields = (
  after: TinaDocument,
  before: TinaDocument
): TinaDocument =>
  after === before
    ? after
    : Object.fromEntries(
        Object.entries(after).map(([key, value]) => [
          key,
          jsonEqual(value, before[key]) ? before[key] : value,
        ])
      );

const undeclaredKeysOf = (
  value: Record<string, unknown>,
  fields: Fields,
  hasTemplate: boolean
): string[] => {
  const declared = new Set(fields.map(({ name }) => name));
  return Object.keys(value).filter(
    (key) =>
      !declared.has(key) &&
      key !== STORED_ITEM_KEY &&
      key !== ABSENT_OBJECT_KEY &&
      !(hasTemplate && key === TEMPLATE_KEY)
  );
};

// What the schema does not declare in one item, its object fields included. The
// items of its lists answer for themselves.
const undeclaredOf = (
  value: Record<string, unknown>,
  fields: Fields,
  hasTemplate: boolean,
  pointer = ''
): [string, unknown][] => [
  ...undeclaredKeysOf(value, fields, hasTemplate).map(
    (key): [string, unknown] => [`${pointer}${pointerTo(key)}`, value[key]]
  ),
  ...fields.flatMap((node) => {
    const child = value[node.name];
    const nested = fieldsetOf(node, child);
    return nested && isPlainObject(child)
      ? undeclaredOf(
          child,
          nested,
          node.templates !== undefined,
          `${pointer}${pointerTo(node.name)}`
        )
      : [];
  }),
];

const holdsUndeclared = (item: unknown, node: FieldSchema, fields: Fields) =>
  isRecord(item) &&
  undeclaredOf(item, fields, node.templates !== undefined).length > 0;

/**
 * The stored position of each item of each object list, by the JSON Pointer of
 * the list in `document`. An item that was not stored gets `null`, and so does
 * every item inside it. A list is left out, with the lists inside it, when one
 * of its items cannot be placed: a `null` would drop what only the file holds.
 */
export const blockOriginsOf = (
  document: TinaDocument,
  fields: Fields,
  revision = ''
): BlockOrigins => {
  const origins: BlockOrigins = {};
  const visit = (
    value: unknown,
    nodes: Fields,
    pointer: string,
    source: string | undefined
  ) => {
    for (const { node, items, ...list } of listsOf(value, nodes)) {
      const at = `${pointer}${list.pointer}`;
      const from = source === undefined ? undefined : source + list.pointer;
      const indexes = positionsOf(items, node, revision, from);
      if (!indexes) continue;
      origins[at] = indexes;
      items.forEach((item, index) => {
        const origin = indexes[index];
        visit(
          item,
          fieldsetOf(node, item) ?? [],
          `${at}/${index}`,
          origin === null ? undefined : `${from}/${origin}`
        );
      });
    }
  };
  visit(document, fields, '', '');
  return origins;
};

const positionsOf = (
  items: unknown[],
  node: FieldSchema,
  revision: string,
  from: string | undefined
): (number | null)[] | undefined => {
  const taken = new Set<number>();
  const indexes: (number | null)[] = [];
  for (const item of items) {
    const fields = fieldsetOf(node, item);
    if (!fields || !isRecord(item)) return undefined;
    const prefix =
      from === undefined ? undefined : `${placeAt(revision, from)}/`;
    const place = placeOf(item);
    const index =
      prefix !== undefined && place?.startsWith(prefix)
        ? Number(place.slice(prefix.length))
        : undefined;
    if (index !== undefined && Number.isInteger(index) && !taken.has(index)) {
      taken.add(index);
      indexes.push(index);
      continue;
    }
    if (holdsUndeclared(item, node, fields)) return undefined;
    indexes.push(null);
  }
  return indexes;
};

// Follows each list of `moves` back to the list it was in the document that the
// moves start from. A parent list always comes before the lists inside it.
const tracedLists = (moves: BlockOrigins) => {
  const cameFrom = new Map<string, string | undefined>();
  return Object.entries(moves).map(([at, indexes]) => {
    let from: string | undefined = at;
    for (
      let end = at.lastIndexOf('/');
      end > 0;
      end = at.lastIndexOf('/', end - 1)
    ) {
      const parent = at.slice(0, end);
      if (!cameFrom.has(parent)) continue;
      const source = cameFrom.get(parent);
      from = source === undefined ? undefined : source + at.slice(end);
      break;
    }
    const items = indexes.map((index, position) => {
      const source =
        index === null || from === undefined ? undefined : `${from}/${index}`;
      cameFrom.set(`${at}/${position}`, source);
      return { at: `${at}/${position}`, from: source };
    });
    return { at, from, indexes, items };
  });
};

/** The stored positions of a document that server hooks changed after the editor sent `sent`. */
export const composeOrigins = (
  moves: BlockOrigins,
  sent: BlockOrigins
): BlockOrigins => {
  const origins: BlockOrigins = {};
  for (const { at, from, indexes } of tracedLists(moves)) {
    const stored = from === undefined ? undefined : sent[from];
    if (stored) {
      origins[at] = indexes.map((index) =>
        index === null ? null : (stored[index] ?? null)
      );
    } else if (indexes.every((index) => index === null)) {
      origins[at] = indexes;
    }
  }
  return origins;
};

/**
 * The new place of each stored item after a save. `document` is what the editor
 * sent, and `moves` says how the server's hooks moved its items.
 */
export const placesAfterSave = (
  document: TinaDocument,
  fields: Fields,
  revision: string,
  moves?: BlockOrigins
): Map<string, string> => {
  const movedTo = moves
    ? new Map(
        tracedLists(moves).flatMap(({ items }) =>
          items.flatMap(({ at, from }) =>
            from === undefined ? [] : [[from, at] as const]
          )
        )
      )
    : undefined;
  const places = new Map<string, string>();
  const visit = (value: unknown, nodes: Fields, pointer: string) => {
    for (const { node, items, ...list } of listsOf(value, nodes)) {
      items.forEach((item, index) => {
        const sent = `${pointer}${list.pointer}/${index}`;
        const at = movedTo ? movedTo.get(sent) : sent;
        const place = placeOf(item);
        if (place !== undefined && at !== undefined) {
          places.set(place, placeAt(revision, at));
        }
        visit(item, fieldsetOf(node, item) ?? [], sent);
      });
    }
  };
  visit(document, fields, '');
  return places;
};

/** Gives the marks of a form value their new places. A mark with none stays. */
export const movePlaces = (
  value: unknown,
  places: ReadonlyMap<string, string>
): unknown =>
  mapRecords(value, (item) => {
    const next = places.get(placeOf(item) ?? '');
    return next === undefined || next === item[STORED_ITEM_KEY]
      ? item
      : { ...item, [STORED_ITEM_KEY]: next };
  });

const declaredOnly = (
  value: Record<string, unknown>,
  fields: Fields,
  hasTemplate: boolean
): Record<string, unknown> => {
  const out = withoutMark({ ...value });
  for (const key of undeclaredKeysOf(value, fields, hasTemplate)) {
    delete out[key];
  }
  for (const node of fields) {
    const child = out[node.name];
    if (Array.isArray(child) && holdsObjects(node)) {
      out[node.name] = child.map((item) => asNewItem(item, node));
      continue;
    }
    const nested = fieldsetOf(node, child);
    if (nested && isPlainObject(child)) {
      out[node.name] = declaredOnly(
        child,
        nested,
        node.templates !== undefined
      );
    }
  }
  return out;
};

const asNewItem = (item: unknown, node: FieldSchema): unknown => {
  const fields = fieldsetOf(node, item);
  return fields && isPlainObject(item)
    ? declaredOnly(item, fields, node.templates !== undefined)
    : withoutStoredItemMarks(item);
};

/**
 * A copy of a list item. A copy of a marked item is new to the file, and only
 * the file can hold fields that the schema does not declare, so it has none.
 */
export const duplicateItem = (item: unknown, node: FieldSchema): unknown => {
  const copy: unknown = structuredClone(item);
  return placeOf(copy) === undefined ? copy : asNewItem(copy, node);
};

// Pairs each old item with the new item that it still is: the same content, or
// the same template with the same undeclared fields. Either way the pair moves
// no undeclared field to an item that did not have it.
const pairItems = (
  olds: unknown[],
  news: unknown[],
  node: FieldSchema
): [unknown, unknown][] => {
  const free = new Set(news.keys());
  const pairs: [unknown, unknown][] = [];
  const pairBy = (
    left: number[],
    key: (item: unknown) => string | undefined
  ) => {
    const keys = news.map(key);
    return left.filter((index) => {
      const wanted = key(olds[index]);
      if (wanted === undefined) return true;
      const match = [index, ...free].find(
        (candidate) => free.has(candidate) && keys[candidate] === wanted
      );
      if (match === undefined) return true;
      free.delete(match);
      pairs.push([olds[index], news[match]]);
      return false;
    });
  };
  const content = (item: unknown) =>
    JSON.stringify(withoutStoredItemMarks(item));
  const undeclared = (item: unknown) => {
    const fields = fieldsetOf(node, item);
    if (!fields || !isRecord(item)) return undefined;
    return JSON.stringify([
      item[TEMPLATE_KEY],
      undeclaredOf(item, fields, node.templates !== undefined).sort(
        ([a], [b]) => (a < b ? -1 : 1)
      ),
    ]);
  };
  pairBy(pairBy([...olds.keys()], content), undeclared);
  return pairs;
};

/**
 * Places the items of a draft's field value in a document that changed since the
 * draft began. An item that the document no longer holds becomes a new item.
 */
export const rebaseItems = (
  value: unknown,
  was: unknown,
  now: unknown,
  node: FieldSchema
): unknown => {
  const places = new Map<string, string>();
  const inField = (field: unknown) => ({ [node.name]: field });
  const pair = (before: unknown, after: unknown, fields: Fields) => {
    const next = new Map(
      listsOf(after, fields).map((list) => [list.pointer, list.items])
    );
    for (const list of listsOf(before, fields)) {
      const pairs = pairItems(
        list.items,
        next.get(list.pointer) ?? [],
        list.node
      );
      for (const [old, current] of pairs) {
        const from = placeOf(old);
        const to = placeOf(current);
        if (from !== undefined && to !== undefined) places.set(from, to);
        pair(old, current, fieldsetOf(list.node, old) ?? []);
      }
    }
  };
  pair(inField(was), inField(now), [node]);
  const place = (items: unknown[], list: FieldSchema): unknown[] =>
    items.map((item) => {
      const from = placeOf(item);
      if (!isPlainObject(item) || from === undefined) return item;
      const to = places.get(from);
      if (to === undefined) return asNewItem(item, list);
      return {
        ...mapLists(item, fieldsetOf(list, item) ?? [], place),
        [STORED_ITEM_KEY]: to,
      };
    });
  return mapLists(inField(value), [node], place)[node.name];
};
