import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  buildDotTinaFiles,
  createDatabaseInternal,
  FilesystemBridge,
  type GraphQLResult,
  type Level,
  resolve,
  type TinaSchema,
} from '@tinacms/graphql';
import { parseMDX } from '@tinacms/mdx';
import { SqliteLevel } from 'sqlite-level';
import {
  documentShapeOf,
  fieldsOf,
  scalarItemOf,
  TEMPLATE_KEY,
} from '../../../../core/schema/children';
import {
  type CollectionSchema,
  type FieldSchema,
  hasValidator,
  type TemplateSchema,
} from '../../../../core/schema/types';
import { isRecord } from '../../../../utils/is-record';
import { ARRAY_FIELD_TYPE } from '../../../fields/array/array-field.schema';
import {
  type CollectionFormat,
  collectionFormats,
  type FormatAdapter,
  formatAdapterFor,
} from '../adapters/format-adapters';
import {
  bodyForIndex,
  bodyUnderBlock,
  EMPTY_BLOCK,
  markdownForIndex,
  readForIndex,
} from '../adapters/markdown.adapter';

export type { GraphQLResult } from '@tinacms/graphql';
export type GraphQLVariables = Record<string, unknown>;

export interface GraphQLPipelineOptions {
  rootDir: string;
  collections: CollectionSchema[];
  level?: Level;
  formatAdapters?: Partial<Record<CollectionFormat, FormatAdapter>>;
}

export interface GraphQLPipeline {
  execute(query: string, variables?: GraphQLVariables): Promise<GraphQLResult>;
  reindexPaths(paths: string[]): Promise<void>;
  /** Drops removed documents from the index, with their sort-index entries. */
  removePaths(paths: string[]): Promise<void>;
  close(): Promise<void>;
}

interface V3Field {
  type: string;
  name: string;
  label?: string;
  required: boolean;
  list?: boolean;
  isBody?: boolean;
  fields?: V3Field[];
  templates?: Array<Omit<TemplateSchema, 'fields'> & { fields: V3Field[] }>;
  collections?: string[];
}

// v3 has no `array` type. A v3 list is its item type with `list: true`. So an
// array of objects or templates becomes a list `object`, and an `of` array
// becomes a list of its scalar type. This bridge is the one place outside the
// array plugin that names the array type.
const toV3Field = (field: FieldSchema): V3Field => {
  const required = hasValidator(field, 'required');
  const of = scalarItemOf(field);
  if (of) {
    return {
      ...toV3Field(of),
      name: field.name,
      label: field.label,
      required,
      list: true,
    };
  }
  const fields = fieldsOf(field);
  const isArray = field.type === ARRAY_FIELD_TYPE;
  return {
    type: isArray ? 'object' : field.type,
    name: field.name,
    label: field.label,
    required,
    isBody: field.isBody,
    ...(isArray ? { list: true } : {}),
    ...(fields ? { fields: fields.map(toV3Field) } : {}),
    ...(field.templates
      ? {
          templates: field.templates.map((template) => ({
            ...template,
            fields: template.fields.map(toV3Field),
          })),
        }
      : {}),
    ...(field.collections ? { collections: field.collections } : {}),
  };
};

const toV3Collection = (collection: CollectionSchema) => ({
  name: collection.name,
  label: collection.label,
  path: collection.path,
  format: collectionFormats(collection.format)[0],
  ...(collection.templates
    ? {
        templates: collection.templates.map((template) => ({
          name: template.name,
          label: template.label,
          fields: template.fields.map(toV3Field),
        })),
      }
    : { fields: collection.fields.map(toV3Field) }),
});

const warnUnindexedFormats = (collections: CollectionSchema[]) => {
  for (const collection of collections) {
    const [primary, ...rest] = collectionFormats(collection.format);
    if (rest.length === 0) continue;
    console.warn(
      `Collection "${collection.name}" declares formats ${[primary, ...rest].join(', ')}, but GraphQL indexes "${primary}" only — ${rest.join(', ')} documents are editable but will not appear in query results.`
    );
  }
};

type IndexedDocument = Record<string, unknown>;

const normalizeCollectionPath = (value: string): string => {
  const normalized = path.posix.normalize(value.replace(/\\/g, '/'));
  let start = 0;
  let end = normalized.length;
  while (start < end && normalized[start] === '/') start += 1;
  while (end > start && normalized[end - 1] === '/') end -= 1;
  const trimmed = normalized.slice(start, end);
  return trimmed === '.' ? '' : trimmed;
};

const isPlaceholderPath = (filepath: string): boolean => {
  const base = path.posix.basename(filepath);
  return base === '.gitkeep' || base.startsWith('.gitkeep.');
};

