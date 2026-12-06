import { useEffect } from 'react';
import { runOpenDocumentSave } from './document-form';

const MODAL = '[role=dialog][aria-modal=true],[role=alertdialog]';

// The physical S key counts only when the layout types no Latin letter there
// (Cyrillic, say). On Dvorak it types "o", and Cmd/Ctrl+O stays the browser's.
const isSKey = (event: KeyboardEvent) => {
  const key = event.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key === 's';
  return event.code === 'KeyS';
};

const isSaveKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  !event.isComposing &&
  isSKey(event);

/**
 * Cmd/Ctrl+S presses the open document's Save from anywhere in the Admin
 * page, and the browser's Save page does not open there. A modal, or no open
 * document, makes it do nothing. Keys pressed in the preview iframe never
 * reach this window, so there the browser keeps the shortcut.
 */
export function useSaveShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveKey(event)) return;
      event.preventDefault();
      if (event.repeat || document.querySelector(MODAL)) return;
      runOpenDocumentSave();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
