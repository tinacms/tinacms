import { NodeApi } from '@udecode/plate';
import { getListItemEntry } from '@udecode/plate-list';
import { type PlateEditor } from '@udecode/plate/react';
import type { RichTextNode } from '../../../value';
import { ELEMENT_IMG } from '../create-img-plugin';
import { ELEMENT_MDX_BLOCK, ELEMENT_MDX_INLINE } from '../create-mdx-plugins';
import { HANDLES_MDX } from './formatting';

export const unsupportedItemsInTable: ReadonlySet<string> = new Set([
  'ul',
  'ol',
  'quote',
  'codeBlock',
  'mermaid',
  'hr',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

const isNodeActive = (editor, type) => {
  const pluginType = editor.getType(type);
  return (
    !!editor?.selection && editor.api.some({ match: { type: pluginType } })
  );
};

const isListActive = (editor, type) => {
  const res = !!editor?.selection && getListItemEntry(editor);
  return !!res && res.list[0].type === type;
};

type SeedNode = { id?: string; type?: string; children?: unknown[] };

let seededNodeIds = 0;
const TABLE_PARTS = new Set(['table', 'tr', 'td', 'th']);

const withNodeIds = <T extends SeedNode>(node: T): T => {
  const withId = node.id ? node : { ...node, id: `seed-${++seededNodeIds}` };
  if (!node.type || !TABLE_PARTS.has(node.type) || !node.children) {
    return withId;
  }
  return {
    ...withId,
    children: node.children.map((child) => withNodeIds(child as SeedNode)),
  };
};

// Table rows and cells need ids: the table plugin keys each cell's row and column by `id`.
const withRootNodeIds = <T extends SeedNode>(nodes: T[]): T[] =>
  nodes.map(withNodeIds);

const INLINE_TYPES = new Set<unknown>([ELEMENT_MDX_INLINE, ELEMENT_IMG]);
const isInlineNode = (node: { type?: unknown }) => INLINE_TYPES.has(node.type);
const emptyText = () => ({ type: 'text', text: '' });

// Slate puts the caret beside an inline card only in a text next to it, and
// it does not normalize the first value. A line read from a file can start or
// end with a card, or hold two cards side by side, with no text between them.
const withTextAroundInlines = (children: { type?: unknown }[]) => {
  if (!children.some(isInlineNode)) return children;
  const result: { type?: unknown }[] = [];
  for (const child of children) {
    const previous = result.at(-1);
    if (isInlineNode(child) && (!previous || isInlineNode(previous))) {
      result.push(emptyText());
    }
    result.push(child);
  }
  const last = result.at(-1);
  if (last && isInlineNode(last)) result.push(emptyText());
  return result;
};

const normalize = (node: any) => {
  if (
    [ELEMENT_MDX_BLOCK, ELEMENT_MDX_INLINE, ELEMENT_IMG].includes(node.type)
  ) {
    return {
      ...node,
      children: [emptyText()],
    };
  }
  if (node.children) {
    if (node.children.length) {
      return {
        ...node,
        children: withTextAroundInlines(node.children.map(normalize)),
      };
    }
    return {
      ...node,
      children: [{ text: '' }],
    };
  }
  return node;
};

export const insertInlineElement = (editor: PlateEditor, inlineElement) => {
  editor.tf.insertNodes([inlineElement]);
};

export const insertBlockElement = (editor: PlateEditor, blockElement) => {
  editor.tf.withoutNormalizing(() => {
    const block = editor.api.block();
    if (!block) return;
    if (isCurrentBlockEmpty(editor)) {
      editor.tf.setNodes(blockElement);
    } else {
      editor.tf.insertNodes([blockElement]);
    }
  });
};

const isCurrentBlockEmpty = (editor) => {
  if (!editor.selection) {
    return false;
  }
  const [node] = editor.api.node(editor.selection);
  const cursor = editor.selection.focus;
  const blockAbove = editor.api.block();
  const isEmpty =
    !NodeApi.string(node) &&
    !node.children?.some((child) => editor.api.isInline(child)) &&
    editor.api.isStart(cursor, blockAbove[1]);

  return isEmpty;
};

const currentNodeSupportsMDX = (editor: PlateEditor) =>
  editor.api.node({
    match: { type: HANDLES_MDX },
  });

export function normalizeLinksInCodeBlocks(node: RichTextNode): RichTextNode {
  if (!Array.isArray(node.children)) return node;
  const children: RichTextNode[] = node.children;
  if (node.type === 'code_line') {
    return {
      ...node,
      children: children.flatMap((child) => {
        if (child.type === 'a') {
          return Array.isArray(child.children) ? child.children : [];
        }
        return [normalizeLinksInCodeBlocks(child)];
      }),
    };
  }
  return { ...node, children: children.map(normalizeLinksInCodeBlocks) };
}

export const helpers = {
  isNodeActive,
  isListActive,
  currentNodeSupportsMDX,
  normalize,
  normalizeLinksInCodeBlocks,
  withRootNodeIds,
};
