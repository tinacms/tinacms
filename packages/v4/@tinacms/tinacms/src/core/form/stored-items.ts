import { isPlainObject, isRecord } from '../../utils/is-record';
import type { BlockOrigins, ContentFieldErrors } from '../content/contract';
import { type FieldAddress, toFieldAddress } from '../field/address';
import {
  ABSENT_OBJECT_KEY,
  fieldsetOf,
  fieldsOf,
  ITEM_MARK_PREFIX,
  isItemMark,
  STORED_ITEM_KEY,
  TEMPLATE_KEY,
} from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { isAbsentObject } from './absent';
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

// Every object list of a document, with the lists inside its items.
const allListsOf = (
  value: unknown,
  fields: Fields,
  at = '',
  found = new Map<string, unknown[]>()
): Map<string, unknown[]> => {
  for (const { node, items, ...list } of listsOf(value, fields)) {
    const pointer = `${at}${list.pointer}`;
    found.set(pointer, items);
    items.forEach((item, index) => {
      allListsOf(
        item,
        fieldsetOf(node, item) ?? [],
        `${pointer}/${index}`,
        found
      );
    });
  }
  return found;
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
  return isItemMark(place) ? place : undefined;
};

const placeAt = (revision: string, pointer: string) =>
  `${ITEM_MARK_PREFIX}${revision}#${pointer}`;

// Whether the file itself holds the key in this item. A mark must not replace it.
const holdsKeyAsContent = (item: Record<string, unknown>): boolean => {
  const held = item[STORED_ITEM_KEY];
  return held !== undefined && !isItemMark(held);
};

/**
 * Marks each list item with the place it has in the stored document at `revision`.
 * An item where the file holds the key itself gets no mark.
 */
