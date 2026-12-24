import type {
  Collection,
  Schema,
  Template as TinaTemplate,
} from '@tinacms/schema-tools';

import { buildDotTinaFiles } from './build';

export type {
  CreateDatabase,
  DatabaseArgs,
  GitProvider,
  OnDeleteCallback,
  OnPutCallback,
  QueryOptions,
} from './database';
export {
  createDatabase,
  createDatabaseInternal,
  createLocalDatabase,
  Database,
} from './database';
export type { Level } from './database/level';
export { TinaLevelClient } from './level/tinaLevel';
export { resolve } from './resolve';
export { transformDocumentIntoPayload } from './resolver';
export * from './resolver/error';

import type { Config } from '@tinacms/schema-tools';

export * from './auth/utils';
export { buildV4GraphQL } from './build-v4-graphql';
export {
  loadAndParseWithAliases,
  parseFile,
  scanAllContent,
  scanContentByPaths,
  stringifyFile,
  transformDocument,
} from './database/util';
export { getChangedFiles, getSha, shaExists } from './git';
export { loadTinaLock, needsSchemaBuild } from './load-tina-lock';
export { createSchema } from './schema/createSchema';
export { assertShape, sequential } from './util';
export { buildDotTinaFiles };

export type DummyType = unknown;

// TODO: Can we just remove this or rename buildDotFiles. Having a wrapper function is confusing.
export const buildSchema = async (config: Config, flags?: string[]) => {
  return buildDotTinaFiles({
    config,
    flags,
  });
};

export type TinaSchema = Schema;
export type { Bridge } from './database/bridge';

// Bridge exports
export {
  AuditFileSystemBridge,
  FilesystemBridge,
} from './database/bridge/filesystem';
export { IsomorphicBridge } from './database/bridge/isomorphic';
export type { Collection, Schema, TinaTemplate };
