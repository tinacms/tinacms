import path from 'node:path';
import fs from 'fs-extra';
import type { DocumentNode } from 'graphql';
import { GraphQLError } from 'graphql';
import micromatch from 'micromatch';

import type {
  Collection,
  CollectionTemplateable,
  Schema,
  Template,
  TinaField,
  TinaSchema,
} from '@tinacms/schema-tools';
import sha from 'js-sha1';
import { set } from 'es-toolkit/compat';
import { FilesystemBridge, TinaLevelClient } from '..';
import { generatePasswordHash, mapUserFields } from '../auth/utils';
import { NotFoundError } from '../error';
import { TinaFetchError, TinaQueryError } from '../resolver/error';
import { createSchema } from '../schema/createSchema';
import { atob, btoa, get, lastItem, sequential } from '../util';
import { applyNameOverrides, replaceNameOverrides } from './alias-utils';
import type { Bridge } from './bridge';
import {
  type BinaryFilter,
  DEFAULT_COLLECTION_SORT_KEY,
  DEFAULT_NUMERIC_PAD,
  FOLDER_ROOT,
  FolderTreeBuilder,
  type IndexDefinition,
  OP,
  REFS_COLLECTIONS_SORT_KEY,
  REFS_PATH_FIELD,
  REFS_REFERENCE_FIELD,
  type TernaryFilter,
  coerceFilterChainOperands,
  makeFilter,
  makeFilterSuffixes,
  makeKeyForField,
  stringEscaper,
  makeFolderOpsForCollection,
  makeIndexOpsForDocument,
  makeIndexSublevel,
  makeRefOpsForDocument,
} from './datalayer';
import { folderRecords, makeDateSortedFolderRows } from './folder-date-sort';
import {
  ARRAY_ITEM_VALUE_SEPARATOR,
  type BatchOp,
  CONTENT_ROOT_PREFIX,
  DATE_ORDER_CURSOR_SUFFIX,
  type DelOp,
  INDEX_KEY_FIELD_SEPARATOR,
  type Level,
  LevelProxy,
  type PutOp,
  SUBLEVEL_OPTIONS,
} from './level';
import {
  getTemplateForFile,
  hasOwnProperty,
  loadAndParseWithAliases,
  indexRecord,
  normalizePath,
  partitionPathsByCollection,
  scanAllContent,
  scanContentByPaths,
  stringifyFile,
  transformDocument,
} from './util';

type IndexStatusEvent = {
  status: 'inprogress' | 'complete' | 'failed';
  error?: Error;
};
type IndexStatusCallback = (event: IndexStatusEvent) => Promise<void>;
export type OnPutCallback = (key: string, value: any) => Promise<void>;
export type OnDeleteCallback = (key: string) => Promise<void>;

export interface DatabaseArgs {
  bridge?: Bridge;
  level: Level;
  onPut?: (key: string, value: any) => Promise<void>;
  onDelete?: (key: string) => Promise<void>;
  tinaDirectory?: string;
  indexStatusCallback?: IndexStatusCallback;
  version?: boolean;
  namespace?: string;
  levelBatchSize?: number;
  authCollection?: AuthCollectionOptions;
}

export interface AuthCollectionOptions {
  /** Values of the uid field of users who can edit the auth collection. */
  admins?: string[];
  /**
   * Allow writes to the auth collection from calls that pass no ctxUser.
   * A null ctxUser means nobody is signed in, and is still refused.
   */
  allowUnauthenticatedWrites?: boolean;
}

export interface GitProvider {
  onPut: (key: string, value: string) => Promise<void>;
  onDelete: (key: string) => Promise<void>;
}

export type CreateDatabase = Omit<
  DatabaseArgs,
  'level' | 'onPut' | 'onDelete'
> & {
  databaseAdapter: Level;
  gitProvider: GitProvider;

  /**
   * @deprecated Use databaseAdapter instead
   */
  level?: Level;
  /**
   * @deprecated Use gitProvider instead
   */
  onPut?: OnPutCallback;
  /**
   * @deprecated Use gitProvider instead
   */
  onDelete?: OnDeleteCallback;
};

export type CreateLocalDatabaseArgs = Omit<DatabaseArgs, 'level'> & {
  port?: number;
  rootPath?: string;
};

const withUnauthenticatedWrites = (
  options: AuthCollectionOptions | undefined
): AuthCollectionOptions => ({
  ...options,
  allowUnauthenticatedWrites: options?.allowUnauthenticatedWrites ?? true,
});

export const createLocalDatabase = (config?: CreateLocalDatabaseArgs) => {
  const level = new TinaLevelClient(config?.port);
  level.openConnection();
  const fsBridge = new FilesystemBridge(config?.rootPath || process.cwd());
  return new Database({
    bridge: fsBridge,
    ...(config || {}),
    level,
    authCollection: withUnauthenticatedWrites(config?.authCollection),
  });
};

export const createDatabase = (config: CreateDatabase) => {
  if (config.onPut && config.onDelete) {
    console.warn(
      'onPut and onDelete are deprecated. Please use gitProvider.onPut and gitProvider.onDelete instead.'
    );
  }
  if (config.level) {
    console.warn('level is deprecated. Please use databaseAdapter instead.');
  }
  if (
    config.onPut &&
    config.onDelete &&
    config.level &&
    !config.databaseAdapter &&
    !config.gitProvider
  ) {
    // This is required for backwards compatibility
    return new Database({
      ...config,
      level: config.level,
    });
  }

  if (!config.gitProvider) {
    throw new Error(
      'createDatabase requires a gitProvider. Please provide a gitProvider.'
    );
  }

  if (!config.databaseAdapter) {
    throw new Error(
      'createDatabase requires a databaseAdapter. Please provide a databaseAdapter.'
    );
  }

  return new Database({
    ...config,
    bridge: config.bridge,
    level: config.databaseAdapter,
    onPut: config.gitProvider.onPut.bind(config.gitProvider),
    onDelete: config.gitProvider.onDelete.bind(config.gitProvider),
    namespace: config.namespace || 'tinacms',
  });
};

/**
 * Builds a database for CLI tooling and tests. It trusts requests without a
 * user, so do not use it for a public endpoint. Use `createDatabase` instead.
 */
export const createDatabaseInternal = (config: DatabaseArgs) => {
  return new Database({
    ...config,
    bridge: config.bridge,
    level: config.level,
    authCollection: withUnauthenticatedWrites(config.authCollection),
  });
};
const SYSTEM_FILES = ['_schema', '_graphql', '_lookup'];
const DEFAULT_LEVEL_BATCH_SIZE = 25;

/** Options for {@link Database.query} **/
export type QueryOptions = {
  fileExtension?: string;
  /* collection name */
  collection: string;
  /* filters to apply to the query */
  filterChain?: (BinaryFilter | TernaryFilter)[];
  templateFilters?: [string, (BinaryFilter | TernaryFilter)[]][];
  /* sort (either field or index) */
  sort?: string;
  /* limit results to first N items */
  first?: number;
  /* limit results to last N items */
  last?: number;
  /* specify cursor to start results at */
  after?: string;
  /* specify cursor to end results at */
  before?: string;
  /* folder to query */
  folder?: string;
};

const defaultStatusCallback: IndexStatusCallback = () => Promise.resolve();
const defaultOnPut: OnPutCallback = () => Promise.resolve();
const defaultOnDelete: OnDeleteCallback = () => Promise.resolve();

export class Database {
  public bridge?: Bridge;
  public rootLevel: Level;
  public appLevel: Level | undefined;
  public contentLevel: Level | undefined;
  public tinaDirectory: string;
  public indexStatusCallback: IndexStatusCallback | undefined;
  private readonly onPut: OnPutCallback;
  private readonly onDelete: OnDeleteCallback;
  private readonly levelBatchSize: number;
  public readonly authCollection: Readonly<{
    admins: readonly string[];
    allowUnauthenticatedWrites: boolean;
  }>;
  private tinaSchema: TinaSchema | undefined;
  private contentNamespace: string | undefined;

