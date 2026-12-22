import { ContentError } from '../core/content/contract';
import { ingestShape } from '../core/form/ingest';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema } from '../core/schema/types';
import {
  formStatus,
  isEdited,
  isStaleTicket,
  readFormStore,
  takeScopeTicket,
  toFormId,
  toFormValues,
  valuesEqual,
} from '../form/form-store';
import type { TinaRuntime } from './context';
import { isContentSlice } from './hooks';
import { StaleSaveError } from './save-pipeline';

/**
 * Run before writing a form in `carriedBase`. It reads the path on the current
 * branch. It throws `conflict` when the document there is not the one the edits
 * started from. It resolves true when the save has to create the file.
 */
export async function checkCarriedBase(
  runtime: TinaRuntime,
  collection: CollectionSchema,
  path: string
): Promise<boolean> {
  const formId = toFormId(path);
  const ticket = takeScopeTicket();
  const { content } = runtime.store.getState();
  if (!content || !isContentSlice(content)) {
    throw new ContentError('backend-failure');
  }
  const entry = await content.get(collection.name, path);
  if (isStaleTicket(ticket)) throw new StaleSaveError();
  const scope = readFormStore().forms[formId];
  if (!scope) throw new StaleSaveError();
  const isNew = isEdited(scope) && scope.isNew === true;
  if (!entry) {
    if (formStatus(scope) !== 'dirty') return isNew;
    readFormStore().seedNewDocument(formId, scope.values, scope.equal);
    return true;
  }
  const shape = documentShapeOf(collection, entry.document[TEMPLATE_KEY]);
  // A template the schema does not have cannot be compared. It is not a conflict:
  // that sets the edits aside, and no form opens here to offer them back.
  if (!shape) throw new ContentError('backend-failure');
  const theirs = ingestShape(entry.document, shape, {
    documentPath: path,
    registry: runtime.registry,
  });
  const base = isEdited(scope) ? scope.baseline : scope.values;
  if (isNew || !valuesEqual(toFormValues(theirs), base, scope.equal)) {
    throw new ContentError('conflict');
  }
  readFormStore().clearCarriedBase(formId);
  return false;
}
