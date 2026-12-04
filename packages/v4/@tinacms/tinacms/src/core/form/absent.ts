import { isRecord } from '../../utils/is-record';
import type { FieldRegistry } from '../field/registry';
import { fieldsetOf, scalarItemOf, TEMPLATE_KEY } from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { jsonEqual } from './deep-equal';

/**
 * Reserved internal key (alongside `_template`) marking a form-state skeleton
 * for an absent object field so nested subfield paths hold `null` instead of
 * `undefined`. Schema fields must not declare this name.
 */
export const ABSENT_OBJECT_KEY = '__tina_absent__';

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

interface ReconcileOptions {
  /**
   * Only normalize objects that were edited-absent in `submitted` (not
   * untouched-absent), so an untouched-absent object populated by the server or
   * `beforeSave` still registers as a server modification.
   */
  onlyEditedAbsent?: boolean;
  /**
   * Adopt every server-written value on an untouched (`null` at submit and
   * still `null`) subfield, not only the descriptor default. Used by the
   * post-save reconcile paths, where `saved` is the persisted baseline; the
   * adoption-decision path keeps the default-only guard so a genuine
   * server/`beforeSave` change still counts as a change.
   */
  adoptUntouchedSiblings?: boolean;
}

const sameDefaultValue = (a: unknown, b: unknown): boolean => jsonEqual(a, b);

const hasTemplateMismatch = (
  current: Record<string, unknown>,
  saved: Record<string, unknown>
): boolean =>
  (TEMPLATE_KEY in current || TEMPLATE_KEY in saved) &&
  current[TEMPLATE_KEY] !== saved[TEMPLATE_KEY];

const sameItem = (a: unknown, b: unknown): boolean => jsonEqual(a, b);

/**
 * The editor can reorder a list while a save is in flight, and positions then
 * pair nothing: `current[i]` can be another item than `submitted[i]`, and
 * pairing it with `saved[i]` would strip another item's sentinel or adopt
 * another item's server value. Items pair by content: an item that still
 * matches its submitted content anchors where it sits, and the one item that
 * matches nothing is the item the editor typed into, when it still shares a
 * content value with its submitted twin. The reconcile may run only while
 * that pairing keeps every item at its own index; a moved pairing (a reorder,
 * with or without an edit) or an ambiguous one (two or more unmatched items)
 * leaves the list to the next save.
 */
const keepsOrder = (current: unknown[], submitted: unknown[]): boolean => {
  const pairs = new Map<number, number>();
  const paired = new Set<number>();
  const pair = (index: number, at: number) => {
    pairs.set(index, at);
    paired.add(at);
  };
  for (let index = 0; index < current.length; index += 1) {
    if (sameItem(current[index], submitted[index])) pair(index, index);
  }
  for (let index = 0; index < current.length; index += 1) {
    if (pairs.has(index)) continue;
    const at = submitted.findIndex(
      (entry, other) => !paired.has(other) && sameItem(current[index], entry)
    );
    if (at >= 0) pair(index, at);
  }
  const unmatched = current
    .map((_, index) => index)
    .filter((index) => !pairs.has(index));
  if (unmatched.length > 1) return false;
  if (unmatched.length === 1) {
    const left = submitted.findIndex((_, index) => !paired.has(index));
    if (left === -1) return false;
    // A removed item leaves one unmatched slot, and a fresh item matches
    // nothing: without shared content the two are not the same item, so the
    // fallback would pair a fresh item with the removed one's saved entry.
    if (!sharesContent(current[unmatched[0]], submitted[left])) return false;
    pair(unmatched[0], left);
  }
  return current.every((_, index) => pairs.get(index) === index);
};

const sharesContent = (a: unknown, b: unknown): boolean => {
  if (!isRecord(a) || !isRecord(b)) return false;
  for (const [key, entry] of Object.entries(a)) {
    if (key === ABSENT_OBJECT_KEY || key === TEMPLATE_KEY) continue;
    const other = b[key];
    if (entry == null || other == null) continue;
    if (isAbsentObject(entry) || isAbsentObject(other)) continue;
    if (jsonEqual(entry, other)) return true;
  }
  return false;
};