  private collectionIndexDefinitions:
    | Record<string, Record<string, IndexDefinition>>
    | undefined;
  private collectionReferences:
    | Record<string, Record<string, string[]>>
    | undefined;
  private _lookup: { [returnType: string]: LookupMapType } | undefined;

  constructor(public config: DatabaseArgs) {
    this.tinaDirectory = config.tinaDirectory || 'tina';
    this.bridge = config.bridge;
    this.rootLevel =
      config.level && (new LevelProxy(config.level) as unknown as Level);
    this.indexStatusCallback =
      config.indexStatusCallback || defaultStatusCallback;
    this.onPut = config.onPut || defaultOnPut;
    this.onDelete = config.onDelete || defaultOnDelete;
    this.levelBatchSize = config.levelBatchSize ?? DEFAULT_LEVEL_BATCH_SIZE;
    this.contentNamespace = config.namespace;
    this.authCollection = Object.freeze({
      admins: Object.freeze([...(config.authCollection?.admins ?? [])]),
      allowUnauthenticatedWrites:
        config.authCollection?.allowUnauthenticatedWrites === true,
    });
  }

  private collectionForPath = async (filepath: string) => {
    const tinaSchema = await this.getSchema(this.contentLevel);
    try {
      return tinaSchema.getCollectionByFullPath(filepath);
    } catch (e) {}
  };

  private getGeneratedFolder = () =>
    path.join(this.tinaDirectory, '__generated__');

  private async updateDatabaseVersion(version: string) {
    let metadataLevel = this.rootLevel.sublevel('_metadata', SUBLEVEL_OPTIONS);
    if (this.contentNamespace) {
      metadataLevel = metadataLevel.sublevel(
        this.contentNamespace,
        SUBLEVEL_OPTIONS
      );
    }
    await metadataLevel.put('metadata', { version });
  }

  private async getDatabaseVersion(): Promise<string | undefined> {
    let metadataLevel = this.rootLevel.sublevel('_metadata', SUBLEVEL_OPTIONS);
    if (this.contentNamespace) {
      metadataLevel = metadataLevel.sublevel(
        this.contentNamespace,
        SUBLEVEL_OPTIONS
      );
    }
    const metadata = await metadataLevel.get('metadata');
    return metadata?.version;
  }

  private async initLevel() {
    if (this.contentLevel) {
      return;
    }

    this.appLevel = this.rootLevel.sublevel('_appData', SUBLEVEL_OPTIONS);
    if (!this.config.version) {
      this.contentLevel = this.contentNamespace
        ? this.rootLevel
            .sublevel('_content', SUBLEVEL_OPTIONS)
            .sublevel(this.contentNamespace, SUBLEVEL_OPTIONS)
        : this.rootLevel.sublevel('_content', SUBLEVEL_OPTIONS);
    } else {
      let version = await this.getDatabaseVersion();
      if (!version) {
        version = '';
        try {
          await this.updateDatabaseVersion(version);
        } catch (e) {} // this might fail on queries that don't have a version
      }
      this.contentLevel = this.contentNamespace
        ? this.rootLevel
            .sublevel('_content')
            .sublevel(this.contentNamespace, SUBLEVEL_OPTIONS)
            .sublevel(version, SUBLEVEL_OPTIONS)
        : this.rootLevel.sublevel(version, SUBLEVEL_OPTIONS);
    }

    // Make sure this error bubbles up to the user
    if (!this.contentLevel) {
      throw new GraphQLError('Error initializing LevelDB instance');
    }
  }

  public getMetadata = async (key: string) => {
    await this.initLevel();
    let metadataLevel = this.rootLevel.sublevel('_metadata', SUBLEVEL_OPTIONS);
    if (this.contentNamespace) {
      metadataLevel = metadataLevel.sublevel(
        this.contentNamespace,
        SUBLEVEL_OPTIONS
      );
    }
    const metadata = await metadataLevel.get(`metadata_${key}`);
    return metadata?.value;
  };

  public setMetadata = async (key: string, value: string) => {
    await this.initLevel();
    let metadataLevel = this.rootLevel.sublevel('_metadata', SUBLEVEL_OPTIONS);
    if (this.contentNamespace) {
      metadataLevel = metadataLevel.sublevel(
        this.contentNamespace,
        SUBLEVEL_OPTIONS
      );
    }
    return metadataLevel.put(`metadata_${key}`, { value });
  };

  public get = async <T extends object>(filepath: string): Promise<T> => {
    await this.initLevel();
    if (SYSTEM_FILES.includes(filepath)) {
      throw new Error(`Unexpected get for config file ${filepath}`);
    } else {
      let collection: Collection<true> | undefined;
      let level = this.contentLevel;
      if (this.appLevel) {
        collection = await this.collectionForPath(filepath);
        if (collection?.isDetached) {
          level = this.appLevel.sublevel(collection.name, SUBLEVEL_OPTIONS);
        }
      }
      const contentObject = await level
        .sublevel<string, Record<string, any>>(
          CONTENT_ROOT_PREFIX,
          SUBLEVEL_OPTIONS
        )
        .get(normalizePath(filepath));

      if (!contentObject) {
        throw new NotFoundError(`Unable to find record ${filepath}`);
      }
      return transformDocument(
        filepath,
        contentObject,
        await this.getSchema(this.contentLevel)
      );
    }
  };

  public addPendingDocument = async (
    filepath: string,
    data: { [key: string]: unknown }
  ) => {
    await this.initLevel();
    const dataFields = await this.formatBodyOnPayload(filepath, data);

    const collection = await this.collectionForPath(filepath);
    if (!collection) {
      throw new GraphQLError(`Unable to find collection for ${filepath}`);
    }

    const stringifiedFile = await this.stringifyFile(
      filepath,
      dataFields,
      collection
    );

    const indexDefinitions = await this.getIndexDefinitions(this.contentLevel);
    const collectionIndexDefinitions = indexDefinitions?.[collection.name];
    const referenceSchema = await this.getSchema();
    const normalizedPath = normalizePath(filepath);
    if (!collection?.isDetached) {
      if (this.bridge) {
        await this.bridge.put(normalizedPath, stringifiedFile);
      }

      try {
        await this.onPut(normalizedPath, stringifiedFile);
      } catch (e) {
        throw new GraphQLError(
          `Error running onPut hook for ${filepath}: ${e}`,
          null,
          null,
          null,
          null,
          e
        );
      }
    }

    let level = this.contentLevel;
    if (collection?.isDetached) {
      level = this.appLevel.sublevel(collection.name, SUBLEVEL_OPTIONS);
    }
    const folderTreeBuilder = new FolderTreeBuilder();
    const folderKey = folderTreeBuilder.update(filepath, collection.path || '');

    let putOps: BatchOp[] = [];
    let delOps: BatchOp[] = [];
    if (!isGitKeep(normalizedPath, collection)) {
      putOps = [
        ...makeRefOpsForDocument(
          normalizedPath,
          collection?.name,
          referenceSchema,
          dataFields,
          'put',
          level
        ),
        ...makeIndexOpsForDocument(
          normalizedPath,
          collection?.name,
          collectionIndexDefinitions,
          dataFields,
          'put',
          level
        ),
        // folder indices
        ...makeIndexOpsForDocument(
          normalizedPath,
          `${collection?.name}_${folderKey}`,
          collectionIndexDefinitions,
          dataFields,
          'put',
          level
        ),
      ];

      const existingItem = await level
        .sublevel<string, Record<string, any>>(
          CONTENT_ROOT_PREFIX,
          SUBLEVEL_OPTIONS
        )
        .get(normalizedPath);

      delOps = existingItem
        ? [
            ...makeRefOpsForDocument(
              normalizedPath,
              collection?.name,
              referenceSchema,
              existingItem,
              'del',
              level
            ),
            ...makeIndexOpsForDocument(
              normalizedPath,
              collection?.name,
              collectionIndexDefinitions,
              existingItem,
              'del',
              level
            ),
            // folder indices
            ...makeIndexOpsForDocument(
              normalizedPath,
              `${collection?.name}_${folderKey}`,
              collectionIndexDefinitions,
              existingItem,
              'del',
              level
            ),
          ]
        : [];
    }

    const ops: BatchOp[] = [
      ...delOps,
      ...putOps,
      {
        type: 'put',
        key: normalizedPath,
        value: indexRecord(dataFields, collection),
        sublevel: level.sublevel<string, Record<string, any>>(
          CONTENT_ROOT_PREFIX,
          SUBLEVEL_OPTIONS
        ),
      },
    ];

    await level.batch(ops);
  };

