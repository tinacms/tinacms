import { isPlainObject, isRecord } from '../../utils/is-record';
import type { FieldAddress } from '../field/address';
import { toFieldAddress } from '../field/address';
import type { FieldRegistry } from '../field/registry';
import {
  ABSENT_OBJECT_KEY,
  fieldsetOf,
  scalarItemOf,
  TEMPLATE_KEY,
} from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { jsonEqual } from './deep-equal';

export { ABSENT_OBJECT_KEY };

/**
 * True when `value` is an untouched absent-object skeleton: a plain object
 * carrying `ABSENT_OBJECT_KEY: true` whose every other property is `null`,
 * `undefined`, or recursively an untouched absent object.
 */
export const isAbsentObject = (value: unknown): value is TinaDocument => {
  if (!isRecord(value) || value[ABSENT_OBJECT_KEY] !== true) return false;
  for (const [key, entry] of Object.entries(value)) {
    if (key === ABSENT_OBJECT_KEY) continue;
    if (entry == null) continue;
    if (isAbsentObject(entry)) continue;
    return false;
  }
  return true;
};

const hasTemplateMismatch = (
  current: Record<string, unknown>,
  saved: Record<string, unknown>
): boolean =>
  (TEMPLATE_KEY in current || TEMPLATE_KEY in saved) &&
  current[TEMPLATE_KEY] !== saved[TEMPLATE_KEY];

const normalizeRecord = (
  submitted: unknown,
  saved: unknown,
  fields: FieldSchema[] | undefined,
  registry: FieldRegistry
): unknown => {
  if (
    !isPlainObject(submitted) ||
    !isPlainObject(saved) ||
    isAbsentObject(saved) ||
    isAbsentObject(submitted) ||
    hasTemplateMismatch(submitted, saved)
  ) {
    return submitted;
  }
  const editedFromAbsent = submitted[ABSENT_OBJECT_KEY] === true;
  const fieldByName = new Map(
    (fields ?? []).map((field) => [field.name, field])
  );
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(submitted)) {
    if (key === ABSENT_OBJECT_KEY && entry === true) {
      changed = true;
      continue;
    }
    const subfield = fieldByName.get(key);
    if (editedFromAbsent && entry === null && subfield) {
      const defaultValue = registry.get(subfield.type)?.defaultValue;
      if (defaultValue !== undefined && jsonEqual(saved[key], defaultValue)) {
        out[key] = structuredClone(saved[key]);
        changed = true;
        continue;
      }
    }
    const normalized = normalizeSubmittedForAdoption(
      entry,
      saved[key],
      subfield,
      registry
    );
    if (normalized !== entry) changed = true;
    out[key] = normalized;
  }
  return changed ? out : submitted;
};

/**
 * `submitted` as the save stored it when the save changed nothing: an object
 * edited from absent loses `ABSENT_OBJECT_KEY`, and its untouched `null`
 * subfields take the descriptor default that re-ingest gave them. A change a
 * server or `beforeSave` made stays a difference: a filled object that was
 * absent and untouched, or a value on an untouched subfield that is not its
 * default. A list is walked per index only when both lengths agree.
 */
export const normalizeSubmittedForAdoption = (
  submitted: unknown,
  saved: unknown,
  node: FieldSchema | undefined,
  registry: FieldRegistry
): unknown => {
  if (Array.isArray(submitted) && Array.isArray(saved)) {
    if (submitted.length !== saved.length || (node && scalarItemOf(node))) {
      return submitted;
    }
    let changed = false;
    const next = submitted.map((entry, index) => {
      const normalized = normalizeRecord(
        entry,
        saved[index],
        node ? fieldsetOf(node, saved[index]) : undefined,
        registry
      );
      if (normalized !== entry) changed = true;
      return normalized;
    });
    return changed ? next : submitted;
  }
  return normalizeRecord(
    submitted,
    saved,
    node ? fieldsetOf(node, saved) : undefined,
    registry
  );
};

/**
 * `current` without `ABSENT_OBJECT_KEY` on each object `saved` stored, for a
 * field the editor changed while the save ran. A list is left as it is: an
 * item changed during the save cannot be matched to its saved one, so its
 * objects stay absent until the next save.
 */
export const withoutStoredSentinels = (
  current: unknown,
  saved: unknown
): unknown => {
  if (
    !isPlainObject(current) ||
    !isPlainObject(saved) ||
    isAbsentObject(saved) ||
    hasTemplateMismatch(current, saved)
  ) {
    return current;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(current)) {
    if (key === ABSENT_OBJECT_KEY && entry === true) {
      changed = true;
      continue;
    }
    const next = withoutStoredSentinels(entry, saved[key]);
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
    if (removed.some((key) => key !== ABSENT_OBJECT_KEY)) {
      writes.push({ address, value: next });
      return;
    }
    if (removed.length > 0) {
      // The sentinel is bookkeeping, not content: `undefined` retires it
      // without writing the whole record (JSON ignores the key from then on).
      writes.push({
        address: toFieldAddress(`${address}.${ABSENT_OBJECT_KEY}`),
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
