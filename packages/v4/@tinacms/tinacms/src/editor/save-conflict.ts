import { ContentError } from '../core/content/contract';
import { ingestDocument } from '../core/form/ingest';
import type { CollectionSchema } from '../core/schema/types';
import type { DraftUserScope } from '../form/drafts';
import { type FormId, toFormValues, useFormStore } from '../form/form-store';
import { useRereadDocument } from './content-queries';
import { readFormBindings } from './form-bindings';
import { useFieldRegistry } from './hooks';

/** Whether a save failed because someone else saved the document first. */
export const isConflictError = (cause: unknown): cause is ContentError => {
  if (cause instanceof ContentError) return cause.code === 'conflict';
  return false;
};

export interface ConflictTarget {
  formId: FormId;
  path: string;
  collection: CollectionSchema;
  /** The branch and user the save started on, read before the write began. */
  branch: string | undefined;
  userId: DraftUserScope;
}

/**
 * After a conflict, reads the saved version again, sets the editor's edits
 * aside for Resume and shows the saved version in the form (ADR-018 §4).
 * Resolves false when the read or the stored copy fails: the form then keeps
 * the editor's values. Resolves `'dropped'` when the branch or the signed-in
 * user changed while the read was pending: the result is not applied, and the
 * caller must not report a failure. The Save button and Save All share it.
 */
export function useTakeSavedVersion(): (
  target: ConflictTarget
) => Promise<boolean | 'dropped'> {
  const reread = useRereadDocument();
  const registry = useFieldRegistry();
  return async ({ formId, path, collection, branch, userId }) => {
    const moved = () => {
      const store = useFormStore.getState();
      return store.branch !== branch || store.userId !== userId;
    };
    try {
      const entry = await reread(collection.name, path);
      if (moved()) return 'dropped';
      if (!entry) return false;
      const theirs = ingestDocument(entry.document, collection.fields, {
        documentPath: path,
        registry,
      });
      const store = useFormStore.getState();
      if (!store.setAsideForConflict(formId, toFormValues(theirs))) {
        return false;
      }
      readFormBindings(formId)?.reset(theirs);
      return true;
    } catch (cause) {
      console.error('[tinacms] Could not take the saved version:', cause);
      return moved() ? 'dropped' : false;
    }
  };
}
