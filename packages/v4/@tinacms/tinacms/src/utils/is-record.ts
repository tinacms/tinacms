export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// A record a key-by-key walk can enter: not an array and not a Date, whose
// own keys never show.
export const isPlainObject = (
  value: unknown
): value is Record<string, unknown> =>
  isRecord(value) && !(value instanceof Date);
