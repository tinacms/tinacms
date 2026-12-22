import type { TinaField } from '@tinacms/schema-tools';
import type {
  Expression,
  ExpressionStatement,
  ObjectExpression,
  Pattern,
  Property,
  SpreadElement,
} from 'estree';
import type {
  MdxJsxAttribute,
  MdxJsxAttributeValueExpression,
  MdxJsxFlowElement,
  MdxJsxTextElement,
} from 'mdast-util-mdx-jsx';
import { MDX_PARSE_ERROR_MSG, parseMDX } from '.';

import { UnsupportedEmbedError } from './unsupported-embed';

type Embed = MdxJsxTextElement | MdxJsxFlowElement;

type TinaStringField =
  | Extract<TinaField, { type: 'string' }>
  | Extract<TinaField, { type: 'datetime' }>
  | Extract<TinaField, { type: 'image' }>
  | Extract<TinaField, { type: 'reference' }>;

export const extractAttributes = (
  node: Embed,
  fields: TinaField[],
  imageCallback: (image: string) => string
) => {
  const properties: Record<string, unknown> = {};
  const richTextIndent: Record<string, string> = {};
  node.attributes.forEach((attribute) => {
    assertType(attribute, 'mdxJsxAttribute');
    const field = fields.find((field) => field.name === attribute.name);
    if (!field) {
      throw new Error(
        `Unable to find field definition for property "${attribute.name}"`
      );
    }
    if (
      node.type === 'mdxJsxTextElement' &&
      field.type === 'rich-text' &&
      attribute.value &&
      typeof attribute.value !== 'string'
    ) {
      const indent = attribute.value.value.match(/^<>\n([ \t]*)/)?.[1];
      if (indent !== undefined && indent !== '  ')
        richTextIndent[field.name] = indent;
    }
    try {
      properties[attribute.name] = extractAttribute(
        attribute,
        field,
        imageCallback,
        node
      );
    } catch (e) {
      if (e instanceof UnsupportedEmbedError) throw e;
      if (e instanceof Error) {
        throw new Error(
          `Unable to parse field value for field "${field.name}" (type: ${field.type}). ${e.message}`
        );
      }
      throw e;
    }
  });
  return { props: properties, richTextIndent };
};
const extractAttribute = (
  attribute: MdxJsxAttribute,
  field: TinaField,
  imageCallback: (image: string) => string,
  node: Embed
) => {
  switch (field.type) {
    case 'boolean':
    case 'number':
      return extractScalar(extractExpression(attribute), field);
    case 'datetime':
    case 'string':
      if (field.list) {
        return extractScalar(extractExpression(attribute), field);
      } else {
        return extractString(attribute, field);
      }
    case 'image':
      if (field.list) {
        const values = extractScalar(
          extractExpression(attribute),
          field
        ) as string[];
        return values.map((value) => imageCallback(value));
      } else {
        const value = extractString(attribute, field);
        return imageCallback(value);
      }
    case 'reference':
      if (field.list) {
        return extractScalar(extractExpression(attribute), field);
      } else {
        return extractString(attribute, field);
      }
    case 'object':
      return extractObject(extractExpression(attribute), field, imageCallback);
    case 'rich-text':
      const JSXString = extractRaw(attribute, node);
      if (JSXString) {
        return parseMDX(JSXString, field, imageCallback);
      } else {
        return {};
      }
    default:
      throw new Error(`Extract attribute: Unhandled field type ${field.type}`);
  }
};

const extractScalar = <
  T extends Extract<
    TinaField,
    | { type: 'string' }
    | { type: 'boolean' }
    | { type: 'number' }
    | { type: 'datetime' }
    | { type: 'image' }
    | { type: 'reference' }
  >,
>(
  attribute: ExpressionStatement,
  field: T
) => {
  if (field.list) {
    assertType(attribute.expression, 'ArrayExpression');
    return attribute.expression.elements.map((element) => {
      assertHasType(element);
      return extractLiteral(element);
    });
  } else {
    return extractLiteral(attribute.expression);
  }
};

const extractObject = <T extends Extract<TinaField, { type: 'object' }>>(
  attribute: ExpressionStatement,
  field: T,
  imageCallback: (image: string) => string
) => {
  if (field.list) {
    assertType(attribute.expression, 'ArrayExpression');
    return attribute.expression.elements.map((element) => {
      assertHasType(element);
      assertType(element, 'ObjectExpression');
      return extractObjectExpression(element, field, imageCallback);
    });
  } else {
    assertType(attribute.expression, 'ObjectExpression');
    return extractObjectExpression(attribute.expression, field, imageCallback);
  }
};
const extractObjectExpression = (
  expression: ObjectExpression,
  field: Extract<TinaField, { type: 'object' }>,
  imageCallback: (image: string) => string
) => {
  const properties: Record<string, unknown> = {};
  expression.properties?.forEach((property) => {
    assertType(property, 'Property');
    const { key, value } = extractKeyValue(property, field, imageCallback);
    properties[key] = value;
  });
  return properties;
};