const reconcileRecord = (
  current: unknown,
  saved: unknown,
  submitted: unknown,
  fields: FieldSchema[] | undefined,
  registry: FieldRegistry | undefined,
  options: ReconcileOptions
): unknown => {
  if (
    !isRecord(current) ||
    current instanceof Date ||
    !isRecord(saved) ||
    saved instanceof Date ||
    isAbsentObject(saved)
  ) {
    return current;
  }
  if (hasTemplateMismatch(current, saved)) return current;
  if (options.onlyEditedAbsent && isAbsentObject(current)) return current;

  const wasAbsentInSubmitted =
    isRecord(submitted) &&
    submitted[ABSENT_OBJECT_KEY] === true &&
    (!options.onlyEditedAbsent || !isAbsentObject(submitted));

  let byName: Map<string, FieldSchema> | undefined;
  const fieldByName = (name: string): FieldSchema | undefined => {
    if (!fields) return undefined;
    if (byName === undefined) {
      byName = new Map(fields.map((field) => [field.name, field]));
    }
    return byName.get(name);
  };

  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(current)) {
    if (key === ABSENT_OBJECT_KEY && entry === true) {
      changed = true;
      continue;
    }
    const subfield = fieldByName(key);
    if (
      wasAbsentInSubmitted &&
      entry === null &&
      isRecord(submitted) &&
      submitted[key] === null &&
      subfield &&
      registry
    ) {
      const descriptor = registry.get(subfield.type);
      if (descriptor !== undefined) {
        const adopt = options.adoptUntouchedSiblings
          ? saved[key] != null
          : descriptor.defaultValue !== undefined &&
            sameDefaultValue(saved[key], descriptor.defaultValue);
        if (adopt) {
          out[key] = structuredClone(saved[key]);
          changed = true;
          continue;
        }
      }
    }
    const submittedEntry = isRecord(submitted) ? submitted[key] : undefined;
    const reconciled = reconcileNode(
      entry,
      saved[key],
      submittedEntry,
      subfield,
      registry,
      options
    );
    if (reconciled !== entry) changed = true;
    out[key] = reconciled;
  }
  return changed ? out : current;
};

const reconcileNode = (
  current: unknown,
  saved: unknown,
  submitted: unknown,
  node: FieldSchema | undefined,
  registry: FieldRegistry | undefined,
  options: ReconcileOptions
): unknown => {
  if (Array.isArray(current) && Array.isArray(saved)) {
    if (current.length !== saved.length) return current;
    if (node && scalarItemOf(node)) return current;
    if (Array.isArray(submitted) && !keepsOrder(current, submitted)) {
      return current;
    }
    const submittedArr = Array.isArray(submitted) ? submitted : undefined;
    let changed = false;
    const next = current.map((entry, index) => {
      const savedEntry = saved[index];
      const itemFields = node ? fieldsetOf(node, savedEntry) : undefined;
      const reconciled = reconcileRecord(
        entry,
        savedEntry,
        submittedArr?.[index],
        itemFields,
        registry,
        options
      );
      if (reconciled !== entry) changed = true;
      return reconciled;
    });
    return changed ? next : current;
  }
  const childFields = node ? fieldsetOf(node, saved) : undefined;
  return reconcileRecord(
    current,
    saved,
    submitted,
    childFields,
    registry,
    options
  );
};

/**
 * Reconciles `current` against `saved` after a save completes: wherever `saved`
 * holds a persisted (non-absent) object, strips `ABSENT_OBJECT_KEY` from the
 * corresponding object in `current` (even if cleared mid-save), while leaving
 * objects that remain absent in `saved` untouched (so an unsaved in-flight edit
 * keeps its sentinel until saved). Returns `current` unchanged when nothing
 * needs stripping or when array lengths or `_template` values diverge.
 */
