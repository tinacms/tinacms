import { createContext, useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';

export type DocumentView = 'form' | 'preview';

/**
 * One view shows the form or the preview, never both. A phone is always in one view; a tablet
 * enters it with Maximise. On a desktop, and for a document opened from the table, the form
 * only fills the pane (`fills`). The preview keeps its place in the page; what is not shown is
 * hidden, not unmounted.
 */
export interface OneView {
  active: boolean;
  view: DocumentView;
  setView: (view: DocumentView) => void;
  /** True while the form takes the whole pane outside one view. */
  fills: boolean;
  /** True once the editor pressed Maximise: the button reads "Restore". */
  maximised: boolean;
  /** True at desktop and tablet width: the form header offers Maximise. */
  canMaximise: boolean;
  /** Left out where the form cannot be hidden. */
  hideForm?: () => void;
  /** Maximises from the side that asked, or restores the split. */
  toggleMaximise: (from: DocumentView) => void;
}

export const OneViewContext = createContext<OneView>({
  active: false,
  view: 'form',
  setView: () => {},
  fills: false,
  maximised: false,
  canMaximise: false,
  toggleMaximise: () => {},
});

const revealers = new Set<() => void>();

/**
 * Puts the open form's fields on screen, whatever hides them. It commits before it returns, so
 * a field made active next can scroll to itself and take focus.
 */
export const revealForm = (): void => {
  flushSync(() => {
    for (const reveal of revealers) reveal();
  });
};

export const useOnRevealForm = (reveal: () => void): void => {
  const latest = useRef(reveal);
  latest.current = reveal;
  useEffect(() => {
    const run = () => latest.current();
    revealers.add(run);
    return () => {
      revealers.delete(run);
    };
  }, []);
};
