import type { FieldDescriptor, FieldTransformContext } from '../field/contract';
import { TEMPLATE_KEY } from '../schema/children';
import type { DocumentShape, FieldSchema, TinaDocument } from '../schema/types';
import { hideStoredItemMarks, markStoredItems } from './stored-items';

/**
 * The value a field holds when the file does not state it. `absentValue` wins
 * when the descriptor declares one — including when it returns `null`. An
 * unstated object subfield holds `null`, never the descriptor default, so a
 * save writes back only the keys the file stated. Top-level and array-item
 * fields keep the descriptor default, and a new item's seed fills it
 * (ADR-029).
 */
const absentFieldValue = (
  node: FieldSchema,
  descriptor: FieldDescriptor | undefined,
  context: FieldTransformContext,
  holdAbsentAsNull: boolean
): unknown => {
  if (descriptor?.absentValue !== undefined) {
    const absent = descriptor.absentValue(node, context);
    if (absent !== undefined) return absent;
  }
  return holdAbsentAsNull && context.seeding !== true
    ? null
    : (descriptor?.defaultValue ?? null);
};

export const ingestDocument = (
  storedDocument: TinaDocument | undefined,
  fields: FieldSchema[],
  context: FieldTransformContext,
  holdAbsentAsNull = false
): TinaDocument => {
  const { registry } = context;
  const values: TinaDocument = {};
  for (const node of fields) {
    const descriptor = registry.get(node.type);
    const stored = storedDocument?.[node.name];
    if (stored === undefined) {
      values[node.name] = absentFieldValue(
        node,
        descriptor,
        context,
        holdAbsentAsNull
      );
      continue;
    }
    const parsed = descriptor?.parse
      ? descriptor.parse(stored, node, context)
      : stored;
    values[node.name] = parsed ?? null;
  }
  return values;
};

export const digestDocument = (
  values: TinaDocument | undefined,
  fields: FieldSchema[],
  context: FieldTransformContext
): TinaDocument => {
  const { registry } = context;
  const reconstructedDocument: TinaDocument = {};
  for (const node of fields) {
    const value = values?.[node.name];
    if (value == null) continue;
    const descriptor = registry.get(node.type);
    const serialized = descriptor?.serialize
      ? descriptor.serialize(value, node, context)
      : value;
    if (serialized !== undefined) {
      reconstructedDocument[node.name] = serialized;
    }
  }
  return reconstructedDocument;
};

/** `revision` marks each list item with its place in that version of the document. */
export const ingestShape = (
  storedDocument: TinaDocument | undefined,
  shape: DocumentShape,
  context: FieldTransformContext,
  revision?: string
): TinaDocument => {
  const ingested = ingestDocument(storedDocument, shape.fields, context);
  const values =
    revision === undefined
      ? ingested
      : markStoredItems(ingested, shape.fields, revision);
  return shape.template === undefined
    ? values
    : { [TEMPLATE_KEY]: shape.template, ...values };
};

export const digestShape = (
  values: TinaDocument | undefined,
  shape: DocumentShape,
  context: FieldTransformContext
): TinaDocument => {
  const document = hideStoredItemMarks(
    digestDocument(values, shape.fields, context)
  );
  return shape.template === undefined
    ? document
    : { [TEMPLATE_KEY]: shape.template, ...document };
};

export const ingestObject = (
  stored: TinaDocument,
  fields: FieldSchema[],
  context: FieldTransformContext,
  holdAbsentAsNull = false
): TinaDocument => ({
  ...stored,
  ...ingestDocument(stored, fields, context, holdAbsentAsNull),
});

export const digestObject = (
  values: TinaDocument,
  fields: FieldSchema[],
  context: FieldTransformContext
): TinaDocument => {
  const digested = digestDocument(values, fields, context);
  const declared = new Set(fields.map((node) => node.name));
  const kept = Object.entries(values).filter(
    ([key]) => !declared.has(key) || key in digested
  );
  return { ...Object.fromEntries(kept), ...digested };
};
