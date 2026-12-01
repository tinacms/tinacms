import { PathApi } from '@udecode/plate';
import { type PlateEditor, createPlatePlugin } from '@udecode/plate/react';
import { EMBED_BLOCK_TYPE, EMBED_INLINE_TYPE } from '../../../value';
import type { MdxTemplate } from '../../types';
import {
  isBlockAnchor,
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
export const insertMDX = (editor: PlateEditor, template: MdxTemplate) => {
  const node = {
    type: template.inline ? ELEMENT_MDX_INLINE : ELEMENT_MDX_BLOCK,
    name: template.name,
    children: [{ text: '' }],
  };
  const selected = selectedAnchor(editor);
  if (selected && isBlockAnchor(editor, selected[0])) {
    const at = PathApi.next(selected[1]);
    editor.tf.insertNodes(
      template.inline
        ? { type: 'p', children: [{ text: '' }, node, { text: '' }] }
        : node,
      { at }
    );
    selectAnchor(editor, template.inline ? [...at, 1] : at);
    return;
  }
  if (selected) {
    const after = editor.api.after(selected[1]);
    if (after) editor.tf.select(after);
  }
  if (template.inline) {
    insertInlineElement(editor, node);
    return;
  }
  insertBlockElement(editor, node);
  editor.tf.normalize({ force: true });
};
