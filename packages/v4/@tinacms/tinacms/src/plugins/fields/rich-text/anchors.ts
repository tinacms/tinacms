import {
  ANCHOR_KEY,
  type AnchorData,
  anchorKeyOf,
  anchorKindOf,
  carriedDataOf,
  EMBED_BLOCK_TYPE,
  EMBED_INLINE_TYPE,
  type RichTextNode,
  type RichTextValue,
  unknownEmbedSourceOf,
  withCarriedData,
  withoutCarriedData,
} from '@tinacms/rich-text';
import type { FieldTransformContext } from '../../../core/field/contract';
import {
  fieldsetOf,
  nestedValuesOf,
  scalarItemOf,
} from '../../../core/schema/children';
import type { FieldSchema, TemplateSchema } from '../../../core/schema/types';
import { isRecord } from '../../../utils/is-record';
import { ARRAY_FIELD_TYPE } from '../array/array-field.schema';
import { IMAGE_FIELD_TYPE } from '../image/image-field.schema';
import { STRING_FIELD_TYPE } from '../string/string-field.schema';
import { RICH_TEXT_FIELD_TYPE } from './rich-text-field.type';

// ADR-009 §5: every embed and picture in a rich-text value is an anchor. The
// tree holds its key; the data lives beside `children` under that key.

const isRichTextRoot = (value: unknown): value is RichTextValue =>
  isRecord(value) && value.type === 'root' && Array.isArray(value.children);

const PICTURE_LABEL = 'Picture';

export const PICTURE_FIELDS: FieldSchema[] = [
  { type: IMAGE_FIELD_TYPE, name: 'url', label: 'Image' },
  { type: STRING_FIELD_TYPE, name: 'caption', label: 'Caption' },
  { type: STRING_FIELD_TYPE, name: 'alt', label: 'Alt' },
];

const templatesOf = (node: FieldSchema): TemplateSchema[] =>
  node.templates ?? [];

export const templateNamed = (
  node: FieldSchema,
  name: string
): TemplateSchema | undefined =>
  templatesOf(node).find((template) => template.name === name);

const fieldsOfAnchor = (
  node: FieldSchema,
  anchor: RichTextNode
): { label: string; fields: FieldSchema[] } | undefined => {
  const kind = anchorKindOf(anchor);
  if (!kind) return undefined;
  if (kind.kind === 'picture') {
    return { label: PICTURE_LABEL, fields: PICTURE_FIELDS };
  }
  if (unknownEmbedSourceOf(anchor) !== undefined) return undefined;
  const template = templateNamed(node, kind.template);
  if (!template) return undefined;
  return { label: template.label ?? template.name, fields: template.fields };
};

const RAW_TYPES: Record<string, string> = {
  [EMBED_BLOCK_TYPE]: 'html',
  [EMBED_INLINE_TYPE]: 'html_inline',
};

// An unknown embed writes its source as the raw HTML it was read as, in every
// format, before any codec runs.
const asRawSource = (anchor: RichTextNode): RichTextNode | undefined => {
  const source = unknownEmbedSourceOf(anchor);
  const type = RAW_TYPES[anchor.type];
  if (source === undefined || type === undefined) return undefined;
  return { type, value: source, children: [{ type: 'text', text: '' }] };
};

const mapChildren = (
  nodes: readonly RichTextNode[],
  visit: (node: RichTextNode) => RichTextNode
): RichTextNode[] =>
  nodes.map((node) => {
    const visited = visit(node);
    if (!Array.isArray(visited.children) || anchorKindOf(visited)) {
      return visited;
    }
    return {
      ...visited,
      children: mapChildren(visited.children as RichTextNode[], visit),
    };
  });

export const anchorsIn = (value: RichTextValue): RichTextNode[] => {
  const found: RichTextNode[] = [];
  const walk = (nodes: readonly unknown[]) => {
    for (const node of nodes) {
      if (!isRecord(node)) continue;
      if (anchorKindOf(node)) {
        found.push(node as RichTextNode);
        continue;
      }
      if (Array.isArray(node.children)) walk(node.children);
    }
  };
  walk(value.children);
  return found;
};

export const liveAnchorKeys = (value: RichTextValue): string[] =>
  anchorsIn(value).flatMap((anchor) => {
    const key = anchorKeyOf(anchor);
    return key === undefined ? [] : [key];
  });

export const entryKeysOf = (value: RichTextValue): string[] =>
  Object.keys(value).filter((key) => key !== 'type' && key !== 'children');

