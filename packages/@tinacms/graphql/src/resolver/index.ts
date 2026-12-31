/**

*/

import path from 'path';
import { isValid } from 'date-fns';
import { JSONPath } from 'jsonpath-plus';
import { NAMER } from '../ast-builder';
import { Database } from '../database';
import { folderRecords } from '../database/folder-date-sort';
import { parseMDX, serializeMDX } from '../mdx';
import { assertShape, lastItem, sequential, storageKeys } from '../util';
import { visitReferences } from '../references/visit';

import type {
  Collectable,
  Collection,
  ReferenceType,
  Template,
  TinaField,
  TinaSchema,
} from '@tinacms/schema-tools';
import {
  ERR_ALREADY_EXISTS,
  RELATIVE_PATH_REGEX,
  normalizePath,
} from '@tinacms/schema-tools';

import type { GraphQLConfig } from '../types';

import { GraphQLError } from 'graphql';
import { generatePasswordHash } from '../auth/utils';
import {
  FilterCondition,
  REFS_COLLECTIONS_SORT_KEY,
  REFS_PATH_FIELD,
  REFS_REFERENCE_FIELD,
  ensureUTC,
  makeFilterChain,
  OP,
  INDEX_FIELD_MAX_LENGTH,
} from '../database/datalayer';
import { TinaGraphQLError, TinaParseDocumentError } from './error';
import { collectConditionsForField, resolveReferences } from './filter-utils';
import {
  assertNewUsersHavePasswords,
  findUserInCollection,
  getUserDocumentContext,
} from './auth-fields';
import {
  resolveMediaCloudToRelative,
  resolveMediaRelativeToCloud,
} from './media-utils';

export type AuthCollectionWriteOp =
  | 'create'
  | 'update'
  | 'rename'
  | 'delete'
  | 'addPending'
  | 'createFolder';

/**
 * The signed-in user behind a request. Leave it undefined only when the caller
 * vouches for the call itself, and pass null when nobody is signed in.
 */
export type CtxUser = { sub?: string } | null | undefined;

// NOTE: [5 Oct 2026] EK - Queues writes to the auth collection so a save cannot
// write back a copy read before another one. Per process, so instances can race.
const authCollectionWrites = new WeakMap<Database, Promise<unknown>>();

// A rename or delete can rewrite references in any document, so it holds the whole database.
const activeWrites = new WeakMap<Database, Set<string | null>>();

type DocumentPath = { collectionName: string; relativePath: string };
type CreateDocumentArgs = DocumentPath & { body: Record<string, unknown> };
type UpdateDocumentArgs = DocumentPath & {
  newRelativePath?: string;
  newBody?: Record<string, unknown>;
};

interface ResolverConfig {
  config?: GraphQLConfig;
  database: Database;
  tinaSchema: TinaSchema;
  isAudit: boolean;
  ctxUser?: CtxUser;
}

const preserveKeyOrder = (
  existing: object,
  updated: Record<string, unknown>
) => ({
  ...Object.fromEntries(
    Object.keys(existing)
      .filter((key) => Object.hasOwn(updated, key))
      .map((key) => [key, updated[key]])
  ),
  ...updated,
});

// The editor may append a blank paragraph after the document content.
const hasRichTextContent = (value: unknown): boolean => {
  if (
    !value ||
    typeof value !== 'object' ||
    !('type' in value) ||
    value.type !== 'root' ||
    !('children' in value) ||
    !Array.isArray(value.children)
  )
    return false;
  const first = value.children[0];
  // The MDX serializer writes the first raw node's value verbatim.
  if (first?.type === 'invalid_markdown')
    return typeof first.value === 'string' && first.value.trim().length > 0;
  return value.children.some((node) => {
    if (node?.type !== 'p') return node != null;
    return (
      Array.isArray(node.children) &&
      node.children.some(
        (leaf: { type?: string; text?: string }) =>
          (leaf?.type !== undefined && leaf.type !== 'text') ||
          leaf?.text !== ''
      )
    );
  });
};

export const createResolver = (args: ResolverConfig) => {
  return new Resolver(args);
};

export const resolveFieldData = async (
  { namespace, ...field }: TinaField<true>,
  rawData: unknown,
  accumulator: { [key: string]: unknown },
  tinaSchema: TinaSchema,
  config?: GraphQLConfig,
  isAudit?: boolean
) => {
  if (!rawData) {
    return undefined;
  }
  assertShape<{ [key: string]: unknown }>(rawData, (yup) => yup.object());
  const value = Object.hasOwn(rawData, field.name)
    ? rawData[field.name]
    : undefined;
  if (field.partialUpdates && field.list && field.required && value == null) {
    accumulator[field.name] = [];
    return;
  }
  switch (field.type) {
    case 'displayOnly':
      break;
    case 'string':
    case 'datetime': {
      const formatDate = (date: unknown) =>
        date instanceof Date ? date.toISOString() : date;
      accumulator[field.name] =
        field.list && Array.isArray(value)
          ? value.map(formatDate)
          : formatDate(value);
      break;
    }
    case 'boolean':
    case 'number':
      accumulator[field.name] = value;
      break;
    case 'reference':
      if (value) {
        accumulator[field.name] = value;
      }
      break;
    case 'password':
      accumulator[field.name] = {
        value: undefined, // never resolve the password hash
        passwordChangeRequired: value['passwordChangeRequired'] ?? false,
      };
      break;
    case 'image':
      accumulator[field.name] = resolveMediaRelativeToCloud(
        value as string,
        config,
        tinaSchema.schema
      );
      break;
    case 'rich-text': {
      const parse = (source: unknown) => {
        const tree = parseMDX(
          source as string,
          field,
          (url) =>
            resolveMediaRelativeToCloud(
              url,
              config,
              tinaSchema.schema
            ) as string
        );
        const first = tree?.children[0];
        if (isAudit && first?.type === 'invalid_markdown') {
          throw new GraphQLError(
            `${first.message}${
              first.position
                ? ` at line ${first.position.start.line}, column ${first.position.start.column}`
                : ''
            }`
          );
        }
        return tree;
      };
      if (field.list) {
        if (value == null) {
          if (field.required && field.itemRequired !== undefined)
            accumulator[field.name] = [];
          return;
        }
        const emptyItem = () => (field.itemRequired ? parse('') : null);
        assertShape<unknown[]>(value, (yup) => yup.array());
        accumulator[field.name] = value.map((item) => {
          if (item == null) return emptyItem();
          // The Slate JSON parser consumes the stored tree directly.
          if (
            field.parser?.type === 'slatejson' &&
            typeof item === 'object' &&
            'children' in item &&
            Array.isArray(item.children)
          ) {
            return parse(item);
          }
          return typeof item === 'string' ? parse(item) : emptyItem();
        });
      } else {
        accumulator[field.name] = parse(value);
      }
      break;
    }
    case 'object':
      if (field.list) {
        if (!value) {
          return;
        }

        assertShape<{ [key: string]: unknown }[]>(value, (yup) =>
          yup.array().of(yup.object().required())
        );
        accumulator[field.name] = await sequential(value, async (item) => {
          const template = tinaSchema.getTemplateForData({
            data: item,
            collection: {
              namespace,
              ...field,
            },
          });
          const payload = {};
          await sequential(template.fields, async (field) => {
            await resolveFieldData(
              field,
              item,
              payload,
              tinaSchema,
              config,
              isAudit
            );
          });
          const isUnion = !!field.templates;
          return isUnion
            ? {
                _template: lastItem(template.namespace),
                ...payload,
              }
            : payload;
        });
      } else {
        if (!value) {
          return;
        }

        const template = tinaSchema.getTemplateForData({
          data: value,
          collection: {
            namespace,
            ...field,
          },
        });
        const payload = {};
        await sequential(template.fields, async (field) => {
          await resolveFieldData(
            field,
            value,
            payload,
            tinaSchema,
            config,
            isAudit
          );
        });
        const isUnion = !!field.templates;
        accumulator[field.name] = isUnion
          ? {
              _template: lastItem(template.namespace),
              ...payload,
            }
          : payload;
      }

      break;
    default:
      return field;
  }
  return accumulator;
};

