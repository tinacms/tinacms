import { asMdxField, parseWithMdx, serializeWithMdx } from './mdx-parser';
import type { RichTextCodec } from './rich-text-codec';
import { withoutUnknownEmbeds, withUnknownEmbeds } from './unknown-embeds';

export const mdxCodec: RichTextCodec = {
  parse: (source, node) =>
    withUnknownEmbeds(parseWithMdx(source, asMdxField(node)), node),
  serialize: (value, node) =>
    serializeWithMdx(withoutUnknownEmbeds(value, node), asMdxField(node)),
};
