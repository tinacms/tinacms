import {
  graphql,
  buildASTSchema,
  getNamedType,
  GraphQLError,
  type GraphQLResolveInfo,
} from 'graphql';
import type { TinaSchema } from '@tinacms/schema-tools';

import type { GraphQLConfig } from './types';
import type { Database, QueryOptions } from './database';
import { createSchema } from './schema/createSchema';
import { createResolver, Resolver, type CtxUser } from './resolver';
import { assertShape, atob, btoa } from './util';
import { NAMER } from './ast-builder';
import { handleFetchErrorError } from './resolver/error';
import {
  handleAuthenticate,
  handleAuthorize,
  handleUpdatePassword,
} from './resolver/auth-fields';
import { NotFoundError } from './error';

type ReferencePageArgs = Pick<
  QueryOptions,
  'first' | 'last' | 'after' | 'before'
>;

// A document can appear more than once in the same reference list.
const referenceCursor = (index: number) => btoa(String(index));

function referencePage(
  length: number,
  { first, last, after, before }: ReferencePageArgs
) {
  const position = (cursor: string) => {
    const index = Number(atob(cursor));
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= length ||
      referenceCursor(index) !== cursor
    )
      throw new GraphQLError('Invalid reference list cursor');
    return index;
  };
  for (const count of [first, last]) {
    if (count != null && (!Number.isInteger(count) || count < -1))
      throw new GraphQLError('Invalid reference list page size');
  }
  let start = after ? position(after) + 1 : 0;
  let end = before ? position(before) : length;
  if (first != null && first >= 0) end = Math.min(end, start + first);
  if (last != null && last >= 0) start = Math.max(start, end - last);
  return {
    start,
    end,
    pageInfo: {
      hasPreviousPage: start > 0,
      hasNextPage: end < length,
      startCursor: start < end ? referenceCursor(start) : '',
      endCursor: start < end ? referenceCursor(end - 1) : '',
    },
  };
}

