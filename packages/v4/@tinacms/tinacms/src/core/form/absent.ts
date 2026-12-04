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

// The editor can reorder a list while a save is in flight. Positions then pair
// nothing: `current[i]` is a different item than `submitted[i]`, and pairing
// it with `saved[i]` would strip another item's sentinel or adopt another
// item's server value. A pure reorder keeps every item's content, so when the
// same items sit in a different order the reconcile leaves the list to the
// next save.
const reorderedSinceSubmit = (
  current: unknown[],
  submitted: unknown[]
): boolean => {
  if (current.every((item, index) => sameItem(item, submitted[index]))) {
    return false;
  }
  return current.every((item) =>
    submitted.some((entry) => sameItem(item, entry))
  );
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
    const submittedArr =
      Array.isArray(submitted) && submitted.length === saved.length
        ? submitted
        : undefined;
    if (submittedArr && reorderedSinceSubmit(current, submittedArr)) {
      return current;
    }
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
 * same-length lists are walked to the paths that changed; only a list whose
 * length changed is written whole.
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
    if (Object.keys(current).some((key) => !(key in next))) {
      writes.push({ address, value: next });
      return;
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
