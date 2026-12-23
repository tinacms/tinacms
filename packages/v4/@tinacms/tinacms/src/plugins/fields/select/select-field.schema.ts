import { type ZodType, z } from 'zod';
import type {
  BaseFieldSchema,
  FieldSchema,
  ValueFieldHelper,
} from '../../../core/schema/types';

export const SELECT_FIELD_TYPE = 'select';

export interface SelectFieldOption {
  value: string;
  label?: string;
}

export interface SelectFieldSchema extends BaseFieldSchema {
  type: typeof SELECT_FIELD_TYPE;
  options: SelectFieldOption[];
}

declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    select: SelectFieldSchema;
  }
}

export const select: ValueFieldHelper<SelectFieldSchema> = (config) => ({
  ...config,
  type: SELECT_FIELD_TYPE,
});

const labelOf = (node: SelectFieldSchema): string => node.label ?? node.name;

// The shape of the value only: one of the listed options. `required` is a
// validator the collection attaches.
export const selectSchema = (node: FieldSchema): ZodType => {
  const field = node as SelectFieldSchema;
  const values = field.options.map((option) => option.value) as [
    string,
    ...string[],
  ];
  return z.preprocess(
    (value) => (value === '' || value == null ? undefined : value),
    z
      .enum(values, {
        errorMap: () => ({
          message: `${labelOf(field)} must be one of the listed options`,
        }),
      })
      .optional()
  );
};
