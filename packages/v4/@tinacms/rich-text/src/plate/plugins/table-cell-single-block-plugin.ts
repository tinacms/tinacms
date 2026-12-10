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
  key: 'TABLE_CELL_SINGLE_BLOCK',
}).overrideEditor(({ editor, tf: { normalizeNode } }) => {
  const isTextBlock = (node: unknown): node is TElement =>
    ElementApi.isElement(node) &&
    !editor.api.isVoid(node) &&
    !node.children.some((child) => editor.api.isBlock(child));

  return {
    transforms: {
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
          editor.tf.insertText('\n', { at: editor.api.end([...path, 0]) });
          editor.tf.mergeNodes({ at: [...path, 1] });
        });
      },
    },
  };
});