// Rich text anywhere inside a template's fields: directly, or in an object or a list.
export const mapNestedRichText = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  map: (value: RichTextValue, node: FieldSchema) => RichTextValue
): AnchorData => {
  let changed = false;
  const next: AnchorData = { ...data };
  for (const field of fields) {
    const value = data[field.name];
    if (value === undefined) continue;
    const mapped = mapFieldValue(field, value, map);
    if (mapped !== value) {
      next[field.name] = mapped;
      changed = true;
    }
  }
  return changed ? next : data;
};

const mapFieldValue = (
  field: FieldSchema,
  value: unknown,
  map: (value: RichTextValue, node: FieldSchema) => RichTextValue
): unknown => {
  if (field.type === RICH_TEXT_FIELD_TYPE) {
    return isRichTextRoot(value) ? map(value, field) : value;
  }
  const nested = nestedValuesOf(field, value);
  if (nested.length === 0) return value;
  if (Array.isArray(value)) {
    return value.map((item) => {
      const fields = fieldsetOf(field, item);
      return fields && isRecord(item)
        ? mapNestedRichText(fields, item, map)
        : item;
    });
  }
  const fields = fieldsetOf(field, value);
  return fields && isRecord(value)
    ? mapNestedRichText(fields, value, map)
    : value;
};

const isBlocksList = (field: FieldSchema) =>
  field.type === ARRAY_FIELD_TYPE && field.templates !== undefined;

const fieldsHoldBlocks = (
  fields: readonly FieldSchema[],
  data: AnchorData
): boolean =>
  fields.some((field) => {
    const value = data[field.name];
    if (value === undefined) return false;
    if (isBlocksList(field)) return Array.isArray(value) && value.length > 0;
    if (field.type === RICH_TEXT_FIELD_TYPE) {
      return isRichTextRoot(value) && holdsBlocksData(value, field);
    }
    return nestedValuesOf(field, value).some(
      (nested) =>
        'fields' in nested &&
        isRecord(nested.value) &&
        fieldsHoldBlocks(nested.fields, nested.value)
    );
  });

/**
 * Whether a folded value has an embed whose props hold a non-empty blocks
 * list. The codec cannot write one, so the write path refuses it. An empty or
 * absent list writes as nothing and still saves.
 */
export const holdsBlocksData = (
  value: RichTextValue,
  node: FieldSchema
): boolean =>
  anchorsIn(value).some((anchor) => {
    const template = fieldsOfAnchor(node, anchor);
    return (
      template !== undefined &&
      isRecord(anchor.props) &&
      fieldsHoldBlocks(template.fields, anchor.props)
    );
  });

/**
 * Reads a source with the plain shape, so an embed with an empty or absent
 * blocks list opens as a card. A source that already holds a filled blocks
 * list reads again with the write shape, which the codec cannot read: the body
 * stays raw source and Save writes it back unchanged, as before embeds opened.
 */
export const readKeepingBlocks = (
  read: (options: { forWrite: boolean }) => RichTextValue,
  node: FieldSchema
): RichTextValue => {
  const value = read({ forWrite: false });
  return holdsBlocksData(value, node) ? read({ forWrite: true }) : value;
};

const anchorFields = (node: FieldSchema, anchor: RichTextNode): FieldSchema[] =>
  fieldsOfAnchor(node, anchor)?.fields ?? [];

// A level's fields read and write like top-level ones: through their
// descriptor's `parse` and `serialize`, at every depth. Rich text inside a
// level holds a tree, not source, so it splits and folds instead.
const levelContext = (
  context: FieldTransformContext
): FieldTransformContext => {
  const registry = new Map(context.registry);
  const level = { ...context, registry };
  const richText = registry.get(RICH_TEXT_FIELD_TYPE);
  if (richText) {
    registry.set(RICH_TEXT_FIELD_TYPE, {
      ...richText,
      defaultValue: undefined,
      parse: (value, node) =>
        isRichTextRoot(value) ? splitAnchors(value, node, level) : value,
      serialize: (value, node) =>
        isRichTextRoot(value) ? foldAnchors(value, node, level) : value,
    });
  }
  return level;
};

// A compound field's `parse` and `serialize` visit only the fields its schema
// declares. A file that holds other keys keeps them, and one that never wrote
// a declared field does not gain it. On `parse` the result has the source's
// keys. On `serialize` a key the schema does not declare comes back from the
// source, unless it was cleared (null).
const alignToSource = (
  converted: unknown,
  source: unknown,
  direction: 'parse' | 'serialize'
): unknown => {
  if (Array.isArray(converted) && Array.isArray(source)) {
    return converted.map((item, index) =>
      index < source.length
        ? alignToSource(item, source[index], direction)
        : item
    );
  }
  if (
    !isRecord(converted) ||
    !isRecord(source) ||
    isRichTextRoot(converted) ||
    isRichTextRoot(source)
  ) {
    return converted;
  }
  const aligned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(converted)) {
    if (direction === 'parse' && !(key in source)) continue;
    aligned[key] =
      key in source ? alignToSource(value, source[key], direction) : value;
  }
  for (const [key, value] of Object.entries(source)) {
    if (!(key in aligned) && (direction === 'parse' || value != null)) {
      aligned[key] = value;
    }
  }
  return aligned;
};

