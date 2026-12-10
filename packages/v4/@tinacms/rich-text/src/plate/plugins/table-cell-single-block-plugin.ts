import { createSlatePlugin, ElementApi, type TElement } from '@udecode/plate';
import {
  BaseTableCellHeaderPlugin,
  BaseTableCellPlugin,
} from '@udecode/plate-table';

const CELL_TYPES: readonly string[] = [
  BaseTableCellPlugin.key,
  BaseTableCellHeaderPlugin.key,
];

export const TableCellSingleBlockPlugin = createSlatePlugin({
  key: 'tableCellSingleBlock',
}).overrideEditor(({ editor, tf: { insertBreak, normalizeNode } }) => {
  const isTextBlock = (node: unknown): node is TElement =>
    ElementApi.isElement(node) &&
    !editor.api.isVoid(node) &&
    !node.children.some((child) => editor.api.isBlock(child));

  return {
    transforms: {
      insertBreak() {
        if (!editor.api.some({ match: { type: CELL_TYPES } })) {
          return insertBreak();
        }
        if (editor.api.isExpanded()) editor.tf.delete();
        editor.tf.insertNodes({ text: '\n' }, { select: true });
      },

      normalizeNode(entry) {
        const [node, path] = entry;
        if (!ElementApi.isElement(node) || !CELL_TYPES.includes(node.type)) {
          return normalizeNode(entry);
        }

        const [first, second] = node.children;
        if (
          !isTextBlock(first) ||
          !ElementApi.isElement(second) ||
          editor.api.isVoid(second)
        ) {
          return normalizeNode(entry);
        }

        if (!isTextBlock(second)) {
          editor.tf.unwrapNodes({ at: [...path, 1] });
          return;
        }

        editor.tf.withoutNormalizing(() => {
          editor.tf.insertNodes(
            { text: '\n' },
            { at: [...path, 0, first.children.length] }
          );
          editor.tf.mergeNodes({ at: [...path, 1] });
        });
      },
    },
  };
});
