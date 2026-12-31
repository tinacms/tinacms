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
const allListsOf = (value: unknown, fields: Fields, at = ''): ItemList[] =>
  listsOf(value, fields).flatMap(({ node, items, ...list }) => {
    const pointer = `${at}${list.pointer}`;
    return [
      { node, items, pointer },
      ...items.flatMap((item, index) =>
        allListsOf(item, fieldsetOf(node, item) ?? [], `${pointer}/${index}`)
      ),
    ];
  });

interface ListItem {
  item: unknown;
  node: FieldSchema;
  /** The JSON Pointer of the item in its document. */
  pointer: string;
}

const allItemsOf = (value: unknown, fields: Fields): ListItem[] =>
  allListsOf(value, fields).flatMap(({ node, items, pointer }) =>
    items.map((item, index) => ({ item, node, pointer: `${pointer}/${index}` }))
  );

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

// Converts each item of each object list, the items inside an item first.
const mapItems = (
  value: TinaDocument,
  fields: Fields,
  convert: (
    item: Record<string, unknown>,
    node: FieldSchema,
    pointer: string
  ) => Record<string, unknown>
): TinaDocument =>
  mapLists(value, fields, function visit(items, node, pointer): unknown[] {
    return items.map((item, index) => {
      if (!isPlainObject(item)) return item;
      const at = `${pointer}/${index}`;
      const inner = mapLists(item, fieldsetOf(node, item) ?? [], visit, at);
      return convert(inner, node, at);
    });
  });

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
  mapItems(values, fields, (item, _node, at) =>
    holdsKeyAsContent(item)
      ? item
      : { ...item, [STORED_ITEM_KEY]: placeAt(revision, at) }
  );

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
  mapItems(document, fields, (item, _node, at) => ({
    ...item,
    [PLACE]: placeOf(item) ?? placeAt(revision, at),
  }));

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
  return mapItems(values, fields, (item, _node, at) => {
    if (holdsKeyAsContent(item)) return item;
    const place = placeOf(item);
    const isStored =
      place !== undefined &&
      revision !== undefined &&
      place.startsWith(placeAt(revision, '')) &&
      !seen.has(place);
    if (isStored) seen.add(place);
    return {
      ...item,
      [STORED_ITEM_KEY]: isStored ? place : placeAt(NEW_ITEM, at),
    };
  });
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
  node: FieldSchema
): string[] => {
  const declared = new Set(fieldsetOf(node, value)?.map(({ name }) => name));
  return Object.keys(value).filter(
    (key) =>
      !declared.has(key) &&
      (key !== STORED_ITEM_KEY || holdsKeyAsContent(value)) &&
      key !== ABSENT_OBJECT_KEY &&
      !(node.templates && key === TEMPLATE_KEY)
  );
};

// What the schema does not declare in one item, its object fields included. The
// items of its lists answer for themselves.
const undeclaredOf = (
  value: unknown,
  node: FieldSchema,
  pointer = ''
): [string, unknown][] => {
  const fields = fieldsetOf(node, value);
  if (!fields || !isPlainObject(value)) return [];
  return [
    ...undeclaredKeysOf(value, node).map((key): [string, unknown] => [
      `${pointer}${pointerTo(key)}`,
      value[key],
    ]),
    ...fields.flatMap((child) =>
      undeclaredOf(
        value[child.name],
        child,
        `${pointer}${pointerTo(child.name)}`
      )
    ),
  ];
};

/** An item that names no known template can hold anything. An empty row holds nothing. */
const holdsUndeclared = (item: unknown, node: FieldSchema): boolean =>
  item != null &&
  (!fieldsetOf(node, item) || undeclaredOf(item, node).length > 0);

const templateOf = (item: unknown) =>
  isRecord(item) ? item[TEMPLATE_KEY] : undefined;