export const reconcileSavedAbsentSentinels = (
  current: unknown,
  saved: unknown
): unknown =>
  reconcileNode(current, saved, undefined, undefined, undefined, {});

/**
 * Normalizes a `submitted` field value against re-ingested `saved` for
 * first-save adoption: strips `ABSENT_OBJECT_KEY` on edited-absent objects and
 * aligns untouched `null` subfields that received their descriptor
 * `defaultValue`, so non-server re-ingest seeding does not trigger
 * `reseedFields()`. Genuine server/`beforeSave` changes (including populating
 * an untouched-absent object or setting a non-default value on an untouched
 * sibling) are preserved as differences.
 */
export const normalizeSubmittedForAdoption = (
  submitted: unknown,
  saved: unknown,
  node: FieldSchema | undefined,
  registry: FieldRegistry
): unknown =>
  reconcileNode(submitted, saved, submitted, node, registry, {
    onlyEditedAbsent: true,
  });

/**
 * Reconciles a live field value `current` against `saved` and `submitted`
 * after a save completes: strips `ABSENT_OBJECT_KEY` on objects persisted in
 * `saved` and adopts server-written values on untouched (`null` at submit and
 * still `null`) siblings without overwriting in-flight edits or in-flight
 * clears.
 */
export const reconcileSavedAbsentValues = (
  current: unknown,
  saved: unknown,
  submitted: unknown,
  node: FieldSchema | undefined,
  registry: FieldRegistry
): unknown =>
  reconcileNode(current, saved, submitted, node, registry, {
    adoptUntouchedSiblings: true,
  });

/**
 * Document-root form of `reconcileSavedAbsentValues` for reconciling a full
 * `FormValues` record in `useFormStore.markSaved`.
 */
export const reconcileSavedDocumentValues = <T extends Record<string, unknown>>(
  current: T,
  saved: T,
  submitted: T,
  fields: FieldSchema[],
  registry: FieldRegistry
): T =>
  reconcileRecord(current, saved, submitted, fields, registry, {
    adoptUntouchedSiblings: true,
  }) as T;

export interface ReconciledWrite {
  readonly address: string;
  readonly value: unknown;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && !(value instanceof Date);

/**
 * The smallest writes that turn `current` into `next` after a reconcile. A
 * list's items re-key in react-hook-form when its whole value is written
 * (`useFieldArray`), which collapses every open card, so records and
 * same-length lists are walked to the paths that changed. Only a record that
 * lost a content key, or a list whose length changed, is written whole.
 */
export const writesForReconciled = (
  address: string,
  current: unknown,
  next: unknown
): ReconciledWrite[] => {
  const writes: ReconciledWrite[] = [];
  collectWrites(current, next, address, writes);
  return writes;
};

const collectWrites = (
  current: unknown,
  next: unknown,
  address: string,
  writes: ReconciledWrite[]
): void => {
  if (Object.is(current, next)) return;
  if (isPlainRecord(current) && isPlainRecord(next)) {
    const removed = Object.keys(current).filter((key) => !(key in next));
    if (removed.some((key) => key !== ABSENT_OBJECT_KEY)) {
      writes.push({ address, value: next });
      return;
    }
    if (removed.length > 0) {
      // The sentinel is bookkeeping, not content: `undefined` retires it
      // without writing the whole record (JSON ignores the key from then on).
      writes.push({
        address: `${address}.${ABSENT_OBJECT_KEY}`,
        value: undefined,
      });
    }
    for (const key of Object.keys(next)) {
      collectWrites(current[key], next[key], `${address}.${key}`, writes);
    }
    return;
  }
  if (Array.isArray(current) && Array.isArray(next)) {
    if (current.length !== next.length) {
      writes.push({ address, value: next });
      return;
    }
    next.forEach((entry, index) =>
      collectWrites(current[index], entry, `${address}.${index}`, writes)
    );
    return;
  }
  writes.push({ address, value: next });
};
