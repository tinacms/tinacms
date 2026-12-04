import type { FormId } from '../form/form-store';

let justCreated: FormId | null = null;

/** The table calls this right before it opens the document the editor just created. */
export const markJustCreated = (id: FormId): void => {
  justCreated = id;
};

/** True once for the marked document, and clears the mark. */
export const takeJustCreated = (id: FormId): boolean => {
  if (justCreated !== id) return false;
  justCreated = null;
  return true;
};

/** Whether `id` waits for its first view. Lets the view hold off until the document has settled. */
export const isJustCreated = (id: FormId): boolean => justCreated === id;

/** Drops the mark when the editor leaves the document before its first view. */
export const dropJustCreated = (id: FormId): void => {
  if (justCreated === id) justCreated = null;
};