export const markStoredItems = (
  values: TinaDocument,
  fields: Fields,
  revision: string
): TinaDocument =>
  mapLists(values, fields, function mark(items, node, pointer): unknown[] {
    return items.map((item, index) => {
      if (!isPlainObject(item)) return item;
      const at = `${pointer}/${index}`;
      const marked = mapLists(item, fieldsetOf(node, item) ?? [], mark, at);
      return holdsKeyAsContent(item)
        ? marked
        : { ...marked, [STORED_ITEM_KEY]: placeAt(revision, at) };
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
  if (!(STORED_ITEM_KEY in item) || holdsKeyAsContent(item)) return item;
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
    const rest = withoutMark(item);
    return isItemMark(place) ? { ...rest, [PLACE]: place } : rest;
  });

/** The document that a write sends: no marks, visible or hidden. */
export const withoutHiddenMarks = (document: TinaDocument): TinaDocument =>
  mapDocument(document, (item) =>
    PLACE in item ? Object.fromEntries(Object.entries(item)) : item
  );

/** Gives each item that has no mark a hidden one that names its place in `document`. */
export const markOwnItems = (
  document: TinaDocument,
  fields: Fields,
  revision = ''
): TinaDocument =>
  mapLists(document, fields, function mark(items, node, pointer): unknown[] {
    return items.map((item, index) => {
      if (!isPlainObject(item)) return item;
      const at = `${pointer}/${index}`;
      return {
        ...mapLists(item, fieldsetOf(node, item) ?? [], mark, at),
        [PLACE]: placeOf(item) ?? placeAt(revision, at),
      };
    });
  });

// An item that is new in this save. Only the save that is running reads the
// pointer, so each save names its new items again.
const NEW_ITEM = 'new';

const isNewPlace = (place: string) => place.startsWith(placeAt(NEW_ITEM, ''));

/**
 * Marks each item that `revision` does not hold, so that the save can find it
 * again in a form that the editor changed during the write.
 */
export const markNewItems = (
  values: TinaDocument,
  fields: Fields,
  revision: string | undefined
): TinaDocument => {
  const seen = new Set<string>();
  return mapLists(
    values,
    fields,
    function mark(items, node, pointer): unknown[] {
      return items.map((item, index) => {
        if (!isPlainObject(item)) return item;
        const at = `${pointer}/${index}`;
        const place = placeOf(item);
        const isStored =
          place !== undefined &&
          revision !== undefined &&
          place.startsWith(placeAt(revision, '')) &&
          !seen.has(place);
        if (isStored) seen.add(place);
        const marked = mapLists(item, fieldsetOf(node, item) ?? [], mark, at);
        return holdsKeyAsContent(item)
          ? marked
          : {
              ...marked,
              [STORED_ITEM_KEY]: isStored ? place : placeAt(NEW_ITEM, at),
            };
      });
    }
  );
};

const copyOf = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(copyOf);
  if (!isPlainObject(value)) return value;
  const copy = { ...value };
  for (const key of Object.keys(copy)) copy[key] = copyOf(copy[key]);
  return copy;
};

/** A copy that keeps the hidden marks, taken before a hook can change the document in place. */
export const copyWithMarks = (document: TinaDocument): TinaDocument => {
  const copy = copyOf(document);
  return isPlainObject(copy) ? copy : document;
};

// Whether a hook gave an item a mark that differs from the one it had there. A
// deep copy has no marks, so it moves nothing.
const movesMarks = (after: unknown, before: unknown): boolean => {
  if (Array.isArray(after)) {
    return after.some((item, index) =>
      movesMarks(item, Array.isArray(before) ? before[index] : undefined)
    );
  }
  if (!isPlainObject(after)) return false;
  const place = placeOf(after);
  if (place !== undefined && place !== placeOf(before)) return true;
  return Object.entries(after).some(([key, value]) =>
    movesMarks(value, isRecord(before) ? before[key] : undefined)
  );
};

/**
 * The document after the `beforeSave` hooks, where each field that a hook
 * copied without a change is the original again. A deep copy drops the marks.
 * Two items that read the same can still have changed places, so a moved mark is
 * a change. `before` must be a copy, because a hook can change its input.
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
          jsonEqual(value, before[key]) && !movesMarks(value, before[key])
            ? before[key]
            : value,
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
      (key !== STORED_ITEM_KEY || holdsKeyAsContent(value)) &&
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

const listsHoldUndeclared = (item: unknown, fields: Fields): boolean =>
  listsOf(item, fields).some(({ node, items }) =>
    items.some((child) => holdsUndeclaredAtAnyDepth(child, node))
  );

const holdsUndeclaredAtAnyDepth = (
  item: unknown,
  node: FieldSchema
): boolean => {
  const fields = fieldsetOf(node, item);
  if (!fields) return true;
  return (
    holdsUndeclared(item, node, fields) || listsHoldUndeclared(item, fields)
  );
};

const templateOf = (item: unknown) =>
  isRecord(item) ? item[TEMPLATE_KEY] : undefined;

const placedItemsOf = (
  value: unknown,
  fields: Fields,
  found = new Map<string, unknown>()
): Map<string, unknown> => {
  for (const { node, items } of listsOf(value, fields)) {
    for (const item of items) {
      const place = placeOf(item);
      if (place !== undefined && !found.has(place)) found.set(place, item);
      placedItemsOf(item, fieldsetOf(node, item) ?? [], found);
    }
  }
  return found;
};

/**
 * The stored position of each item of each object list, by the JSON Pointer of
 * the list in `document`. An item that was not stored gets `null`, and so does
 * every item inside it. A list is left out, with the lists inside it, when one
 * of its items cannot be placed: a `null` would drop what only the file holds.
 * `before` is the document that the hooks got. An item with no mark can be an
 * item of `before` that a hook built again from its declared fields alone.
 * `sent` holds the origins that came with `before`. A hook that ran earlier can
 * have removed undeclared fields, so each item that `sent` places can hold some.
 */
export const blockOriginsOf = (
  document: TinaDocument,
  fields: Fields,
  revision = '',
  before?: TinaDocument,
  sent?: BlockOrigins
): BlockOrigins => {
  const origins: BlockOrigins = {};
  const kept = placedItemsOf(document, fields);
  const given = placedItemsOf(before, fields);
  const added = new Set(
    Object.entries(sent ?? {}).flatMap(([at, indexes]) =>
      indexes.flatMap((index, position) =>
        index === null ? [placeAt(revision, `${at}/${position}`)] : []
      )
    )
  );
  const canLoseFields = (old: unknown, node: FieldSchema): boolean =>
    holdsUndeclaredAtAnyDepth(old, node) ||
    (sent !== undefined && !added.has(placeOf(old) ?? ''));
  const visit = (
    value: unknown,
    nodes: Fields,
    pointer: string,
    source: string | undefined,
    was: unknown
  ) => {
    const lists = itemsByList(was, nodes);
    for (const { node, items, ...list } of listsOf(value, nodes)) {
      const at = `${pointer}${list.pointer}`;
      const from = source === undefined ? undefined : source + list.pointer;
      const dropped = (lists.get(list.pointer) ?? []).filter((old) => {
        const place = placeOf(old);
        return (
          (place === undefined || !kept.has(place)) && canLoseFields(old, node)
        );
      });
      const isFromElsewhere = (item: unknown) => {
        const old = given.get(placeOf(item) ?? '');
        return old !== undefined && canLoseFields(old, node);
      };
      const indexes = positionsOf(
        items,
        node,
        revision,
        from,
        dropped,
        isFromElsewhere
      );
      if (!indexes) continue;
      origins[at] = indexes;
      items.forEach((item, index) => {
        const origin = indexes[index];
        visit(
          item,
          fieldsetOf(node, item) ?? [],
          `${at}/${index}`,
          origin === null ? undefined : `${from}/${origin}`,
          given.get(placeOf(item) ?? '')
        );
      });
    }
  };
  visit(document, fields, '', '', before);
  return origins;
};

const itemsByList = (value: unknown, fields: Fields): Map<string, unknown[]> =>
  new Map(listsOf(value, fields).map(({ pointer, items }) => [pointer, items]));

const positionsOf = (
  items: unknown[],
  node: FieldSchema,
  revision: string,
  from: string | undefined,
  dropped: unknown[],
  isFromElsewhere: (item: unknown) => boolean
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
    const canBeDropped =
      place === undefined &&
      dropped.some((old) => templateOf(old) === templateOf(item));
    if (
      canBeDropped ||
      (index === undefined && isFromElsewhere(item)) ||
      holdsUndeclaredAtAnyDepth(item, node)
    ) {
      return undefined;
    }
    indexes.push(null);
  }
  return indexes;
};

