import type { Schema } from '@tinacms/schema-tools';
import {
  assertValidSchema,
  buildASTSchema,
  getNamedType,
  isInputObjectType,
  isObjectType,
  isUnionType,
  type DocumentNode,
} from 'graphql';
import { NAMER } from './ast-builder';
import { z } from 'zod';
import { buildV4GraphQL } from './build-v4-graphql';
import type { LookupMapType } from './database';

type IndexableLock = {
  schema: Schema<true> & {
    version?: Record<string, string>;
    meta?: { flags?: string[] };
  };
  graphql: DocumentNode;
  lookup: Record<string, LookupMapType>;
};

const v4Lock = z.object({
  version: z.literal(5),
  schema: z.object({ collections: z.array(z.unknown()).min(1) }),
  primitives: z.record(z.literal(1)),
  graphql: z.never().optional(),
  lookup: z.never().optional(),
});

const legacyLock = z.object({
  schema: z.object({ collections: z.array(z.unknown()) }),
  graphql: z.object({
    kind: z.literal('Document'),
    definitions: z.array(z.unknown()),
  }),
  lookup: z.record(z.unknown()),
});

/** Select the schema builder before validating a versioned lock. */
export function needsSchemaBuild(input: unknown): boolean {
  return (
    typeof input === 'object' &&
    input !== null &&
    ('version' in input || 'primitives' in input)
  );
}

/** Read a committed lock without executing the project's configuration. */
export async function loadTinaLock(input: unknown): Promise<IndexableLock> {
  if (needsSchemaBuild(input)) {
    const lock = v4Lock.parse(input);
    const { tinaSchema, graphQLSchema, lookup } = await buildV4GraphQL(
      lock.schema.collections,
      lock.primitives
    );
    return { schema: tinaSchema.schema, graphql: graphQLSchema, lookup };
  }
  legacyLock.parse(input);
  const legacy = input as IndexableLock;
  const schema = buildASTSchema(legacy.graphql);
  assertValidSchema(schema);
  const fields = schema.getQueryType()!.getFields();
  function check(
    type: string,
    kind: LookupMapType['resolveType'],
    collection?: string
  ) {
    const entry = legacy.lookup[type];
    if (
      !type ||
      !entry ||
      entry.type !== type ||
      entry.resolveType !== kind ||
      (collection &&
        (!('collection' in entry) || entry.collection !== collection)) ||
      (entry.resolveType === 'multiCollectionDocumentList' &&
        !Array.isArray(entry.collections))
    )
      throw new Error(`Invalid lookup for ${type}`);
  }
  for (const { name, templates } of legacy.schema.collections) {
    const type = getNamedType(fields[name]?.type)?.name;
    check(type, templates ? 'unionData' : 'collectionDocument', name);
    const entry = legacy.lookup[type];
    const create = NAMER.createName([name]);
    if (
      entry.resolveType === 'collectionDocument' &&
      schema.getMutationType()?.getFields()[create] &&
      entry[create] !== 'create'
    )
      throw new Error(`Invalid lookup for ${type}`);
    if (
      entry.resolveType === 'unionData' &&
      templates.some(
        (t) =>
          entry.typeMap?.[t.name] !== NAMER.documentTypeName([name, t.name])
      )
    )
      throw new Error(`Invalid lookup for ${type}`);
    check(
      getNamedType(fields[name + 'Connection']?.type)?.name,
      'collectionDocumentList',
      name
    );
  }
  if (fields.node) check(getNamedType(fields.node.type).name, 'nodeDocument');
  if (fields.document)
    check(getNamedType(fields.document.type).name, 'multiCollectionDocument');
  for (const parent of Object.values(schema.getTypeMap())) {
    if (
      !isObjectType(parent) ||
      parent === schema.getQueryType() ||
      parent === schema.getMutationType()
    )
      continue;
    for (const field of Object.values(parent.getFields())) {
      const type = getNamedType(field.type);
      // Edge nodes are resolved by their connection, without a separate lookup.
      if (
        isUnionType(type) &&
        !(field.name === 'node' && parent.name.endsWith('ConnectionEdges'))
      ) {
        const documents = type
          .getTypes()
          .some((t) => t.getInterfaces().some((i) => i.name === 'Document'));
        check(type.name, documents ? 'multiCollectionDocument' : 'unionData');
        const entry = legacy.lookup[type.name];
        if (entry.resolveType === 'unionData') {
          const members = new Set(Object.values(entry.typeMap ?? {}));
          if (type.getTypes().some((t) => !members.has(t.name)))
            throw new Error(`Invalid lookup for ${type.name}`);
        }
      }
      if (
        isObjectType(type) &&
        type.getInterfaces().some((i) => i.name === 'Connection')
      ) {
        check(type.name, 'multiCollectionDocumentList');
        const filter = getNamedType(
          field.args.find((arg) => arg.name === 'filter')?.type
        );
        const entry = legacy.lookup[type.name];
        if (
          isInputObjectType(filter) &&
          entry.resolveType === 'multiCollectionDocumentList' &&
          Object.keys(filter.getFields()).some(
            (target) => !entry.collections.includes(target)
          )
        )
          throw new Error(`Invalid lookup for ${type.name}`);
      }
    }
  }
  return legacy;
}
