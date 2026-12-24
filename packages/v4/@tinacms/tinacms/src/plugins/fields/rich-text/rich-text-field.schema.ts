import { INVALID_MARKDOWN_TYPE } from '@tinacms/rich-text';
import type { ToolbarOverrides } from '@tinacms/rich-text/editor';
import { type ZodType, z } from 'zod';
import type {
  BaseFieldSchema,
  FieldSchema,
  TemplateSchema,
  ValueFieldHelper,
} from '../../../core/schema/types';

import { RICH_TEXT_FIELD_TYPE } from './rich-text-field.type';

export { RICH_TEXT_FIELD_TYPE };

import type {
  RichTextCodec,
  RichTextNode,
  RichTextValue,
} from './rich-text-codec';

export type {
  RichTextCodec,
  RichTextNode,
  RichTextValue,
} from './rich-text-codec';

export interface RichTextTemplate extends TemplateSchema {
  label: string;
  key: string;
  inline?: boolean;
}

export interface RichTextFieldSchema extends BaseFieldSchema {
  type: typeof RICH_TEXT_FIELD_TYPE;
  isBody?: boolean;
  templates?: RichTextTemplate[];
  overrides?: ToolbarOverrides;
  codec?: RichTextCodec;
}

declare module '../../../core/schema/field-types' {
  interface FieldTypes {
    'rich-text': RichTextFieldSchema;
  }
}

export const richText: ValueFieldHelper<RichTextFieldSchema> = (config) => ({
  ...config,
  type: RICH_TEXT_FIELD_TYPE,
});

export const isRichTextFieldSchema = (
  node: FieldSchema
): node is RichTextFieldSchema => node.type === RICH_TEXT_FIELD_TYPE;

const labelOf = (node: BaseFieldSchema): string => node.label ?? node.name;

export const isRichTextValue = (value: unknown): value is RichTextValue => {
  const candidate = value as RichTextValue | null;
  return (
    typeof candidate === 'object' &&
    candidate !== null &&
    candidate.type === 'root' &&
    Array.isArray(candidate.children)
  );
};

export const editableSource = (value: RichTextValue) => {
  const first = value.children[0];
  if (
    first?.type === INVALID_MARKDOWN_TYPE &&
    first.editableSource === true &&
    typeof first.value === 'string' &&
    typeof first.message === 'string'
  ) {
    return { source: first.value, message: first.message };
  }
};

const isBlankText = (node: unknown): boolean => {
  if (typeof node !== 'object' || node === null) return false;
  const candidate = node as { type?: unknown; text?: unknown };
  const isText = candidate.type === undefined || candidate.type === 'text';
  return isText && candidate.text === '';
};

const isBlankParagraph = (node: RichTextNode): boolean => {
  if (node.type !== 'p') return false;
  if (!Array.isArray(node.children)) return true;
  return (node.children as unknown[]).every(isBlankText);
};

/**
 * Plate's trailing-block plugin puts one empty paragraph in every body. A
 * length test on `children` therefore passes for a body the writer never
 * typed in.
 */
const hasContent = (value: RichTextValue): boolean =>
  editableSource(value)?.source.trim().length !== 0 &&
  value.children.some((node) => !isBlankParagraph(node));

// The shape of the value only. `required` is a validator the collection
// attaches, and it reads `isEmpty` on this field's descriptor, because an
// empty paragraph is an empty document.
export const richTextSchema = (
  node: FieldSchema,
  codec: RichTextCodec
): ZodType =>
  z.preprocess(
    (value) => (value == null ? undefined : value),
    z
      .custom<RichTextValue>(
        isRichTextValue,
        `${labelOf(node)} must be rich text`
      )
      .refine((value) => {
        if (value.children[0]?.type !== INVALID_MARKDOWN_TYPE) return true;
        const raw = editableSource(value);
        if (!raw) return false;
        const parsed = codec.parse(raw.source, node);
        return (
          parsed.children[0]?.type !== INVALID_MARKDOWN_TYPE ||
          !!editableSource(parsed)
        );
      }, 'Unable to parse rich-text')
      .optional()
  );

export const isRichTextEmpty = (value: unknown): boolean =>
  !isRichTextValue(value) || !hasContent(value);
