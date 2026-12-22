import type {
  RichTextField,
  RichTextTemplate,
  TinaField,
} from '@tinacms/schema-tools';
import type * as Md from 'mdast';
import type { MdxJsxAttribute } from 'mdast-util-mdx-jsx';
import * as Plate from '../parse/plate';
import { rootElement, serializeMDX } from '.';
import {
  booleanLiteral,
  numberLiteral,
  stringLiteral,
} from './attribute-values';
import { printObjectLiteral } from './print-object-literal';

export const stringifyPropsInline = (
  element: Plate.MdxInlineElement,
  field: RichTextField,
  imageCallback: (url: string) => string
): { attributes: MdxJsxAttribute[]; children: Md.PhrasingContent[] } => {
  return stringifyProps(element, field, true, imageCallback);
};
export function stringifyProps(
  element: Plate.MdxInlineElement,
  parentField: RichTextField,
  flatten: boolean,
  imageCallback: (url: string) => string
): {
  attributes: MdxJsxAttribute[];
  children: Md.PhrasingContent[];
  useDirective: boolean;
  directiveType: string;
};
export function stringifyProps(
  element: Plate.MdxBlockElement,
  parentField: RichTextField,
  flatten: boolean,
  imageCallback: (url: string) => string
): {
  attributes: MdxJsxAttribute[];
  children: Md.BlockContent[];
  useDirective: boolean;
  directiveType: string;
};
export function stringifyProps(
  element: Plate.MdxBlockElement | Plate.MdxInlineElement,
  parentField: RichTextField,
  flatten: boolean,
  imageCallback: (url: string) => string
): {
  attributes: MdxJsxAttribute[];
  children: Md.BlockContent[] | Md.PhrasingContent[];
  useDirective: boolean;
  directiveType: string;
} {
  const attributes: MdxJsxAttribute[] = [];
  const children: Md.Content[] = [];
  let template: RichTextTemplate | undefined;
  let useDirective = false;
  let directiveType = 'leaf';
  template = parentField.templates?.find((template) => {
    if (typeof template === 'string') {
      throw new Error('Global templates not supported');
    }
    return template.name === element.name;
  });
  if (!template) {
    template = parentField.templates?.find((template) => {
      const templateName = template?.match?.name;
      return templateName === element.name;
    });
  }
  if (!template || typeof template === 'string') {
    throw new Error(`Unable to find template for JSX element ${element.name}`);
  }
  if (template.fields.find((f) => f.name === 'children')) {
    directiveType = 'block';
  }
  useDirective = !!template.match;
  Object.entries(element.props).forEach(([name, value]) => {
    if (typeof template === 'string') {
      throw new Error(`Unable to find template for JSX element ${name}`);
    }
    const field = template?.fields?.find((field) => field.name === name);
    if (!field) {
      if (name === 'children') {
        return;
      }
      return;
      // throw new Error(`No field definition found for property ${name}`)
    }
    switch (field.type) {
      case 'reference':
        if (field.list) {
          if (Array.isArray(value)) {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: {
                type: 'mdxJsxAttributeValueExpression',
                value: `[${value.map(stringLiteral).join(', ')}]`,
              },
            });
          }
        } else {
          if (typeof value === 'string') {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: value,
            });
          }
        }
        break;
      case 'datetime':
      case 'string':
        if (field.list) {
          if (Array.isArray(value)) {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: {
                type: 'mdxJsxAttributeValueExpression',
                value: `[${value.map(stringLiteral).join(', ')}]`,
              },
            });
          }
        } else {
          if (typeof value === 'string') {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: value,
            });
          } else {
            throw new Error(
              `Expected string for attribute on field ${field.name}`
            );
          }
        }
        break;
      case 'image':
        if (field.list) {
          if (Array.isArray(value)) {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: {
                type: 'mdxJsxAttributeValueExpression',
                value: `[${value
                  .map((item) => stringLiteral(imageCallback(item)))
                  .join(', ')}]`,
              },
            });
          }
        } else {
          attributes.push({
            type: 'mdxJsxAttribute',
            name,
            value: imageCallback(String(value)),
          });
        }
        break;
      case 'number':
      case 'boolean': {
        const toLiteral =
          field.type === 'number' ? numberLiteral : booleanLiteral;
        if (field.list) {
          if (Array.isArray(value)) {
            attributes.push({
              type: 'mdxJsxAttribute',
              name,
              value: {
                type: 'mdxJsxAttributeValueExpression',
                value: `[${value.map((item) => toLiteral(item, field.name)).join(', ')}]`,
              },
            });
          }
        } else {
          attributes.push({
            type: 'mdxJsxAttribute',
            name,
            value: {
              type: 'mdxJsxAttributeValueExpression',
              value: toLiteral(value, field.name),
            },
          });
        }
        break;
      }
      case 'object':
        const result = findAndTransformNestedRichText(
          field,
          value,
          imageCallback
        );
        attributes.push({
          type: 'mdxJsxAttribute',
          name,
          value: {
            type: 'mdxJsxAttributeValueExpression',
            value: stringifyObj(result, flatten),
          },
        });
        break;
      case 'rich-text':
        if (typeof value === 'string') {
          throw new Error(
            `Unexpected string for rich-text, ensure the value has been properly parsed`
          );
        }

        if (field.list) {
          throw new Error(`Rich-text list is not supported`);
        } else {
          // The rich-text editor can sometimes pass an empty value {}, consider that nullable
          if (
            isPlainObject(value) &&
            Object.keys(value as object).length === 0
          ) {
            return;
          }
          assertShape<Plate.RootElement>(
            value,
            (value) => value.type === 'root' && Array.isArray(value.children),
            `Nested rich-text element is not a valid shape for field ${field.name}`
          );
          if (field.name === 'children') {
            const root = rootElement(value, field, imageCallback);
            root.children.forEach((child) => {
              children.push(child);
            });
            return;
          }
          const serialized = serializeMDX(value, field, imageCallback);
          const markdown =
            typeof serialized === 'string' ? serialized.trimEnd() : '';
          // Blank lines and block markers break an inline JSX expression in MDX.
          const inlineBlock =
            flatten &&
            (markdown.includes('\n') || value.children[0]?.type !== 'p');
          const originalIndent =
            element.type === 'mdxJsxTextElement'
              ? element.richTextIndent?.[name]
              : undefined;
          const indent =
            typeof originalIndent === 'string' &&
            /^[ \t]*$/.test(originalIndent)
              ? originalIndent
              : '  ';
          const expression = inlineBlock
            ? stringLiteral(markdown)
            : `<>\n${
                markdown &&
                markdown
                  .split('\n')
                  .map((line) => `${indent}${line.trim()}`)
                  .join('\n')
              }\n</>`;
          attributes.push({
            type: 'mdxJsxAttribute',
            name,
            value: {
              type: 'mdxJsxAttributeValueExpression',
              value: expression,
            },
          });
        }
        break;
      default:
        throw new Error(
          `A "${field.type}" field can't be saved as markdown yet. Remove this block, or ask a developer to change the field.`
        );
    }
  });
  if (template.match) {
    // consistent mdx element rendering regardless of children makes it easier to parse
    return {
      useDirective,
      directiveType,
      attributes,
      children:
        children && children.length
          ? (children as any)
          : [
              {
                type: 'paragraph',
                children: [
                  {
                    type: 'text',
                    value: '',
                  },
                ],
              },
            ],
    };
  }

  return { attributes, children, useDirective, directiveType } as any;
}