const indexBefore = (
  items: unknown[],
  index: number,
  before: unknown[]
): number | undefined => {
  const item = items[index];
  const place = placeOf(item);
  if (place !== undefined) {
    const isCopy = items.findIndex((other) => placeOf(other) === place) < index;
    const found = before.findIndex((old) => placeOf(old) === place);
    return isCopy || found === -1 ? undefined : found;
  }
  // Nothing marks a plain value or a deep copy, so only the content can tell. More
  // copies than before mean that a hook changed another item into this one.
  const same = [...before.keys()].filter((at) => jsonEqual(before[at], item));
  const copies = items.filter((other) => jsonEqual(other, item)).length;
  if (copies > same.length) return undefined;
  if (same.includes(index)) return index;
  return same.length === 1 ? same[0] : undefined;
};

/**
 * The address in `before`, the document that the hooks got, of a value that
 * `after` holds at `address`. Undefined when `before` has no matching list item.
 */
export const addressBefore = (
  address: string,
  after: unknown,
  before: unknown
): FieldAddress | undefined => {
  let now = after;
  let was = before;
  const path: string[] = [];
  for (const key of address.split('.')) {
    if (!Array.isArray(now)) {
      now = isRecord(now) ? now[key] : undefined;
      was = isRecord(was) ? was[key] : undefined;
      path.push(key);
      continue;
    }
    const index = Array.isArray(was)
      ? indexBefore(now, Number(key), was)
      : undefined;
    if (index === undefined || !Array.isArray(was)) return undefined;
    now = now[Number(key)];
    was = was[index];
    path.push(String(index));
  }
  return toFieldAddress(path.join('.'));
};

/**
 * A refusal can carry field errors or a document message. If any item has no
 * matching field, keep every message in the document refusal.
 */
