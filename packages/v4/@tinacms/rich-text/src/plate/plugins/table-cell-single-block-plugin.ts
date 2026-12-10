import {
  ElementApi,
  PathApi,
  type TElement,
  type TText,
  TextApi,
} from '@udecode/plate';
import { BaseCodePlugin } from '@udecode/plate-basic-marks';
import {
  BaseTableCellHeaderPlugin,
  BaseTableCellPlugin,
} from '@udecode/plate-table';
import { createPlatePlugin } from '@udecode/plate/react';

const CELL_TYPES: readonly string[] = [
  BaseTableCellPlugin.key,
  BaseTableCellHeaderPlugin.key,
];

const newlineBeside = (leaf: unknown): TText => {
  if (!TextApi.isText(leaf)) return { text: '\n' };
  const { [BaseCodePlugin.key]: _code, ...rest } = leaf;
  return { ...rest, text: '\n' };
};

export const TableCellSingleBlockPlugin = createPlatePlugin({
  key: 'tableCellSingleBlock',
  handlers: {
    onKeyDown: ({ editor, event }) => {
      const isShiftEnter =
        event.key === 'Enter' &&
        event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      return isShiftEnter && editor.api.some({ match: { type: CELL_TYPES } });
    },
  },
}).overrideEditor(
  ({ editor, tf: { insertBreak, insertSoftBreak, normalizeNode } }) => {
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
          if (editor.api.isExpanded()) editor.tf.deleteFragment();
          const caret = editor.selection?.anchor;
          if (
            !caret ||
            !editor.api.above({ at: caret, match: { type: CELL_TYPES } })
          ) {
            return insertBreak();
          }
          const [leaf] = editor.api.leaf(caret) ?? [];
          if (!TextApi.isText(leaf) || !leaf[BaseCodePlugin.key]) {
            return editor.tf.insertText('\n');
          }
          const newlineLeaf = newlineBeside(leaf);
          const { text: _newline, ...newlineMarks } = newlineLeaf;
          editor.tf.insertNodes(newlineLeaf, { select: true });
          const newline = editor.selection?.anchor.path;
          if (!newline || editor.api.string(newline) !== '\n') return;
          const after = PathApi.next(newline);
          if (!TextApi.isText(editor.api.node(after)?.[0])) return;
          editor.tf.select({ path: after, offset: 0 });
          if (caret.offset === leaf.text.length) editor.marks = newlineMarks;
        },

        insertSoftBreak() {
          if (!editor.api.some({ match: { type: CELL_TYPES } })) {
            return insertSoftBreak();
          }
          editor.tf.insertBreak();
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
            editor.tf.insertNodes(newlineBeside(first.children.at(-1)), {
              at: [...path, 0, first.children.length],
            });
            editor.tf.mergeNodes({ at: [...path, 1] });
          });
        },
      },
    };
  }
);
