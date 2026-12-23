import { ContentError } from '../core/content/contract';
import { ingestShape } from '../core/form/ingest';
import { documentShapeOf, TEMPLATE_KEY } from '../core/schema/children';
import type {
  CollectionSchema,
  DocumentShape,
  TinaDocument,
} from '../core/schema/types';
import {
  type FormValues,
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

// What earlier saves of an edited form sent, keyed by its baseline, which lasts
// as long as the edits do. A write can land and lose its reply.
const sentFrom = new WeakMap<FormValues, readonly FormValues[]>();

/**
 * Run before writing a form in `carriedBase`. It reads the path on the current
 * branch. It throws `conflict` when the document there is not the one the edits
 * started from, unless it already holds the form's values or `sent` of an earlier
 * save (a write whose reply was lost), and `CarriedTemplateError` when it uses
 * another template. It resolves true when the save has to create the file.
 */
export async function checkCarriedBase(
  runtime: TinaRuntime,
  collection: CollectionSchema,
  path: string,
  sent?: TinaDocument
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
  const earlier = sentFrom.get(base) ?? [];
  const shape =
    entry && documentShapeOf(collection, entry.document[TEMPLATE_KEY]);
  const formValues = (document: TinaDocument, of: DocumentShape) =>
    toFormValues(
      ingestShape(document, of, {
        documentPath: path,
        registry: runtime.registry,
      })
    );
  const remember = (of: DocumentShape | undefined) => {
    if (sent && of) sentFrom.set(base, [...earlier, formValues(sent, of)]);
  };
  if (!entry) {
    remember(documentShapeOf(collection, scope.values[TEMPLATE_KEY]));
    return true;
  }
  // A template the schema does not have cannot be compared. It is not a conflict:
  // that sets the edits aside, and no form opens here to offer them back.
  if (!shape) throw new ContentError('backend-failure');
  if (
    shape.template !== undefined &&
    shape.template !== scope.values[TEMPLATE_KEY]
  )
    throw new CarriedTemplateError();
  const file = formValues(entry.document, shape);
  const ours = [scope.values, ...earlier].some((values) =>
    valuesEqual(file, values, scope.equal)
  );
  if (!ours && (isNew || !valuesEqual(file, base, scope.equal))) {
    throw new ContentError('conflict');
  }
  remember(shape);
  return false;
}
