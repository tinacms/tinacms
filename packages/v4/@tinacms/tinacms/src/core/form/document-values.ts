import type { FieldTransformContext } from '../field/contract';
import { nestedValuesOf } from '../schema/children';
import type { FieldSchema, TinaDocument } from '../schema/types';
import { isRecord } from '../../utils/is-record';

const valueOf = (
  node: FieldSchema,
  value: unknown,
  context: FieldTransformContext
): unknown => {
  const toDocumentValue = context.registry.get(node.type)?.toDocumentValue;
  if (toDocumentValue) return toDocumentValue(value, node, context);
  const nested = nestedValuesOf(node, value);
  if (nested.length === 0) return value;
  const mapNested = (item: unknown, fields: FieldSchema[]) =>
    isRecord(item) ? documentValuesOf(item, fields, context) : item;
  if (Array.isArray(value)) {
    return value.map((item, index) => {
      const entry = nested.find((candidate) => candidate.index === index);
      if (!entry) return item;
      return 'fields' in entry
        ? mapNested(item, entry.fields)
        : valueOf(entry.field, item, context);
    });
  }
  const [entry] = nested;
  return entry && 'fields' in entry ? mapNested(value, entry.fields) : value;
};

/**
 * The document the form values stand for, at any depth: a field whose form
 * value holds more than the document does (`toDocumentValue`) gives its
 * document value. The preview reads this, never the raw form values.
 */
export const documentValuesOf = (
  values: TinaDocument,
  fields: readonly FieldSchema[],
  context: FieldTransformContext
): TinaDocument => {
  const out: TinaDocument = { ...values };
  for (const node of fields) {
    if (!(node.name in values)) continue;
    out[node.name] = valueOf(node, values[node.name], context);
  }
  return out;
};
