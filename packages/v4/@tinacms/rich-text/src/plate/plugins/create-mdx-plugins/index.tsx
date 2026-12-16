import { PathApi } from '@udecode/plate';
import { type PlateEditor, createPlatePlugin } from '@udecode/plate/react';
import { EMBED_BLOCK_TYPE, EMBED_INLINE_TYPE } from '../../../value';
import type { MdxTemplate } from '../../types';
import {
  isBlockAnchor,
  pathAfterCard,
  selectAnchor,
  selectedAnchor,
} from '../anchors/anchor-transforms';
import { insertBlockElement, insertInlineElement } from '../core/common';
import { EmbedElement } from './component';

export const ELEMENT_MDX_INLINE = EMBED_INLINE_TYPE;
export const ELEMENT_MDX_BLOCK = EMBED_BLOCK_TYPE;

export const createMdxInlinePlugin = createPlatePlugin({
  key: ELEMENT_MDX_INLINE,
  node: {
    isElement: true,
    isVoid: true,
    isInline: true,
    component: EmbedElement,
  },
});

export const createMdxBlockPlugin = createPlatePlugin({
  key: ELEMENT_MDX_BLOCK,
  node: {
    isElement: true,
    isVoid: true,
    component: EmbedElement,
  },
});

/**
 * Inserts an embed with no values. The host seeds its entry from the
 * template's defaults. A selected card is never replaced: the embed goes
 * after it.
 */
export const insertMDX = (editor: PlateEditor, template: MdxTemplate) =>
  editor.tf.withNewBatch(() => insertMDXNode(editor, template));

const insertMDXNode = (editor: PlateEditor, template: MdxTemplate) => {
  const node = {
    type: template.inline ? ELEMENT_MDX_INLINE : ELEMENT_MDX_BLOCK,
    name: template.name,
    children: [{ text: '' }],
  };
  const selected = selectedAnchor(editor);
  if (selected) {
    if (template.inline && !isBlockAnchor(editor, selected[0])) {
      editor.tf.insertNodes(node, {
        at: PathApi.next(selected[1]),
        select: true,
      });
      return;
    }
    const at = pathAfterCard(editor, selected);
    if (template.inline) {
      editor.tf.insertNodes(
        { type: 'p', children: [{ text: '' }, node, { text: '' }] },
        { at }
      );
      selectAnchor(editor, [...at, 1]);
      return;
    }
    editor.tf.insertNodes(node, { at });
    selectAnchor(editor, at);
    return;
  }
  if (template.inline) {
    insertInlineElement(editor, node);
    return;
  }
  insertBlockElement(editor, node);
  editor.tf.normalize({ force: true });
};
