import type { FieldTransformContext } from '../../../core/field/contract';
import {
  type CollectionFormat,
  type FieldSchema,
  formatForPath,
} from '../../../core/schema/types';
import { entryKeysOf, foldAnchors, unwritableListIn } from './anchors';
import { markdownCodec } from './markdown.codec';
import { mdxCodec } from './mdx.codec';
import {
  type RichTextCodec,
  RichTextSerializeError,
  UnwritableListError,
  type RichTextValue,
} from './rich-text-codec';
import {
  isRichTextFieldSchema,
  isRichTextValue,
} from './rich-text-field.schema';

const codecsByFormat: Partial<Record<CollectionFormat, RichTextCodec>> = {
  mdx: mdxCodec,
  md: markdownCodec,
};

export const codecFor = (
  node: FieldSchema,
  context: Pick<FieldTransformContext, 'documentPath'> = {}
): RichTextCodec => {
  const declared = isRichTextFieldSchema(node) ? node.codec : undefined;
  if (declared) return declared;
  if (!context.documentPath) return mdxCodec;
  const format = formatForPath(context.documentPath);
  if (!format) return mdxCodec;
  return codecsByFormat[format] ?? mdxCodec;
};

// The markdown codec writes no embed, so a `.md` body offers none to insert.
export const withInsertableTemplates = <Node extends FieldSchema>(
  node: Node,
  context: Pick<FieldTransformContext, 'documentPath'>
): Node =>
  codecFor(node, context) === markdownCodec
    ? { ...node, templates: undefined }
    : node;

// Keyed by the tree: a write into an anchor's entry keeps the tree, so the
// cached source also records the entries it read.
const sourceOfTree = new WeakMap<
  object,
  { codec: RichTextCodec; node: FieldSchema; entries: string; source: string }
>();

const entriesOf = (value: RichTextValue): string =>
  JSON.stringify(entryKeysOf(value).map((key) => [key, value[key]]));

export const serializeRichText = (
  value: RichTextValue,
  codec: RichTextCodec,
  node: FieldSchema,
  context: FieldTransformContext
): string => {
  const entries = entriesOf(value);
  const cached = sourceOfTree.get(value.children);
  if (
    cached &&
    cached.codec === codec &&
    cached.node === node &&
    cached.entries === entries
  ) {
    return cached.source;
  }
  let source: string;
  try {
    const folded = foldAnchors(value, node, context);
    const unwritable = unwritableListIn(folded, node);
    if (unwritable) {
      throw new UnwritableListError(unwritable.embed, unwritable.field);
    }
    source = codec.serialize(folded, node);
  } catch (cause) {
    throw new RichTextSerializeError(cause);
  }
  sourceOfTree.set(value.children, { codec, node, entries, source });
  return source;
};

export const writesSameSource = (
  a: unknown,
  b: unknown,
  node: FieldSchema,
  context: FieldTransformContext
): boolean => {
  if (a === b) return true;
  if (!isRichTextValue(a) || !isRichTextValue(b)) return false;
  const codec = codecFor(node, context);
  try {
    return (
      serializeRichText(a, codec, node, context) ===
      serializeRichText(b, codec, node, context)
    );
  } catch (cause) {
    if (cause instanceof RichTextSerializeError) return false;
    throw cause;
  }
};
