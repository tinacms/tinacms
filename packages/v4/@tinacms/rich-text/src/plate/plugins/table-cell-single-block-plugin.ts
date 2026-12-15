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
import { COLOR_MARK_KEYS } from './text-color-plugin';

export const CELL_TYPES: readonly string[] = [
  BaseTableCellPlugin.key,
  BaseTableCellHeaderPlugin.key,
];

const MARKS_ENDED_BY_ENTER = [BaseCodePlugin.key, ...COLOR_MARK_KEYS];

const marksOf = ({ text: _text, type: _type, id: _id, ...marks }: TText) =>
  marks;

const hasMarks = (leaf: TText, marks: Record<string, unknown>) =>
  TextApi.equals(
    { text: '', ...marksOf(leaf) },
    { text: '', ...marks },
    { loose: true }
  );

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

    const isInCell = () => editor.api.some({ match: { type: CELL_TYPES } });

    return {
      transforms: {
        insertBreak() {
          if (!isInCell()) return insertBreak();
          if (editor.api.isExpanded()) {
            editor.tf.deleteFragment();
            editor.tf.collapse({ edge: 'focus' });
            if (!isInCell()) return insertBreak();
          }
          const leaf = editor.api.leaf(editor.selection ?? [])?.[0];
          const marks = marksOf({ text: '', ...(editor.marks ?? leaf) });
          editor.tf.insertNodes({ text: '\n' }, { select: true });
          const caret = editor.selection?.anchor;
          if (!caret) return;
          const after = PathApi.next(caret.path);
          const following = editor.api.node(after)?.[0];
          if (
            TextApi.isText(following) &&
            editor.api.isEnd(caret, caret.path)
          ) {
            editor.tf.select({ path: after, offset: 0 });
            if (hasMarks(following, marks)) return;
          }
          for (const key of MARKS_ENDED_BY_ENTER) delete marks[key];
          editor.marks = marks;
        },

        insertSoftBreak() {
          if (!isInCell()) return insertSoftBreak();
          editor.tf.insertBreak();
        },

        normalizeNode(entry) {
          const [node, path] = entry;
          if (TextApi.isText(node)) {
            const marks = Object.keys(marksOf(node));
            const newlines = /\n+/.exec(node.text);
            if (
              !newlines ||
              marks.length === 0 ||
              !editor.api.above({ at: path, match: { type: CELL_TYPES } })
            ) {
              return normalizeNode(entry);
            }
            editor.tf.unsetNodes(marks, {
              at: {
                anchor: { path, offset: newlines.index },
                focus: { path, offset: newlines.index + newlines[0].length },
              },
              match: TextApi.isText,
              split: true,
            });
            return;
          }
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
              {
                at: [...path, 0, first.children.length],
              }
            );
            editor.tf.mergeNodes({ at: [...path, 1] });
          });
        },
      },
    };
  }
);
