import {
  ANCHOR_KEY,
  type AnchorData,
  anchorKeyOf,
  anchorKindOf,
  carriedDataOf,
  type RichTextNode,
  type RichTextValue,
  withCarriedData,
  withoutCarriedData,
} from '@tinacms/rich-text';
import { fieldsetOf, nestedValuesOf } from '../../../core/schema/children';
import type { FieldSchema, TemplateSchema } from '../../../core/schema/types';
import { isRecord } from '../../../utils/is-record';
import { IMAGE_FIELD_TYPE } from '../image/image-field.schema';
import { STRING_FIELD_TYPE } from '../string/string-field.schema';
import { RICH_TEXT_FIELD_TYPE } from './rich-text-field.type';

// ADR-009 §5: every embed and picture in a rich-text value is an anchor. The
// tree holds its key; the data lives beside `children` under that key.

const isRichTextRoot = (value: unknown): value is RichTextValue =>
  isRecord(value) && value.type === 'root' && Array.isArray(value.children);

export const PICTURE_LABEL = 'Picture';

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

/** The fields of an anchor's level: its template's fields, or the picture's fieldset. */
export const fieldsOfAnchor = (
  node: FieldSchema,
  anchor: RichTextNode
): { label: string; fields: FieldSchema[] } | undefined => {
  const kind = anchorKindOf(anchor);
  if (!kind) return undefined;
  if (kind.kind === 'picture') {
    return { label: PICTURE_LABEL, fields: PICTURE_FIELDS };
  }
  const template = templateNamed(node, kind.template);
  if (!template) return undefined;
  return { label: template.label ?? template.name, fields: template.fields };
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

/** Every anchor in the tree, depth-first, in document order. */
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

/** The keys of the anchors in the tree, in document order. */
export const liveAnchorKeys = (value: RichTextValue): string[] =>
  anchorsIn(value).flatMap((anchor) => {
    const key = anchorKeyOf(anchor);
    return key === undefined ? [] : [key];
  });

/** Every entry key the value holds, live or orphan. */
export const entryKeysOf = (value: RichTextValue): string[] =>
  Object.keys(value).filter((key) => key !== 'type' && key !== 'children');

// Rich text anywhere inside a template's fields: directly, or in an object or a list.
const mapNestedRichText = (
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

const anchorFields = (node: FieldSchema, anchor: RichTextNode): FieldSchema[] =>
  fieldsOfAnchor(node, anchor)?.fields ?? [];

/**
 * Moves every anchor's data out of the tree into an entry beside `children`.
 * Keys come from document order (`anchor-0`, `anchor-1`, …), so two splits of
 * the same source give the same keys. Rich text inside an embed splits too.
 */
export const splitAnchors = (
  value: RichTextValue,
  node: FieldSchema
): RichTextValue => {
  const entries: Record<string, AnchorData> = {};
  let next = 0;
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const key = `anchor-${next++}`;
    const carried = carriedDataOf(child) ?? {};
    entries[key] = mapNestedRichText(
      anchorFields(node, child),
      carried,
      splitAnchors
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
  node: FieldSchema
): RichTextValue => {
  const children = mapChildren(value.children, (child) => {
    if (!anchorKindOf(child)) return child;
    const key = anchorKeyOf(child);
    const entry = key === undefined ? undefined : value[key];
    const data = isRecord(entry) ? entry : carriedDataOf(child);
    if (data === undefined) {
      const { [ANCHOR_KEY]: _key, ...rest } = child;
      return rest as RichTextNode;
    }
    return withCarriedData(
      child,
      mapNestedRichText(anchorFields(node, child), data, foldAnchors)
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

/** The level of the live anchor with this key. `undefined` for an orphan, or an unknown template. */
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

// The codec writes an embed's props through its template. A pasted embed whose
// template this field lacks gets a stand-in, typed from its props, so its props
// reach the file unchanged.
type StandInField = FieldSchema & { list?: boolean; fields?: FieldSchema[] };

const standInField = (name: string, value: unknown): StandInField => {
  if (typeof value === 'number') return { type: 'number', name };
  if (typeof value === 'boolean') return { type: 'boolean', name };
  if (Array.isArray(value)) return { type: 'string', name, list: true };
  if (isRecord(value)) return { type: 'object', name, fields: [] };
  return { type: 'string', name };
};

/** The field with a stand-in template for each embed in `value` that names no template of it. */
export const withStandInTemplates = (
  value: RichTextValue,
  node: FieldSchema
): FieldSchema => {
  const standIns = new Map<string, TemplateSchema>();
  for (const anchor of anchorsIn(value)) {
    const kind = anchorKindOf(anchor);
    if (kind?.kind !== 'embed' || templateNamed(node, kind.template)) continue;
    if (standIns.has(kind.template)) continue;
    const props = isRecord(anchor.props) ? anchor.props : {};
    standIns.set(kind.template, {
      name: kind.template,
      fields: Object.entries(props).map(([name, prop]) =>
        standInField(name, prop)
      ),
    });
  }
  if (standIns.size === 0) return node;
  return { ...node, templates: [...templatesOf(node), ...standIns.values()] };
};