/** The JSON Pointers of the list items that hold undeclared fields. */
export const undeclaredItemsOf = (
  document: TinaDocument,
  fields: Fields
): ReadonlySet<string> =>
  new Set(
    allItemsOf(document, fields)
      .filter(({ item, node }) => holdsUndeclared(item, node))
      .map(({ pointer }) => pointer)
  );

const holdsUndeclaredItem = (value: unknown, node: FieldSchema): boolean =>
  undeclaredItemsOf({ [node.name]: value }, [node]).size > 0;

interface FollowedItems {
  /** The source position of each item, by the JSON Pointer of its list. */
  positions: BlockOrigins;
  followed: ReadonlySet<string>;
  /** The items that have a source, but not in this list, or not for them alone. */
  strays: { item: unknown; node: FieldSchema; source: string }[];
  isItemAdded: boolean;
}

// Follows each list item back to its pointer in a source document. `sourceOf`
// gives null for a new item, and undefined for one that nothing can place. An item
// with no position gets `null`. A list is left out, with the lists inside it, when
// such an item holds undeclared fields, when an item names no known template, or
// when nothing can place an item.
const followItems = (
  document: TinaDocument,
  fields: Fields,
  sourceOf: (item: unknown) => string | null | undefined,
  purpose: 'origins' | 'moves' = 'origins'
): FollowedItems => {
  const positions: BlockOrigins = {};
  const followed = new Set<string>();
  const strays: FollowedItems['strays'] = [];
  let isItemAdded = false;
  const visit = (
    value: unknown,
    nodes: Fields,
    pointer: string,
    from: string | undefined,
    isLeftOut: boolean
  ) => {
    for (const { node, items, ...list } of listsOf(value, nodes)) {
      const at = `${pointer}${list.pointer}`;
      let isUnknown = false;
      const indexes = items.map((item) => {
        if (!isPlainObject(item)) return null;
        const source = sourceOf(item);
        if (source === undefined) isUnknown = true;
        if (source === null) isItemAdded = true;
        if (typeof source !== 'string') return null;
        const end = source.lastIndexOf('/');
        const isInList =
          from !== undefined && source.slice(0, end) === from + list.pointer;
        if (!isInList || followed.has(source)) {
          strays.push({ item, node, source });
          return null;
        }
        followed.add(source);
        return Number(source.slice(end + 1));
      });
      // Unknown templates cannot supply provider origins, but their marks
      // still tell the editor when a hook reordered the list.
      const moved =
        purpose === 'moves' &&
        indexes.some((from, i) => from !== null && from !== i);
      const leaveOut =
        isLeftOut ||
        isUnknown ||
        items.some(
          (item, index) =>
            !isPlainObject(item) ||
            (!moved && !fieldsetOf(node, item)) ||
            (indexes[index] === null && holdsUndeclared(item, node))
        );
      if (!leaveOut) positions[at] = indexes;
      items.forEach((item, index) => {
        const position = indexes[index];
        visit(
          item,
          fieldsetOf(node, item) ?? [],
          `${at}/${index}`,
          position === null ? undefined : `${from}${list.pointer}/${position}`,
          leaveOut
        );
      });
    }
  };
  visit(document, fields, '', '', false);
  return { positions, followed, strays, isItemAdded };
};

/**
 * The stored position of each item of each object list, by the JSON Pointer of
 * the list in `document`. An item with no mark of `revision` is new.
 */
export const blockOriginsOf = (
  document: TinaDocument,
  fields: Fields,
  revision: string
): BlockOrigins => {
  const prefix = placeAt(revision, '');
  return followItems(document, fields, (item) => {
    const place = placeOf(item);
    return place?.startsWith(prefix) ? place.slice(prefix.length) : null;
  }).positions;
};

