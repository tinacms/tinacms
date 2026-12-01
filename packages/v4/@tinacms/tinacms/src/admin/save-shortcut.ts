import { useEffect } from 'react';
import { runOpenDocumentSave } from './document-form';

const MODAL = '[role=dialog][aria-modal=true],[role=alertdialog]';

const isSaveKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) &&
  !event.altKey &&
  !event.shiftKey &&
  !event.isComposing &&
  (event.key.toLowerCase() === 's' || event.code === 'KeyS');

/**
 * Cmd/Ctrl+S presses the open document's Save from anywhere in the Admin
 * page. The browser's Save page never opens. A modal, or no open document,
 * makes it do nothing.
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