export const fieldErrorsBefore = (
  errors: ContentFieldErrors,
  after: TinaDocument,
  before: TinaDocument
): { fieldErrors: ContentFieldErrors; message?: string } => {
  const fieldErrors: ContentFieldErrors = {};
  let unmatched = false;
  for (const [address, messages = []] of Object.entries(errors)) {
    const at = addressBefore(address, after, before);
    if (at === undefined) unmatched = true;
    else fieldErrors[at] = [...(fieldErrors[at] ?? []), ...messages];
  }
  return unmatched
    ? { fieldErrors: {}, message: Object.values(errors).flat().join(' ') }
    : { fieldErrors };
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

// The stored pointer of an item, from its pointer in the document that `origins`
// describes. An item in a list that they leave out did not move in that list.
const storedPointersOf = (origins: BlockOrigins) => {
  const known = new Map(
    tracedLists(origins).flatMap(({ items }) =>
      items.map(({ at, from }) => [at, from] as const)
    )
  );
  return (pointer: string): string | undefined => {
    for (
      let end = pointer.length;
      end > 0;
      end = pointer.lastIndexOf('/', end - 1)
    ) {
      const item = pointer.slice(0, end);
      if (!known.has(item)) continue;
      const from = known.get(item);
      return from === undefined ? undefined : from + pointer.slice(end);
    }
    return pointer;
  };
};

/**
 * The stored positions of a document that server hooks changed. `received` is
 * the document before those hooks, and `sent` holds its positions. A list of
 * `received` that `sent` leaves out stays out, with the lists inside it.
 */
export const composeOrigins = (
  moves: BlockOrigins,
  sent: BlockOrigins,
  received: TinaDocument,
  fields: Fields
): BlockOrigins => {
  const origins: BlockOrigins = {};
  const known = allListsOf(received, fields);
  const omitted: string[] = [];
  for (const { at, from, indexes } of tracedLists(moves)) {
    const isOmitted =
      omitted.some((list) => at.startsWith(`${list}/`)) ||
      (from !== undefined && known.has(from) && !sent[from]);
    if (isOmitted) {
      omitted.push(at);
      continue;
    }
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

// A list that the origins leave out, with everything inside it.
interface OmittedList {
  at: string;
  /** The stored list. Undefined when the file does not have it. */
  from: string | undefined;
  length: number;
}

/**
 * Whether a save can drop undeclared fields, or give them to another item, in a
 * list that `origins` leaves out. A provider accepts such a list when the stored
 * one holds no undeclared field, or when both read the same. It then keeps the
 * stored order. So an item that a hook moved must not be in it, when it can have
 * lost fields. `before` is the document that the hooks got, and `sent` holds the
 * origins that came with it.
 */
export const canMisplaceFields = (
  document: TinaDocument,
  fields: Fields,
  origins: BlockOrigins,
  before: TinaDocument,
  revision = '',
  sent?: BlockOrigins
): boolean => {
  const given = placedItemsOf(before, fields);
  const storedOf = storedPointersOf(sent ?? {});
  const placed = new Map(
    tracedLists(origins).flatMap(({ items }) =>
      items.map(({ at, from }) => [at, from] as const)
    )
  );
  const resolved = new Set(placed.values());
  const prefix = placeAt(revision, '');
  const pointerOf = (place: string | undefined) =>
    place?.startsWith(prefix)
      ? storedOf(place.slice(prefix.length))
      : undefined;
  const stored = new Set([...given.keys()].map(pointerOf));
  // The file can hold more items than this, but not fewer.
  const holdsMoreThan = (list: string, length: number) =>
    [...stored].some(
      (pointer) =>
        pointer !== undefined &&
        pointer.slice(0, pointer.lastIndexOf('/')) === list &&
        Number(pointer.slice(list.length + 1)) >= length
    );
  const isMisplaced = (
    item: unknown,
    node: FieldSchema,
    at: string,
    list: OmittedList
  ) => {
    const place = placeOf(item);
    const pointer = pointerOf(place);
    if (pointer === undefined || resolved.has(pointer)) return false;
    const old = given.get(place ?? '');
    if (sent === undefined && !hasLostFields(item, old, node)) return false;
    const { from } = list;
    if (from === undefined || !pointer.startsWith(`${from}/`)) return true;
    return (
      pointer.slice(from.length) !== at.slice(list.at.length) &&
      !holdsMoreThan(from, list.length)
    );
  };
  const visit = (
    value: unknown,
    nodes: Fields,
    pointer: string,
    source: string | undefined,
    outer?: OmittedList
  ): boolean =>
    listsOf(value, nodes).some(({ node, items, ...list }) => {
      const at = `${pointer}${list.pointer}`;
      const from = source === undefined ? undefined : source + list.pointer;
      const omitted =
        outer ?? (origins[at] ? undefined : { at, from, length: items.length });
      return items.some((item, index) => {
        const here = `${at}/${index}`;
        return (
          (omitted !== undefined && isMisplaced(item, node, here, omitted)) ||
          visit(
            item,
            fieldsetOf(node, item) ?? [],
            here,
            placed.get(here),
            omitted
          )
        );
      });
    });
  return visit(document, fields, '', '');
};

/** The message of a save that `canMisplaceFields` stops. */
export const MISPLACED_FIELDS_MESSAGE =
  'A save hook moved or replaced list items, so fields that only the file holds could be lost.';

/**
 * The new place of each stored item after a save. `document` is what the editor
 * sent, and `moves` says how the server's hooks moved its items. A list that
 * `moves` leaves out keeps its order only when `saved` holds the same items.
 */
export const placesAfterSave = (
  document: TinaDocument,
  fields: Fields,
  revision: string,
  saved: TinaDocument,
  moves?: BlockOrigins
): Map<string, string> => {
  const traced = moves ? tracedLists(moves) : [];
  const tracedFrom = new Set(traced.map(({ from }) => from));
  const movedTo = new Map(
    traced.flatMap(({ items }) =>
      items.flatMap(({ at, from }) =>
        from === undefined ? [] : [[from, at] as const]
      )
    )
  );
  const savedLists = allListsOf(saved, fields);
  const places = new Map<string, string>();
  const visit = (
    value: unknown,
    nodes: Fields,
    pointer: string,
    savedAt: string | undefined
  ) => {
    for (const { node, items, ...list } of listsOf(value, nodes)) {
      const from = `${pointer}${list.pointer}`;
      const to =
        savedAt === undefined ? undefined : `${savedAt}${list.pointer}`;
      const isTraced = tracedFrom.has(from);
      const keepsOrder =
        to !== undefined && (!moves || jsonEqual(items, savedLists.get(to)));
      items.forEach((item, index) => {
        const sent = `${from}/${index}`;
        const inPlace = keepsOrder ? `${to}/${index}` : undefined;
        const at = isTraced ? movedTo.get(sent) : inPlace;
        const place = placeOf(item);
        if (place !== undefined && at !== undefined && !places.has(place)) {
          places.set(place, placeAt(revision, at));
        }
        visit(item, fieldsetOf(node, item) ?? [], sent, at);
      });
    }
  };
  visit(document, fields, '', '');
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
  const place = placeOf(copy);
  return place === undefined || isNewPlace(place)
    ? withoutStoredItemMarks(copy)
    : asNewItem(copy, node);
};

/** Resume cannot tell which item of the changed document an item of the draft is. */
export class AmbiguousItemsError extends Error {
  constructor() {
    super('The items of a list changed too much to place the draft in it.');
    this.name = 'AmbiguousItemsError';
  }
}

const keyOf = (value: unknown): string =>
  JSON.stringify(value, (_key, entry: unknown) =>
    isPlainObject(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1))
        )
      : entry
  );

// An object that the file does not state reads the same as one that holds no
// declared value, so a file that gains only undeclared fields keeps its key.
const statedOnly = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(statedOnly);
  if (!isPlainObject(value)) return value;
  const { [ABSENT_OBJECT_KEY]: marker, ...rest } = value;
  const stated = Object.entries(rest).flatMap(([key, entry]) => {
    const next = statedOnly(entry);
    const isEmpty = next == null || (Array.isArray(next) && next.length === 0);
    return isEmpty ? [] : [[key, next] as const];
  });
  return marker !== undefined && stated.length === 0
    ? undefined
    : Object.fromEntries(stated);
};