interface IndexedCollection {
  schema: CollectionSchema;
  path: string;
  primaryFormat: CollectionFormat;
  adapter?: FormatAdapter;
  usesBuiltIn: boolean;
}

const usesBuiltInAdapter = (
  format: string,
  overrides: GraphQLPipelineOptions['formatAdapters']
): boolean => (format === 'md' || format === 'mdx') && !overrides?.[format];

const indexedCollectionsOf = (
  collections: CollectionSchema[],
  overrides?: Partial<Record<CollectionFormat, FormatAdapter>>
): IndexedCollection[] => {
  const indexed: IndexedCollection[] = [];
  for (const schema of collections) {
    if (schema.path === undefined) continue;
    const primaryFormat = collectionFormats(schema.format)[0];
    if (!primaryFormat) continue;
    indexed.push({
      schema,
      path: normalizeCollectionPath(schema.path),
      primaryFormat,
      adapter: schema.templates
        ? formatAdapterFor(primaryFormat, overrides)
        : undefined,
      usesBuiltIn: usesBuiltInAdapter(primaryFormat, overrides),
    });
  }
  return indexed;
};

const ownerForPath = (
  indexed: IndexedCollection[],
  filepath: string
): IndexedCollection | undefined => {
  const normalized = normalizeCollectionPath(filepath);
  return indexed
    .filter((candidate) => {
      const inFolder =
        candidate.path === '' || normalized.startsWith(`${candidate.path}/`);
      return (
        inFolder &&
        normalized.toLowerCase().endsWith(`.${candidate.primaryFormat}`)
      );
    })
    .sort((a, b) => b.path.length - a.path.length)[0];
};

// v3 throws during index seeding when a file names a retired template. Filter
// unindexable templated documents here so valid documents remain queryable.
const hasKnownTemplate = async (
  bridge: SeedingFilesystemBridge,
  collection: IndexedCollection,
  filepath: string
): Promise<boolean> => {
  if (!collection.schema.templates || !collection.adapter) return true;
  if (isPlaceholderPath(filepath)) return false;
  let raw: string;
  try {
    raw = await bridge.readFile(filepath);
  } catch (cause) {
    console.warn(
      `Skipping "${filepath}" from GraphQL index: it could not be read.`,
      cause
    );
    return false;
  }
  let parsed: unknown;
  try {
    // The editor can read or refuse a file differently, so read it as v3 does.
    if (collection.usesBuiltIn) {
      parsed = readForIndex(raw).data;
      // v3 indexes this data as JSON, which rejects a self-referencing anchor.
      JSON.stringify(parsed);
    } else {
      parsed = collection.adapter.parse(raw);
    }
  } catch (cause) {
    console.warn(
      `Skipping "${filepath}" from GraphQL index: it does not parse.`,
      cause
    );
    return false;
  }
  const templateName = isRecord(parsed) ? parsed[TEMPLATE_KEY] : undefined;
  if (documentShapeOf(collection.schema, templateName)) return true;
  if (templateName === undefined) {
    console.warn(
      `Skipping "${filepath}" from GraphQL index: collection "${collection.schema.name}" requires \`${TEMPLATE_KEY}\`, but the document has none.`
    );
  } else {
    console.warn(
      `Skipping "${filepath}" from GraphQL index: template "${String(templateName)}" is not in collection "${collection.schema.name}".`
    );
  }
  return false;
};

const warnBlockLeftOut = (filepath: string) =>
  console.warn(
    `Serving "${filepath}" from GraphQL index without the leading "---" text of its body: with that text, the body does not parse correctly.`
  );

class SeedingFilesystemBridge extends FilesystemBridge {
  constructor(
    rootDir: string,
    private readonly indexed: IndexedCollection[],
    private readonly overrides: GraphQLPipelineOptions['formatAdapters'],
    private readonly tinaSchema: TinaSchema
  ) {
    super(rootDir);
  }

  /** The file as it is on disk. */
  readFile(filepath: string): Promise<string> {
    return super.get(filepath);
  }

  /** v3 reads each content file through here before it parses it. */
  override async get(filepath: string): Promise<string> {
    const raw = await super.get(filepath);
    const format = path.posix.extname(filepath).slice(1).toLowerCase();
    // A custom adapter may not split a file the way the built-in one does.
    if (!usesBuiltInAdapter(format, this.overrides)) return raw;
    // Read as body, the block names no template, and v3 needs one.
    const owner = ownerForPath(this.indexed, filepath);
    const text = owner?.schema.templates ? raw : markdownForIndex(raw);
    if (text === raw) return this.withReadableBody(filepath, raw);
    // Serve the whole body only if it keeps every node that the raw file gives.
    const before = this.bodyNodes(filepath, raw);
    const after = this.bodyNodes(filepath, text);
    const keepsPage =
      !before ||
      (after &&
        isDeepStrictEqual(after.slice(after.length - before.length), before));
    if (keepsPage) return text;
    warnBlockLeftOut(filepath);
    return raw;
  }