  public put = async (
    filepath: string,
    data: { [key: string]: unknown },
    collectionName?: string
  ) => {
    await this.initLevel();

    try {
      if (SYSTEM_FILES.includes(filepath)) {
        // noinspection ExceptionCaughtLocallyJS
        throw new Error(`Unexpected put for config file ${filepath}`);
      } else {
        let collectionIndexDefinitions: Record<string, IndexDefinition>;
        if (collectionName) {
          const indexDefinitions = await this.getIndexDefinitions(
            this.contentLevel
          );
          collectionIndexDefinitions = indexDefinitions?.[collectionName];
        }
        const referenceSchema = await this.getSchema();

        const normalizedPath = normalizePath(filepath);
        const dataFields = await this.formatBodyOnPayload(filepath, data);
        const collection = await this.collectionForPath(filepath);
        if (!collection) {
          // noinspection ExceptionCaughtLocallyJS
          throw new GraphQLError(`Unable to find collection for ${filepath}.`);
        }

        // If a collection match is specified, make sure the file matches the glob.
        // TODO: Maybe we should service this error better in the frontend?
        const isFolderPlaceholder = filepath.endsWith(
          `.gitkeep.${collection.format || 'md'}`
        );
        if (
          !isFolderPlaceholder &&
          (collection.match?.exclude || collection.match?.include)
        ) {
          const matches = this.tinaSchema.getMatches({ collection });

          const match = micromatch.isMatch(filepath, matches);

          if (!match) {
            // noinspection ExceptionCaughtLocallyJS
            throw new GraphQLError(
              `File ${filepath} does not match collection ${
                collection.name
              } glob ${matches.join(
                ','
              )}. Please change the filename or update matches for ${
                collection.name
              } in your config file.`
            );
          }
        }

        const stringifiedFile = filepath.endsWith(
          `.gitkeep.${collection.format || 'md'}`
        )
          ? ''
          : await this.stringifyFile(filepath, dataFields, collection);

        if (!collection?.isDetached) {
          if (this.bridge) {
            await this.bridge.put(normalizedPath, stringifiedFile);
          }
          try {
            await this.onPut(normalizedPath, stringifiedFile);
          } catch (e) {
            // noinspection ExceptionCaughtLocallyJS
            throw new GraphQLError(
              `Error running onPut hook for ${filepath}: ${e}`,
              null,
              null,
              null,
              null,
              e
            );
          }
        }

        const folderTreeBuilder = new FolderTreeBuilder();
        const folderKey = folderTreeBuilder.update(
          filepath,
          collection.path || ''
        );
        const level = collection?.isDetached
          ? this.appLevel.sublevel(collection?.name, SUBLEVEL_OPTIONS)
          : this.contentLevel;

        let putOps: BatchOp[] = [];
        let delOps: BatchOp[] = [];
        if (!isGitKeep(normalizedPath, collection)) {
          putOps = [
            ...makeRefOpsForDocument(
              normalizedPath,
              collectionName,
              referenceSchema,
              dataFields,
              'put',
              level
            ),
            ...makeIndexOpsForDocument(
              normalizedPath,
              collectionName,
              collectionIndexDefinitions,
              dataFields,
              'put',
              level
            ),
            // folder indices
            ...makeIndexOpsForDocument(
              normalizedPath,
              `${collection?.name}_${folderKey}`,
              collectionIndexDefinitions,
              dataFields,
              'put',
              level
            ),
          ];

          const existingItem = await level
            .sublevel<string, Record<string, any>>(
              CONTENT_ROOT_PREFIX,
              SUBLEVEL_OPTIONS
            )
            .get(normalizedPath);

          delOps = existingItem
            ? [
                ...makeRefOpsForDocument(
                  normalizedPath,
                  collectionName,
                  referenceSchema,
                  existingItem,
                  'del',
                  level
                ),
                ...makeIndexOpsForDocument(
                  normalizedPath,
                  collectionName,
                  collectionIndexDefinitions,
                  existingItem,
                  'del',
                  level
                ),
                // folder indices
                ...makeIndexOpsForDocument(
                  normalizedPath,
                  `${collection?.name}_${folderKey}`,
                  collectionIndexDefinitions,
                  existingItem,
                  'del',
                  level
                ),
              ]
            : [];
        }

        const ops: BatchOp[] = [
          ...delOps,
          ...putOps,
          {
            type: 'put',
            key: normalizedPath,
            value: indexRecord(dataFields, collection),
            sublevel: level.sublevel<string, Record<string, any>>(
              CONTENT_ROOT_PREFIX,
              SUBLEVEL_OPTIONS
            ),
          },
        ];

        await level.batch(ops);
      }
      return true;
    } catch (error) {
      if (error instanceof GraphQLError) {
        throw error;
      }
      throw new TinaFetchError(
        `Error in PUT for ${filepath}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          originalError: error,
          file: filepath,
          collection: collectionName,
        }
      );
    }
  };

  public async getTemplateDetailsForFile(
    collection: Collection<true>,
    data: { [key: string]: unknown }
  ) {
    const tinaSchema = await this.getSchema();
    const templateInfo =
      await tinaSchema.getTemplatesForCollectable(collection);

    let template: Template | undefined;
    if (templateInfo.type === 'object') {
      template = templateInfo.template;
    }
    if (templateInfo.type === 'union') {
      if (hasOwnProperty(data, '_template')) {
        template = templateInfo.templates.find(
          (t) => lastItem(t.namespace) === data._template
        );
      } else {
        throw new Error(
          `Expected _template to be provided for document in an ambiguous collection`
        );
      }
    }
    if (!template) {
      throw new Error(`Unable to determine template`);
    }

    return {
      template: template,
      info: templateInfo,
    };
  }

  public formatBodyOnPayload = async (
    filepath: string,
    data: { [key: string]: unknown }
  ) => {
    const collection = await this.collectionForPath(filepath);
    if (!collection) {
      throw new Error(`Unable to find collection for path ${filepath}`);
    }

    const { template } = await this.getTemplateDetailsForFile(collection, data);
    const bodyField = template.fields.find((field) => {
      if (field.type === 'string' || field.type === 'rich-text') {
        if (field.isBody) {
          return true;
        }
      }
      return false;
    });
    let payload: { [key: string]: unknown } = {};
    if (['md', 'mdx'].includes(collection.format) && bodyField) {
      Object.entries(data).forEach(([key, value]) => {
        if (key !== bodyField.name) {
          payload[key] = value;
        }
      });
      const body = data[bodyField.name];
      payload['$_body'] = bodyField.partialUpdates && body === null ? '' : body;
    } else {
      payload = data;
    }

    return payload;
  };

  public stringifyFile = async (
    filepath: string,
    payload: { [key: string]: unknown },
    collection: Collection<true>
  ) => {
    const templateDetails = await this.getTemplateDetailsForFile(
      collection,
      payload
    );
    const writeTemplateKey = templateDetails.info.type === 'union';

    const aliasedData = applyNameOverrides(templateDetails.template, payload);

    const extension = path.extname(filepath);
    return stringifyFile(
      aliasedData,
      extension,
      writeTemplateKey, //templateInfo.type === 'union',
      {
        frontmatterFormat: collection?.frontmatterFormat,
        frontmatterDelimiters: collection?.frontmatterDelimiters,
        yamlMaxLineWidth: collection?.yamlMaxLineWidth,
      },
      templateDetails.template.fields.some((field) => field.partialUpdates)
    );
  };

  public clearCache() {
    this.tinaSchema = null;
    this._lookup = null;
    this.collectionIndexDefinitions = null;
  }

  public flush = async (filepath: string) => {
    const data = await this.get<{ [key: string]: unknown }>(filepath);

    const dataFields = await this.formatBodyOnPayload(filepath, data);
    const collection = await this.collectionForPath(filepath);
    if (!collection) {
      throw new Error(`Unable to find collection for path ${filepath}`);
    }
    return this.stringifyFile(filepath, dataFields, collection);
  };

  public getLookup = async (
    returnType?: string
  ): Promise<LookupMapType | Record<string, LookupMapType>> => {
    await this.initLevel();
    const lookupPath = normalizePath(
      path.join(this.getGeneratedFolder(), `_lookup.json`)
    );
    if (!this._lookup) {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      this._lookup = await this.contentLevel
        .sublevel<string, Record<string, any>>(
          CONTENT_ROOT_PREFIX,
          SUBLEVEL_OPTIONS
        )
        .get(lookupPath);
    }
    return returnType ? this._lookup[returnType] : this._lookup;
  };
  public getGraphQLSchema = async (): Promise<DocumentNode> => {
    await this.initLevel();
    const graphqlPath = normalizePath(
      path.join(this.getGeneratedFolder(), `_graphql.json`)
    );
    return (await this.contentLevel
      .sublevel<string, Record<string, any>>(
        CONTENT_ROOT_PREFIX,
        SUBLEVEL_OPTIONS
      )
      .get(graphqlPath)) as unknown as DocumentNode;
  };
  //TODO - is there a reason why the database fetches some config with "bridge.get", and some with "store.get"?
  public getGraphQLSchemaFromBridge = async (): Promise<DocumentNode> => {
    if (!this.bridge) {
      throw new Error(`No bridge configured`);
    }

    const graphqlPath = normalizePath(
      path.join(this.getGeneratedFolder(), `_graphql.json`)
    );
    const _graphql = await this.bridge.get(graphqlPath);
    return JSON.parse(_graphql);
  };
  public getTinaSchema = async (level?: Level): Promise<Schema> => {
    await this.initLevel();
    const schemaPath = normalizePath(
      path.join(this.getGeneratedFolder(), `_schema.json`)
    );
    return (await (level || this.contentLevel)
      .sublevel<string, Record<string, any>>(
        CONTENT_ROOT_PREFIX,
        SUBLEVEL_OPTIONS
      )
      .get(schemaPath)) as unknown as Schema;
  };

  public getSchema = async (level?: Level, existingSchema?: Schema) => {
    if (this.tinaSchema) {
      return this.tinaSchema;
    }
    await this.initLevel();
    const schema =
      existingSchema || (await this.getTinaSchema(level || this.contentLevel));
    if (!schema) {
      throw new Error(
        `Unable to get schema from level db: ${normalizePath(
          path.join(this.getGeneratedFolder(), `_schema.json`)
        )}`
      );
    }
    this.tinaSchema = await createSchema({ schema });
    return this.tinaSchema;
  };

  public getCollectionReferences = async (
    level?: Level
  ): Promise<Record<string, Record<string, string[]>>> => {
    if (this.collectionReferences) {
      return this.collectionReferences;
    }
    const result: Record<string, Record<string, string[]>> = {};
    const schema = await this.getSchema(level || this.contentLevel);
    const collections = schema.getCollections();
    for (const collection of collections) {
      const collectionReferences = this.tinaSchema.findReferencesFromCollection(
        collection.name
      );
      result[collection.name] = collectionReferences;
    }
    this.collectionReferences = result;
    return result;
  };

  public getIndexDefinitions = async (
    level?: Level
  ): Promise<Record<string, Record<string, IndexDefinition>>> => {
    if (!this.collectionIndexDefinitions) {
      await new Promise<void>(async (resolve, reject) => {
        await this.initLevel();
        try {
          const schema = await this.getSchema(level || this.contentLevel);
          const collections = schema.getCollections();
          for (const collection of collections) {
            const storedName = (field: TinaField<true>) =>
              field.type === 'string' &&
              field.isBody &&
              ['md', 'mdx'].includes(collection.format)
                ? '$_body'
                : field.name;
            const indexDefinitions = {
              [DEFAULT_COLLECTION_SORT_KEY]: { fields: [] }, // provide a default sort key which is the file sort
              // pseudo-index for the collection's references
              [REFS_COLLECTIONS_SORT_KEY]: {
                fields: [
                  {
                    name: REFS_REFERENCE_FIELD,
                    type: 'string',
                    list: false,
                  },
                  {
                    name: REFS_PATH_FIELD,
                    type: 'string',
                    list: false,
                  },
                ],
              },
            };

            const bodyTemplates: Record<string, string[]> = Object.create(null);
            let fields: TinaField<true>[] = [];
            if (collection.templates) {
              // Aggregate all fields from all templates
              const templateFieldMap: Record<string, TinaField<true>> = {};
              const conflictedFields: Set<string> = new Set();
              for (const template of collection.templates) {
                for (const field of template.fields) {
                  if (storedName(field) === '$_body') {
                    (bodyTemplates[field.name] ??= []).push(template.name);
                  }
                  if (!templateFieldMap[field.name]) {
                    templateFieldMap[field.name] = field;
                  } else {
                    if (templateFieldMap[field.name].type !== field.type) {
                      console.warn(
                        `Field ${field.name} has conflicting types in templates - skipping index`
                      );
                      conflictedFields.add(field.name);
                    }
                  }
                }
              }
              for (const conflictedField in conflictedFields) {
                delete templateFieldMap[conflictedField];
              }
              for (const field of Object.values(templateFieldMap)) {
                fields.push(field);
              }
            } else if (collection.fields) {
              fields = collection.fields;
            }

            if (fields) {
              for (const field of fields) {
                if (
                  (field.indexed !== undefined && field.indexed === false) ||
                  field.type === 'password' ||
                  field.type ===
                    'object' /* TODO do we want indexes on objects? */
                ) {
                  continue;
                }

                indexDefinitions[field.name] = {
                  fields: [
                    {
                      name: collection.templates
                        ? field.name
                        : storedName(field),
                      bodyTemplates: bodyTemplates[field.name],
                      type: field.type,
                      list: !!field.list,
                      pad:
                        field.type === 'number'
                          ? DEFAULT_NUMERIC_PAD
                          : undefined,
                    },
                  ],
                };
              }
            }

            if (collection.indexes) {
              // build IndexDefinitions for each index in the collection schema
              for (const index of collection.indexes) {
                indexDefinitions[index.name] = {
                  fields: index.fields.map((indexField) => {
                    const field = (collection.fields as TinaField<true>[]).find(
                      (field) => indexField.name === field.name
                    );
                    return {
                      name: field ? storedName(field) : indexField.name,
                      type: field?.type,
                      list: !!field?.list,
                      pad:
                        field?.type === 'number'
                          ? DEFAULT_NUMERIC_PAD
                          : undefined,
                    };
                  }),
                };
              }
            }
            this.collectionIndexDefinitions =
              this.collectionIndexDefinitions || {};
            this.collectionIndexDefinitions[collection.name] = indexDefinitions;
          }
          resolve();
        } catch (err) {
          reject(err);
        }
      });
    }

    return this.collectionIndexDefinitions;
  };

  public documentExists = async (fullpath: unknown) => {
    try {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore assert is string
      await this.get(fullpath);
    } catch (e) {
      return false;
    }

    return true;
  };

  public query = async (queryOptions: QueryOptions, hydrator) => {
    await this.initLevel();
    const {
      first,
      after,
      last,
      before,
      sort: requestedSort = DEFAULT_COLLECTION_SORT_KEY,
      filterChain: rawFilterChain,
      folder,
    } = queryOptions;
    let limit = 50;
    if (first) {
      limit = first;
    } else if (last) {
      limit = last;
    }

    const query: {
      gt?: string;
      gte?: string;
      lt?: string;
      lte?: string;
      reverse: boolean;
    } = { reverse: !!last };

    const cursor = atob(after || before || '');
    const isDateOrderCursor = cursor.endsWith(DATE_ORDER_CURSOR_SUFFIX);
    const cursorKey = isDateOrderCursor ? cursor.slice(0, -1) : cursor;
    if (after) {
      query.gt = cursorKey;
    } else if (before) {
      query.lt = cursorKey;
    }
    const tinaSchema = await this.getSchema(this.contentLevel);
    const collection = tinaSchema.getCollection(queryOptions.collection);

    const allIndexDefinitions = await this.getIndexDefinitions(
      this.contentLevel
    );
    const indexDefinitions = allIndexDefinitions?.[collection.name];
    if (!indexDefinitions) {
      throw new Error(`No indexDefinitions for collection ${collection.name}`);
    }

    const legacyScalars = !(
      collection.fields ?? collection.templates?.[0]?.fields
    )?.some((field) => field.partialUpdates);
    const filterChain = coerceFilterChainOperands(
      rawFilterChain,
      stringEscaper,
      legacyScalars
    );
    const templateFilters = new Map(
      queryOptions.templateFilters?.map(
        ([name, chain]) =>
          [
            name,
            makeFilter({
              legacyScalars,
              filterChain: coerceFilterChainOperands(
                chain,
                stringEscaper,
                legacyScalars
              ),
            }),
          ] as const
      )
    );

    // A missing value omits the document from every index containing that field.
    const sortFields = indexDefinitions[requestedSort]?.fields;
    const sort = [
      ...filterChain,
      ...(queryOptions.templateFilters?.flatMap(([, chain]) => chain) ?? []),
    ].some(
      (filter) =>
        'operator' in filter &&
        filter.operator === OP.EXISTS &&
        filter.rightOperand === false &&
        sortFields?.some((field) => field.name === filter.pathExpression)
    )
      ? DEFAULT_COLLECTION_SORT_KEY
      : requestedSort;

    // Because we default to DEFAULT_COLLECTION_SORT_KEY, the only way this is
    // actually undefined is if the caller specified a non-existent sort key
    const indexDefinition = (sort && indexDefinitions?.[sort]) as
      | IndexDefinition
      | undefined;
    // Other templates or other columns of a compound index can still supply sort values.
    const sortAfterScan =
      sort !== requestedSort &&
      (templateFilters.size > 1 || sortFields.length > 1);
    let filterSuffixes =
      !templateFilters.size &&
      indexDefinition &&
      !filterChain.some((f) => f.type === 'number')
        ? makeFilterSuffixes(filterChain, indexDefinition)
        : undefined;
    // Older sort keys may contain compact offsets. Compare the keys without narrowing to an ISO prefix.
    if (
      filterSuffixes &&
      !legacyScalars &&
      filterChain.some((f) => f.type === 'datetime')
    )
      filterSuffixes = {};
    const level = collection?.isDetached
      ? this.appLevel.sublevel(collection?.name, SUBLEVEL_OPTIONS)
      : this.contentLevel;
    const rootLevel = level.sublevel<string, Record<string, any>>(
      CONTENT_ROOT_PREFIX,
      SUBLEVEL_OPTIONS
    );
    const sublevel = indexDefinition
      ? makeIndexSublevel(
          level.sublevel(
            `${collection.name}${
              folder
                ? `_${folder === FOLDER_ROOT ? folder : sha.hex(folder)}`
                : ''
            }`,
            SUBLEVEL_OPTIONS
          ),
          sort
        )
      : rootLevel;

    if (!query.gt && !query.gte) {
      query.gte = filterSuffixes?.left ? filterSuffixes.left : '';
    }

    // With no default end, keys starting above U+FFFF (emoji) stay in range.
    if (!query.lt && !query.lte && filterSuffixes?.right) {
      query.lte = `${filterSuffixes.right}\uFFFF`;
    }

    let edges: { cursor: string; path: string; value?: Record<string, any> }[] =
      [];
    let startKey: string = '';
    let endKey: string = '';
    let hasPreviousPage = false;
    let hasNextPage = false;

    const fieldsPattern = indexDefinition?.fields?.length
      ? `${indexDefinition.fields
          .map(
            (p) =>
              `(?<${p.name}>[^${INDEX_KEY_FIELD_SEPARATOR}]*)${INDEX_KEY_FIELD_SEPARATOR}`
          )
          .join('')}`
      : '';
    const valuesRegex = indexDefinition
      ? new RegExp(`^${fieldsPattern}(?<_filepath_>.+)`)
      : new RegExp(`^(?<_filepath_>.+)`);
    const itemFilter = makeFilter({ filterChain, legacyScalars });

    // A cursor from before folders had a date order goes on in the order it had.
    const isDateSortedFolder =
      (!cursor || isDateOrderCursor) &&
      !!folder &&
      !filterChain.length &&
      !templateFilters.size &&
      indexDefinition?.fields?.[0]?.type === 'datetime' &&
      !indexDefinition.fields[0].list;
    const folderRows = isDateSortedFolder
      ? await makeDateSortedFolderRows({
          folder,
          collection,
          indexDefinition,
          folderIndex: sublevel,
          collectionIndex: makeIndexSublevel(
            level.sublevel(collection.name, SUBLEVEL_OPTIONS),
            sort
          ),
          records: rootLevel,
          range: query,
        })
      : undefined;

    type Entry = [string, Record<string, any>?, string?];
    const entries: AsyncIterable<Entry> =
      folderRows ??
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      // It looks like tslint is confused by the multiple iterator() overloads
      sublevel.iterator<string, Record<string, any>>(
        sortAfterScan ? {} : query
      );
    for await (const [key, value, subfolderKey] of entries) {
      const matcher = valuesRegex.exec(subfolderKey ?? key);
      if (
        !matcher ||
        (indexDefinition &&
          matcher.length !== indexDefinition.fields.length + 2)
      ) {
        continue;
      }

      const filepath = matcher.groups['_filepath_'];
      // A document can be saved into a folder that isn't indexed yet.
      const folderRecord = subfolderKey && (await rootLevel.get(filepath));
      if (subfolderKey && !folderRecord) {
        continue;
      }
      let itemRecord: Record<string, any>;
      if (filterSuffixes) {
        itemRecord = matcher.groups;
        if (folderRecord) {
          const owner = await this.collectionForPath(filepath);
          // `get` reads the level of the collection that owns the path.
          if (
            owner?.isDetached
              ? owner.name === collection.name
              : !collection.isDetached
          ) {
            folderRecords.set(itemRecord, folderRecord);
          }
        }
        // for index match fields, convert the array value from comma-separated string to array
        for (const field of indexDefinition.fields) {
          if (itemRecord[field.name]) {
            if (field.list) {
              itemRecord[field.name] = itemRecord[field.name].split(
                ARRAY_ITEM_VALUE_SEPARATOR
              );
            }
          }
        }
      } else {
        if (indexDefinition) {
          itemRecord = await rootLevel.get(filepath);
          if (!itemRecord) continue;
        } else {
          itemRecord = value;
        }
      }
      if (
        templateFilters.size &&
        !templateFilters.get(itemRecord._template)?.(itemRecord)
      )
        continue;
      if (!itemFilter(itemRecord)) {
        continue;
      }

      if (sortAfterScan) {
        const parts = sortFields.map((field) =>
          makeKeyForField({ fields: [field] }, itemRecord, stringEscaper)
        );
        const cursor = [...parts, filepath].join(INDEX_KEY_FIELD_SEPARATOR);
        if (
          (query.gt && cursor <= query.gt) ||
          (query.lt && cursor >= query.lt)
        )
          continue;
        edges.push({ cursor, path: filepath, value: itemRecord });
        continue;
      }
      if (limit !== -1 && edges.length >= limit) {
        if (query.reverse) {
          hasPreviousPage = true;
        } else {
          hasNextPage = true;
        }
        break;
      }

      const rowCursor = isDateSortedFolder
        ? `${key}${DATE_ORDER_CURSOR_SUFFIX}`
        : key;
      startKey = startKey || rowCursor || '';
      endKey = rowCursor || '';
      edges = [
        ...edges,
        { cursor: rowCursor, path: filepath, value: itemRecord },
      ];
    }

    if (sortAfterScan) {
      edges.sort((a, b) =>
        a.cursor < b.cursor ? -1 : a.cursor > b.cursor ? 1 : 0
      );
      if (query.reverse) edges.reverse();
      if (limit !== -1 && edges.length > limit) {
        edges.length = limit;
        hasPreviousPage = query.reverse;
        hasNextPage = !query.reverse;
      }
      startKey = edges[0]?.cursor ?? '';
      endKey = edges.at(-1)?.cursor ?? '';
    }
    const hydratedEdges = await sequential(
      edges,
      async ({
        cursor,
        path,
        value,
      }: {
        cursor: string;
        path: string;
        value?: Record<string, any>;
      }) => {
        try {
          // pass the path to the matched item and the raw index value
          const node = await hydrator(path, value);
          return {
            node,
            cursor: btoa(cursor),
          };
        } catch (error) {
          if (error instanceof NotFoundError) {
            console.warn(
              `Skipping ${path} in collection ${collection.name}: its index entry has no record. Reindex to remove it.`
            );
            return null;
          }
          console.log(error);
          if (
            error instanceof Error &&
            (!path.includes('.tina/__generated__/_graphql.json') ||
              !path.includes('tina/__generated__/_graphql.json'))
          ) {
            throw new TinaQueryError({
              originalError: error,
              file: path,
              collection: collection.name,
            });
          }
          // I dont think this should ever happen
          throw error;
        }
      }
    );
    return {
      edges: hydratedEdges.filter(
        (edge): edge is NonNullable<typeof edge> => edge !== null
      ),
      pageInfo: {
        hasPreviousPage,
        hasNextPage,
        startCursor: btoa(startKey),
        endCursor: btoa(endKey),
      },
    };
  };
  private async indexStatusCallbackWrapper<T>(
    fn: () => Promise<T>,
    post?: () => Promise<void>
  ): Promise<T> {
    await this.indexStatusCallback({ status: 'inprogress' });
    try {
      const result = await fn();
      await this.indexStatusCallback({ status: 'complete' });
      if (post) {
        await post();
      }
      return result;
    } catch (error) {
      await this.indexStatusCallback({ status: 'failed', error });
      throw error;
    }
  }

  public indexContent = async ({
    graphQLSchema,
    tinaSchema,
    lookup: lookupFromLockFile,
  }: {
    graphQLSchema: DocumentNode;
    tinaSchema: TinaSchema;
    lookup?: object;
  }) => {
    if (!this.bridge) {
      throw new Error('No bridge configured');
    }
    await this.initLevel();
    let nextLevel: Level | undefined;
    return await this.indexStatusCallbackWrapper(
      async () => {
        let lookup;
        try {
          lookup =
            lookupFromLockFile ||
            JSON.parse(
              await this.bridge.get(
                normalizePath(
                  path.join(this.getGeneratedFolder(), '_lookup.json')
                )
              )
            );
        } catch (error) {
          console.error('Error: Unable to find generated lookup file');
          if (this.tinaDirectory === 'tina') {
            console.error(
              'If you are using the .tina folder. Please set {tinaDirectory: ".tina"} in your createDatabase options or migrate to the new tina folder: https://tina.io/blog/tina-config-rearrangements/'
            );
          }
          throw error;
        }

        let nextVersion: string | undefined;
        if (!this.config.version) {
          await this.contentLevel.clear();
          nextLevel = this.contentLevel;
        } else {
          const version = await this.getDatabaseVersion();
          nextVersion = version ? `${parseInt(version) + 1}` : '0';
          nextLevel = this.rootLevel.sublevel(nextVersion, SUBLEVEL_OPTIONS);
        }

        const contentRootLevel = nextLevel.sublevel<
          string,
          Record<string, any>
        >(CONTENT_ROOT_PREFIX, SUBLEVEL_OPTIONS);
        await contentRootLevel.put(
          normalizePath(path.join(this.getGeneratedFolder(), '_graphql.json')),
          graphQLSchema as any
        );
        await contentRootLevel.put(
          normalizePath(path.join(this.getGeneratedFolder(), '_schema.json')),
          tinaSchema.schema as any
        );
        await contentRootLevel.put(
          normalizePath(path.join(this.getGeneratedFolder(), '_lookup.json')),
          lookup
        );
        const result = await this._indexAllContent(
          nextLevel,
          tinaSchema.schema as any
        );
        if (this.config.version) {
          await this.updateDatabaseVersion(nextVersion);
        }
        return result;
      },
      async () => {
        if (this.config.version) {
          if (this.contentLevel) {
            await this.contentLevel.clear();
          }
          this.contentLevel = nextLevel;
        }
      }
    );
  };

  public deleteContentByPaths = async (documentPaths: string[]) => {
    await this.initLevel();
    const operations: DelOp[] = [];
    const enqueueOps = async (ops: DelOp[]): Promise<void> => {
      operations.push(...ops);
      while (operations.length >= this.levelBatchSize) {
        await this.contentLevel.batch(
          operations.splice(0, this.levelBatchSize)
        );
      }
    };
    const tinaSchema = await this.getSchema(this.contentLevel);
    await this.indexStatusCallbackWrapper(async () => {
      const { pathsByCollection, nonCollectionPaths, collections } =
        await partitionPathsByCollection(tinaSchema, documentPaths);

      for (const collection of Object.keys(pathsByCollection)) {
        await _deleteIndexContent(
          this,
          pathsByCollection[collection],
          enqueueOps,
          collections[collection]
        );
      }

      if (nonCollectionPaths.length) {
        await _deleteIndexContent(this, nonCollectionPaths, enqueueOps, null);
      }
    });
    while (operations.length) {
      await this.contentLevel.batch(operations.splice(0, this.levelBatchSize));
    }
  };

  /** After deleteContentByPaths, remove stale sort and reference entries by path. */
  public deleteIndexEntriesForPaths = async (documentPaths: string[]) => {
    await this.initLevel();
    if (!documentPaths.length) {
      return;
    }
    const tinaSchema = await this.getSchema(this.contentLevel);
    const { pathsByCollection, collections } = await partitionPathsByCollection(
      tinaSchema,
      documentPaths
    );
    const indexDefinitions = await this.getIndexDefinitions(this.contentLevel);
    const rootSublevel = this.contentLevel.sublevel(
      CONTENT_ROOT_PREFIX,
      SUBLEVEL_OPTIONS
    );
    const ops: DelOp[] = [];

    // Value-keyed (`<value>\x1D<path>`): the path is a suffix and can't be
    // seeked, so scan and match the trailing path segment.
    const delKeysEndingInPaths = async (
      indexSublevel: ReturnType<typeof makeIndexSublevel>,
      pathSet: Set<string>
    ) => {
      for await (const [key] of indexSublevel.iterator()) {
        const keyPath = key.slice(
          key.lastIndexOf(INDEX_KEY_FIELD_SEPARATOR) + 1
        );
        if (pathSet.has(keyPath)) {
          ops.push({ type: 'del', key, sublevel: indexSublevel });
        }
      }
    };

    const allPaths = new Set<string>();

    for (const collectionName of Object.keys(pathsByCollection)) {
      const collection = collections[collectionName];
      const paths = pathsByCollection[collectionName].map(normalizePath);
      const pathSet = new Set(paths);
      for (const p of paths) {
        allPaths.add(p);
      }
      const collectionIndexDefinitions =
        indexDefinitions?.[collectionName] ?? {};

      // Each document is indexed under the collection index and its folder
      // index, so sweep both for every affected folder.
      const folderKeys = new Set<string>();
      const folderTreeBuilder = new FolderTreeBuilder();
      for (const p of paths) {
        folderKeys.add(folderTreeBuilder.update(p, collection?.path || ''));
      }
      const collectionSublevelNames = [
        collectionName,
        ...[...folderKeys].map((folderKey) => `${collectionName}_${folderKey}`),
      ];

      for (const sublevelName of collectionSublevelNames) {
        const collectionSublevel = this.contentLevel.sublevel(
          sublevelName,
          SUBLEVEL_OPTIONS
        );
        for (const sortKey of Object.keys(collectionIndexDefinitions)) {
          // Reference entries live under the referenced collection, so they are
          // swept separately below.
          if (sortKey === REFS_COLLECTIONS_SORT_KEY) {
            continue;
          }
          const indexSublevel = makeIndexSublevel(collectionSublevel, sortKey);
          if (sortKey === DEFAULT_COLLECTION_SORT_KEY) {
            for (const p of paths) {
              ops.push({ type: 'del', key: p, sublevel: indexSublevel });
            }
          } else {
            await delKeysEndingInPaths(indexSublevel, pathSet);
          }
        }
      }

      for (const p of paths) {
        ops.push({ type: 'del', key: p, sublevel: rootSublevel });
      }
    }

    // Every collection, because the reference walk records targets that the
    // schema's reference paths don't list (rich-text and templated lists).
    for (const referenced of tinaSchema.getCollections()) {
      await delKeysEndingInPaths(
        makeIndexSublevel(
          this.contentLevel.sublevel(referenced.name, SUBLEVEL_OPTIONS),
          REFS_COLLECTIONS_SORT_KEY
        ),
        allPaths
      );
    }

    for (let i = 0; i < ops.length; i += this.levelBatchSize) {
      await this.contentLevel.batch(ops.slice(i, i + this.levelBatchSize));
    }
  };

  public indexContentByPaths = async (documentPaths: string[]) => {
    await this.initLevel();
    const operations: BatchOp[] = [];
    const enqueueOps = async (ops: BatchOp[]): Promise<void> => {
      operations.push(...ops);
      while (operations.length >= this.levelBatchSize) {
        await this.contentLevel.batch(
          operations.splice(0, this.levelBatchSize)
        );
      }
    };
    const tinaSchema = await this.getSchema(this.contentLevel);
    await this.indexStatusCallbackWrapper(async () => {
      await scanContentByPaths(
        tinaSchema,
        documentPaths,
        async (collection, documentPaths) => {
          if (collection && !collection.isDetached) {
            await _indexContent({
              database: this,
              level: this.contentLevel,
              documentPaths,
              enqueueOps,
              collection,
              isPartialReindex: true,
            });
          }
        }
      );
    });
    while (operations.length) {
      await this.contentLevel.batch(operations.splice(0, this.levelBatchSize));
    }
  };

  public delete = async (filepath: string) => {
    await this.initLevel();
    const collection = await this.collectionForPath(filepath);
    if (!collection) {
      throw new Error(`No collection found for path: ${filepath}`);
    }
    const indexDefinitions = await this.getIndexDefinitions(this.contentLevel);
    const referenceSchema = await this.getSchema();
    const collectionIndexDefinitions = indexDefinitions?.[collection.name];

    let level = this.contentLevel;
    if (collection?.isDetached) {
      level = this.appLevel.sublevel(collection?.name, SUBLEVEL_OPTIONS);
    }
    const normalizedPath = normalizePath(filepath);
    const rootSublevel = level.sublevel<string, Record<string, any>>(
      CONTENT_ROOT_PREFIX,
      SUBLEVEL_OPTIONS
    );
    const item = await rootSublevel.get(normalizedPath);
    if (item) {
      const folderTreeBuilder = new FolderTreeBuilder();
      const folderKey = folderTreeBuilder.update(
        filepath,
        collection.path || ''
      );
      await this.contentLevel.batch([
        ...makeRefOpsForDocument(
          normalizedPath,
          collection.name,
          referenceSchema,
          item,
          'del',
          level
        ),
        ...makeIndexOpsForDocument<Record<string, any>>(
          normalizedPath,
          collection.name,
          collectionIndexDefinitions,
          item,
          'del',
          level
        ),
        // folder indices
        ...makeIndexOpsForDocument(
          normalizedPath,
          `${collection.name}_${folderKey}`,
          collectionIndexDefinitions,
          item,
          'del',
          level
        ),
        {
          type: 'del',
          key: normalizedPath,
          sublevel: rootSublevel,
        },
      ]);
    }

    if (!collection?.isDetached) {
      if (this.bridge) {
        await this.bridge.delete(normalizedPath);
      }
      try {
        await this.onDelete(normalizedPath);
      } catch (e) {
        throw new GraphQLError(
          `Error running onDelete hook for ${filepath}: ${e}`,
          null,
          null,
          null,
          null,
          e
        );
      }
    }
  };

  public _indexAllContent = async (level: Level, schema?: Schema) => {
    const tinaSchema = await this.getSchema(level, schema);
    const operations: PutOp[] = [];
    const enqueueOps = async (ops: PutOp[]): Promise<void> => {
      operations.push(...ops);
      while (operations.length >= this.levelBatchSize) {
        const batchOps = operations.splice(0, this.levelBatchSize);
        await level.batch(batchOps);
      }
    };
    const warnings = await scanAllContent(
      tinaSchema,
      this.bridge,
      async (collection, contentPaths) => {
        const userFields = mapUserFields(collection, []);
        if (collection.isDetached) {
          const level = this.appLevel.sublevel(
            collection.name,
            SUBLEVEL_OPTIONS
          );
          const doc = await level.keys({ limit: 1 }).next();
          if (!doc) {
            // initialize app data with content from filesystem
            await _indexContent({
              database: this,
              level: level,
              documentPaths: contentPaths,
              enqueueOps,
              collection,
              passwordFields: userFields.map((field) => [
                ...field.path,
                field.passwordFieldName,
              ]),
            });
          }
        } else {
          await _indexContent({
            database: this,
            level,
            documentPaths: contentPaths,
            enqueueOps,
            collection,
          });
        }
      }
    );

    while (operations.length) {
      await level.batch(operations.splice(0, this.levelBatchSize));
    }
    return { warnings };
  };
}

export type LookupMapType =
  | GlobalDocumentLookup
  | CollectionDocumentLookup
  | CollectionFolderLookup
  | MultiCollectionDocumentLookup
  | MultiCollectionDocumentListLookup
  | CollectionDocumentListLookup
  | UnionDataLookup
  | NodeDocument;

type NodeDocument = {
  type: string;
  resolveType: 'nodeDocument';
};
type GlobalDocumentLookup = {
  type: string;
  resolveType: 'globalDocument';
  collection: string;
};
type CollectionDocumentLookup = {
  type: string;
  resolveType: 'collectionDocument';
  collection: string;
};
type CollectionFolderLookup = {
  type: string;
  resolveType: 'collectionFolder';
  collection: string;
};
type MultiCollectionDocumentLookup = {
  type: string;
  resolveType: 'multiCollectionDocument';
  createDocument: 'create';
  updateDocument: 'update';
};
type MultiCollectionDocumentListLookup = {
  type: string;
  resolveType: 'multiCollectionDocumentList';
  collections: string[];
};
export type CollectionDocumentListLookup = {
  type: string;
  resolveType: 'collectionDocumentList';
  collection: string;
};
type UnionDataLookup = {
  type: string;
  resolveType: 'unionData';
  collection?: string;
  typeMap: { [templateName: string]: string };
};

const hashPasswordVisitor = async (node: any, path: string[]) => {
  const passwordValuePath = [...path, 'value'];
  const plaintextPassword = get(node, passwordValuePath);
  if (plaintextPassword) {
    set(
      node,
      passwordValuePath,
      await generatePasswordHash({ password: plaintextPassword })
    );
  }
};

const visitNodes = async (
  node: any,
  path: string[],
  callback: (node: any, path: string[]) => Promise<void> | void
) => {
  const [currentLevel, ...remainingLevels] = path;
  if (!remainingLevels?.length) {
    return callback(node, path);
  }
  if (Array.isArray(node[currentLevel])) {
    for (const item of node[currentLevel]) {
      await visitNodes(item, remainingLevels, callback);
    }
  } else {
    await visitNodes(node[currentLevel], remainingLevels, callback);
  }
};

const hashPasswordValues = async (
  data: Record<string, any>,
  passwordFields: string[][]
) =>
  Promise.all(
    passwordFields.map(async (passwordField) =>
      visitNodes(data, passwordField, hashPasswordVisitor)
    )
  );

const isGitKeep = (filepath: string, collection?: Collection<true>) =>
  filepath.endsWith(`.gitkeep.${collection?.format || 'md'}`);

const _indexContent = async ({
  database,
  level,
  documentPaths,
  enqueueOps,
  collection,
  passwordFields,
  isPartialReindex,
}: {
  database: Database;
  level: Level;
  documentPaths: string[];
  enqueueOps: (ops: BatchOp[]) => Promise<void>;
  collection?: Collection<true>;
  passwordFields?: string[][];
  isPartialReindex?: boolean;
}) => {
  let collectionIndexDefinitions: Record<string, IndexDefinition>;
  let collectionPath: string | undefined;
  if (collection) {
    const indexDefinitions = await database.getIndexDefinitions(level);
    collectionIndexDefinitions = indexDefinitions?.[collection.name];
    if (!collectionIndexDefinitions) {
      throw new Error(`No indexDefinitions for collection ${collection.name}`);
    }
    collectionPath = collection.path;
  }
  const tinaSchema = await database.getSchema();
  let templateInfo: CollectionTemplateable | null = null;
  if (collection) {
    templateInfo = tinaSchema.getTemplatesForCollectable(collection);
  }

  const folderTreeBuilder = new FolderTreeBuilder();
  await sequential(documentPaths, async (filepath) => {
    try {
      const aliasedData = await loadAndParseWithAliases(
        database.bridge,
        filepath,
        collection,
        templateInfo
      );

      // if we aren't able to load the data, we can't index it
      if (!aliasedData) {
        return;
      }

      if (passwordFields?.length) {
        await hashPasswordValues(aliasedData, passwordFields);
      }

      const normalizedPath = normalizePath(filepath);
      const rootSublevel = level.sublevel<string, Record<string, any>>(
        CONTENT_ROOT_PREFIX,
        SUBLEVEL_OPTIONS
      );
      const folderKey = folderTreeBuilder.update(
        normalizedPath,
        collectionPath || ''
      );
      if (isPartialReindex) {
        const item = await rootSublevel.get(normalizedPath);
        if (item) {
          await database.contentLevel.batch([
            ...makeRefOpsForDocument(
              normalizedPath,
              collection?.name,
              tinaSchema,
              item,
              'del',
              level
            ),
            ...makeIndexOpsForDocument<Record<string, any>>(
              normalizedPath,
              collection.name,
              collectionIndexDefinitions,
              item,
              'del',
              level
            ),
            // folder indices
            ...makeIndexOpsForDocument(
              normalizedPath,
              `${collection.name}_${folderKey}`,
              collectionIndexDefinitions,
              item,
              'del',
              level
            ),
            {
              type: 'del',
              key: normalizedPath,
              sublevel: rootSublevel,
            },
          ]);
        }
      }

      let putOps: BatchOp[] = [];
      if (!isGitKeep(filepath, collection)) {
        putOps = [
          ...makeRefOpsForDocument(
            normalizedPath,
            collection?.name,
            tinaSchema,
            aliasedData,
            'put',
            level
          ),
          ...makeIndexOpsForDocument<Record<string, any>>(
            normalizedPath,
            collection?.name,
            collectionIndexDefinitions,
            aliasedData,
            'put',
            level
          ),
          // folder indexes
          ...makeIndexOpsForDocument<Record<string, any>>(
            normalizedPath,
            `${collection?.name}_${folderKey}`,
            collectionIndexDefinitions,
            aliasedData,
            'put',
            level
          ),
        ];
      }

      await enqueueOps([
        ...putOps,
        {
          type: 'put',
          key: normalizedPath,
          value: indexRecord(aliasedData, collection),
          sublevel: level.sublevel<string, Record<string, any>>(
            CONTENT_ROOT_PREFIX,
            SUBLEVEL_OPTIONS
          ),
        },
      ]);
    } catch (error) {
      throw new TinaFetchError(`Unable to seed ${filepath}`, {
        originalError: error,
        file: filepath,
        collection: collection?.name,
      });
    }
  });

  if (collection) {
    await enqueueOps(
      makeFolderOpsForCollection(
        folderTreeBuilder.tree,
        collection,
        collectionIndexDefinitions,
        'put',
        level
      )
    );
  }
};

const _deleteIndexContent = async (
  database: Database,
  documentPaths: string[],
  enqueueOps: (ops: BatchOp[]) => Promise<void>,
  collection?: Collection<true>
) => {
  if (!documentPaths.length) {
    return;
  }

  let collectionIndexDefinitions: Record<string, IndexDefinition>;
  if (collection) {
    const indexDefinitions = await database.getIndexDefinitions(
      database.contentLevel
    );
    collectionIndexDefinitions = indexDefinitions?.[collection.name];
    if (!collectionIndexDefinitions) {
      throw new Error(`No indexDefinitions for collection ${collection.name}`);
    }
  }

  const tinaSchema = await database.getSchema();
  let templateInfo: CollectionTemplateable | null = null;
  if (collection) {
    templateInfo = tinaSchema.getTemplatesForCollectable(collection);
  }

  const rootLevel = database.contentLevel.sublevel<string, Record<string, any>>(
    CONTENT_ROOT_PREFIX,
    SUBLEVEL_OPTIONS
  );

  const folderTreeBuilder = new FolderTreeBuilder();
  await sequential(documentPaths, async (filepath) => {
    const itemKey = normalizePath(filepath);
    const item = await rootLevel.get(itemKey);
    if (item) {
      const folderKey = folderTreeBuilder.update(
        itemKey,
        collection?.path || ''
      );
      const aliasedData = templateInfo
        ? replaceNameOverrides(
            getTemplateForFile(templateInfo, item as any),
            item
          )
        : item;
      await enqueueOps([
        ...makeRefOpsForDocument(
          itemKey,
          collection?.name,
          tinaSchema,
          aliasedData,
          'del',
          database.contentLevel
        ),
        ...makeIndexOpsForDocument(
          itemKey,
          collection.name,
          collectionIndexDefinitions,
          aliasedData,
          'del',
          database.contentLevel
        ),
        // folder indexes
        ...makeIndexOpsForDocument<Record<string, any>>(
          itemKey,
          `${collection?.name}_${folderKey}`,
          collectionIndexDefinitions,
          aliasedData,
          'del',
          database.contentLevel
        ),
        { type: 'del', key: itemKey, sublevel: rootLevel },
      ]);
    }
  });
  if (collectionIndexDefinitions) {
    await enqueueOps(
      makeFolderOpsForCollection(
        folderTreeBuilder.tree,
        collection,
        collectionIndexDefinitions,
        'del',
        database.contentLevel
      )
    );
  }
};