// The pointer that each item of `origins` has in the document that they point to.
// Null marks a new item.
const sourcesOf = (origins: BlockOrigins) => {
  const sources = new Map<string, string | null>();
  // A shorter pointer first, so that a parent list comes before the lists in it.
  const lists = Object.entries(origins).sort(([a], [b]) => a.length - b.length);
  for (const [at, indexes] of lists) {
    let parent = at;
    while (parent && !sources.has(parent)) {
      parent = parent.slice(0, parent.lastIndexOf('/'));
    }
    const from = parent ? sources.get(parent) : '';
    indexes.forEach((index, position) => {
      const isNew = index === null || typeof from !== 'string';
      sources.set(
        `${at}/${position}`,
        isNew ? null : `${from}${at.slice(parent.length)}/${index}`
      );
    });
  }
  return sources;
};

/**
 * Follows the list items through the `beforeSave` hooks by their marks alone.
 * `before` is the document that the hooks got, with a mark on each item.
 */
export const traceHooks = (
  after: TinaDocument,
  before: TinaDocument,
  fields: Fields
) => {
  const given = new Map(
    allItemsOf(before, fields).map((entry) => [placeOf(entry.item), entry])
  );
  const pointerBefore = (item: unknown): string | null => {
    const place = placeOf(item);
    const old = place === undefined ? undefined : given.get(place);
    return old && templateOf(old.item) === templateOf(item)
      ? old.pointer
      : null;
  };
  const { positions, followed, strays, isItemAdded } = followItems(
    after,
    fields,
    pointerBefore,
    'moves'
  );
  return {
    /** The position that each item had in `before`. */
    moves: positions,
    /** The stored positions of `after`, where `sent` holds those of `before`. */
    originsFrom: (sent: BlockOrigins): BlockOrigins => {
      const stored = sourcesOf(sent);
      return followItems(after, fields, (item) => {
        const pointer = pointerBefore(item);
        return pointer === null ? null : stored.get(pointer);
      }).positions;
    },
    /**
     * Whether the save can drop undeclared fields, where `isAtRisk` names the items
     * of `before` that can hold some in the file. An item that a hook builds again
     * looks like a deleted item and a new one, in any list, so the two together are
     * unsafe. An origin cannot name another list, another template or a second copy,
     * so an item that a hook moved there is unsafe too.
     */
    losesFields: (isAtRisk: (pointer: string) => boolean): boolean =>
      strays.some(({ item, node, source }) =>
        followed.has(source) ? holdsUndeclared(item, node) : isAtRisk(source)
      ) ||
      (isItemAdded &&
        [...given.values()].some(
          ({ pointer }) => !followed.has(pointer) && isAtRisk(pointer)
        )),
  };
};

/**
 * Whether the item at a pointer of the document that `sent` describes can hold
 * undeclared fields. `held` names the stored items that do. With no `held`, every
 * stored item can. An item that no origin names can be any of them.
 */
export const riskOf = (sent: BlockOrigins, held?: ReadonlySet<string>) => {
  const stored = sourcesOf(sent);
  return (pointer: string): boolean => {
    const from = stored.get(pointer);
    if (from === null) return false;
    if (!held) return true;
    return from === undefined ? held.size > 0 : held.has(from);
  };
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
  // Nothing marks a plain value, so only a list that did not change keeps its rows.
  return jsonEqual(items, before) ? index : undefined;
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

const listOf = (pointer: string) => pointer.slice(0, pointer.lastIndexOf('/'));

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
  const itemsAt = (value: TinaDocument) =>
    new Map(
      allListsOf(value, fields).map(({ pointer, items }) => [pointer, items])
    );
  const [sentLists, savedLists] = [itemsAt(document), itemsAt(saved)];
  const inOrder = [...savedLists].map(([at, items]) => [at, [...items.keys()]]);
  const sources = sourcesOf({ ...Object.fromEntries(inOrder), ...moves });
  const movedTo = new Map<string, string>();
  for (const [at, items] of savedLists) {
    const sent = sentLists.get(listOf(sources.get(`${at}/0`) ?? ''));
    const keepsOrder = moves
      ? moves[at] !== undefined || jsonEqual(items, sent)
      : items.length === sent?.length;
    if (!keepsOrder) continue;
    for (const index of items.keys()) {
      const from = sources.get(`${at}/${index}`);
      if (from) movedTo.set(from, `${at}/${index}`);
    }
  }
  const places = new Map<string, string>();
  for (const { item, pointer } of allItemsOf(document, fields)) {
    const place = placeOf(item);
    const at = movedTo.get(pointer);
    if (place !== undefined && at !== undefined && !places.has(place)) {
      places.set(place, placeAt(revision, at));
    }
  }
  return places;
};

