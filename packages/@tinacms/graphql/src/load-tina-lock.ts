import type { Schema } from '@tinacms/schema-tools';
import type { DocumentNode } from 'graphql';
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
  // Preserve legacy metadata and pre-generated definitions exactly. The
  // indexer still validates the GraphQL document before indexing.
  legacyLock.parse(input);
  return input as IndexableLock;
}