  /**
   * A save puts a leading block that v3 cannot parse under the fields. Leave it
   * out, as v3 does before the save, so that the page keeps the text under it.
   */
  private withReadableBody(filepath: string, text: string): string {
    const body = bodyForIndex(text);
    const under = body && bodyUnderBlock(body);
    if (!body || under === undefined) return text;
    const head =
      text.slice(0, -body.length).replace(/^\uFEFF/, '') || EMPTY_BLOCK;
    const readable = `${head}${under}`;
    if (this.bodyNodes(filepath, text) || !this.bodyNodes(filepath, readable)) {
      return text;
    }
    warnBlockLeftOut(filepath);
    return readable;
  }

  /** The nodes v3 serves for this text, or undefined if it serves none. */
  private bodyNodes(filepath: string, text: string) {
    const owner = ownerForPath(this.indexed, filepath);
    if (!owner) return undefined;
    let file: ReturnType<typeof readForIndex>;
    try {
      file = readForIndex(text);
    } catch {
      return undefined;
    }
    const { fields, templates } = this.tinaSchema.getCollection(
      owner.schema.name
    );
    const shape =
      fields ??
      templates?.find(({ name }) => name === file.data?.[TEMPLATE_KEY])?.fields;
    const field = shape?.find((candidate) => candidate.isBody);
    if (field?.type !== 'rich-text') return undefined;
    const { children } = parseMDX(file.content, field, (url) => url);
    return children[0]?.type === 'invalid_markdown' ? undefined : children;
  }

  override async glob(pattern: string, extension: string): Promise<string[]> {
    const paths = await super.glob(pattern, extension);
    const normalizedPattern = normalizeCollectionPath(pattern);
    const format = extension.replace(/^\./, '');
    const collection = this.indexed.find(
      (candidate) =>
        candidate.path === normalizedPattern &&
        candidate.primaryFormat === format
    );
    if (!collection?.schema.templates) return paths;
    const kept: string[] = [];
    for (const filepath of paths) {
      if (ownerForPath(this.indexed, filepath) !== collection) continue;
      if (await hasKnownTemplate(this, collection, filepath)) {
        kept.push(filepath);
      }
    }
    return kept;
  }
}

export const createGraphQLPipeline = async (
  options: GraphQLPipelineOptions
): Promise<GraphQLPipeline> => {
  warnUnindexedFormats(options.collections);
  const indexed = indexedCollectionsOf(
    options.collections,
    options.formatAdapters
  );
  const level =
    options.level ??
    new SqliteLevel<string, IndexedDocument>({
      filename: ':memory:',
      valueEncoding: 'json',
    });
  const schema = { collections: options.collections.map(toV3Collection) };
  const { graphQLSchema, tinaSchema, lookup } = await buildDotTinaFiles({
    config: { schema },
    buildSDK: false,
  });
  const bridge = new SeedingFilesystemBridge(
    options.rootDir,
    indexed,
    options.formatAdapters,
    tinaSchema
  );
  const database = createDatabaseInternal({
    bridge,
    level,
    tinaDirectory: 'tina',
  });
  await database.indexContent({ graphQLSchema, tinaSchema, lookup });
  let indexing: Promise<void> = Promise.resolve();
  return {
    execute: (query, variables = {}) =>
      resolve({ database, query, variables, verbose: false }),
    reindexPaths: async (paths) => {
      const run = indexing
        .catch(() => {})
        .then(async () => {
          const indexable: string[] = [];
          const skipped: string[] = [];
          for (const filepath of new Set(paths)) {
            const owner = ownerForPath(indexed, filepath);
            if (
              !owner?.schema.templates ||
              (await hasKnownTemplate(bridge, owner, filepath))
            ) {
              indexable.push(filepath);
            } else {
              skipped.push(filepath);
            }
          }
          if (skipped.length > 0) {
            await database.deleteContentByPaths(skipped);
            await database.deleteIndexEntriesForPaths(skipped);
          }
          if (indexable.length > 0) {
            await database.indexContentByPaths(indexable);
          }
        });
      indexing = run;
      await run;
    },
    removePaths: async (paths) => {
      const run = indexing
        .catch(() => {})
        .then(async () => {
          await database.deleteContentByPaths(paths);
          await database.deleteIndexEntriesForPaths(paths);
        });
      indexing = run;
      await run;
    },
    close: async () => {
      await indexing.catch(() => {});
      await level.close();
    },
  };
};
