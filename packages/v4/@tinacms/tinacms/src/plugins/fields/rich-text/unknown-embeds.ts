import {
  type AnchorData,
  anchorKindOf,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  type RichTextNode,
  type RichTextValue,
} from '@tinacms/rich-text';
import type { FieldSchema } from '../../../core/schema/types';
import { isRecord } from '../../../utils/is-record';
import { mapNestedRichText, templateNamed } from './anchors';

// The node property that holds an unknown embed's source, as the codec wrote
// it back. The codec reads a component it has no template for as raw HTML, so
// the source is the only copy of its props.
const UNKNOWN_EMBED_SOURCE = 'source';

const RAW_TYPES: Record<string, string> = {
  html: EMBED_BLOCK_TYPE,
  html_inline: EMBED_INLINE_TYPE,
};

const EMBED_TYPES: Record<string, string> = {
  [EMBED_BLOCK_TYPE]: 'html',
  [EMBED_INLINE_TYPE]: 'html_inline',
};

const COMPONENT_TAG = /^<([A-Z][\w.]*)(?=[\s/>])/;
const ANY_TAG = /<[A-Za-z]/g;

// One component element: self-closing with no other tag, or closed by its own
// name. Lowercase tags are HTML, not embeds.
const componentNameOf = (source: string): string | undefined => {
  const trimmed = source.trim();
  const name = COMPONENT_TAG.exec(trimmed)?.[1];
  if (!name) return undefined;
  if (trimmed.endsWith(`</${name}>`)) return name;
  if (trimmed.endsWith('/>') && trimmed.match(ANY_TAG)?.length === 1) {
    return name;
  }
  return undefined;
};

const mapTree = (
  nodes: readonly RichTextNode[],
  node: FieldSchema,
  visit: (child: RichTextNode) => RichTextNode,
  recurse: (value: RichTextValue, node: FieldSchema) => RichTextValue
): RichTextNode[] =>
  nodes.map((child) => {
    const visited = visit(child);
    const kind = anchorKindOf(visited);
    if (kind?.kind === 'embed' && isRecord(visited.props)) {
      const template = templateNamed(node, kind.template);
      if (!template) return visited;
      const props = mapNestedRichText(
        template.fields,
        visited.props as AnchorData,
        recurse
      );
      return props === visited.props ? visited : { ...visited, props };
    }
    if (!Array.isArray(visited.children)) return visited;
    return {
      ...visited,
      children: mapTree(
        visited.children as RichTextNode[],
        node,
        visit,
        recurse
      ),
    };
  });

export const withUnknownEmbeds = (
  value: RichTextValue,
  node: FieldSchema
): RichTextValue => ({
  ...value,
  children: mapTree(
    value.children,
    node,
    (child) => {
      const type = RAW_TYPES[child.type];
      if (!type || typeof child.value !== 'string') return child;
      const name = componentNameOf(child.value);
      if (!name || templateNamed(node, name)) return child;
      return {
        type,
        name,
        props: {},
        children: [{ type: 'text', text: '' }],
        [UNKNOWN_EMBED_SOURCE]: child.value,
      };
    },
    withUnknownEmbeds
  ),
});

export const withoutUnknownEmbeds = (
  value: RichTextValue,
  node: FieldSchema
): RichTextValue => ({
  ...value,
  children: mapTree(
    value.children,
    node,
    (child) => {
      const type = EMBED_TYPES[child.type];
      const { [UNKNOWN_EMBED_SOURCE]: source, ...known } = child;
      if (!type || typeof source !== 'string') return child;
      // A paste can bring an unknown embed into a field that knows its
      // template. Its props then hold the edits, and its source is stale.
      if (typeof child.name === 'string' && templateNamed(node, child.name)) {
        return known;
      }
      return { type, value: source, children: [{ type: 'text', text: '' }] };
    },
    withoutUnknownEmbeds
  ),
});
