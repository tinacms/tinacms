import { ContentError } from '../core/content/contract';
import { ingestShape } from '../core/form/ingest';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema } from '../core/schema/types';
import {
  type FormId,
  isStaleTicket,
  type ScopeTicket,
  toFormValues,
  useFormStore,
} from '../form/form-store';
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
  /** The scope the save started under, taken before the write began. */
  ticket: ScopeTicket;
}

/**
 * After a conflict, reads the saved version again, sets the editor's edits
 * aside for Resume and shows the saved version in the form (ADR-018 §4).
 * Resolves false when the read or the stored copy fails: the form then keeps
 * the editor's values. Resolves `'dropped'` when the branch or the signed-in
 * user changed while the read was pending, even when it changed back: the
 * result is not applied, not even to the cache, and the caller must not
 * report a failure. Resolves `'included'` when the saved version already holds
 * every value of the form: the failed save is cleared and nothing is set aside.
 * The Save button, Save All and a save to a new branch share it.
 */
export function useTakeSavedVersion(): (
  target: ConflictTarget
) => Promise<boolean | 'dropped' | 'included'> {
  const reread = useRereadDocument();
  const registry = useFieldRegistry();
  return async ({ formId, path, collection, ticket }) => {
    const moved = () => isStaleTicket(ticket);
    try {
      const entry = await reread(collection.name, path, moved);
      if (moved()) return 'dropped';
      if (!entry) return false;
      const shape = documentShapeOf(collection, entry.document[TEMPLATE_KEY]);
      if (!shape) return false;
      const theirs = ingestShape(entry.document, shape, {
        documentPath: path,
        registry,
      });
      const store = useFormStore.getState();
      const taken = store.setAsideForConflict(formId, toFormValues(theirs));
      if (!taken) return false;
      readFormBindings(formId)?.reset(theirs);
      return taken;
    } catch (cause) {
      console.error('[tinacms] Could not take the saved version:', cause);
      return moved() ? 'dropped' : false;
    }
  };
}
