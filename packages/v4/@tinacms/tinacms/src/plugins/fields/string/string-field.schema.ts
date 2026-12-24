import { type ZodType, z } from 'zod';
import type {
  BaseFieldSchema,
  FieldSchema,
  ValueFieldHelper,
} from '../../../core/schema/types';

export const STRING_FIELD_TYPE = 'string';

export interface StringFieldSchema extends BaseFieldSchema {
  type: typeof STRING_FIELD_TYPE;
  /** A taller box for plain paragraphs. */
  multiline?: boolean;
  /** Shows the value in the code font. */
  mono?: boolean;
  placeholder?: string;
}

declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    string: StringFieldSchema;
  }
}

export const string: ValueFieldHelper<StringFieldSchema> = (config) => ({
  ...config,
  type: STRING_FIELD_TYPE,
});

// The shape of the value only. `required`, `min`, `max` and `pattern` are
// validators the collection attaches (`_docs/field-plugins.md`).
export const stringSchema = (_node: FieldSchema): ZodType =>
  z.preprocess(
    (value) => (value === '' || value == null ? undefined : value),
    z.string().optional()
  );
