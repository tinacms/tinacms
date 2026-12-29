import { isRecord } from '../../utils/is-record';
import type {
  CollectionSchema,
  DocumentShape,
  FieldSchema,
  TemplateSchema,
  TinaDocument,
} from './types';

// ADR-017 §3: an item of a `templates` position names its template here.
export const TEMPLATE_KEY = '_template';

// Reserved internal key (alongside `_template`) marking a form-state skeleton
// for an absent object field. Schema fields must not declare this name.
export const ABSENT_OBJECT_KEY = '__tina_absent__';

// Reserved internal key naming the place a list item was read from. It exists
// in form state and in drafts, and never in a saved document.
export const STORED_ITEM_KEY = '__tina_stored__';

/** Starts each mark. A file can hold its own `__tina_stored__`, which is content. */
export const ITEM_MARK_PREFIX = '\u0000tina:';

export const isItemMark = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.startsWith(ITEM_MARK_PREFIX) &&
  value.includes('#/') &&
  /\/\d+$/.test(value);

/** The document without its `_template` key. */
export const omitTemplate = (document: TinaDocument): TinaDocument => {
  const { [TEMPLATE_KEY]: _dropped, ...rest } = document;
  return rest;
};

export const templateFor = <T extends TemplateSchema>(
  templates: T[],
  item: Record<string, unknown>
): T | undefined =>
  templates.find((template) => template.name === item[TEMPLATE_KEY]);

export const fieldsOf = (node: FieldSchema): FieldSchema[] | undefined =>
  'fields' in node && Array.isArray(node.fields) ? node.fields : undefined;

// A value naming no known template has no fieldset.
export const fieldsetOf = (
  node: FieldSchema,
  value: unknown
): FieldSchema[] | undefined => {
  const fields = fieldsOf(node);
  if (fields) return fields;
  if (node.templates && isRecord(value)) {
    return templateFor(node.templates, value)?.fields;
  }
  return undefined;
};

export const isFieldNode = (value: unknown): value is FieldSchema =>
  isRecord(value) && typeof value.type === 'string';

// `FieldSchema` does not declare `of`; only the array plugin owns that key.
export const scalarItemOf = (node: FieldSchema): FieldSchema | undefined =>
  'of' in node && isFieldNode(node.of) ? node.of : undefined;

// A value nested under a node, read either as one value with `field` (an `of`
// item) or as an object with `fields`. `index` is set for an item of a list.
export type NestedValue = { index?: number; value: unknown } & (
  | { field: FieldSchema }
  | { fields: FieldSchema[] }
);

// The walks that read values (references, validation) find a node's children
// here, read from its keys so core never names a field type: `fields`, the
// template an item names, or `of`. An item with no known fieldset, or an `of`
// value that is not a list, has no children.
export const nestedValuesOf = (
  node: FieldSchema,
  value: unknown
): NestedValue[] => {
  const scalar = scalarItemOf(node);
  if (Array.isArray(value)) {
    return value.flatMap((item, index): NestedValue[] => {
      if (scalar) return [{ index, value: item, field: scalar }];
      const fields = fieldsetOf(node, item);
      return fields ? [{ index, value: item, fields }] : [];
    });
  }
  if (scalar) return [];
  const fields = fieldsetOf(node, value);
  return fields ? [{ value, fields }] : [];
};

type ItemLabel = (item: TinaDocument) => unknown;

const itemLabelOf = (node: object): ItemLabel | undefined =>
  'itemLabel' in node && typeof node.itemLabel === 'function'
    ? (node.itemLabel as ItemLabel)
    : undefined;

// A throw or a result that is not a non-empty string is no heading.
export const customItemLabel = (
  node: object,
  item: TinaDocument
): string | undefined => {
  try {
    const label = itemLabelOf(node)?.(item);
    return typeof label === 'string' && label !== '' ? label : undefined;
  } catch {
    return undefined;
  }
};

export const templateTitle = (template: TemplateSchema): string =>
  template.label ?? template.name;

// What an item of a list of objects is called: its `itemLabel`, else its
// template's label, else its position.
export const itemHeadingOf = (
  node: FieldSchema,
  item: unknown,
  index: number
): string => {
  if (!isRecord(item)) return `Item ${index + 1} is not an object`;
  if (!node.templates) {
    return customItemLabel(node, item) ?? `Item ${index + 1}`;
  }
  const template = templateFor(node.templates, item);
  if (template) {
    return customItemLabel(template, item) ?? templateTitle(template);
  }
  const name = item[TEMPLATE_KEY];
  return name === undefined
    ? 'Block with no template'
    : `Unknown block "${String(name)}"`;
};

/** Every fieldset of a collection: its `fields`, or one list per template. */
export const fieldsetsOf = (collection: CollectionSchema): FieldSchema[][] =>
  collection.templates
    ? collection.templates.map((template) => template.fields)
    : [collection.fields];

const shapesByCollection = new WeakMap<
  CollectionSchema,
  Map<string, DocumentShape>
>();

const hasFields = (
  collection: CollectionSchema
): collection is Extract<CollectionSchema, { fields: FieldSchema[] }> =>
  collection.fields !== undefined;

/**
 * The fields of one document. A `fields` collection is its own shape. A
 * `templates` collection gives the named template, or `undefined` for a
 * missing or unknown name. The result is the same object on every call, so
 * a form can memoize on it.
 */
export const documentShapeOf = (
  collection: CollectionSchema,
  templateName?: unknown
): DocumentShape | undefined => {
  if (hasFields(collection)) return collection;
  const { templates } = collection;
  if (typeof templateName !== 'string') return undefined;
  let byName = shapesByCollection.get(collection);
  if (!byName) {
    byName = new Map();
    shapesByCollection.set(collection, byName);
  }
  const cached = byName.get(templateName);
  if (cached) return cached;
  const template = templates.find(
    (candidate) => candidate.name === templateName
  );
  if (!template) return undefined;
  const { templates: _templates, fields: _fields, ...base } = collection;
  const shape = { ...base, fields: template.fields, template: template.name };
  byName.set(templateName, shape);
  return shape;
};