const getField = (
  objectField: Extract<TinaField, { type: 'object' }>,
  name: string
) => {
  if (objectField.fields) {
    if (typeof objectField.fields === 'string') {
      throw new Error('Global templates not supported');
    }
    return objectField.fields.find((f) => f.name === name);
  }
};

const extractKeyValue = (
  property: Property,
  parentField: Extract<TinaField, { type: 'object' }>,
  imageCallback: (image: string) => string
) => {
  assertType(property.key, 'Identifier');
  const key = property.key.name;
  const field = getField(parentField, key);
  if (field?.type === 'object') {
    if (field.list) {
      assertType(property.value, 'ArrayExpression');
      const value = property.value.elements.map((element) => {
        assertHasType(element);
        assertType(element, 'ObjectExpression');
        return extractObjectExpression(element, field, imageCallback);
      });
      return { key, value };
    } else {
      assertType(property.value, 'ObjectExpression');
      const value = extractObjectExpression(
        property.value,
        field,
        imageCallback
      );
      return { key, value };
    }
  } else if (field?.list) {
    assertType(property.value, 'ArrayExpression');
    const value = property.value.elements.map((element) => {
      assertHasType(element);
      return extractLiteral(element);
    });
    return { key, value };
  } else if (field?.type === 'rich-text') {
    assertType(property.value, 'Literal');
    const raw = property.value.value;
    if (typeof raw === 'string') {
      return { key, value: parseMDX(raw, field, imageCallback) };
    }
    throw new Error(`Unable to parse rich-text`);
  } else {
    return { key, value: extractLiteral(property.value) };
  }
};

const extractLiteral = (node: Expression | SpreadElement | Pattern) => {
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return -node.argument.value;
  }
  assertType(node, 'Literal');
  return node.value;
};

const extractStatement = (
  attribute: MdxJsxAttributeValueExpression
): ExpressionStatement => {
  const body = attribute.data?.estree?.body;
  if (body) {
    if (body[0]) {
      assertType(body[0], 'ExpressionStatement');
      // @ts-ignore incomplete types available Directive | ExpressionStatement
      return body[0];
    }
  }

  throw new Error(`Unable to extract body from expression`);
};

/**
 *
 * JSX props can be either expressions, or in the case of non-list strings, literals
 * eg. `<Cta label="hello" />` or `<Cta label={"hello"} />` are both valid
 */
const extractString = (attribute: MdxJsxAttribute, field: TinaStringField) => {
  if (attribute.type === 'mdxJsxAttribute') {
    if (typeof attribute.value === 'string') {
      return attribute.value;
    }
  }
  return extractScalar(extractExpression(attribute), field) as string;
};

const extractExpression = (attribute: MdxJsxAttribute): ExpressionStatement => {
  assertType(attribute, 'mdxJsxAttribute');
  assertHasType(attribute.value);
  assertType(attribute.value, 'mdxJsxAttributeValueExpression');
  return extractStatement(attribute.value);
};

/**
 * When rich-text is nested in non-children elements, we use a
 * fragment to denote it's MDX:
 *
 * ```mdx
 * ## hello
 *
 * <MyComponent description={<>
 *   # My nested description
 * </>}>
 *   ## Some children
 * </MyComponent>
 * ```
 * This grabs the inner fragment and strips out the `<></>` portions
 * so when we pass it into our parser it's treated as markdown instead
 * of an expression
 */
const extractRaw = (attribute: MdxJsxAttribute, node: Embed): string => {
  assertType(attribute, 'mdxJsxAttribute');
  assertHasType(attribute.value);
  assertType(attribute.value, 'mdxJsxAttributeValueExpression');
  if (node.type === 'mdxJsxTextElement') {
    const { expression } = extractStatement(attribute.value);
    if (expression.type === 'Literal' && typeof expression.value === 'string') {
      return expression.value;
    }
  }
  const content = trimFragments(
    attribute.value.value,
    node.type === 'mdxJsxTextElement'
  );
  if (content === undefined) {
    throw new UnsupportedEmbedError(
      `Expected a multiline rich-text fragment in <${node.name}>.`
    );
  }
  return content;
};

function assertType<T extends { type: string }, U extends T['type']>(
  val: T,
  type: U
): asserts val is Extract<T, { type: U }> {
  if (val.type !== type) {
    throw new Error(
      `Expected type to be ${type} but received ${val.type}. ${MDX_PARSE_ERROR_MSG}`
    );
  }
}

function assertHasType(
  val: null | undefined | string | { type: string }
): asserts val is { type: string } {
  if (val) {
    if (typeof val !== 'string') {
      return;
    }
  }
  throw new Error(`Expect value to be an object with property "type"`);
}

export const trimFragments = (source: string, inline = false) => {
  const raw = source.trim();
  if (raw === '<></>') return '';
  const lines = raw.split('\n');
  if (lines[0]?.trim() === '<>' && lines.at(-1)?.trim() === '</>') {
    return lines.slice(1, -1).join('\n');
  }
  // Older inline embeds flattened their rich text onto a single line.
  if (
    inline &&
    lines.length === 1 &&
    raw.startsWith('<>') &&
    raw.endsWith('</>')
  ) {
    return raw.slice(2, -3);
  }
  return undefined;
};
