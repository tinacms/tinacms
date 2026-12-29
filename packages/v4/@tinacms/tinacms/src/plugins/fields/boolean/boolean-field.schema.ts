import { type ZodType, z } from 'zod';
import type {
  BaseFieldSchema,
  FieldSchema,
  ValueFieldHelper,
} from '../../../core/schema/types';

export const BOOLEAN_FIELD_TYPE = 'boolean';

export interface BooleanFieldSchema extends BaseFieldSchema {
  type: typeof BOOLEAN_FIELD_TYPE;
}

declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    boolean: BooleanFieldSchema;
  }
}

export const boolean: ValueFieldHelper<BooleanFieldSchema> = (config) => ({
  ...config,
  type: BOOLEAN_FIELD_TYPE,
});

export const booleanSchema = (_node: FieldSchema): ZodType =>
  z.preprocess(
    (value) => (value == null ? undefined : value),
    z.boolean().optional()
  );
