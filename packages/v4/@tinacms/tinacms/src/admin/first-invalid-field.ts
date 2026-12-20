import {
  documentShapeOf,
  fieldsOf,
  TEMPLATE_KEY,
} from '../core/schema/children';
import type {
  CollectionSchema,
  DocumentShape,
  FieldSchema,
} from '../core/schema/types';
import { type FormId, isEdited, useFormStore } from '../form/form-store';

// The label of the deepest field the address names. A list index has no label of its own.
const labelAt = (
  collection: DocumentShape,
  address: string
): string | undefined => {
  let level: FieldSchema[] | undefined = collection.fields;
  let label: string | undefined;
  for (const segment of address.split('.')) {
    if (/^\d+$/.test(segment)) continue;
    const node = level?.find((field) => field.name === segment);
    if (!node) break;
    label = node.label ?? node.name;
    level = fieldsOf(node);
  }
  return label;
};

/** The first invalid field of a form, in the words Save All and the Save progress card show. */
export const firstInvalidField = (
  formId: FormId,
  collection: CollectionSchema
): string => {
  const form = useFormStore.getState().forms[formId];
  const [address, messages] =
    Object.entries(isEdited(form) ? form.errors : {})[0] ?? [];
  const message = messages?.[0];
  if (!address || !message) return 'Some fields are not valid';
  const shape = documentShapeOf(
    collection,
    isEdited(form) ? form.values[TEMPLATE_KEY] : undefined
  );
  return `${(shape && labelAt(shape, address)) ?? address}: ${message}`;
};
