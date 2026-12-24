import { type ZodType, z } from 'zod';
import type { FieldTransformContext } from '../../../core/field/contract';
import { ABSENT_OBJECT_KEY } from '../../../core/form/absent';
import { invariant } from '../../../core/invariant';
import type {
  BaseFieldSchema,
  FieldDefinition,
  FieldSchema,
  TinaDocument,
} from '../../../core/schema/types';
import { isPlainObject } from '../../../utils/is-record';

export const OBJECT_FIELD_TYPE = 'object';

export type ObjectDisplay = 'fieldset' | 'collapsible' | 'drillIn';

export const OBJECT_DISPLAYS: readonly ObjectDisplay[] = [
  'fieldset',
  'collapsible',
  'drillIn',
];

export const isObjectDisplay = (value: unknown): value is ObjectDisplay =>
  OBJECT_DISPLAYS.some((display) => display === value);

export interface ObjectFieldSchema extends BaseFieldSchema {
  type: typeof OBJECT_FIELD_TYPE;
  fields: FieldDefinition[];
  display?: ObjectDisplay;
}

declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    object: ObjectFieldSchema;
  }
}

export const displayOf = (field: ObjectFieldSchema): ObjectDisplay =>
  field.display ?? 'fieldset';

export const object = (
  config: Omit<ObjectFieldSchema, 'type'>
): ObjectFieldSchema => ({ ...config, type: OBJECT_FIELD_TYPE });

// A raw config or codegen output reaches the descriptor as a bare `FieldSchema`.
// Narrow it here so a node with no `fields` fails loudly, not later on `.map`.
export const asObjectFieldSchema = (node: FieldSchema): ObjectFieldSchema => {
  invariant(
    node.type === OBJECT_FIELD_TYPE &&
      Array.isArray((node as ObjectFieldSchema).fields),
    'object-field-schema-invalid',
    `The object field "${node.name}" needs a "fields" array.`
  );
  return node as ObjectFieldSchema;
};

// The shape of the value only. `required` is a validator the collection
// attaches, and a stored empty object is present.
export { isPlainObject };

/**
 * Form-state skeleton for an absent object: carries the absent sentinel and
 * populates every subfield with its own `absentValue` (recursing into nested
 * objects) or `null` (never seeding descriptor defaults).
 */
export const absentObjectValue = (
  node: FieldSchema,
  context: FieldTransformContext
): TinaDocument => {
  const { fields } = asObjectFieldSchema(node);
  const skeleton: TinaDocument = { [ABSENT_OBJECT_KEY]: true };
  for (const subfield of fields) {
    const descriptor = context.registry.get(subfield.type);
    skeleton[subfield.name] =
      descriptor?.absentValue?.(subfield, context) ?? null;
  }
  return skeleton;
};

export const objectSchema = (node: FieldSchema): ZodType =>
  z.preprocess(
    (value) => value ?? {},
    z.custom<TinaDocument>(isPlainObject, {
      message: `${node.label ?? node.name} must be a group of fields`,
    })
  );

/** The fields whose text can summarise an object: visible text fields. */
export const summaryFieldsOf = (
  fields: readonly FieldSchema[]
): FieldSchema[] =>
  fields.filter((field) => !field.hidden && field.type === 'string');

/** The first value that has something typed in it. */
export const firstText = (values: readonly unknown[]): string | undefined =>
  values.find(
    (entry): entry is string => typeof entry === 'string' && entry.trim() !== ''
  );