export const transformDocumentIntoPayload = async (
  fullPath: string,
  rawData: { _collection; _template },
  tinaSchema: TinaSchema,
  config?: GraphQLConfig,
  isAudit?: boolean,
  hasReferences?: boolean
) => {
  const collection = tinaSchema.getCollection(rawData._collection);
  const normalizedPath = normalizePath(fullPath);
  try {
    const template = tinaSchema.getTemplateForData({
      data: rawData,
      collection,
    });

    const {
      base: basename,
      ext: extension,
      name: filename,
    } = path.parse(normalizedPath);

    const relativePath = normalizedPath
      .replace(collection.path, '')
      .replace(/^\/|\/$/g, '');

    const breadcrumbs = relativePath.replace(extension, '').split('/');

    const data = {
      _collection: rawData._collection,
      _template: rawData._template,
    };
    try {
      await sequential(template.fields, async (field) => {
        return resolveFieldData(
          field,
          rawData,
          data,
          tinaSchema,
          config,
          isAudit
        );
      });
    } catch (e) {
      throw new TinaParseDocumentError({
        originalError: e,
        collection: collection.name,
        includeAuditMessage: !isAudit,
        file: relativePath,
      });
    }

    const titleField = template.fields.find((x) => {
      // @ts-ignore
      if (x.type === 'string' && x?.isTitle) {
        return true;
      }
    });
    const titleFieldName = titleField?.name;
    const title = data[titleFieldName || ' '] || null;

    return {
      __typename: collection.fields
        ? NAMER.documentTypeName(collection.namespace)
        : NAMER.documentTypeName(template.namespace),
      id: normalizedPath,
      ...data,
      _sys: {
        title: title || '',
        basename,
        filename,
        extension,
        hasReferences,
        path: normalizedPath,
        relativePath,
        breadcrumbs,
        collection,
        template: lastItem(template.namespace),
      },
      _values: data,
      _rawData: rawData,
    };
  } catch (e) {
    if (e instanceof TinaGraphQLError) {
      // Attach additional information
      throw new TinaGraphQLError(e.message, {
        requestedDocument: fullPath,
        ...e.extensions,
      });
    }
    throw e;
  }
};

/**
 * Updates a property in an object using a JSONPath.
 * @param obj - The object to update.
 * @param path - The JSONPath string.
 * @param newValue - The new value to set at the specified path.
 * @returns the updated object.
 */
export const updateObjectWithJsonPath = (
  obj: any,
  path: string,
  oldValue: any,
  newValue: any
) => {
  let updated = false;
  // Handle the case where path is a simple top-level property
  if (!path.includes('.') && !path.includes('[')) {
    if (path in obj && obj[path] === oldValue) {
      obj[path] = newValue;
      updated = true;
    }
    return { object: obj, updated };
  }

  // Extract the parent path (everything except the last segment)
  const parentPath = path.replace(/\.[^.\[\]]+$/, '');
  const keyToUpdate = path.match(/[^.\[\]]+$/)[0];

  // Use JSONPath to locate all parent objects
  const parents = JSONPath({
    path: parentPath,
    json: obj,
    resultType: 'value',
  });

  if (parents.length > 0) {
    parents.forEach((parent) => {
      if (parent && typeof parent === 'object' && keyToUpdate in parent) {
        // Check if the current value matches the oldValue
        if (parent[keyToUpdate] === oldValue) {
          // Update the property with the new value
          parent[keyToUpdate] = newValue;
          updated = true;
        }
      }
    });
  }

  return { object: obj, updated };
};

/**
 * The resolver provides functions for all possible types of lookup
 * values and retrieves them from the database
 */
export class Resolver {
  public config: GraphQLConfig;
  public database: Database;
  public tinaSchema: TinaSchema;
  public isAudit: boolean;
  public ctxUser: CtxUser;

  constructor(public init: ResolverConfig) {
    this.config = init.config;
    this.database = init.database;
    this.tinaSchema = init.tinaSchema;
    this.isAudit = init.isAudit;
    this.ctxUser = init.ctxUser;
  }

  public resolveCollection = async (
    _args,
    collectionName: string,
    hasDocuments?: boolean
  ) => {
    const collection = this.tinaSchema.getCollection(collectionName);
    const extraFields = {};
    // const res = this.tinaSchema.getTemplatesForCollectable(collection);
    // if (res.type === "object") {
    //   extraFields["fields"] = res.template.fields;
    // }
    // if (res.type === "union") {
    //   extraFields["templates"] = res.templates;
    // }

    return {
      // return the collection and hasDocuments to resolve documents at a lower level
      documents: { collection: collection, hasDocuments },
      ...collection,
      ...extraFields,
    };
  };

  public getRaw = async (fullPath: unknown) => {
    if (typeof fullPath !== 'string') {
      throw new Error(
        `fullPath must be of type string for getDocument request`
      );
    }

    return this.database.get<{
      _collection: string;
      _template: string;
    }>(fullPath);
  };

  public getDocumentOrDirectory = async (
    fullPath: unknown,
    indexEntry?: object
  ) => {
    if (typeof fullPath !== 'string') {
      throw new Error(
        `fullPath must be of type string for getDocumentOrDirectory request`
      );
    }
    const folderRecord = folderRecords.get(indexEntry);
    // A document can be saved at a folder record path.
    if (folderRecord?.__folderBasename) {
      return {
        __typename: 'Folder',
        name: folderRecord.__folderBasename,
        path: folderRecord.__folderPath,
      };
    }
    const rawData = await this.getRaw(fullPath);
    if (rawData['__folderBasename']) {
      return {
        __typename: 'Folder',
        name: rawData['__folderBasename'],
        path: rawData['__folderPath'],
      };
    } else {
      return transformDocumentIntoPayload(
        fullPath,
        rawData,
        this.tinaSchema,
        this.config,
        this.isAudit
      );
    }
  };

  public getDocument = async (
    fullPath: unknown,
    opts: {
      collection?: Collection<true>;
      checkReferences?: boolean;
    } = {}
  ) => {
    if (typeof fullPath !== 'string') {
      throw new Error(
        `fullPath must be of type string for getDocument request`
      );
    }

    const rawData = await this.getRaw(fullPath);
    const hasReferences = opts?.checkReferences
      ? await this.hasReferences(fullPath, opts.collection)
      : undefined;
    return transformDocumentIntoPayload(
      fullPath,
      rawData,
      this.tinaSchema,
      this.config,
      this.isAudit,
      hasReferences
    );
  };

  public deleteDocument = async (fullPath: unknown) => {
    if (typeof fullPath !== 'string') {
      throw new Error(
        `fullPath must be of type string for getDocument request`
      );
    }

    await this.database.delete(fullPath);
  };

