import { isRecord } from '../../../utils/is-record';
import { EMPTY_RICH_TEXT, type RichTextValue } from './rich-text-codec';

const KEPT_VALUE_TYPE = 'kept-stored-value';

// Form values are cloned, stored as JSON drafts, and posted to the preview.
// Only plain data survives that, so neither mark is a class or a symbol.
interface KeptValue {
  type: typeof KEPT_VALUE_TYPE;
  stored: unknown;
}

/** An empty text that a save writes back as `null`. An edit replaces it. */
const STORED_NULL: RichTextValue & { storedNull: true } = Object.freeze({
  ...EMPTY_RICH_TEXT,
  storedNull: true,
});

// The length test stops a save from dropping text that code added to the value.
export const isStoredNull = (value: unknown): boolean =>
  isRecord(value) &&
  value.storedNull === true &&
  Array.isArray(value.children) &&
  value.children.length === 0;

export const isKeptValue = (value: unknown): value is KeptValue =>
  isRecord(value) && value.type === KEPT_VALUE_TYPE;

/**
 * Marks a stored value that is not a source string. The wrapper keeps a stored
 * `{ type: 'root', children }` apart from the tree that a codec makes.
 */
export const keepStored = (stored: unknown): RichTextValue | KeptValue =>
  stored === null ? STORED_NULL : { type: KEPT_VALUE_TYPE, stored };

export const storedOf = (value: unknown): { stored: unknown } | null => {
  if (isStoredNull(value)) return { stored: null };
  return isKeptValue(value) ? value : null;
};
