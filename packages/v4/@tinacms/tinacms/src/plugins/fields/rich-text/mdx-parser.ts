import { parseMDX, serializeMDX } from '@tinacms/mdx';
import { INVALID_MARKDOWN_TYPE } from '@tinacms/rich-text';
import { fieldsOf, scalarItemOf } from '../../../core/schema/children';
import type { FieldSchema, TemplateSchema } from '../../../core/schema/types';
import { ARRAY_FIELD_TYPE } from '../array/array-field.schema';
import { OBJECT_FIELD_TYPE } from '../object/object-field.schema';
import { SELECT_FIELD_TYPE } from '../select/select-field.schema';
import { RICH_TEXT_FIELD_TYPE } from './rich-text-field.type';
import { STRING_FIELD_TYPE } from '../string/string-field.schema';
import type { RichTextValue } from './rich-text-codec';

const passthroughMedia = (url: string): string => url;

export type MdxField = Parameters<typeof parseMDX>[1];

// The shared codec reads v3 field shapes: a `select` is a `string`, and a list is a flag on
// the item's own type, not an `array` type. A list of objects is `object` with `list: true`.
// It cannot write a list of templates or of rich text back, at any depth, so on the
// write path a field that holds one stays an `array`, which the codec refuses to write.
// Reading keeps the plain shape, so such an embed still opens.
interface V3Field extends Omit<FieldSchema, 'templates'> {
  list?: boolean;
  templates?: V3Template[];
}

interface V3Template extends Omit<TemplateSchema, 'fields'> {
  fields: V3Field[];
}

const declaresUnwritableList = (node: FieldSchema): boolean =>
  (node.type === ARRAY_FIELD_TYPE &&
    (node.templates !== undefined ||
      scalarItemOf(node)?.type === RICH_TEXT_FIELD_TYPE)) ||
  (fieldsOf(node)?.some(declaresUnwritableList) ?? false);

const asV3Field = (node: FieldSchema, forWrite: boolean): V3Field => {
  if (forWrite && declaresUnwritableList(node))
    return { ...node, type: ARRAY_FIELD_TYPE };
  if (node.type === SELECT_FIELD_TYPE)
    return { ...node, type: STRING_FIELD_TYPE };
  const convert = (child: FieldSchema) => asV3Field(child, forWrite);
  const templates = node.templates?.map((template) => ({
    ...template,
    fields: template.fields.map(convert),
  }));
  const fields = fieldsOf(node)?.map(convert);
  const withChildren = {
    ...node,
    ...(templates ? { templates } : {}),
    ...(fields ? { fields } : {}),
  };
  if (node.type !== ARRAY_FIELD_TYPE) return withChildren;
  const item = scalarItemOf(node);
  if (item) return { ...convert(item), name: node.name, list: true };
  return { ...withChildren, type: OBJECT_FIELD_TYPE, list: true };
};

export const asMdxField = (
  node: FieldSchema,
  { forWrite = false }: { forWrite?: boolean } = {}
): MdxField => asV3Field(node, forWrite) as MdxField;

const unparsedSource = (value: RichTextValue): string | undefined => {
  const first = value.children[0] as
    | { type?: string; value?: string }
    | undefined;
  if (first?.type !== INVALID_MARKDOWN_TYPE) return undefined;
  return first.value ?? '';
};

export const parseWithMdx = (source: string, field: MdxField): RichTextValue =>
  parseMDX(source, field, passthroughMedia) as RichTextValue;

export const serializeWithMdx = (
  value: RichTextValue,
  field: MdxField
): string => {
  if (!value?.children) return '';
  const unparsed = unparsedSource(value);
  if (unparsed !== undefined) return unparsed;
  const serialized = serializeMDX(
    value as Parameters<typeof serializeMDX>[0],
    field,
    passthroughMedia
  );
  return typeof serialized === 'string' ? serialized : '';
};
