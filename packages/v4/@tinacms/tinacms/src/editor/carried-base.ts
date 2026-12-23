import { ContentError } from '../core/content/contract';
import { ingestShape } from '../core/form/ingest';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema, TinaDocument } from '../core/schema/types';
import {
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
 * The document on this branch uses another template than the edits. The save is
 * refused without setting them aside: the file's form has no field for them.
 */
export class CarriedTemplateError extends Error {
  constructor() {
    super('This document uses another template on this branch.');
    this.name = 'CarriedTemplateError';
  }
}

/**
 * Run before writing a form in `carriedBase`. It reads the path on the current
 * branch. It resolves true when the save has to create the file.
 *
 * It throws `CarriedTemplateError` when that file uses another template. It
 * throws `conflict` when the file is not the one the edits started from. A file
 * that equals `sent`, what this save writes, is no conflict. So an unchanged
 * retry after a lost reply passes, unless a save hook changes the values again.
 */
export async function checkCarriedBase(
  runtime: TinaRuntime,
  collection: CollectionSchema,
  path: string,
  sent: TinaDocument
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
  const base = isEdited(scope) ? scope.baseline : scope.values;
  if (!entry) return true;
  const shape = documentShapeOf(collection, entry.document[TEMPLATE_KEY]);
  // A template the schema does not have cannot be compared. It is not a conflict:
  // that sets the edits aside, and no form opens here to offer them back.
  if (!shape) throw new ContentError('backend-failure');
  if (
    shape.template !== undefined &&
    shape.template !== scope.values[TEMPLATE_KEY]
  )
    throw new CarriedTemplateError();
  const formValues = (document: TinaDocument) =>
    toFormValues(
      ingestShape(document, shape, {
        documentPath: path,
        registry: runtime.registry,
      })
    );
  const file = formValues(entry.document);
  if (
    !valuesEqual(file, formValues(sent), scope.equal) &&
    (isNew || !valuesEqual(file, base, scope.equal))
  ) {
    throw new ContentError('conflict');
  }
  return false;
}
