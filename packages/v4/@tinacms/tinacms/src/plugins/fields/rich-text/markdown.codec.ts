import type { FieldSchema } from '../../../core/schema/types';
import {
  type MdxField,
  asMdxField,
  parseWithMdx,
  serializeWithMdx,
} from './mdx-parser';
import { holdsUnwritableList, readKeepingBlocks } from './anchors';
import type { RichTextCodec } from './rich-text-codec';

const markdownField = (
  node: FieldSchema,
  options?: { forWrite: boolean }
): MdxField => ({
  ...asMdxField(node, options),
  parser: { type: 'markdown' as const },
});

export const markdownCodec: RichTextCodec = {
  parse: (source, node) =>
    readKeepingBlocks(
      source,
      (options) => parseWithMdx(source, markdownField(node, options)),
      node,
      'markdown'
    ),
  serialize: (value, node) =>
    serializeWithMdx(
      value,
      markdownField(node, { forWrite: holdsUnwritableList(value, node) })
    ),
};