// An identical item at the same path can tell us which fields were saved
// even if a hook rebuilt it. Never use this fallback for provider origins.
export const placesForSentinels = (
  places: ReadonlyMap<string, string>,
  submitted: TinaDocument,
  saved: TinaDocument,
  fields: Fields,
  revision: string
) => {
  const unmatched = allItemsOf(submitted, fields).filter(
    ({ item }) => !places.has(placeOf(item) ?? '')
  );
  if (!unmatched.length) return places;
  const result = new Map(places);
  const claimed = new Set(places.values());
  const stored = new Map(
    allItemsOf(saved, fields).map(({ pointer, item }) => [pointer, item])
  );
  for (const { item, pointer } of unmatched) {
    const from = placeOf(item);
    if (from === undefined) continue;
    const to = placeAt(revision, pointer);
    if (!claimed.has(to) && jsonEqual(item, stored.get(pointer))) {
      result.set(from, to);
    }
  }
  return result;
};

/**
 * The pointer of each list item of the form at the start of a save. A form keeps
 * the reference of an item that moves, so this finds an item that has no mark.
 */
export const captureListItems = (...forms: TinaDocument[]) => {
  const places = new WeakMap<object, string>();
  const visit = (value: unknown, pointer: string) => {
    if (isPlainObject(value)) places.set(value, placeAt('', pointer));
    else if (!Array.isArray(value)) return;
    for (const [key, entry] of Object.entries(value)) {
      visit(entry, `${pointer}${pointerTo(key)}`);
    }
  };
  for (const form of forms) visit(form, '');
  return places;
};

/**
 * Finds the index that a list item of the form has in the saved document. An item
 * that `places` does not know, such as an embed of a rich text, keeps its index
 * only when the save did not change its field.
 */
export const savedIndexIn =
  (
    places: ReadonlyMap<string, string>,
    captured: ReturnType<typeof captureListItems>,
    saved: ReturnType<typeof captureListItems>,
    isUnchanged: boolean
  ) =>
  (item: unknown, live: unknown, list: unknown[]): number | undefined => {
    const place =
      placeOf(item) ?? (isRecord(live) ? captured.get(live) : undefined);
    if (place === undefined) return undefined;
    const to = places.get(place) ?? (isUnchanged ? place : undefined);
    if (to === undefined) return undefined;
    const index = Number(to.slice(listOf(to).length + 1));
    const target = list[index];
    if (!isRecord(target)) return undefined;
    return (placeOf(target) ?? saved.get(target)) === to ? index : undefined;
  };

// The declared fields of one item, with no mark.
const declaredItem = (item: Record<string, unknown>, node: FieldSchema) => {
  const declared = withUndeclaredOf(withoutMark(item), {}, {}, node);
  return isPlainObject(declared) ? declared : item;
};

const asNewItem = (item: unknown, node: FieldSchema): unknown =>
  isPlainObject(item)
    ? declaredItem(
        mapItems(item, fieldsetOf(node, item) ?? [], declaredItem),
        node
      )
    : item;

/** Whether `places` names every item of the document that holds undeclared fields. */
export const placesEveryHeld = (
  document: TinaDocument,
  fields: Fields,
  places: ReadonlyMap<string, string>
): boolean => {
  const placed = new Set(
    [...places.values()].map((to) => to.slice(to.indexOf('#') + 1))
  );
  return [...undeclaredItemsOf(document, fields)].every((at) => placed.has(at));
};

