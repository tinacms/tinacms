import { defineClientPlugin } from '../../../client';
import { EMPTY_RICH_TEXT } from './rich-text-codec';
import { codecFor, writesSameSource } from './rich-text-codecs';
import {
  isRichTextEmpty,
  isRichTextValue,
  richTextSchema,
} from './rich-text-field.schema';
import { RichTextField } from './rich-text-field.ui';
import { isStoredNull, keepStored, storedOf } from './rich-text-kept-value';

export default defineClientPlugin({
  field: {
    Component: RichTextField,
    defaultValue: EMPTY_RICH_TEXT,
    metadata: { layout: 'block', labelable: false },
    schema: richTextSchema,
    isEmpty: isRichTextEmpty,
    parse: (stored, node, context) => {
      if (typeof stored !== 'string') return keepStored(stored);
      return codecFor(node, context).parse(stored, node);
    },
    serialize: (value, node, context) => {
      const kept = storedOf(value);
      if (kept) return kept.stored;
      const richText = value ?? EMPTY_RICH_TEXT;
      if (!isRichTextValue(richText)) return value;
      return codecFor(node, context).serialize(richText, node);
    },
    isEqual: (a, b, node, context) =>
      isStoredNull(a) === isStoredNull(b) &&
      writesSameSource(a, b, node, context),
  },
});
