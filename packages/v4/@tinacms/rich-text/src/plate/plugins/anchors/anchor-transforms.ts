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
 * Inserts a picture at `at`, the selection saved when Insert opened. Inside a
 * line it goes at the caret, and replaces a selected range. At the end of a
 * paragraph, on a block that holds no text (a block embed, a rule), or with no
 * selection, it goes in a new paragraph after that block. The picture is then
 * selected.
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

  const inAnchor = selectedAnchor(editor);
  if (inAnchor && editor.api.isInline(inAnchor[0] as TElement)) {
    const after = editor.api.after(inAnchor[1]);
    if (after) editor.tf.select(after);
  }

  const picture = { type: PICTURE_TYPE, url, children: [{ text: '' }] };
  const block = editor.selection ? editor.api.block() : undefined;

  const atLineEnd =
    block !== undefined &&
    block[0].type === 'p' &&
    editor.api.string(block[1]) !== '' &&
    editor.selection !== null &&
    editor.api.isEnd(editor.selection.focus, block[1]);
  if (block && !editor.api.isVoid(block[0]) && !atLineEnd) {
    editor.tf.insertNodes(picture, { select: true });
    return;
  }

  const paragraphPath = block
    ? PathApi.next(block[1])
    : [editor.children.length];
  editor.tf.insertNodes(
    { type: 'p', children: [{ text: '' }, picture, { text: '' }] },
    { at: paragraphPath }
  );
  selectAnchor(editor, [...paragraphPath, 1]);
};