// A cleared item of a list (null) has no source text, so a write leaves it
// out and keeps the other items.
const withoutClearedItems = (node: FieldSchema, value: unknown): unknown => {
  if (Array.isArray(value)) {
    if (scalarItemOf(node)) return value.filter((item) => item != null);
    return value.map((item) => withoutClearedItemsIn(node, item));
  }
  return withoutClearedItemsIn(node, value);
};

const withoutClearedItemsIn = (node: FieldSchema, item: unknown): unknown => {
  const fields = fieldsetOf(node, item);
  if (!fields || !isRecord(item)) return item;
  const next: Record<string, unknown> = { ...item };
  for (const field of fields) {
    if (field.name in item) {
      next[field.name] = withoutClearedItems(field, item[field.name]);
    }
  }
  return next;
};

const convertLevel = (
  fields: readonly FieldSchema[],
  data: AnchorData,
  context: FieldTransformContext,
  direction: 'parse' | 'serialize'
): AnchorData => {
  const level = levelContext(context);
  const next: AnchorData = { ...data };
  for (const field of fields) {
    const raw = data[field.name];
    const value =
      direction === 'serialize' ? withoutClearedItems(field, raw) : raw;
    if (value === undefined) continue;
    if (value === null && direction === 'serialize') {
      delete next[field.name];
      continue;
    }
    next[field.name] = value;
    const convert = level.registry.get(field.type)?.[direction];
    if (!convert) continue;
    const converted = convert(value, field, level);
    if (converted === undefined) {
      delete next[field.name];
    } else {
      next[field.name] = alignToSource(converted, value, direction);
    }
  }
  return next;
};

/**
 * Moves every anchor's data out of the tree into an entry beside `children`.
 * Keys come from document order (`anchor-0`, `anchor-1`, …), so two splits of
 * the same source give the same keys. Rich text inside an embed splits too.
 */
export const splitAnchors = (
  value: RichTextValue,
  node: FieldSchema,
  context: FieldTransformContext
): RichTextValue => {
  const entries: Record<string, AnchorData> = {};
  let next = 0;
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const key = `anchor-${next++}`;
    const carried = carriedDataOf(child) ?? {};
    entries[key] = convertLevel(
      anchorFields(node, child),
      carried,
      context,
      'parse'
    );
    return { ...withoutCarriedData(child), [ANCHOR_KEY]: key };
  });
  return { type: 'root', children, ...entries };
};

/**
 * Folds each live anchor's entry back into its node, and drops orphan
 * entries and anchor keys. The result is the shape the codec reads.
 */
export const foldAnchors = (
  value: RichTextValue,
  node: FieldSchema,
  context: FieldTransformContext
): RichTextValue => {
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const raw = asRawSource(child);
    if (raw) return raw;
    const key = anchorKeyOf(child);
    const entry = key === undefined ? undefined : value[key];
    // An embed with no entry still writes `props`: the codec throws without it.
    const data = isRecord(entry)
      ? entry
      : (carriedDataOf(child) ??
        (anchorKindOf(child)?.kind === 'embed' ? {} : undefined));
    if (data === undefined) {
      const { [ANCHOR_KEY]: _key, ...rest } = child;
      return rest as RichTextNode;
    }
    return withCarriedData(
      child,
      convertLevel(anchorFields(node, child), data, context, 'serialize')
    );
  });
  return { type: 'root', children };
};

const anchorWithKey = (
  value: RichTextValue,
  key: string
): { anchor: RichTextNode; order: number } | undefined => {
  const anchors = anchorsIn(value);
  const order = anchors.findIndex((anchor) => anchorKeyOf(anchor) === key);
  const anchor = anchors[order];
  return anchor ? { anchor, order } : undefined;
};

// `undefined` for an orphan, or an embed whose template the field lacks.
export const resolveAnchor = (
  value: unknown,
  node: FieldSchema,
  key: string
): { label: string; fields: FieldSchema[]; order: number } | undefined => {
  if (!isRichTextRoot(value)) return undefined;
  const found = anchorWithKey(value, key);
  if (!found) return undefined;
  const level = fieldsOfAnchor(node, found.anchor);
  return level ? { ...level, order: found.order } : undefined;
};
