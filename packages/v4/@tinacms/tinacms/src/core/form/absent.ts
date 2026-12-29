import { isPlainObject, isRecord } from '../../utils/is-record';
import type { FieldAddress } from '../field/address';
import { toFieldAddress } from '../field/address';
import type { FieldRegistry } from '../field/registry';
import {
  ABSENT_OBJECT_KEY,
  isItemMark,
  STORED_ITEM_KEY,
  TEMPLATE_KEY,
} from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { jsonEqual } from './deep-equal';

export { ABSENT_OBJECT_KEY };

/**
 * True when `value` is an untouched absent-object skeleton: a plain object
 * carrying `ABSENT_OBJECT_KEY: true` whose every other property is `null`,
 * `undefined`, an empty list, or recursively an untouched absent object.
 */
export const isAbsentObject = (value: unknown): value is TinaDocument => {
  if (!isRecord(value) || value[ABSENT_OBJECT_KEY] !== true) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (key === ABSENT_OBJECT_KEY) continue;
    if (entry == null || (Array.isArray(entry) && entry.length === 0)) continue;
    if (isAbsentObject(entry)) continue;
    return false;
  }
  return true;
};

// A true marker means the whole object was absent. A list names only the
// missing children of a stored object, so explicit empty values survive.
export const visibleObject = (
  value: TinaDocument,
  fields: readonly FieldSchema[],
  registry: FieldRegistry
): TinaDocument | undefined => {
  const marker = value[ABSENT_OBJECT_KEY];
  if (marker === undefined) return value;
  const out = { ...value };
  delete out[ABSENT_OBJECT_KEY];
  for (const field of fields) {
    const key = field.name;
    if (marker !== true && !(Array.isArray(marker) && marker.includes(key)))
      continue;
    const entry = value[key];
    const descriptor = registry.get(field.type);
    if (
      entry == null ||
      isAbsentObject(entry) ||
      (Array.isArray(entry) && entry.length === 0) ||
      (descriptor?.defaultValue !== undefined &&
        (jsonEqual(entry, descriptor.defaultValue) ||
          descriptor.isEqual?.(entry, descriptor.defaultValue, field, {
            registry,
          })))
    )
      delete out[key];
  }
  return marker === true && Object.keys(out).length === 0 ? undefined : out;
};

const hasTemplateMismatch = (
  current: Record<string, unknown>,
  saved: Record<string, unknown>
): boolean =>
  (TEMPLATE_KEY in current || TEMPLATE_KEY in saved) &&
  current[TEMPLATE_KEY] !== saved[TEMPLATE_KEY];

// RHF keeps each item reference on moves and removes, but clones inserted
// items. Capture positions before the write, while the list is still live.
export const captureListItems = (values: TinaDocument) => {
  const positions = new WeakMap<object, { index: number; length: number }>();
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (isPlainObject(item))
          positions.set(item, { index, length: value.length });
        visit(item);
      });
    } else if (isPlainObject(value)) Object.values(value).forEach(visit);
  };
  visit(values);
  return positions;
};

export const withoutStoredSentinels = (
  current: unknown,
  saved: unknown,
  positions?: ReturnType<typeof captureListItems> | 'submitted',
  live: unknown = current
): unknown => {
  if (
    positions &&
    Array.isArray(current) &&
    Array.isArray(saved) &&
    Array.isArray(live)
  ) {
    let changed = false;
    const items = current.map((item, index) => {
      const position =
        positions === 'submitted'
          ? { index, length: current.length }
          : positions.get(live[index]);
      if (!position || position.length !== saved.length) return item;
      const next = withoutStoredSentinels(
        item,
        saved[position.index],
        positions,
        live[index]
      );
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : current;
  }
  if (
    !isPlainObject(current) ||
    !isPlainObject(saved) ||
    isAbsentObject(saved) ||
    (positions === 'submitted' && isAbsentObject(current)) ||
    hasTemplateMismatch(current, saved)
  ) {
    return current;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(current)) {
    if (key === ABSENT_OBJECT_KEY) {
      if (saved[key] !== undefined) out[key] = saved[key];
      if (!jsonEqual(entry, saved[key])) changed = true;
      continue;
    }
    const next = withoutStoredSentinels(
      entry,
      saved[key],
      positions,
      isPlainObject(live) ? live[key] : undefined
    );
    if (next !== entry) changed = true;
    out[key] = next;
  }
  return changed ? out : current;
};

interface PathWrite {
  readonly address: FieldAddress;
  readonly value: unknown;
}

/**
 * The smallest writes that turn `current` into `next`. A
 * list's items re-key in react-hook-form when its whole value is written
 * (`useFieldArray`), which collapses every open card, so records and
 * same-length lists are walked to the paths that changed. Only a record that
 * lost a content key, or a list whose length changed, is written whole.
 */
export const writesBetween = (
  address: FieldAddress,
  current: unknown,
  next: unknown
): PathWrite[] => {
  const writes: PathWrite[] = [];
  collectWrites(current, next, address, writes);
  return writes;
};

const collectWrites = (
  current: unknown,
  next: unknown,
  address: FieldAddress,
  writes: PathWrite[]
): void => {
  if (Object.is(current, next)) return;
  if (isPlainObject(current) && isPlainObject(next)) {
    const removed = Object.keys(current).filter((key) => !(key in next));
    if (
      removed.some(
        (key) =>
          key !== ABSENT_OBJECT_KEY &&
          !(key === STORED_ITEM_KEY && isItemMark(current[key]))
      )
    ) {
      writes.push({ address, value: next });
      return;
    }
    // The sentinel and the mark are bookkeeping, not content: `undefined` retires
    // them without writing the whole record (JSON ignores the key from then on).
    for (const key of removed) {
      if (current[key] === undefined) continue;
      writes.push({
        address: toFieldAddress(`${address}.${key}`),
        value: undefined,
      });
    }
    for (const key of Object.keys(next)) {
      collectWrites(
        current[key],
        next[key],
        toFieldAddress(`${address}.${key}`),
        writes
      );
    }
    return;
  }
  if (Array.isArray(current) && Array.isArray(next)) {
    if (current.length !== next.length) {
      writes.push({ address, value: next });
      return;
    }
    next.forEach((entry, index) =>
      collectWrites(
        current[index],
        entry,
        toFieldAddress(`${address}.${index}`),
        writes
      )
    );
    return;
  }
  writes.push({ address, value: next });
};