/**
 * Gives the items of a field value their new places. An item with none keeps its
 * old mark, or becomes a new item when `isGone` says that the file dropped it.
 */
export const movePlaces = (
  value: unknown,
  node: FieldSchema,
  places: ReadonlyMap<string, string>,
  isGone = false
): unknown =>
  mapItems({ [node.name]: value }, [node], (item, list) => {
    const place = placeOf(item);
    const next = places.get(place ?? '');
    if (next !== undefined) return { ...item, [STORED_ITEM_KEY]: next };
    return isGone && place !== undefined ? declaredItem(item, list) : item;
  })[node.name];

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

const contentOf = (value: unknown): string =>
  keyOf(withoutStoredItemMarks(value));

// The declared fields of one item. The items of its lists answer for themselves.
const ownContentOf = (item: unknown, node: FieldSchema): string => {
  const fields = fieldsetOf(node, item);
  return fields && isPlainObject(item)
    ? keyOf(
        statedOnly(
          asNewItem(
            mapLists(item, fields, () => []),
            node
          )
        )
      )
    : contentOf(item);
};

const hasSameUndeclared = (a: unknown, b: unknown, node: FieldSchema) =>
  jsonEqual(undeclaredOf(a, node), undeclaredOf(b, node));

const conflictingUndeclared = (a: unknown, b: unknown, node: FieldSchema) => {
  const before = new Map(undeclaredOf(a, node));
  return undeclaredOf(b, node).some(
    ([path, value]) => before.has(path) && !jsonEqual(before.get(path), value)
  );
};

// Pairs the items of two stored versions of a list. An unchanged list keeps its
// positions. In a changed one, an item is the same only when its own declared
// fields are unique in each version and shared undeclared fields agree.
const pairItems = (olds: unknown[], news: unknown[], node: FieldSchema) => {
  if (contentOf(olds) === contentOf(news)) {
    return new Map(olds.map((old, index) => [old, news[index]]));
  }
  const oldKeys = olds.map((item) => ownContentOf(item, node));
  const newKeys = news.map((item) => ownContentOf(item, node));
  const isOnce = (keys: string[], key: string) =>
    keys.includes(key) && keys.indexOf(key) === keys.lastIndexOf(key);
  return new Map(
    olds.flatMap((old, index) => {
      const key = oldKeys[index];
      if (!isOnce(oldKeys, key) || !isOnce(newKeys, key)) return [];
      const item = news[newKeys.indexOf(key)];
      return conflictingUndeclared(old, item, node)
        ? []
        : [[old, item] as const];
    })
  );
};

// `value` with the undeclared fields that `source` holds, in its object fields
// too. The editor cannot edit them, so the stored ones always win. An object that
// the draft removed from `was` stays removed.
const withUndeclaredOf = (
  value: unknown,
  source: unknown,
  was: unknown,
  node: FieldSchema
): unknown => {
  const fields = fieldsetOf(node, value);
  if (!fields || !isPlainObject(value)) return value;
  const out = { ...value };
  for (const key of undeclaredKeysOf(value, node)) delete out[key];
  const isAbsent = isAbsentObject(value);
  const isRemoved = isAbsent && isRecord(was) && !isAbsentObject(was);
  const held =
    isRecord(source) && !isRemoved && templateOf(source) === templateOf(value)
      ? source
      : {};
  const gained = undeclaredKeysOf(held, node);
  for (const key of gained) out[key] = held[key];
  if (isAbsent && gained.length > 0) {
    out[ABSENT_OBJECT_KEY] = fields.map(({ name }) => name);
  }
  for (const child of fields) {
    if (!(child.name in out)) continue;
    out[child.name] = withUndeclaredOf(
      out[child.name],
      held[child.name],
      isRecord(was) ? was[child.name] : undefined,
      child
    );
  }
  return out;
};