interface HeldFields {
  /** The JSON Pointer of the nested list, without positions. Empty for the item itself. */
  at: string;
  values: ReadonlyMap<string, string>;
}

interface ItemFacts {
  item: unknown;
  index: number;
  content: string;
  declared: string;
  /** The item's own undeclared fields. Not set when it has none. */
  undeclared: string | undefined;
  /** The undeclared fields of the item and of each nested item that has some. */
  held: HeldFields[];
  listsHoldUndeclared: boolean;
}

const heldFieldsOf = (
  item: unknown,
  node: FieldSchema,
  at = ''
): HeldFields[] => {
  const fields = fieldsetOf(node, item);
  if (!fields || !isRecord(item)) return [];
  const own = undeclaredOf(item, fields, node.templates !== undefined);
  const values = new Map(own.map(([key, value]) => [key, keyOf(value)]));
  return [
    ...(values.size > 0 ? [{ at, values }] : []),
    ...listsOf(item, fields).flatMap((list) =>
      list.items.flatMap((child) =>
        heldFieldsOf(child, list.node, `${at}${list.pointer}`)
      )
    ),
  ];
};

const hasLostFields = (now: unknown, old: unknown, node: FieldSchema) => {
  const tracesIn = (item: unknown) =>
    heldFieldsOf(item, node).flatMap(({ at, values }) =>
      [...values].map(([key, value]) => traceOf(at, key, value))
    );
  const kept = new Set(tracesIn(now));
  return tracesIn(old).some((trace) => !kept.has(trace));
};