function stringifyObj(obj: unknown, flatten: boolean) {
  if (typeof obj === 'object' && obj !== null) {
    const res = printObjectLiteral(obj);
    return flatten ? res.replaceAll('\n', '').replaceAll('  ', ' ') : res;
  } else {
    throw new Error(
      `stringifyObj must be passed an object or an array of objects, received ${typeof obj}`
    );
  }
}

export function assertShape<T>(
  value: unknown,
  callback: (item: any) => boolean,
  errorMessage?: string
): asserts value is T {
  if (!callback(value)) {
    throw new Error(errorMessage || `Failed to assert shape`);
  }
}

function isPlainObject(value: unknown) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Traverse an object field before stringifying so that we can first stringify
 * any rich-text fields we come across. Beware that this mutates the value in-place for
 * simplicity, and the assumption here is that this is ok because the object
 * is not long-lived.
 */
const findAndTransformNestedRichText = (
  field: TinaField<false>,
  value: unknown,
  imageCallback: (url: string) => string,
  parentValue: Record<string, unknown> = {}
) => {
  switch (field.type) {
    case 'rich-text': {
      assertShape<Plate.RootElement>(
        value,
        (value) => value.type === 'root' && Array.isArray(value.children),
        `Nested rich-text element is not a valid shape for field ${field.name}`
      );
      parentValue[field.name] = serializeMDX(value, field, imageCallback);
      break;
    }
    case 'object': {
      if (field.list) {
        if (Array.isArray(value)) {
          value.forEach((item) => {
            Object.entries(item).forEach(([key, subValue]) => {
              if (field.fields) {
                const subField = field.fields.find(({ name }) => name === key);
                if (subField) {
                  findAndTransformNestedRichText(
                    subField,
                    subValue,
                    imageCallback,
                    item
                  );
                }
              }
            });
          });
        }
      } else {
        if (isObject(value)) {
          Object.entries(value).forEach(([key, subValue]) => {
            if (field.fields) {
              const subField = field.fields.find(({ name }) => name === key);
              if (subField) {
                findAndTransformNestedRichText(
                  subField,
                  subValue,
                  imageCallback,
                  value
                );
              }
            }
          });
        }
      }
      break;
    }
  }
  return value;
};

function isObject(value: any): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