/**
 * Places the items of a draft's field value in a document that changed since the
 * draft began, and gives them the undeclared fields that it holds now. An item
 * that the document no longer holds becomes a new item. Only the two stored
 * versions, `was` and `now`, tell which item is which, never the draft.
 * Throws `AmbiguousItemsError` when the document can still hold the item, with
 * undeclared fields that a new item would drop.
 */
export const rebaseItems = (
  value: unknown,
  was: unknown,
  now: unknown,
  node: FieldSchema
): unknown => {
  const inField = (field: unknown) => ({ [node.name]: field });
  const before = allItemsOf(inField(was), [node]);
  const current = allItemsOf(inField(now), [node]);
  // A draft from before the marks. An item with the key as content has none either.
  const isUnmarked = before.some(
    ({ item }) =>
      isPlainObject(item) &&
      placeOf(item) === undefined &&
      !holdsKeyAsContent(item)
  );
  if (!isUnmarked && contentOf(was) === contentOf(now)) {
    return movePlaces(
      value,
      node,
      new Map(
        before.flatMap(({ item }, index) => {
          const from = placeOf(item);
          const to = placeOf(current[index].item);
          return from !== undefined && to !== undefined ? [[from, to]] : [];
        })
      )
    );
  }
  const places = new Map<
    string,
    { to: string | undefined; current: unknown; old: unknown }
  >();
  const unclear = new Set<string>();
  const pair = (older: unknown, newer: unknown, fields: Fields) => {
    const next = new Map(
      listsOf(newer, fields).map((list) => [list.pointer, list.items])
    );
    for (const list of listsOf(older, fields)) {
      const news = next.get(list.pointer) ?? [];
      const pairs = pairItems(list.items, news, list.node);
      const paired = new Set(pairs.values());
      const left = news.filter((item) => !paired.has(item));
      const canHoldLost = left.filter((item) =>
        holdsUndeclaredItem([item], list.node)
      );
      for (const [old, item] of pairs) {
        pair(old, item, fieldsetOf(list.node, old) ?? []);
        const from = placeOf(old);
        if (from === undefined) continue;
        const to = placeOf(item);
        // An item that holds the key of the mark as content has no place, so only
        // an equal one is the same.
        const isSame = to !== undefined || contentOf(old) === contentOf(item);
        // The visible content on one item and the undeclared fields on another.
        const isSplit =
          holdsUndeclared(old, list.node) &&
          !hasSameUndeclared(old, item, list.node) &&
          left.some((other) => hasSameUndeclared(old, other, list.node));
        if (isSame && !isSplit) places.set(from, { to, current: item, old });
        else unclear.add(from);
      }
      for (const old of list.items) {
        const from = placeOf(old);
        if (from === undefined || pairs.has(old)) continue;
        if (canHoldLost.some((item) => templateOf(item) === templateOf(old))) {
          unclear.add(from);
        }
      }
    }
  };
  pair(inField(was), inField(now), [node]);
  const place = (items: unknown[], list: FieldSchema): unknown[] =>
    items.map((item) => {
      if (!isPlainObject(item)) return item;
      const from = placeOf(item);
      if (from === undefined) {
        const isSafe = holdsKeyAsContent(item)
          ? current.some((entry) => contentOf(entry.item) === contentOf(item))
          : !(isUnmarked && holdsUndeclaredItem(now, node));
        if (!isSafe) throw new AmbiguousItemsError();
        return isUnmarked ? asNewItem(item, list) : item;
      }
      if (unclear.has(from)) throw new AmbiguousItemsError();
      const held = places.get(from);
      if (!held) return asNewItem(item, list);
      const placed = withUndeclaredOf(
        mapLists(item, fieldsetOf(list, item) ?? [], place),
        held.current,
        held.old,
        list
      );
      return held.to === undefined || !isPlainObject(placed)
        ? placed
        : { ...placed, [STORED_ITEM_KEY]: held.to };
    });
  const placed = mapLists(inField(value), [node], place);
  return withUndeclaredOf(placed[node.name], now, was, node);
};