const traceOf = (at: string, key: string, value: string) =>
  JSON.stringify([at, key, value]);

const tracesOf = ({ undeclared, held }: ItemFacts): string[] => [
  ...(undeclared === undefined ? [] : [undeclared]),
  ...held.flatMap(({ at, values }) =>
    [...values].map(([key, value]) => traceOf(at, key, value))
  ),
];

// Two items that give one hidden field different values are not the same item.
const conflict = (a: HeldFields, b: HeldFields): boolean =>
  [...a.values].some(
    ([key, value]) => b.values.has(key) && b.values.get(key) !== value
  );

const factsOf = (
  item: unknown,
  index: number,
  node: FieldSchema
): ItemFacts => {
  const fields = fieldsetOf(node, item);
  const own =
    fields && isRecord(item)
      ? undeclaredOf(item, fields, node.templates !== undefined)
      : [];
  const undeclared =
    own.length > 0
      ? keyOf([templateOf(item), Object.fromEntries(own)])
      : undefined;
  return {
    item,
    index,
    content: keyOf(withoutStoredItemMarks(item)),
    declared: keyOf(statedOnly(asNewItem(item, node))),
    undeclared,
    held: heldFieldsOf(item, node),
    listsHoldUndeclared: !fields || listsHoldUndeclared(item, fields),
  };
};

const once = (keys: string[]): Set<string> => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const key of keys) (seen.has(key) ? repeated : seen).add(key);
  return new Set([...seen].filter((key) => !repeated.has(key)));
};

const onceInBoth = (
  before: ItemFacts[],
  after: ItemFacts[],
  keysOf: (facts: ItemFacts) => string[]
): Set<string> => {
  const inAfter = once(after.flatMap(keysOf));
  return new Set(
    [...once(before.flatMap(keysOf))].filter((key) => inAfter.has(key))
  );
};

