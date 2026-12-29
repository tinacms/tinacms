import homePlugin from '../home/home.plugin';
import coreValidatorsPlugin from '../validators/core-validators.plugin';
import arrayFieldPlugin from './array/array-field.plugin';
import { array } from './array/array-field.schema';
import booleanFieldPlugin from './boolean/boolean-field.plugin';
import { boolean } from './boolean/boolean-field.schema';
import datetimeFieldPlugin from './datetime/datetime-field.plugin';
import { datetime } from './datetime/datetime-field.schema';
import imageFieldPlugin from './image/image-field.plugin';
import { image } from './image/image-field.schema';
import numberFieldPlugin from './number/number-field.plugin';
import { number } from './number/number-field.schema';
import objectFieldPlugin from './object/object-field.plugin';
import { object } from './object/object-field.schema';
import referenceFieldPlugin from './reference/reference-field.plugin';
import { reference } from './reference/reference-field.schema';
import richTextFieldPlugin from './rich-text/rich-text-field.plugin';
import { richText } from './rich-text/rich-text-field.schema';
import selectFieldPlugin from './select/select-field.plugin';
import { select } from './select/select-field.schema';
import stringFieldPlugin from './string/string-field.plugin';
import { string } from './string/string-field.schema';

export const corePlugins = [
  stringFieldPlugin,
  booleanFieldPlugin,
  numberFieldPlugin,
  datetimeFieldPlugin,
  arrayFieldPlugin,
  objectFieldPlugin,
  selectFieldPlugin,
  richTextFieldPlugin,
  referenceFieldPlugin,
  imageFieldPlugin,
  coreValidatorsPlugin,
  homePlugin,
];

// Each helper returns the plain field object an author can also write by hand.
// A custom field has no helper: it adds its type to `FieldTypes`.
export const t = {
  string,
  boolean,
  number,
  datetime,
  select,
  array,
  object,
  richText,
  reference,
  image,
};

export type {
  ArrayFieldSchema,
  ArrayTemplateSchema,
} from './array/array-field.schema';
export type { BooleanFieldSchema } from './boolean/boolean-field.schema';
export type { DatetimeFieldSchema } from './datetime/datetime-field.schema';
export type { ImageFieldSchema } from './image/image-field.schema';
export type { NumberFieldSchema } from './number/number-field.schema';
export type {
  ObjectDisplay,
  ObjectFieldSchema,
} from './object/object-field.schema';
export type {
  RichTextFieldSchema,
  RichTextTemplate,
} from './rich-text/rich-text-field.schema';
export type {
  SelectFieldOption,
  SelectFieldSchema,
} from './select/select-field.schema';
export type { StringFieldSchema } from './string/string-field.schema';
export type { ReferenceFieldSchema } from './reference/reference-field.schema';
export {
  max,
  min,
  pattern,
  required,
  v,
} from '../validators/core-validators.schema';
