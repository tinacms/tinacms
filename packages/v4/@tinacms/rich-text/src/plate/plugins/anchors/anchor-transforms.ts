import { type Path, PathApi, type TElement, type TRange } from '@udecode/plate';
import type { PlateEditor } from '@udecode/plate/react';
import { PICTURE_TYPE, type RichTextNode } from '../../../value';
import { findAnchorPath, isAnchorNode } from './anchor-state';

type AnchorEntry = [node: RichTextNode, path: Path];

/** The anchor that holds the whole selection, when the selection is collapsed inside one. */
export const selectedAnchor = (
  editor: PlateEditor
): AnchorEntry | undefined => {
  if (!editor.selection || !editor.api.isCollapsed()) return undefined;
  const entry = editor.api.above({ match: (node) => isAnchorNode(node) });
  return entry ? [entry[0] as RichTextNode, entry[1]] : undefined;
};

export const isBlockAnchor = (editor: PlateEditor, node: RichTextNode) =>
  !editor.api.isInline(node as TElement);

/**
 * Focuses the editor's text. Slate still counts itself focused after focus
 * moves to a card's bar, and then skips the focus, so it blurs first.
 */
export const focusEditor = (editor: PlateEditor) => {
  if (document.activeElement !== editor.api.toDOMNode(editor)) {
    editor.tf.blur();
  }
  editor.tf.focus();
};

/**
 * Removes the anchor and puts the caret where it was. Its entry stays with
 * the host, so Undo brings the anchor back with its values.
 */
export const removeAnchor = (
  editor: PlateEditor,
  path: Path,
  { focus = false }: { focus?: boolean } = {}
) => {
  const entry = editor.api.node(path);
  if (!entry) return;
  const inline = editor.api.isInline(entry[0] as TElement);
  const target = inline
    ? (editor.api.before(path) ?? editor.api.after(path))
    : (editor.api.after(path) ?? editor.api.before(path));
  const ref = target ? editor.api.pointRef(target) : undefined;

  if (focus) focusEditor(editor);
  editor.tf.removeNodes({ at: path });
  if (editor.children.length === 0) {
    editor.tf.insertNodes(
      { type: 'p', children: [{ text: '' }] },
      { at: [0], select: true }
    );
  }
  const point = ref?.unref();
  if (point) editor.tf.select(point);
};

export const selectAnchor = (editor: PlateEditor, path: Path) => {
  editor.tf.select(editor.api.start(path));
};

export const returnToAnchor = (editor: PlateEditor, key: string) => {
  const path = findAnchorPath(editor, key);
  if (!path) return;
  focusEditor(editor);
  selectAnchor(editor, path);
  const card = editor.api.toDOMNode(editor.api.node(path)?.[0] as TElement);
  card?.scrollIntoView({ block: 'nearest' });
};

/**
 * Where a new block goes when a card is selected: after a block card, or
 * after the whole block that holds an inline card.
 */
export const pathAfterCard = (
  editor: PlateEditor,
  [node, path]: AnchorEntry,
  { lowest = false }: { lowest?: boolean } = {}
): Path => {
  if (isBlockAnchor(editor, node)) return PathApi.next(path);
  const line = editor.api.block({ at: path, highest: !lowest });
  return PathApi.next(line ? line[1] : path.slice(0, 1));
};

const insertInNewParagraph = (
  editor: PlateEditor,
  node: RichTextNode,
  at: Path
) => {
  editor.tf.insertNodes(
    { type: 'p', children: [{ text: '' }, node, { text: '' }] } as TElement,
    { at }
  );
  selectAnchor(editor, [...at, 1]);
};

const LIST_LINE = 'lic';

/**
 * Puts a picture on a new line after the line at `path`, inside the list,
 * quote or table cell that holds that line. Markdown keeps one line in a quote
 * or a table cell, so there the picture goes at the end of that line.
 */
const insertPictureAfterLine = (
  editor: PlateEditor,
  picture: TElement,
  path: Path
) => {
  const inside = editor.api.start(path);
  const line = editor.api.block({ at: inside });
  const outer = editor.api.block({ at: inside, highest: true });
  if (!line || !outer) {
    insertInNewParagraph(editor, picture, [editor.children.length]);
    return;
  }
  if (line[0].type === LIST_LINE) {
    const at = PathApi.next(PathApi.parent(line[1]));
    editor.tf.insertNodes(
      {
        type: 'li',
        children: [
          { type: LIST_LINE, children: [{ text: '' }, picture, { text: '' }] },
        ],
      } as TElement,
      { at }
    );
    selectAnchor(editor, [...at, 0, 1]);
    return;
  }
  if (line[1].length > 1 || outer[0].type === 'blockquote') {
    editor.tf.select(editor.api.end(line[1]));
    editor.tf.insertNodes(picture, { select: true });
    return;
  }
  insertInNewParagraph(editor, picture, PathApi.next(outer[1]));
};

/**
 * Inserts a picture at `at`, the selection saved when Insert opened. Inside a
 * line it goes at the caret, and replaces a selected range. After a selected
 * card, at the end of a line, on a block that holds no text (a rule), or with
 * no selection, it goes on a new line. The picture is then selected.
 */
export const insertPicture = (
  editor: PlateEditor,
  url: string,
  at: TRange | null
) => editor.tf.withNewBatch(() => insertPictureAt(editor, url, at));

const insertPictureAt = (
  editor: PlateEditor,
  url: string,
  at: TRange | null
) => {
  const usable =
    at !== null &&
    editor.api.hasPath(at.anchor.path) &&
    editor.api.hasPath(at.focus.path);
  if (usable) editor.tf.select(at);
  else editor.tf.deselect();
  if (editor.selection && editor.api.isExpanded()) editor.tf.delete();

  const picture = { type: PICTURE_TYPE, url, children: [{ text: '' }] };
  const card = selectedAnchor(editor);
  if (card) {
    if (isBlockAnchor(editor, card[0])) {
      insertInNewParagraph(editor, picture, PathApi.next(card[1]));
    } else {
      insertPictureAfterLine(editor, picture, card[1]);
    }
    return;
  }
  const block = editor.selection ? editor.api.block() : undefined;
  if (!block || !editor.selection) {
    insertInNewParagraph(editor, picture, [editor.children.length]);
    return;
  }
  if (editor.api.isVoid(block[0])) {
    insertInNewParagraph(editor, picture, PathApi.next(block[1]));
    return;
  }
  const atLineEnd =
    editor.api.string(block[1]) !== '' &&
    editor.api.isEnd(editor.selection.focus, block[1]);
  if (atLineEnd) {
    insertPictureAfterLine(editor, picture, block[1]);
    return;
  }
  editor.tf.insertNodes(picture, { select: true });
};
