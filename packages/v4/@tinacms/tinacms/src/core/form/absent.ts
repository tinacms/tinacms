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
 * Returns a copy of `value` with `ABSENT_OBJECT_KEY` removed from every edited
 * (non-absent) object recursively, leaving untouched absent objects intact.
 * Returns `value` unchanged when no edited sentinel is present.
 */
export const stripEditedAbsentSentinels = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((entry) => {
      const stripped = stripEditedAbsentSentinels(entry);
      if (stripped !== entry) changed = true;
      return stripped;
    });
    return changed ? next : value;
  }
  if (!isRecord(value) || value instanceof Date || isAbsentObject(value)) {
    return value;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === ABSENT_OBJECT_KEY && entry === true) {
      changed = true;
      continue;
    }
    const stripped = stripEditedAbsentSentinels(entry);
    if (stripped !== entry) changed = true;
    out[key] = stripped;
  }
  return changed ? out : value;
};
