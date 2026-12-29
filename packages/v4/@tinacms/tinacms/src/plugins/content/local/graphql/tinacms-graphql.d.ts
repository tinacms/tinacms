declare module '@tinacms/graphql' {
  import type { parseMDX } from '@tinacms/mdx';
  import type { AbstractLevel } from 'abstract-level';

  export type Level = AbstractLevel<
    Buffer | Uint8Array | string,
    string,
    Record<string, unknown>
  >;

  export class FilesystemBridge {
    constructor(rootPath: string, outputPath?: string);
    glob(pattern: string, extension: string): Promise<string[]>;
    get(filepath: string): Promise<string>;
  }

  export interface Database {
    indexContent(args: {
      graphQLSchema: unknown;
      tinaSchema: unknown;
      lookup?: object;
    }): Promise<unknown>;
    indexContentByPaths(documentPaths: string[]): Promise<void>;
    deleteContentByPaths(documentPaths: string[]): Promise<void>;
    deleteIndexEntriesForPaths(documentPaths: string[]): Promise<void>;
  }

  type SchemaField =
    | (Parameters<typeof parseMDX>[1] & { type: 'rich-text'; isBody?: boolean })
    | { type: 'other'; isBody?: boolean };

  export interface TinaSchema {
    getCollection(name: string): {
      fields?: SchemaField[];
      templates?: Array<{ name: string; fields: SchemaField[] }>;
    };
  }

  export function createDatabaseInternal(config: {
    bridge: FilesystemBridge;
    level: Level;
    tinaDirectory?: string;
  }): Database;

  export function loadTinaLock(
    input: unknown
  ): Promise<{ schema: object; graphql: object; lookup: object }>;

  export function buildV4GraphQL(collections: readonly unknown[]): Promise<{
    graphQLSchema: unknown;
    tinaSchema: TinaSchema;
    lookup: object;
  }>;

  export interface GraphQLResult {
    data?: Record<string, unknown> | null;
    errors?: Array<{ message: string }>;
  }

  export function resolve(args: {
    database: Database;
    query: string;
    variables: object;
    verbose?: boolean;
  }): Promise<GraphQLResult>;
}