  public buildObjectMutations = async (
    fieldValue: any,
    field: Collectable,
    existingData?: Record<string, any> | Record<string, any>[]
  ) => {
    const markdown =
      'format' in field && (field.format === 'md' || field.format === 'mdx');
    if (field.fields) {
      const objectTemplate = field;
      if (Array.isArray(fieldValue)) {
        const idField = objectTemplate.fields.find((field) => field.uid);
        if (idField) {
          // check for duplicate ids in the data array
          const ids = fieldValue.map((d) => d[idField.name]);
          const duplicateIds = ids.filter(
            (id, index) => ids.indexOf(id) !== index
          );
          if (duplicateIds.length > 0) {
            throw new Error(
              `Duplicate ids found in array for field marked as identifier: ${idField.name}`
            );
          }
        }
        return Promise.all(
          fieldValue.map(async (item) =>
            // @ts-ignore FIXME Argument of type 'string | object' is not assignable to parameter of type '{ [fieldName: string]: string | object | (string | object)[]; }'
            {
              return this.buildFieldMutations(
                item,
                objectTemplate as any,
                idField &&
                  existingData &&
                  existingData?.find(
                    (d) => d[idField.name] === item[idField.name]
                  )
              );
            }
          )
        );
      } else {
        return this.buildFieldMutations(
          // @ts-ignore FIXME Argument of type 'string | object' is not assignable to parameter of type '{ [fieldName: string]: string | object | (string | object)[]; }'
          fieldValue,
          //@ts-ignore
          objectTemplate,
          existingData,
          markdown
        );
      }
    }
    if (field.templates) {
      if (Array.isArray(fieldValue)) {
        return Promise.all(
          fieldValue.map(async (item) => {
            if (typeof item === 'string') {
              throw new Error(
                //@ts-ignore
                `Expected object for template value for field ${field.name}`
              );
            }
            const templates = field.templates.map((templateOrTemplateName) => {
              return templateOrTemplateName;
            });
            const [templateName] = Object.entries(item)[0];
            const template = templates.find(
              //@ts-ignore
              (template) => template.name === templateName
            );
            if (!template) {
              throw new Error(`Expected to find template ${templateName}`);
            }
            return {
              // @ts-ignore FIXME Argument of type 'unknown' is not assignable to parameter of type '{ [fieldName: string]: string | { [key: string]: unknown; } | (string | { [key: string]: unknown; })[]; }'
              ...(await this.buildFieldMutations(
                item[template.name],
                template
              )),
              //@ts-ignore
              _template: template.name,
            };
          })
        );
      } else {
        if (typeof fieldValue === 'string') {
          throw new Error(
            //@ts-ignore
            `Expected object for template value for field ${field.name}`
          );
        }
        const templates = field.templates.map((templateOrTemplateName) => {
          return templateOrTemplateName;
        });
        const [templateName] = Object.entries(fieldValue)[0];
        const template = templates.find(
          //@ts-ignore
          (template) => template.name === templateName
        );
        if (!template) {
          throw new Error(`Expected to find template ${templateName}`);
        }
        return {
          // @ts-ignore FIXME Argument of type 'unknown' is not assignable to parameter of type '{ [fieldName: string]: string | { [key: string]: unknown; } | (string | { [key: string]: unknown; })[]; }'
          ...(await this.buildFieldMutations(
            fieldValue[template.name],
            template,
            !Array.isArray(existingData) &&
              existingData?._template === templateName
              ? existingData
              : undefined,
            markdown
          )),
          //@ts-ignore
          _template: template.name,
        };
      }
    }
  };

