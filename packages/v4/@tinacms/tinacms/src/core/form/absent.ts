import { isRecord } from '../../utils/is-record';
import type { TinaDocument } from '../schema/types';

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

/**
 * Reconciles `current` against `saved` after a save completes: wherever `saved`
 * holds a persisted (non-absent) object, strips `ABSENT_OBJECT_KEY` from the
 * corresponding object in `current` (even if cleared mid-save), while leaving
 * objects that remain absent in `saved` untouched (so an unsaved in-flight edit
 * keeps its sentinel until saved). Returns `current` unchanged when nothing
 * needs stripping.
 */
export const reconcileSavedAbsentSentinels = (
  current: unknown,
  saved: unknown
): unknown => {
  if (Array.isArray(current) && Array.isArray(saved)) {
    if (current.length !== saved.length) return current;
    let changed = false;
    const next = current.map((entry, index) => {
      const reconciled = reconcileSavedAbsentSentinels(entry, saved[index]);
      if (reconciled !== entry) changed = true;
      return reconciled;
    });
    return changed ? next : current;
  }
  if (
    !isRecord(current) ||
    current instanceof Date ||
    !isRecord(saved) ||
    saved instanceof Date ||
    isAbsentObject(saved)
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
    const reconciled = reconcileSavedAbsentSentinels(entry, saved[key]);
    if (reconciled !== entry) changed = true;
    out[key] = reconciled;
  }
  return changed ? out : current;
};
