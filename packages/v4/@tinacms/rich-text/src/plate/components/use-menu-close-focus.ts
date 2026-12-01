import { useEditorRef } from '@udecode/plate/react';
import React from 'react';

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
      editor.tf.focus();
    },
  };
}
