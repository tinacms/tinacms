import { isRecord } from '../../utils/is-record';
import type { FieldTransformContext } from '../field/contract';
import { nestedValuesOf } from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';

import { visibleObject } from './absent';
import { withoutStoredItemMark, withoutStoredItemMarks } from './stored-items';

type Audience = 'preview' | 'validation';

const valueOf = (
  node: FieldSchema,
  value: unknown,
  context: FieldTransformContext,
  audience: Audience
): unknown => {
  const toDocumentValue = context.registry.get(node.type)?.toDocumentValue;
  if (audience === 'preview' && toDocumentValue)
    return toDocumentValue(value, node, context);
  const nested = nestedValuesOf(node, value);
  if (nested.length === 0) {
    return Array.isArray(value) ? withoutStoredItemMarks(value) : value;
  }
  const mapNested = (item: unknown, fields: FieldSchema[]) =>
    isRecord(item)
      ? visibleObject(
          documentValuesOf(item, fields, context, audience),
          fields,
          context.registry
        )
      : item;
  if (Array.isArray(value)) {
    const entries = new Map(nested.map((entry) => [entry.index, entry]));
    return value.map((item, index) => {
      const entry = entries.get(index);
      if (!entry) return withoutStoredItemMarks(item);
      return 'fields' in entry
        ? mapNested(withoutStoredItemMark(item), entry.fields)
        : valueOf(entry.field, item, context, audience);
    });
  }
  const [entry] = nested;
  return entry && 'fields' in entry ? mapNested(value, entry.fields) : value;
};

// Both consumers omit internal object markers. Validators need the field's
// editable value, while preview also folds rich-text anchors into the tree.
export const documentValuesOf = (
  values: TinaDocument,
  fields: readonly FieldSchema[],
  context: FieldTransformContext,
  audience: Audience = 'preview'
): TinaDocument => {
  const out: TinaDocument = { ...values };
  for (const node of fields) {
    if (!(node.name in values)) continue;
    const value = valueOf(node, values[node.name], context, audience);
    if (value === undefined) delete out[node.name];
    else out[node.name] = value;
  }
  return out;
};
