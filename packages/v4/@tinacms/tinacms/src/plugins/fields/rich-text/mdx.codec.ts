import { holdsUnwritableList, readKeepingBlocks } from './anchors';
import { asMdxField, parseWithMdx, serializeWithMdx } from './mdx-parser';
import type { RichTextCodec } from './rich-text-codec';
import { withUnknownEmbeds } from './unknown-embeds';

export const mdxCodec: RichTextCodec = {
  parse: (source, node) =>
    readKeepingBlocks(
      source,
      (options) =>
        withUnknownEmbeds(
          parseWithMdx(source, asMdxField(node, options)),
          node
        ),
      node,
      'mdx'
    ),
  serialize: (value, node) =>
    serializeWithMdx(
      value,
      asMdxField(node, { forWrite: holdsUnwritableList(value, node) })
    ),
};
