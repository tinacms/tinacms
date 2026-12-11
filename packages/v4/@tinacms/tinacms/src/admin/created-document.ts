import type { FormId } from '../form/form-store';

type Mark = { id: FormId; created: boolean };

let pending: Mark | null = null;

/** The table calls this right before it opens the document the editor just created. */
export const markJustCreated = (id: FormId): void => {
  pending = { id, created: true };
};

/** A table row or a Recent documents row calls this as the editor opens a document. */
export const markJustOpened = (id: FormId): void => {
  pending = { id, created: false };
};

/** The mark of `id`, once, and clears it. `created` says whether to announce it. */
export const takeFirstView = (id: FormId): Mark | null => {
  if (pending?.id !== id) return null;
  const mark = pending;
  pending = null;
  return mark;
};

/** Whether `id` waits for its first view. Lets the view hold off until the document has settled. */
export const awaitsFirstView = (id: FormId): boolean => pending?.id === id;

/** Drops the mark when the editor leaves the document before its first view. */
export const dropFirstView = (id: FormId): void => {
  if (pending?.id === id) pending = null;
};
