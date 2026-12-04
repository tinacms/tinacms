// Deep equality by JSON shape, with an optional replacer riding along on both
// serializations. `sameValue` adds the absent-sentinel awareness on top of
// this (ADR-012: the object field owns what its sentinel means).
export const jsonEqual = (
  a: unknown,
  b: unknown,
  replacer?: (this: unknown, key: string, value: unknown) => unknown
): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (a === null || b === null) return false;
  return JSON.stringify(a, replacer) === JSON.stringify(b, replacer);
};
