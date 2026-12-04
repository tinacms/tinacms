import { defineClientPlugin } from '../../../client';
import { EMPTY_RICH_TEXT, type RichTextValue } from './rich-text-codec';
import { joinAddress, validateFieldTree } from '../../../core/validation';
import { isRecord } from '../../../utils/is-record';
import {
  isPictureFields,
  foldAnchors,
  liveAnchorKeys,
  resolveAnchor,
  splitAnchors,
} from './anchors';
import {
  codecFor,
  serializeRichText,
  writesSameSource,
} from './rich-text-codecs';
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
    parse: (stored, node, context) =>
      splitAnchors(
        codecFor(node, context).parse(
          typeof stored === 'string' ? stored : '',
          node
        ),
        node,
        context
      ),
    serialize: (value, node, context) =>
      serializeRichText(
        value == null ? EMPTY_RICH_TEXT : (value as RichTextValue),
        codecFor(node, context),
        node,
        context
      ),
    isEqual: writesSameSource,
    resolveChild: resolveAnchor,
    toDocumentValue: (value, node, context) =>
      isRichTextValue(value) ? foldAnchors(value, node, context) : value,
    // ADR-009 §5: each live embed's entry validates against its template's
    // fields. An orphan entry never blocks Save. A picture's `url` is any
    // Markdown image URL, not only a media path, so pictures do not validate.
    validateChildren: (value, node, address, registry, scope) => {
      if (!isRichTextValue(value)) return {};
      const errors: Record<string, string[]> = {};
      for (const key of liveAnchorKeys(value)) {
        const level = resolveAnchor(value, node, key, registry);
        const entry = value[key];
        if (!level || isPictureFields(level.fields) || !isRecord(entry)) {
          continue;
        }
        for (const field of level.fields) {
          Object.assign(
            errors,
            validateFieldTree(
              field,
              registry.get(field.type),
              entry[field.name],
              joinAddress(joinAddress(address, key), field.name),
              registry,
              { ...scope, siblings: entry }
            )
          );
        }
      }
      return errors;
    },
  },
});