export const resolve = async ({
  config,
  query,
  variables,
  database,
  silenceErrors,
  verbose,
  isAudit,
  ctxUser,
  isSignIn,
}: {
  config?: GraphQLConfig;
  query: string;
  variables: object;
  database: Database;
  silenceErrors?: boolean;
  verbose?: boolean;
  isAudit?: boolean;
  ctxUser?: CtxUser;
  /** Set only by the generated database client's `authenticate()`. */
  isSignIn?: boolean;
}) => {
  try {
    const verboseValue = verbose ?? true;
    const graphQLSchemaAst = await database.getGraphQLSchema();
    if (!graphQLSchemaAst) {
      throw new GraphQLError('GraphQL schema not found');
    }
    const graphQLSchema = buildASTSchema(graphQLSchemaAst);

    const tinaConfig = await database.getTinaSchema();
    const tinaSchema = await createSchema({
      schema: tinaConfig,
      // @ts-expect-error
      flags: tinaConfig?.meta?.flags,
    });
    const resolver = createResolver({
      config,
      database,
      tinaSchema,
      isAudit: isAudit || false,
      ctxUser,
    });

    // Track all field resolver promises to prevent runaway promises.
    const resolverPromises: Promise<unknown>[] = [];
    const referenceMatches = new Map<string, Promise<Set<string>>>();

    const res = await graphql({
      schema: graphQLSchema,
      source: query,
      variableValues: variables,
      contextValue: {
        database,
      },
      typeResolver: async (source, _args, info) => {
        if (source.__typename) return source.__typename;

        const namedType = getNamedType(info.returnType).toString();
        const lookup = await database.getLookup(namedType);
        if (lookup.resolveType === 'unionData') {
          return lookup.typeMap[source._template];
        }
        throw new Error(`Unable to find lookup key for ${namedType}`);
      },
      fieldResolver: async (
        source: { [key: string]: undefined | Record<string, unknown> } = {},
        args: unknown = {},
        _context: object,
        info: GraphQLResolveInfo
      ) => {
        const fieldPromise = (async () => {
          try {
            /*
             * 'collections' and 'collection'.
             */
            const returnType = getNamedType(info.returnType).toString();
            if (returnType === 'Collection') {
              const possibleCollectionValue = source[info.fieldName];
              if (possibleCollectionValue) {
                return possibleCollectionValue;
              }
              if (info.fieldName === 'collections') {
                return handleCollectionsField(info, tinaSchema, resolver, args);
              }
              // The field is `collection`
              return handleCollectionField(info, args, resolver);
            }

            if (info.fieldName === 'getOptimizedQuery') {
              // Deprecated - returns query string as-is
              return (args as { queryString?: string }).queryString || '';
            }

            if (info.fieldName === 'authenticate') {
              const authArgs = args as { sub?: string; password?: string };
              return handleAuthenticate({
                tinaSchema,
                resolver,
                sub: authArgs.sub,
                password: authArgs.password,
                info,
                isSignIn,
              });
            }

            if (info.fieldName === 'authorize') {
              const authArgs = args as { sub?: string };
              return handleAuthorize({
                tinaSchema,
                resolver,
                sub: authArgs.sub,
                info,
                ctxUser,
              });
            }

            if (info.fieldName === 'updatePassword') {
              const authArgs = args as { password?: string };
              return handleUpdatePassword({
                tinaSchema,
                resolver,
                password: authArgs.password,
                info,
                ctxUser,
              });
            }

            const lookup = await database.getLookup(returnType);
            // We assume the value is already fully resolved
            if (!lookup) {
              return source[info.fieldName];
            }

            const isCreation = lookup[info.fieldName] === 'create';
            const isMutation = info.parentType.toString() === 'Mutation';

            /*
             * From here, we need more information on how to resolve this, aided
             * by the lookup value for the given return type, we can enrich the request
             * with more contextual information that we gathered at build-time.
             */
            switch (lookup.resolveType) {
              /*
               * `node(id: $id)`
               */
              case 'nodeDocument':
                assertShape<{ id: string }>(args, (yup) =>
                  yup.object({ id: yup.string().required() })
                );
                return resolver.getDocument(args.id);

              case 'multiCollectionDocument':
                const possibleValue = source[info.fieldName];
                if (typeof possibleValue === 'string' && possibleValue !== '') {
                  // This is a reference value (`director: /path/to/george.md`)
                  return resolver.getDocument(possibleValue);
                }

                if (
                  [
                    NAMER.documentQueryName(),
                    'addPendingDocument',
                    'createDocument',
                    'updateDocument',
                    'deleteDocument',
                    'createFolder',
                  ].includes(info.fieldName)
                ) {
                  assertShape<{
                    collection: string;
                    relativePath: string;
                  }>(args, (yup) =>
                    yup.object({
                      collection: yup.string().required(),
                      relativePath: yup.string().required(),
                    })
                  );

                  if (isMutation) {
                    switch (info.fieldName) {
                      case 'addPendingDocument':
                        return resolver.resolveAddPendingDocument({
                          collectionName: args.collection,
                          relativePath: args.relativePath,
                          templateName: (args as { template?: string })
                            .template,
                        });
                      case 'createFolder':
                        return resolver.resolveCreateFolder({
                          collectionName: args.collection,
                          relativePath: args.relativePath,
                        });
                      case 'createDocument': {
                        assertShape<{
                          params: {
                            // [args.collection]: Record<string, unknown>; .. effectively.
                          };
                        }>(args, (yup) =>
                          yup.object({
                            params: yup
                              .object()
                              .shape({
                                [args.collection]: yup.object().required(),
                              })
                              .required(),
                          })
                        );
                        return resolver.resolveCreateDocument({
                          collectionName: args.collection,
                          relativePath: args.relativePath,
                          body: args.params[args.collection],
                        });
                      }
                      case 'updateDocument': {
                        assertShape<{
                          params: {
                            relativePath: string;
                          };
                        }>(args, (yup) =>
                          yup.object({
                            params: yup
                              .object()
                              .shape({
                                relativePath: yup.string().optional(),
                              })
                              .required(),
                          })
                        );
                        const newRelativePath = args.params.relativePath;
                        const newBody = args.params[args.collection] as
                          | Record<string, unknown>
                          | undefined;
                        return resolver.resolveUpdateDocument({
                          collectionName: args.collection,
                          relativePath: args.relativePath,
                          newRelativePath,
                          newBody,
                        });
                      }
                      case 'deleteDocument':
                        return resolver.resolveDeleteDocument({
                          collectionName: args.collection,
                          relativePath: args.relativePath,
                        });
                    }
                  } else if (info.fieldName === NAMER.documentQueryName()) {
                    return resolver.resolveRetrievedDocument({
                      collectionName: args.collection,
                      relativePath: args.relativePath,
                    });
                  }
                }

                return possibleValue;

              /*
               * eg `getMovieDocument.data.actors`
               */
              case 'multiCollectionDocumentList':
                const listValue = source[info.fieldName];
                if (
                  info.parentType.name !== 'Collection' &&
                  (Array.isArray(listValue) || listValue == null)
                ) {
                  let items = Array.isArray(listValue) ? listValue : [];
                  const { filter } = args as {
                    filter?: Record<string, Record<string, object>>;
                  };
                  if (items.length && filter && Object.keys(filter).length) {
                    const key = JSON.stringify([lookup.collections, filter]);
                    let pending = referenceMatches.get(key);
                    if (!pending) {
                      pending = resolver
                        .matchingReferencePaths(lookup.collections, filter)
                        .then((paths) => new Set(paths));
                      if (info.operation.operation === 'query')
                        referenceMatches.set(key, pending);
                    }
                    const matches = await pending;
                    items = items.filter((item) =>
                      matches.has(typeof item === 'string' ? item : item?.id)
                    );
                  }
                  const { start, end, pageInfo } = referencePage(
                    items.length,
                    args as ReferencePageArgs
                  );
                  return {
                    totalCount: items.length,
                    pageInfo,
                    edges: items.slice(start, end).map((document, offset) => ({
                      cursor: referenceCursor(start + offset),
                      // Resolve only selected nodes, including for prebuilt v3
                      // schemas with no lookup entry for the edge union.
                      get node() {
                        if (typeof document !== 'string') return document;
                        return document ? resolver.getDocument(document) : null;
                      },
                    })),
                  };
                }
                if (
                  info.parentType.name === 'Collection' &&
                  info.fieldName === 'documents'
                ) {
                  if (typeof source.name !== 'string')
                    throw new Error('Expected a collection name for documents');
                  const collection = tinaSchema.getCollection(source.name);
                  const documentsArgs = args as {
                    filter?: Record<string, any>;
                    first?: number;
                    after?: string;
                  };

                  // When querying for documents, filter has shape filter { [collectionName]: { ... }} but we need to pass the filter directly to the resolver
                  const collectionName = collection.name;
                  const filter =
                    (collectionName &&
                      documentsArgs.filter?.[collectionName]) ??
                    documentsArgs.filter;
                  return resolver.resolveCollectionConnection({
                    args: {
                      ...documentsArgs,
                      filter,
                    },
                    collection,
                  });
                }
                throw new Error(
                  `Expected an array for result of ${info.fieldName} at ${info.path}`
                );

              /*
               * Collections-specific getter
               * eg. `getPostDocument`/`createPostDocument`/`updatePostDocument`
               *
               * if coming from a query result
               * the field will be `node`
               */
              case 'collectionDocument': {
                const possibleDocValue = source[info.fieldName];
                if (possibleDocValue) {
                  return possibleDocValue;
                }

                assertShape<{
                  relativePath: string;
                }>(args, (yup) =>
                  yup.object({
                    relativePath: yup.string().required(),
                  })
                );

                if (isMutation) {
                  assertShape<{
                    params: Record<string, unknown>;
                  }>(args, (yup) =>
                    yup.object({
                      params: yup.object().required(),
                    })
                  );
                  if (isCreation) {
                    return resolver.resolveCreateDocument({
                      collectionName: lookup.collection,
                      relativePath: args.relativePath,
                      body: args.params,
                    });
                  } else {
                    // Note that document renaming is not supported.
                    return resolver.resolveUpdateDocument({
                      collectionName: lookup.collection,
                      relativePath: args.relativePath,
                      newBody: args.params,
                    });
                  }
                } else {
                  return resolver.resolveRetrievedDocument({
                    collectionName: lookup.collection,
                    relativePath: args.relativePath,
                  });
                }
              }

              /*
               * Collections-specific list getter
               * eg. `getPageList`
               */
              case 'collectionDocumentList':
                // Cast args to an acceptable type for the resolver
                const collectionArgs = args as Record<
                  string,
                  string | number | Record<string, object>
                >;
                return resolver.resolveCollectionConnection({
                  args: collectionArgs,
                  collection: tinaSchema.getCollection(lookup.collection),
                });

              /*
               * A polymorphic data set, it can be from a document's data
               * of any nested object which can be one of many shapes
               *
               * ```graphql
               * getPostDocument(relativePath: $relativePath) {
               *   data {...} <- this part
               * }
               * ```
               * ```graphql
               * getBlockDocument(relativePath: $relativePath) {
               *   data {
               *     blocks {...} <- or this part
               *   }
               * }
               * ```
               */
              case 'unionData':
                // `unionData` is used by the typeResolver, need to keep this check in-place
                // This is an array in many cases so it's easier to just pass it through
                // to be handled by the `typeResolver`
                const unionValue = source[info.fieldName];
                if (!unionValue) {
                  const unionArgs = args as { relativePath?: string };
                  if (unionArgs.relativePath) {
                    // FIXME: there is a bug in the lookup generation where the create fieldname is not generated.
                    // Therefore, you cannot create a new item using create{{ COLLECTION-NAME }}.
                    assertShape<{
                      relativePath: string;
                    }>(args, (yup) =>
                      yup.object({
                        relativePath: yup.string().required(),
                      })
                    );
                    if (isMutation) {
                      assertShape<{
                        params: Record<string, unknown>;
                      }>(args, (yup) =>
                        yup.object({
                          params: yup.object().required(),
                        })
                      );
                      if (isCreation) {
                        return resolver.resolveCreateDocument({
                          collectionName: lookup.collection,
                          relativePath: args.relativePath,
                          body: args.params,
                        });
                      } else {
                        return resolver.resolveUpdateDocument({
                          collectionName: lookup.collection,
                          relativePath: args.relativePath,
                          newBody: args.params,
                        });
                      }
                    } else {
                      return resolver.resolveRetrievedDocument({
                        collectionName: lookup.collection,
                        relativePath: args.relativePath,
                      });
                    }
                  }
                }
                return unionValue;

              default:
                console.error(
                  `Could not recognize resolve type '${lookup.resolveType}'.`
                );
                console.error(
                  'The field resolver needs to be updated to handle this new type.'
                );
                throw new Error('Unexpected resolve type');
            }
          } catch (e) {
            handleFetchErrorError(e, verboseValue);
          }
        })();
        resolverPromises.push(fieldPromise);
        return fieldPromise;
      },
    });

    // Ensure all field resolvers have completed before continuing, as errors can cause
    // a premature return.
    await Promise.allSettled(resolverPromises);

    if (res.errors) {
      if (!silenceErrors) {
        res.errors.map((e) => {
          if (e instanceof NotFoundError) {
            // do nothing
          } else {
            console.error(e.toString());

            if (verboseValue) {
              console.error('More error context below');
              console.error(e.message);
              console.error(e);
            }
          }
        });
      }
    }
    return res;
  } catch (e) {
    if (!silenceErrors) {
      console.error(e);
    }
    if (e instanceof GraphQLError) {
      return {
        errors: [e],
      };
    }
    throw e;
  }
};

const handleCollectionsField = (
  info: GraphQLResolveInfo,
  tinaSchema: TinaSchema,
  resolver: Resolver,
  args: unknown
) => {
  const collectionNode = info.fieldNodes.find(
    (x) => x.name.value === 'collections'
  );
  const hasDocuments = collectionNode.selectionSet.selections.find(
    (x) => x.kind == 'Field' && x?.name?.value === 'documents'
  );
  return tinaSchema.getCollections().map((collection) => {
    return resolver.resolveCollection(
      args,
      collection.name,
      Boolean(hasDocuments)
    );
  });
};

const handleCollectionField = (
  info: GraphQLResolveInfo,
  args: unknown,
  resolver: Resolver
) => {
  const collectionNode = info.fieldNodes.find(
    (x) => x.name.value === 'collection'
  );
  const hasDocuments = collectionNode.selectionSet.selections.find(
    (x) => x.kind == 'Field' && x?.name?.value === 'documents'
  );
  assertShape<{ collection: string }>(args, (yup) =>
    yup.object({
      collection: yup.string().required(),
    })
  );
  return resolver.resolveCollection(
    args,
    args.collection,
    Boolean(hasDocuments)
  );
};
