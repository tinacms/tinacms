import type { FieldTransformContext } from '../field/contract';
import { TEMPLATE_KEY } from '../schema/children';
import type {
  DocumentShape,
  FieldSchema,
  TinaDocument,
} from '../schema/types';

export const ingestDocument = (
  storedDocument: TinaDocument | undefined,
  fields: FieldSchema[],
  context: FieldTransformContext
): TinaDocument => {
  const { registry } = context;
  const values: TinaDocument = {};
  for (const node of fields) {
    const descriptor = registry.get(node.type);
    const stored = storedDocument?.[node.name];
    if (stored === undefined) {
      values[node.name] = descriptor?.defaultValue ?? null;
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
    reconstructedDocument[node.name] = descriptor?.serialize
      ? descriptor.serialize(value, node, context)
      : value;
  }
  return reconstructedDocument;
};

/** The whole-document ingest: puts `_template` first when the shape has one. */
export const ingestShape = (
  storedDocument: TinaDocument | undefined,
  shape: DocumentShape,
  context: FieldTransformContext
): TinaDocument => {
  const values = ingestDocument(storedDocument, shape.fields, context);
  return shape.template === undefined
    ? values
    : { [TEMPLATE_KEY]: shape.template, ...values };
};

/** The whole-document digest: puts `_template` first when the shape has one. */
export const digestShape = (
  values: TinaDocument | undefined,
  shape: DocumentShape,
  context: FieldTransformContext
): TinaDocument => {
  const document = digestDocument(values, shape.fields, context);
  return shape.template === undefined
    ? document
    : { [TEMPLATE_KEY]: shape.template, ...document };
};
