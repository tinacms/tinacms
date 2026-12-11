import { useEditorRef } from '@udecode/plate/react';
import React from 'react';
import { selectedAnchor } from '../plugins/anchors/anchor-transforms';

/**
 * Props for a menu's content: Escape returns focus to the trigger, picking a
 * row returns it to the text. A row that opens a dialog sets `handedOff`, so
 * focus stays where that dialog put it.
 */
export function useMenuCloseFocus(handedOff?: React.RefObject<boolean>) {
  const editor = useEditorRef();
  const escaped = React.useRef(false);
  return {
    onEscapeKeyDown: () => {
      escaped.current = true;
    },
    onCloseAutoFocus: (event: Event) => {
      if (escaped.current) {
        escaped.current = false;
        return;
      }
      event.preventDefault();
      if (handedOff?.current) {
        handedOff.current = false;
        return;
      }
      // Focus puts the browser's caret at the start of the text, and Slate
      // adopts it unless its own selection is drawn again. A card a row just
      // selected would lose its selection. Only then, so pending marks stay.
      const card = selectedAnchor(editor);
      editor.tf.focus();
      if (!card || !editor.selection) return;
      const selection = editor.selection;
      editor.tf.deselect();
      editor.tf.select(selection);
    },
  };
}
