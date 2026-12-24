import type { FieldAddress } from '../core/field/address';
import { fieldsOf, scalarItemOf, TEMPLATE_KEY } from '../core/schema/children';
import type { CollectionSchema, FieldSchema } from '../core/schema/types';
import type { FormValues } from './form-store';

// What a field stores: its type, `list` and sub-fields. Labels, validators and UI options do not count.
const storedShape = (field: FieldSchema): unknown => {
  const item = scalarItemOf(field);
  return [
    field.type,
    'list' in field && field.list === true,
    item ? storedShape(item) : null,
    storedShapes(fieldsOf(field)),
    field.templates
      ?.map(({ name, fields }) => [name, storedShapes(fields)] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  ];
};

const storedShapes = (fields: FieldSchema[] | undefined) =>
  fields
    ?.map((field) => [field.name, storedShape(field)] as const)
    .sort(([a], [b]) => a.localeCompare(b));

/** The template a waiting copy was typed on. A new document's copy has an empty baseline. */
export const originTemplateOf = (copy: {
  values: object;
  baseline: object;
}): unknown => {
  const { [TEMPLATE_KEY]: typedOn } = copy.baseline as Record<string, unknown>;
  return typedOn ?? (copy.values as Record<string, unknown>)[TEMPLATE_KEY];
};

/**
 * Whether an edit of `name` in a copy typed on `origin` can go into a document
 * that now uses `current`. Both templates must define the field with the same
 * stored shape.
 */
export const editFits = (
  collection: CollectionSchema | undefined,
  origin: unknown,
  current: unknown,
  name: FieldAddress
): boolean => {
  if (!collection?.templates || origin === current) return true;
  const shapeIn = (template: unknown) => {
    const field = collection.templates
      ?.find((candidate) => candidate.name === template)
      ?.fields.find((candidate) => candidate.name === name);
    return field ? JSON.stringify(storedShape(field)) : undefined;
  };
  const before = shapeIn(origin);
  return before !== undefined && before === shapeIn(current);
};

export type CopyFit = (
  copy: { values: FormValues; baseline: FormValues },
  name: FieldAddress
) => boolean;

/** What decides which of a waiting copy's changes are edits, and where they can go. */
export interface CopyRules {
  readonly fits: CopyFit;
  /**
   * What a new document started with on the template the copy was typed on.
   * Undefined when the template is gone.
   */
  readonly startOf?: (copy: {
    values: FormValues;
    baseline: FormValues;
  }) => FormValues | undefined;
}