// Pairs each old item with the new item that it still is, and never guesses.
// Equal items are the same item. After that, an item needs one candidate that no
// other item claims, and a key that no other item has: its declared content, or
// an undeclared value while no other undeclared field disagrees. Items that hold
// the same undeclared fields and no nested ones can take each other's place,
// because no field changes hands.
const pairItems = (olds: unknown[], news: unknown[], node: FieldSchema) => {
  const before = olds.map((item, index) => factsOf(item, index, node));
  const after = news.map((item, index) => factsOf(item, index, node));
  const lost = new Set(before);
  const free = new Set(after);
  const pairs: [unknown, unknown][] = [];
  const pair = (old: ItemFacts, candidates: ItemFacts[]) => {
    const match =
      candidates.find(({ index }) => index === old.index) ?? candidates[0];
    lost.delete(old);
    free.delete(match);
    pairs.push([old.item, match.item]);
  };
  const ownContent = onceInBoth(before, after, ({ declared }) => [declared]);
  const ownTraces = onceInBoth(before, after, tracesOf);
  const sameHolder = (a: HeldFields, b: HeldFields) =>
    a.at === b.at &&
    !conflict(a, b) &&
    [...a.values].some(
      ([key, value]) =>
        b.values.get(key) === value && ownTraces.has(traceOf(a.at, key, value))
    );
  const sharesTrace = (a: ItemFacts, b: ItemFacts) => {
    const isOther = a.held.some(
      (own) =>
        own.at === '' &&
        b.held.some((other) => other.at === '' && conflict(own, other))
    );
    if (isOther) return false;
    return (
      (sameUndeclared(a, b) && ownTraces.has(a.undeclared ?? '')) ||
      a.held.some((own) => b.held.some((other) => sameHolder(own, other)))
    );
  };
  const sameUndeclared = (a: ItemFacts, b: ItemFacts) =>
    a.undeclared !== undefined && a.undeclared === b.undeclared;
  const isLinked = (a: ItemFacts, b: ItemFacts) =>
    a.declared === b.declared || sameUndeclared(a, b) || sharesTrace(a, b);

  for (const old of before) {
    const isEqual = ({ content }: ItemFacts) => content === old.content;
    const candidates = [...free].filter(isEqual);
    if (
      candidates.length > 0 &&
      candidates.length >= [...lost].filter(isEqual).length
    ) {
      pair(old, candidates);
    }
  }
  for (const old of [...lost]) {
    const candidates = [...free].filter((facts) => isLinked(old, facts));
    if (candidates.length === 0) continue;
    const rivals = [...lost].filter((facts) =>
      candidates.some((candidate) => isLinked(facts, candidate))
    );
    const alike =
      candidates.length >= rivals.length &&
      [...candidates, ...rivals].every(
        (facts) => sameUndeclared(old, facts) && !facts.listsHoldUndeclared
      );
    const only =
      candidates.length === 1 &&
      rivals.length === 1 &&
      templateOf(old.item) === templateOf(candidates[0].item) &&
      (sharesTrace(old, candidates[0]) ||
        (old.declared === candidates[0].declared &&
          ownContent.has(old.declared)));
    if (alike || only) pair(old, candidates);
  }
  return {
    pairs,
    lost: [...lost].map(({ item }) => item),
    free: [...free].map(({ item }) => item),
  };
};

// `value` with the undeclared fields that `source` holds, in its object fields
// too. The editor cannot edit them, so the stored ones always win. An object that
// the draft removed from `was` stays removed.
const withUndeclaredOf = (
  value: Record<string, unknown>,
  source: unknown,
  was: unknown,
  fields: Fields,
  hasTemplate: boolean
): Record<string, unknown> => {
  const out = { ...value };
  for (const key of undeclaredKeysOf(value, fields, hasTemplate)) {
    delete out[key];
  }
  const isAbsent = isAbsentObject(value);
  const isRemoved = isAbsent && isRecord(was) && !isAbsentObject(was);
  const held =
    isRecord(source) && !isRemoved && templateOf(source) === templateOf(value)
      ? source
      : {};
  const gained = undeclaredKeysOf(held, fields, hasTemplate);
  for (const key of gained) out[key] = held[key];
  if (isAbsent && gained.length > 0) {
    out[ABSENT_OBJECT_KEY] = fields.map(({ name }) => name);
  }
  for (const node of fields) {
    const child = out[node.name];
    const nested = fieldsetOf(node, child);
    if (nested && isPlainObject(child)) {
      out[node.name] = withUndeclaredOf(
        child,
        held[node.name],
        isRecord(was) ? was[node.name] : undefined,
        nested,
        node.templates !== undefined
      );
    }
  }
  return out;
};

// The marks of a draft that was stored before items had any. Each item of `was`
// gets one, and so does the item of `value` that is clearly the same. `doubts`
// holds the other items of `value`, with the places that each of them can have.
const markOldDraft = (value: unknown, was: TinaDocument, fields: Fields) => {
  const marked = markOwnItems(was, fields, 'draft');
  const places = new Map<unknown, string>();
  const doubts = new Map<unknown, string[]>();
  const isUnmarked = (item: unknown) => placeOf(item) === undefined;
  const isOld = (item: unknown) =>
    placeOf(item)?.startsWith(placeAt('draft', '')) === true;
  const visit = (draft: unknown, before: unknown, nodes: Fields) => {
    const lists = itemsByList(before, nodes);
    for (const { node, items, pointer } of listsOf(draft, nodes)) {
      const olds = lists.get(pointer) ?? [];
      for (const item of items) {
        const place = placeOf(item);
        const old = olds.find((other) => placeOf(other) === place);
        if (place === undefined || !old) continue;
        visit(item, old, fieldsetOf(node, item) ?? []);
      }
      const { pairs, lost, free } = pairItems(
        olds.filter(isOld),
        items.filter(isUnmarked),
        node
      );
      for (const [old, item] of pairs) {
        const place = placeOf(old);
        if (place !== undefined) places.set(item, place);
        visit(item, old, fieldsetOf(node, item) ?? []);
      }
      for (const item of free) {
        doubts.set(
          item,
          lost
            .filter((old) => templateOf(old) === templateOf(item))
            .flatMap((old) => placeOf(old) ?? [])
        );
      }
    }
  };
  visit(value, marked, fields);
  return { marked, places, doubts };
};

