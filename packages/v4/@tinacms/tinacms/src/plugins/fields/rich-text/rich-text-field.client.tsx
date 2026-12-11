import { defineClientPlugin } from '../../../client';
import { EMPTY_RICH_TEXT } from './rich-text-codec';
import { codecFor, writesSameSource } from './rich-text-codecs';
import {
  isRichTextEmpty,
  isRichTextValue,
  richTextSchema,
} from './rich-text-field.schema';
import { RichTextField } from './rich-text-field.ui';

export default defineClientPlugin({
  field: {
    Component: RichTextField,
    defaultValue: EMPTY_RICH_TEXT,
    metadata: { layout: 'block', labelable: false },
    schema: richTextSchema,
    isEmpty: isRichTextEmpty,
    parse: (stored, node, context) => {
      const source = stored ?? '';
      if (typeof source !== 'string') return stored;
      return codecFor(node, context).parse(source, node);
    },
    serialize: (value, node, context) => {
      const richText = value ?? EMPTY_RICH_TEXT;
      if (!isRichTextValue(richText)) return value;
      return codecFor(node, context).serialize(richText, node);
    },
    isEqual: writesSameSource,
  },
});
