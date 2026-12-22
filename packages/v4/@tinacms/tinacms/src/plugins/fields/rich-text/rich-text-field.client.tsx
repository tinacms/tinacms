import { defineClientPlugin } from '../../../client';
import { joinAddress, validateFieldTree } from '../../../core/validation';
import { isRecord } from '../../../utils/is-record';
import {
  foldAnchors,
  isPictureFields,
  liveAnchorKeys,
  resolveAnchor,
  splitAnchors,
} from './anchors';
import { EMPTY_RICH_TEXT } from './rich-text-codec';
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
import { isStoredNull, keepStored, storedOf } from './rich-text-kept-value';

export default defineClientPlugin({
  field: {
    Component: RichTextField,
    defaultValue: EMPTY_RICH_TEXT,
    metadata: { layout: 'block', labelable: false },
    schema: (node) => richTextSchema(node, codecFor(node)),
    isEmpty: isRichTextEmpty,
    parse: (stored, node, context) => {
      if (typeof stored !== 'string') return keepStored(stored);
      return splitAnchors(
        codecFor(node, context).parse(stored, node),
        node,
        context
      );
    },
    serialize: (value, node, context) => {
      const kept = storedOf(value);
      if (kept) return kept.stored;
      const richText = value ?? EMPTY_RICH_TEXT;
      if (!isRichTextValue(richText)) return value;
      return serializeRichText(
        richText,
        codecFor(node, context),
        node,
        context
      );
    },
    isEqual: (a, b, node, context) =>
      isStoredNull(a) === isStoredNull(b) &&
      writesSameSource(a, b, node, context),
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