const hasUnmarkedItem = (value: unknown, fields: Fields): boolean =>
  listsOf(value, fields).some(({ items }) =>
    items.some((item) => isPlainObject(item) && placeOf(item) === undefined)
  );

/**
 * Places the items of a draft's field value in a document that changed since the
 * draft began, and gives them the undeclared fields that it holds now. An item
 * that the document no longer holds becomes a new item.
 * Throws `AmbiguousItemsError` when the document can still hold the item, with
 * undeclared fields that a new item would drop.
 */
export const rebaseItems = (
  value: unknown,
  was: unknown,
  now: unknown,
  node: FieldSchema
): unknown => {
  const places = new Map<
    string,
    { to: string | undefined; current: unknown; old: unknown }
  >();
  const unclear = new Set<string>();
  const inField = (field: unknown) => ({ [node.name]: field });
  const pair = (before: unknown, after: unknown, fields: Fields) => {
    const next = new Map(
      listsOf(after, fields).map((list) => [list.pointer, list.items])
    );
    for (const list of listsOf(before, fields)) {
      const { pairs, lost, free } = pairItems(
        list.items,
        next.get(list.pointer) ?? [],
        list.node
      );
      for (const [old, current] of pairs) {
        const from = placeOf(old);
        const to = placeOf(current);
        // The file can hold the key of the mark as content. An item like that
        // has no place, so only an equal one is clearly the same.
        const isSame =
          to !== undefined ||
          keyOf(withoutStoredItemMarks(old)) ===
            keyOf(withoutStoredItemMarks(current));
        if (from !== undefined && isSame) {
          places.set(from, { to, current, old });
        } else if (from !== undefined) {
          unclear.add(from);
        }
        pair(old, current, fieldsetOf(list.node, old) ?? []);
      }
      for (const old of lost) {
        const from = placeOf(old);
        const canBeHeld = free.some(
          (current) =>
            templateOf(current) === templateOf(old) &&
            holdsUndeclaredAtAnyDepth(current, list.node)
        );
        if (from !== undefined && canBeHeld) unclear.add(from);
      }
    }
  };
  const old = hasUnmarkedItem(inField(was), [node])
    ? markOldDraft(inField(value), inField(was), [node])
    : undefined;
  pair(old?.marked ?? inField(was), inField(now), [node]);
  const wouldDropFields = (place: string, list: FieldSchema) => {
    if (unclear.has(place)) return true;
    const held = places.get(place);
    return held !== undefined && holdsUndeclaredAtAnyDepth(held.current, list);
  };
  const place = (items: unknown[], list: FieldSchema): unknown[] =>
    items.map((item) => {
      const from = placeOf(item) ?? old?.places.get(item);
      if (!isPlainObject(item)) return item;
      if (from === undefined) {
        if (!old) return item;
        const doubts = old.doubts.get(item) ?? [];
        if (doubts.some((place) => wouldDropFields(place, list))) {
          throw new AmbiguousItemsError();
        }
        return asNewItem(item, list);
      }
      if (unclear.has(from)) throw new AmbiguousItemsError();
      const held = places.get(from);
      if (!held) return asNewItem(item, list);
      const fields = fieldsetOf(list, item);
      const placed = fields
        ? withUndeclaredOf(
            mapLists(item, fields, place),
            held.current,
            held.old,
            fields,
            list.templates !== undefined
          )
        : item;
      return held.to === undefined
        ? placed
        : { ...placed, [STORED_ITEM_KEY]: held.to };
    });
  const placed = mapLists(inField(value), [node], place);
  return withUndeclaredOf(placed, inField(now), inField(was), [node], false)[
    node.name
  ];
};
