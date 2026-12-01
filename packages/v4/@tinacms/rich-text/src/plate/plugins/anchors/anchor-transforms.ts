import {
  type Path,
  PathApi,
  type TElement,
  type Point,
  type TRange,
  TextApi,
} from '@udecode/plate';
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
  [node, path]: AnchorEntry
): Path => {
  if (isBlockAnchor(editor, node)) return PathApi.next(path);
  const line = editor.api.block({ at: path, highest: true });
  return PathApi.next(line ? line[1] : path.slice(0, 1));
};

/**
 * The start of the text right after an inline card. A tree that was never
 * normalized can hold no text there.
 */
export const pointAfterInline = (
  editor: PlateEditor,
  path: Path
): Point | undefined => {
  const next = editor.api.node(PathApi.next(path));
  return next && TextApi.isText(next[0])
    ? { path: PathApi.next(path), offset: 0 }
    : undefined;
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

/**
 * Inserts a picture at `at`, the selection saved when Insert opened. Inside a
 * line it goes at the caret, and replaces a selected range. After a selected
 * card, at the end of a line, on a block that holds no text (a rule), or with
 * no selection, it goes in a new paragraph. The picture is then selected.
 */
export const insertPicture = (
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
    insertInNewParagraph(editor, picture, pathAfterCard(editor, card));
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
    const line = editor.api.block({ highest: true }) ?? block;
    insertInNewParagraph(editor, picture, PathApi.next(line[1]));
    return;
  }
  editor.tf.insertNodes(picture, { select: true });
};