  public resolveAddPendingDocument = async ({
    collectionName,
    relativePath,
    templateName,
  }: {
    collectionName: string;
    relativePath: string;
    templateName: string;
  }) => {
    const { collection, realPath } = this.getValidatedPath(
      collectionName,
      relativePath
    );
    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'addPending',
    });

    const alreadyExists = await this.database.documentExists(realPath);
    if (alreadyExists) {
      throw new Error(
        `Unable to add document, ${realPath} ${ERR_ALREADY_EXISTS}`
      );
    }

    const templateInfo = this.tinaSchema.getTemplatesForCollectable(collection);
    switch (templateInfo.type) {
      case 'object':
        await this.database.addPendingDocument(realPath, {});
        break;
      case 'union':
        if (!templateName) {
          throw new Error(
            `Must specify a template when creating content for a collection with multiple templates. Possible templates are: ${templateInfo.templates
              .map((t) => lastItem(t.namespace))
              .join(' ')}`
          );
        }

        const template = templateInfo.templates.find(
          (template) => lastItem(template.namespace) === templateName
        );
        if (!template) {
          throw new Error(
            `Expected to find template named ${templateName} in collection "${
              collection.name
            }" but none was found. Possible templates are: ${templateInfo.templates
              .map((t) => lastItem(t.namespace))
              .join(' ')}`
          );
        }
        await this.database.addPendingDocument(realPath, {
          _template: lastItem(template.namespace),
        });
    }
    return this.getDocument(realPath);
  };

  // Keep stored fields that are no longer in the schema.
  public resolveLegacyValues = (oldDoc, collection: Collection<true>) => {
    const legacyValues = {};
    Object.entries(oldDoc).forEach(([key, value]) => {
      if (storageKeys.has(key)) {
        return;
      }
      // if we have a template key and templates in the collection
      if (oldDoc._template && collection.templates) {
        const template = collection.templates?.find(
          ({ name }) => name === oldDoc._template
        );
        if (template) {
          if (!template.fields.find(({ name }) => name === key)) {
            legacyValues[key] = value;
          }
        }
      }
      // if we have a collection key and fields in the collection
      if (oldDoc._collection && collection.fields) {
        if (!collection.fields.find(({ name }) => name === key)) {
          legacyValues[key] = value;
        }
      }
    });
    return legacyValues;
  };

  private getCollectionWithName = (collectionName: string) => {
    const collectionNames = this.tinaSchema
      .getCollections()
      .map((item) => item.name);

    if (!collectionNames.includes(collectionName)) {
      throw new Error(
        `"collection" must be one of: [${collectionNames.join(
          ', '
        )}] but got ${collectionName}`
      );
    }

    return this.tinaSchema.getCollection(collectionName);
  };

  private static sanitizePath(input: string): string {
    if (input.includes('\0')) {
      throw new Error('Invalid path: null bytes are not allowed');
    }
    return input.replace(/\\/g, '/');
  }

  private static validateRelativePath(relativePath: string): void {
    if (!relativePath.trim()) {
      throw new Error(
        'Invalid path: relativePath cannot be empty or whitespace'
      );
    }
    if (relativePath !== relativePath.trim()) {
      throw new Error(
        'Invalid path: relativePath cannot have leading or trailing whitespace'
      );
    }
    if (!RELATIVE_PATH_REGEX.test(relativePath)) {
      throw new Error('Invalid path: relativePath contains invalid characters');
    }
  }

  private validatePath = (
    fullPath: string,
    collection: Collection<true>,
    relativePath?: string
  ) => {
    if (fullPath.includes('\0')) {
      throw new Error('Invalid path: null bytes are not allowed');
    }
    const normalizedPath = path.normalize(fullPath.replace(/\\/g, '/'));
    const normalizedCollectionPath = path.normalize(collection.path);
    const relative = path.relative(normalizedCollectionPath, normalizedPath);
    if (relative.startsWith('..')) {
      throw new Error(`Invalid path: path escapes the collection directory`);
    }
    if (path.isAbsolute(relative)) {
      throw new Error(`Invalid path: absolute paths are not allowed`);
    }

    // Validate file extension matches collection format
    if (relativePath) {
      Resolver.validateRelativePath(relativePath);

      const collectionFormat = collection.format || 'md';
      const fileExtension = path.extname(relativePath).toLowerCase().slice(1);

      if (fileExtension !== collectionFormat) {
        throw new Error(
          `Invalid file extension: expected '.${collectionFormat}' but got '.${fileExtension}'`
        );
      }
    }
  };

  private assertAuthCollectionWrite = async ({
    collection,
    realPath,
    op,
  }: {
    collection: Collection<true>;
    realPath: string;
    op: AuthCollectionWriteOp;
  }) => {
    const authCollection = this.tinaSchema
      .getCollections()
      .find((c) => c.isAuthCollection);
    if (!authCollection) {
      return;
    }
    const normalizedPath = normalizePath(realPath);
    if (
      collection.name !== authCollection.name &&
      !this.isStoredInCollection(normalizedPath, authCollection)
    ) {
      return;
    }

    // NOTE: [02 Oct 2026] EK - TinaCloud runs this against an older graphql's
    // Database, which has no authCollection, so default to the internal one's.
    const { admins, allowUnauthenticatedWrites } = this.database
      .authCollection ?? { admins: [], allowUnauthenticatedWrites: true };
    if (this.ctxUser === undefined && allowUnauthenticatedWrites) {
      return;
    }

    const sub = this.ctxUser?.sub;
    const userStorePath = normalizePath(
      path.join(authCollection.path, 'index.json')
    );
    if (
      op === 'update' &&
      normalizedPath === userStorePath &&
      typeof sub === 'string' &&
      sub !== '' &&
      admins.includes(sub) &&
      (await this.isStoredUser(sub))
    ) {
      return;
    }

    throw new Error('Not authorized');
  };

  private hasPartialUpdates() {
    return this.tinaSchema
      .getCollections()
      .some(
        (c) =>
          c.fields?.some((f) => f.partialUpdates) ||
          c.templates?.some((t) => t.fields.some((f) => f.partialUpdates))
      );
  }

  private async withDocumentWrite<T>(
    document: DocumentPath | null,
    write: () => Promise<T>
  ) {
    if (!this.hasPartialUpdates()) return write();
    const key = document
      ? this.getValidatedPath(document.collectionName, document.relativePath)
          .realPath
      : null;
    const writes = activeWrites.get(this.database) ?? new Set<string | null>();
    if (writes.has(null) || (key === null ? writes.size : writes.has(key)))
      throw new Error('Concurrent document write. Refresh and retry.');
    activeWrites.set(this.database, writes);
    writes.add(key);
    try {
      return await write();
    } finally {
      writes.delete(key);
      if (!writes.size) activeWrites.delete(this.database);
    }
  }

  private assertReferenceUpdates = async (
    realPath: string,
    collection: Collection<true>,
    operation: 'rename' | 'delete'
  ) => {
    const collections = this.tinaSchema.getCollections();
    const validateRemoval = operation === 'delete' && this.hasPartialUpdates();
    if (!validateRemoval && !collections.some((c) => c.isAuthCollection))
      return;
    const collRefs = await this.findReferences(realPath, collection);
    for (const docsWithRefs of Object.values(collRefs)) {
      for (const pathToDocWithRef of Object.keys(docsWithRefs)) {
        if (operation === 'delete' && pathToDocWithRef === realPath) continue;
        const source =
          this.tinaSchema.getCollectionByFullPath(pathToDocWithRef);
        await this.assertAuthCollectionWrite({
          collection: source,
          realPath: pathToDocWithRef,
          op: 'update',
        });
        if (validateRemoval) {
          // Check all rewrites before deleting. The write pass reads fresh data.
          const copy = structuredClone(await this.getRaw(pathToDocWithRef));
          visitReferences(copy, source, this.tinaSchema, (reference) => {
            if (reference.value === realPath) reference.replace(null);
          });
        }
      }
    }
  };

  private isAuthCollectionPath = (realPath: string) => {
    const authCollection = this.tinaSchema
      .getCollections()
      .find((c) => c.isAuthCollection);
    return (
      !!authCollection &&
      this.isStoredInCollection(normalizePath(realPath), authCollection)
    );
  };

  private withAuthCollectionLock = <T>(
    realPath: string,
    write: () => Promise<T>
  ): Promise<T> => {
    if (!this.isAuthCollectionPath(realPath)) {
      return write();
    }
    const previous = authCollectionWrites.get(this.database);
    const current = previous ? previous.then(write, write) : write();
    authCollectionWrites.set(
      this.database,
      current.catch(() => undefined)
    );
    return current;
  };

  private isStoredInCollection = (
    realPath: string,
    collection: Collection<true>
  ) => {
    try {
      return (
        this.tinaSchema.getCollectionByFullPath(realPath)?.name ===
        collection.name
      );
    } catch {
      return false;
    }
  };

  private isStoredUser = async (sub: string) => {
    try {
      const { userField, users } = await getUserDocumentContext(
        this.tinaSchema,
        this
      );
      return (
        Array.isArray(users) && !!findUserInCollection(users, userField, sub)
      );
    } catch {
      return false;
    }
  };

  // Stored references use POSIX paths.
  private getValidatedPath = (
    collectionName: string,
    relativePath: string,
    options?: {
      /** Additional path segments to append (e.g., for creating folders) */
      extraSegments?: string[];
      /** Whether to validate file extension matches collection format (default: true) */
      validateExtension?: boolean;
    }
  ): { collection: Collection<true>; realPath: string } => {
    Resolver.validateRelativePath(relativePath);
    const collection = this.getCollectionWithName(collectionName);
    const sanitizedRelativePath = Resolver.sanitizePath(relativePath);
    const pathSegments = [collection.path, sanitizedRelativePath];

    if (options?.extraSegments) {
      pathSegments.push(...options.extraSegments.map(Resolver.sanitizePath));
    }

    const realPath = normalizePath(path.join(...pathSegments));
    const shouldValidateExtension = options?.validateExtension !== false;
    this.validatePath(
      realPath,
      collection,
      shouldValidateExtension ? sanitizedRelativePath : undefined
    );

    return { collection, realPath };
  };

  /*
   * Used for getDocument, get<Collection>Document.
   */
  public resolveRetrievedDocument = async ({
    collectionName,
    relativePath,
  }: {
    collectionName: string;
    relativePath: string;
  }) => {
    const { collection, realPath } = this.getValidatedPath(
      collectionName,
      relativePath
    );
    return this.getDocument(realPath, {
      collection,
      checkReferences: true,
    });
  };

  /*
   * Used for createFolder, create<Collection>Folder
   */
  public resolveCreateFolder = async ({
    collectionName,
    relativePath,
  }: {
    collectionName: string;
    relativePath: string;
  }) => {
    const collection = this.getCollectionWithName(collectionName);
    Resolver.validateRelativePath(relativePath);
    const realPath = path.join(
      collection.path,
      relativePath,
      `.gitkeep.${collection.format || 'md'}`
    );
    this.validatePath(realPath, collection);
    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'createFolder',
    });
    const alreadyExists = await this.database.documentExists(realPath);
    if (alreadyExists) {
      throw new Error(
        `Unable to add folder, ${realPath} ${ERR_ALREADY_EXISTS}`
      );
    }
    await this.database.put(
      realPath,
      { _is_tina_folder_placeholder: true },
      collection.name
    );
    return this.getDocument(realPath);
  };

  public resolveCreateDocument = (args: CreateDocumentArgs) =>
    this.withDocumentWrite(args, () => this.createDocument(args));

  private createDocument = async ({
    collectionName,
    relativePath,
    body,
  }: CreateDocumentArgs) => {
    const { collection, realPath } = this.getValidatedPath(
      collectionName,
      relativePath
    );
    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'create',
    });
    const alreadyExists = await this.database.documentExists(realPath);
    if (alreadyExists) {
      throw new Error(
        `Unable to add document, ${realPath} ${ERR_ALREADY_EXISTS}`
      );
    }

    const params = await this.buildObjectMutations(body, collection);
    // @ts-expect-error
    await this.database.put(realPath, params, collection.name);
    return this.getDocument(realPath);
  };

  public resolveUpdateDocument = async (args: UpdateDocumentArgs) => {
    const { realPath } = this.getValidatedPath(
      args.collectionName,
      args.relativePath
    );
    return this.withDocumentWrite(args.newRelativePath ? null : args, () =>
      this.withAuthCollectionLock(realPath, () => this.updateDocument(args))
    );
  };

  private updateDocument = async ({
    collectionName,
    relativePath,
    newRelativePath,
    newBody,
  }: UpdateDocumentArgs) => {
    const { collection, realPath } = this.getValidatedPath(
      collectionName,
      relativePath
    );
    if (!newRelativePath) {
      await this.assertAuthCollectionWrite({
        collection,
        realPath,
        op: 'update',
      });
    }
    const alreadyExists = await this.database.documentExists(realPath);
    if (!alreadyExists) {
      throw new Error(`Unable to update document, ${realPath} does not exist`);
    }

    const doc = await this.getDocument(realPath);

    if (newRelativePath) {
      const { realPath: newRealPath } = this.getValidatedPath(
        collectionName,
        newRelativePath
      );

      // don't update if the paths are the same
      if (newRealPath === realPath) {
        return doc;
      }

      // prevent silent overwrite of an existing document
      const newPathAlreadyExists =
        await this.database.documentExists(newRealPath);
      if (newPathAlreadyExists) {
        throw new Error(
          `Unable to rename document, ${newRealPath} ${ERR_ALREADY_EXISTS}`
        );
      }

      await this.assertAuthCollectionWrite({
        collection,
        realPath,
        op: 'rename',
      });
      await this.assertAuthCollectionWrite({
        collection,
        realPath: newRealPath,
        op: 'rename',
      });
      await this.assertReferenceUpdates(realPath, collection, 'rename');

      // update the document
      await this.database.put(newRealPath, doc._rawData, collection.name);
      // delete the old document
      await this.deleteDocument(realPath);
      // update references to the document
      await this.rewriteReferences(
        realPath,
        newRealPath,
        collection,
        this.isAuthCollectionPath(realPath)
      );
      return this.getDocument(newRealPath);
    }

    if (!newBody) {
      throw new Error('Body not provided for updated document.');
    }
    if (collection.isAuthCollection) {
      assertNewUsersHavePasswords(collection, newBody, doc?._rawData);
    }
    const fields =
      collection.fields ??
      collection.templates?.find((t) => t.name === doc._rawData._template)
        ?.fields;
    const partial = fields?.some((field) => field.partialUpdates);
    const existing = doc._rawData;
    const params = await this.buildObjectMutations(
      newBody,
      collection,
      existing
    );
    const legacyValues = this.resolveLegacyValues(existing, collection);
    const values: Record<string, unknown> = { ...legacyValues, ...params };
    if (partial && '$_body' in existing) values.$_body = existing.$_body;
    const updated = partial ? preserveKeyOrder(existing, values) : values;
    await this.database.put(realPath, updated, collection.name);
    return this.getDocument(realPath);
  };

  // The caller must authorize the request user. This internal write skips the admin check.
  public updateAuthDocumentInternal = async (
    update: (rawData: Record<string, any>) => Record<string, any>
  ) => {
    const collection = this.tinaSchema
      .getCollections()
      .find((c) => c.isAuthCollection);
    if (!collection) {
      throw new Error('Auth collection not found');
    }
    const { realPath } = this.getValidatedPath(collection.name, 'index.json');
    await this.withAuthCollectionLock(realPath, async () => {
      const rawData = await this.getRaw(realPath);
      await this.database.put(realPath, update(rawData), collection.name);
    });
  };

  public resolveDeleteDocument = (args: DocumentPath) =>
    this.withDocumentWrite(null, () => this.removeDocument(args));

  private removeDocument = async ({
    collectionName,
    relativePath,
  }: DocumentPath) => {
    const { collection, realPath } = this.getValidatedPath(
      collectionName,
      relativePath
    );
    const alreadyExists = await this.database.documentExists(realPath);
    if (!alreadyExists) {
      throw new Error(`Unable to delete document, ${realPath} does not exist`);
    }

    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'delete',
    });
    const hasReferences = await this.hasReferences(realPath, collection);
    if (hasReferences) {
      await this.assertReferenceUpdates(realPath, collection, 'delete');
    }

    const doc = await this.getDocument(realPath);
    await this.deleteDocument(realPath);
    if (hasReferences) {
      await this.rewriteReferences(realPath, null, collection, false);
    }
    return doc;
  };

  private resolveAndValidateCollection = ({
    collectionName,
    args,
    isCollectionSpecific,
  }: {
    collectionName?: string;
    args: unknown;
    isCollectionSpecific?: boolean;
  }) => {
    /**
     * `collectionName` is passed in:
     *    * `addPendingDocument()` has `collection` on `args`
     *    * `getDocument()` provides a `collection` on `args`
     *    * `get<Collection>Document()` has `collection` on `lookup`
     */
    let collectionLookup = collectionName || undefined;

    /**
     * For generic functions (like `createDocument()` and `updateDocument()`), `collection` is the top key of the `params`
     */
    if (!collectionLookup && isCollectionSpecific === false) {
      assertShape<{ params: Record<string, unknown> }>(args, (yup) =>
        yup.object({
          params: yup.object().required(),
        })
      );
      collectionLookup = Object.keys(args.params)[0];
    }

    const collection = this.getCollectionWithName(collectionLookup);
    return { collection };
  };

  /**
   * @deprecated - To be removed in next major version.
   */
  public createResolveDocument = async ({
    collection,
    realPath,
    args,
    isAddPendingDocument,
  }: {
    collection: Collection<true>;
    realPath: string;
    args: unknown;
    isAddPendingDocument: boolean;
  }) => {
    /**
     * TODO: Remove when `addPendingDocument` is no longer needed.
     */
    if (isAddPendingDocument === true) {
      return this.resolveAddPendingDocument({
        collectionName: collection.name,
        relativePath: path.relative(collection.path, realPath),
        templateName: (args as { template?: string }).template,
      });
    }

    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'create',
    });
    const params = await this.buildObjectMutations(
      // @ts-ignore
      args.params[collection.name],
      collection
    );

    // @ts-ignore
    await this.database.put(realPath, params, collection.name);
    return this.getDocument(realPath);
  };

  /**
   * @deprecated - To be removed in next major version.
   */
  public updateResolveDocument = async ({
    collection,
    realPath,
    args,
    isAddPendingDocument,
    isCollectionSpecific,
  }: {
    collection: Collection<true>;
    realPath: string;
    args: unknown;
    isAddPendingDocument: boolean;
    isCollectionSpecific: boolean;
  }) => {
    await this.assertAuthCollectionWrite({
      collection,
      realPath,
      op: 'update',
    });
    const doc = await this.getDocument(realPath);

    const oldDoc = this.resolveLegacyValues(doc?._rawData || {}, collection);
    /**
     * TODO: Remove when `addPendingDocument` is no longer needed.
     */
    if (isAddPendingDocument === true) {
      console.warn(
        '*** DEPRECATION: isAddPendingDocument functionality will be removed Resolver.updateResolveDocument in a future version. ***'
      );
      const templateInfo =
        this.tinaSchema.getTemplatesForCollectable(collection);

      const params = this.buildParams(args);
      switch (templateInfo.type) {
        case 'object':
          if (params) {
            const values = await this.buildFieldMutations(
              params,
              templateInfo.template,
              doc?._rawData
            );
            await this.database.put(
              realPath,
              { ...oldDoc, ...values },
              collection.name
            );
          }
          break;
        case 'union':
          // FIXME: ensure only one field is passed here
          await sequential(templateInfo.templates, async (template) => {
            const templateParams = params[lastItem(template.namespace)];
            if (templateParams) {
              if (typeof templateParams === 'string') {
                throw new Error(
                  `Expected to find an object for template params, but got string`
                );
              }
              const values = {
                ...oldDoc,
                ...(await this.buildFieldMutations(
                  // @ts-ignore FIXME: failing on unknown, which we don't need to know because it's recursive
                  templateParams,
                  template,
                  doc?._rawData
                )),
                _template: lastItem(template.namespace),
              };
              await this.database.put(realPath, values, collection.name);
            }
          });
      }
      return this.getDocument(realPath);
    }

    const params = await this.buildObjectMutations(
      //@ts-ignore
      isCollectionSpecific ? args.params : args.params[collection.name],
      collection,
      doc?._rawData
    );
    //@ts-ignore
    await this.database.put(
      realPath,
      { ...oldDoc, ...params },
      collection.name
    );
    return this.getDocument(realPath);
  };

  /**
   * @deprecated
   */
  public resolveDocument = async ({
    args,
    collection: collectionName,
    isMutation,
    isCreation,
    isDeletion,
    isFolderCreation,
    isAddPendingDocument,
    isCollectionSpecific,
    isUpdateName,
  }: {
    args: unknown;
    collection?: string;
    isMutation: boolean;
    isCreation?: boolean;
    isDeletion?: boolean;
    isFolderCreation?: boolean;
    isAddPendingDocument?: boolean;
    isCollectionSpecific?: boolean;
    isUpdateName?: boolean;
  }) => {
    const { collection } = this.resolveAndValidateCollection({
      collectionName,
      args,
      isCollectionSpecific,
    });

    assertShape<{ relativePath: string }>(args, (yup) =>
      yup.object({ relativePath: yup.string().required() })
    );

    if (isMutation) {
      if (isCreation) {
        if (isAddPendingDocument) {
          assertShape<{ template?: string }>(args, (yup) =>
            yup.object({ template: yup.string() })
          );
          return this.resolveAddPendingDocument({
            collectionName: collection.name,
            relativePath: args.relativePath,
            templateName: (args as { template?: string }).template || '',
          });
        } else {
          assertShape<{ params: Record<string, unknown> }>(args, (yup) =>
            yup.object({ params: yup.object().required() })
          );
          return this.resolveCreateDocument({
            collectionName: collection.name,
            relativePath: args.relativePath,
            body: args.params[collection.name] as Record<string, unknown>,
          });
        }
      } else if (isFolderCreation) {
        return this.resolveCreateFolder({
          collectionName: collection.name,
          relativePath: args.relativePath,
        });
      } else if (isDeletion) {
        return this.resolveDeleteDocument({
          collectionName: collection.name,
          relativePath: args.relativePath,
        });
      } else if (isUpdateName) {
        assertShape<{ params: { relativePath: string } }>(args, (yup) =>
          yup.object({
            params: yup
              .object({ relativePath: yup.string().required() })
              .required(),
          })
        );
        const realPath = this.getValidatedPath(
          collection.name,
          args.relativePath
        ).realPath;
        return this.updateResolveDocument({
          collection,
          realPath,
          args,
          isAddPendingDocument,
          isCollectionSpecific,
        });
      } else {
        assertShape<{ params: Record<string, unknown> }>(args, (yup) =>
          yup.object({ params: yup.object().required() })
        );
        return this.resolveUpdateDocument({
          collectionName: collection.name,
          relativePath: args.relativePath,
          newBody: isCollectionSpecific
            ? (args.params as Record<string, unknown>)
            : (args.params[collection.name] as Record<string, unknown>),
        });
      }
    } else {
      const realPath = this.getValidatedPath(
        collection.name,
        args.relativePath
      ).realPath;
      return this.getDocument(realPath, {
        collection,
        checkReferences: true,
      });
    }
  };

  public resolveCollectionConnections = async ({ ids }: { ids: string[] }) => {
    return {
      totalCount: ids.length,
      edges: await sequential(ids, async (filepath) => {
        const document = await this.getDocument(filepath);
        return {
          node: document,
        };
      }),
    };
  };

  public async matchingReferencePaths(
    targets: string[],
    filter: Record<string, Record<string, object>>
  ): Promise<string[]> {
    const matches: string[][] = [];
    for (const name of targets) {
      if (!Object.hasOwn(filter, name) || filter[name] == null) continue;
      const collection = this.tinaSchema.getCollection(name);
      const criteria = structuredClone(filter[name]);
      if (collection.templates && Object.keys(criteria).length) {
        for (const template of collection.templates) {
          const submitted = criteria[template.name];
          if (!Object.hasOwn(criteria, template.name) || submitted == null)
            continue;
          const conditions = await this.resolveFilterConditions(
            submitted as Record<string, Record<string, object>>,
            template.fields,
            `${name}.${template.name}`,
            collection.format
          );
          conditions.push({
            filterPath: '_template',
            filterExpression: { _type: 'string', eq: template.name },
          });
          matches.push(
            await this.referencePathsForConditions(name, conditions)
          );
        }
      } else {
        const conditions = await this.resolveFilterConditions(
          criteria as Record<string, Record<string, object>>,
          collection.fields ?? [],
          name,
          collection.format
        );
        matches.push(await this.referencePathsForConditions(name, conditions));
      }
    }
    return matches.flat();
  }

  private async referencePathsForConditions(
    collection: string,
    conditions: FilterCondition[]
  ) {
    const filterChain = makeFilterChain({ conditions });
    const [predicate] = filterChain;
    let sort: string | undefined;
    if (
      filterChain.length === 1 &&
      !predicate.list &&
      // Numeric keys round values and can put padding before a minus sign.
      predicate.type !== 'number' &&
      (typeof predicate.rightOperand !== 'string' ||
        (predicate.rightOperand.length > 0 &&
          predicate.rightOperand.length < INDEX_FIELD_MAX_LENGTH)) &&
      !(
        'operator' in predicate &&
        (predicate.operator === OP.IN || predicate.operator === OP.EXISTS)
      )
    ) {
      const indexes = await this.database.getIndexDefinitions();
      const field = predicate.pathExpression;
      const index = indexes[collection]?.[field];
      if (
        index?.fields?.length === 1 &&
        index.fields[0].name === field &&
        !index.fields[0].list &&
        index.fields[0].type === predicate.type
      ) {
        sort = field;
      }
    }
    const { edges } = await this.database.query(
      { collection, filterChain, sort, first: -1 },
      (path: string) => path
    );
    return edges.map((edge) => edge.node);
  }

  private referenceResolver = async (
    filter: Record<string, object>,
    fieldDefinition: ReferenceType<true>
  ) => {
    const submitted = filter[fieldDefinition.name] as Record<
      string,
      Record<string, object>
    >;
    const targets = fieldDefinition.collections;
    const criteria =
      !targets.includes('filter') && submitted?.filter
        ? (submitted.filter as Record<string, Record<string, object>>)
        : submitted;
    const values = await this.matchingReferencePaths(targets, criteria ?? {});
    return { edges: values.map((node) => ({ node })), values };
  };

  private async resolveFilterConditions(
    filter: Record<string, Record<string, object>>,
    fields: TinaField[],
    collectionName: string,
    format: Collection['format']
  ) {
    const conditions: FilterCondition[] = [];
    const conditionCollector = (condition: FilterCondition) => {
      if (!condition.filterPath) {
        throw new Error('Error parsing filter - unable to generate filterPath');
      }
      if (!condition.filterExpression) {
        throw new Error(
          `Error parsing filter - missing expression for ${condition.filterPath}`
        );
      }
      conditions.push(condition);
    };

    await resolveReferences(filter, fields, this.referenceResolver);

    for (const fieldName of Object.keys(filter)) {
      const field = fields.find((field) => field.name === fieldName);
      if (!field) {
        throw new Error(
          `${fieldName} not found in collection ${collectionName}`
        );
      }
      const body =
        'isBody' in field &&
        field.isBody &&
        (format === 'md' || format === 'mdx');
      collectConditionsForField(
        body ? '$_body' : fieldName,
        field,
        filter[fieldName],
        '',
        conditionCollector
      );
    }

    return conditions;
  }

  public resolveCollectionConnection = async ({
    args,
    collection,
    hydrator,
  }: {
    args: Record<string, Record<string, object> | string | number>;
    collection: Collection<true>;
    hydrator?: (string) => any;
  }) => {
    let conditions: FilterCondition[];
    const templateFilters: [string, ReturnType<typeof makeFilterChain>][] = [];
    if (args.filter) {
      if (collection.fields) {
        conditions = await this.resolveFilterConditions(
          args.filter as Record<string, Record<string, object>>,
          collection.fields as TinaField[],
          collection.name,
          collection.format
        );
      } else if (collection.templates) {
        for (const templateName of Object.keys(args.filter)) {
          const template = (collection.templates as Template[]).find(
            (template) => template.name === templateName
          );

          if (template) {
            if (args.filter[templateName] == null) continue;
            const predicates = await this.resolveFilterConditions(
              args.filter[templateName],
              template.fields as TinaField[],
              `${collection.name}.${templateName}`,
              collection.format
            );
            templateFilters.push([
              templateName,
              makeFilterChain({ conditions: predicates }),
            ]);
          } else {
            throw new Error(
              `Error template not found: ${templateName} in collection ${collection.name}`
            );
          }
        }
      }
    }

    const queryOptions = {
      templateFilters,
      filterChain: makeFilterChain({
        conditions: conditions || [],
      }),
      collection: collection.name,
      sort: args.sort as string,
      first: args.first as number,
      last: args.last as number,
      before: args.before as string,
      after: args.after as string,
      folder: args.folder as string,
    };

    const result = await this.database.query(
      queryOptions,
      hydrator ? hydrator : this.getDocumentOrDirectory
    );
    const edges = result.edges;
    const pageInfo = result.pageInfo;

    return {
      totalCount: edges.length,
      edges,
      pageInfo: pageInfo || {
        hasPreviousPage: false,
        hasNextPage: false,
        startCursor: '',
        endCursor: '',
      },
    };
  };

  // Re-walk each document because index paths cannot locate references inside rich text.
  // A null destination clears the reference. Only changed documents are saved.
  private rewriteReferences = async (
    from: string,
    to: string | null,
    collection: Collection,
    // `resolveUpdateDocument` already holds the auth-collection lock; `resolveDeleteDocument` does
    // not, so it cannot be inferred from `from`.
    holdsLock: boolean
  ) => {
    const collRefs = await this.findReferences(from, collection);
    for (const docsWithRefs of Object.values(collRefs)) {
      for (const pathToDocWithRef of Object.keys(docsWithRefs)) {
        const rewrite = async () => {
          const collectionWithRef =
            this.tinaSchema.getCollectionByFullPath(pathToDocWithRef);
          if (!collectionWithRef) {
            throw new Error(
              `Unable to find collection for ${pathToDocWithRef}`
            );
          }
          const docWithRef = await this.getRaw(pathToDocWithRef);
          const changed = visitReferences(
            docWithRef,
            collectionWithRef,
            this.tinaSchema,
            (reference) => {
              if (reference.value === from) {
                reference.replace(to);
              }
            }
          );
          if (changed) {
            await this.database.put(
              pathToDocWithRef,
              docWithRef,
              collectionWithRef.name
            );
          }
        };
        await (holdsLock
          ? rewrite()
          : this.withAuthCollectionLock(pathToDocWithRef, rewrite));
      }
    }
  };

  private hasReferences = async (id: string, c: Collection) => {
    let count = 0;
    await this.database.query(
      {
        // One key answers a boolean; the default page is 50.
        first: 1,
        collection: c.name,
        filterChain: makeFilterChain({
          conditions: [
            {
              filterPath: REFS_REFERENCE_FIELD,
              filterExpression: {
                _type: 'string',
                _list: false,
                eq: normalizePath(id),
              },
            },
          ],
        }),
        sort: REFS_COLLECTIONS_SORT_KEY,
      },
      (refId: string) => {
        count++;
        return refId;
      }
    );
    if (count) {
      return true;
    }

    return false;
  };

  // Group reference locations by collection and referring document.
  private findReferences = async (id: string, c: Collection) => {
    const references: Record<string, Record<string, string[]>> = {};
    await this.database.query(
      {
        // Every reference, not the default page of 50, which otherwise caps how many a rename or
        // delete updates.
        first: -1,
        collection: c.name,
        filterChain: makeFilterChain({
          conditions: [
            {
              filterPath: REFS_REFERENCE_FIELD,
              filterExpression: {
                _type: 'string',
                _list: false,
                eq: normalizePath(id),
              },
            },
          ],
        }),
        sort: REFS_COLLECTIONS_SORT_KEY,
      },
      (refId: string, rawItem: Record<string, any>) => {
        if (!references[c.name]) {
          references[c.name] = {};
        }
        if (!references[c.name][refId]) {
          references[c.name][refId] = [];
        }
        const referencePath = rawItem?.[REFS_PATH_FIELD];
        if (referencePath) {
          references[c.name][refId].push(referencePath);
        }
        return refId;
      }
    );
    return references;
  };

  private buildFieldMutations = async (
    fieldParams: FieldParams,
    template: Template<true>,
    existingData?: Record<string, any>,
    markdown = false
  ) => {
    const accum: { [key: string]: unknown } = {};
    for (const field of template.fields) {
      const value = Object.hasOwn(fieldParams, field.name)
        ? fieldParams[field.name]
        : undefined;
      if (field.partialUpdates && value === undefined && existingData) {
        if (Object.hasOwn(existingData, field.name))
          accum[field.name] = existingData[field.name];
        continue;
      }
      if (field.type === 'string' && field.isSelect) {
        if (value == null || (Array.isArray(value) && value.length === 0)) {
          if (field.required) throw new Error(`Required select: ${field.name}`);
          continue;
        }
        const required = field.itemRequired ?? field.required;
        const allowed = new Set(
          field.options?.map((option) =>
            typeof option === 'string' ? option : option.value
          )
        );
        for (const item of Array.isArray(value) ? value : [value]) {
          if (item == null || item === '') {
            if (required) throw new Error(`Required select: ${field.name}`);
            continue;
          }
          if (typeof item !== 'string' || !allowed.has(item))
            throw new Error(`${field.name} must be one of the listed options`);
        }
        continue;
      }
      if (field.partialUpdates && !field.list) {
        if (
          field.required &&
          (value == null ||
            value === '' ||
            (field.type === 'rich-text' && !hasRichTextContent(value)))
        )
          throw new Error(`Required ${field.type}: ${field.name}`);
        continue;
      }
      if (
        !('itemRequired' in field) ||
        !field.list ||
        field.itemRequired === undefined
      )
        continue;
      if (
        field.required &&
        (value == null || (Array.isArray(value) && value.length === 0))
      )
        throw new Error(`Required list: ${field.name}`);
      if (
        field.itemRequired &&
        Array.isArray(value) &&
        value.some(
          (item: unknown) =>
            item == null ||
            (field.type === 'rich-text' && !hasRichTextContent(item)) ||
            ((field.type === 'string' ||
              field.type === 'image' ||
              field.type === 'reference') &&
              item === '')
        )
      ) {
        throw new Error(`Expected a value for each item in ${field.name}`);
      }
    }
    // since password fields may not always be set, we use the template fields to populate an empty string
    for (const passwordField of template.fields.filter(
      (f) => f.type === 'password'
    )) {
      if (!fieldParams[passwordField.name]['value']) {
        fieldParams[passwordField.name] = {
          ...(<object>fieldParams[passwordField.name]),
          value: '',
        };
      }
    }
    for (const [fieldName, fieldValue] of Object.entries(fieldParams)) {
      if (Array.isArray(fieldValue)) {
        if (fieldValue.length === 0) {
          accum[fieldName] = [];
          continue;
        }
      }
      const field = template.fields.find((field) => field.name === fieldName);
      if (!field) {
        throw new Error(`Expected to find field by name ${fieldName}`);
      }
      if (
        fieldValue === null &&
        ((field.type === 'object' && field.partialUpdates) ||
          ((field.list || field.partialUpdates) && field.type === 'rich-text'))
      ) {
        accum[fieldName] = null;
        continue;
      }
      switch (field.type) {
        case 'displayOnly':
          break;
        case 'datetime':
          if (fieldValue === null) {
            if (field.required)
              throw new Error(
                `Required ${field.list ? 'list' : 'datetime'}: ${fieldName}`
              );
            accum[fieldName] = null;
          } else if (field.list && Array.isArray(fieldValue)) {
            accum[fieldName] = fieldValue.map((item: unknown) => {
              if (item === null && !(field.itemRequired ?? field.required))
                return null;
              if (typeof item !== 'string') throw new Error('Invalid Date');
              // Match the serialized document so reindexing removes the
              // same list sort key that the mutation wrote.
              return resolveDateInput(ensureUTC(item)).toISOString();
            });
          } else {
            const date = fieldValue as string;
            accum[fieldName] = resolveDateInput(
              field.partialUpdates ? ensureUTC(date) : date
            );
          }
          break;
        case 'string':
        case 'boolean':
        case 'number':
          accum[fieldName] = fieldValue;
          break;
        case 'image':
          // Leaving the key out also clears it on update: the document is rewritten in full.
          if (!field.required && !field.list && !fieldValue) {
            break;
          }
          accum[fieldName] = resolveMediaCloudToRelative(
            fieldValue as string,
            this.config,
            this.tinaSchema.schema
          );
          break;
        case 'object': {
          const previous = existingData?.[fieldName];
          const next = await this.buildObjectMutations(
            fieldValue,
            field,
            previous
          );
          if (
            field.partialUpdates &&
            !field.list &&
            typeof fieldValue === 'object' &&
            previous &&
            typeof previous === 'object' &&
            !Array.isArray(previous)
          ) {
            const retained = Object.entries(previous).filter(
              ([key]) =>
                !Object.hasOwn(fieldValue, key) || Object.hasOwn(next, key)
            );
            accum[fieldName] = { ...Object.fromEntries(retained), ...next };
          } else accum[fieldName] = next;
          break;
        }
        case 'password':
          if (typeof fieldValue !== 'object') {
            throw new Error(
              `Expected to find object for password field ${fieldName}. Found ${typeof accum[
                fieldName
              ]}`
            );
          }
          if (fieldValue['value']) {
            accum[fieldName] = {
              ...fieldValue,
              value: await generatePasswordHash({
                password: fieldValue['value'],
              }),
            };
          } else {
            accum[fieldName] = {
              ...fieldValue,
              value: existingData?.[fieldName]?.['value'],
            };
          }
          break;
        case 'rich-text': {
          const serialize = (item: unknown) => {
            const tree = item as Parameters<typeof serializeMDX>[0];
            const first = tree?.children?.[0];
            if (
              field.partialUpdates &&
              field.parser?.type === 'markdown' &&
              first?.type === 'invalid_markdown' &&
              typeof first.value === 'string'
            )
              return first.value;
            return serializeMDX(
              tree,
              field,
              (url) =>
                resolveMediaCloudToRelative(
                  url,
                  this.config,
                  this.tinaSchema.schema
                ) as string
            );
          };
          accum[fieldName] =
            field.list && Array.isArray(fieldValue)
              ? fieldValue.map((item) =>
                  item == null ? null : serialize(item)
                )
              : serialize(fieldValue);
          break;
        }
        case 'reference':
          accum[fieldName] = fieldValue;
          break;
        default:
          // @ts-ignore
          throw new Error(`No mutation builder for field type ${field.type}`);
      }
    }
    const body =
      markdown &&
      template.fields.find(
        (f) =>
          f.partialUpdates &&
          'isBody' in f &&
          f.isBody &&
          Object.hasOwn(fieldParams, f.name)
      );
    if (
      body &&
      (!('format' in template) ||
        Object.keys(accum).length > 1 ||
        Object.keys(existingData ?? {}).some(
          (key) => key !== body.name && !storageKeys.has(key)
        ))
    ) {
      const value = accum[body.name];
      if (typeof value === 'string' && value && !value.startsWith('\n'))
        accum[body.name] = '\n' + value;
    }
    return existingData && template.fields.some((field) => field.partialUpdates)
      ? preserveKeyOrder(existingData, accum)
      : accum;
  };

  // Generic mutations nest fields under params[collection]. Collection-specific mutations pass fields directly.
  private buildParams = (args: unknown) => {
    try {
      assertShape<{
        collection: string;
        params: {
          [collectionName: string]: FieldParams;
        };
      }>(args, (yup) =>
        yup.object({
          collection: yup.string().required(),
          params: yup.object().required(),
        })
      );
      return args.params[args.collection];
    } catch (e) {
      // we're _not_ in a `updateDocument` request
    }
    assertShape<{
      params: FieldParams;
    }>(args, (yup) =>
      yup.object({
        params: yup.object().required(),
      })
    );
    return args.params;
  };
}

const resolveDateInput = (value: string) => {
  const date = new Date(value);
  if (!isValid(date)) {
    throw 'Invalid Date';
  }

  return date;
};

type FieldParams = {
  [fieldName: string]: string | { [key: string]: unknown } | FieldParams[];
};
