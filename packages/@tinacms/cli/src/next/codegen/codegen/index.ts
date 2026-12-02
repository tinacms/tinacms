/**

*/

import { GraphQLSchema, parse, printSchema } from 'graphql';

import { AddGeneratedClient } from './plugin';
import { GraphQLFileLoader } from '@graphql-tools/graphql-file-loader';
import { codegen } from '@graphql-codegen/core';
// See https://www.graphql-tools.com/docs/documents-loading for more examples of the `load documents function`
import { loadDocuments } from '@graphql-tools/load';
import { plugin as typescriptOperationsPlugin } from '@graphql-codegen/typescript-operations';
import { plugin as typescriptPlugin } from '@graphql-codegen/typescript';
// Docs: https://www.graphql-code-generator.com/docs/plugins/typescript-generic-sdk
import { plugin as typescriptSdkPlugin } from './sdkPlugin';

/** The RichText scalar maps to this, so the generated module has to import it. */
const importRichTextType = (types: string) =>
  `import type { TinaMarkdownContent } from 'tinacms/dist/rich-text';\n${types}`;

/** codegen declares `Exact` but keeps it local; `types.ts` has always exported it. */
const reexportExact = (types: string) => `${types}\nexport type { Exact };\n`;

// typescript-operations v6 re-emits every input and enum its operations use,
// which duplicates the declarations the typescript plugin already writes into
// the same file. Pointing `importSchemaTypesFrom` at a sentinel path makes it
// skip those declarations and reference them unqualified (`namespacedImportName:
// ''`); the sentinel import it then prepends is stripped below.
const SHARED_SCHEMA_TYPES_PATH = '~tinacms-generated-schema-types';
const sharedSchemaTypesImportPattern = new RegExp(
  `^import type \\* from '[^']*${SHARED_SCHEMA_TYPES_PATH.slice(1)}';?\\r?\\n?`,
  'gm'
);
const stripSharedSchemaTypesImport = (types: string) =>
  types.replace(sharedSchemaTypesImportPattern, '');

export const generateTypes = async (
  schema: GraphQLSchema,
  queryPointers: string[],
  fragDocPointers: string[],
  apiURL: string
) => {
  let docs = [];
  let fragDocs = [];

  docs = await loadGraphQLDocuments(queryPointers);
  fragDocs = await loadGraphQLDocuments(fragDocPointers);

  // See https://www.graphql-code-generator.com/docs/getting-started/programmatic-usage for more details
  const res = await codegen({
    // Filename is not used. This is because the typescript plugin returns a string instead of writing to a file.
    filename: process.cwd(),
    schema: parse(printSchema(schema)),
    documents: [...docs, ...fragDocs],
    config: {
      scalars: {
        RichText: 'TinaMarkdownContent',
      },
      // `_values` is a first-class way to read a document (the query selects it
      // instead of the typed fields), so JSON stays `any` until it has a better
      // answer than "cast it yourself".
      defaultScalarType: 'any',
    },
    plugins: [
      { typescript: {} },
      {
        typescriptOperations: {
          importSchemaTypesFrom: SHARED_SCHEMA_TYPES_PATH,
          namespacedImportName: '',
        },
      },
      {
        typescriptSdk: {},
      },
      { AddGeneratedClient: {} },
    ],
    pluginMap: {
      typescript: {
        plugin: typescriptPlugin,
      },
      typescriptOperations: {
        plugin: typescriptOperationsPlugin,
      },
      typescriptSdk: {
        plugin: typescriptSdkPlugin,
      },
      AddGeneratedClient: AddGeneratedClient(apiURL),
    },
  });
  return reexportExact(importRichTextType(stripSharedSchemaTypesImport(res)));
};

const loadGraphQLDocuments = async (pointers: string[]) => {
  let result = [];
  try {
    result = await loadDocuments(pointers, {
      loaders: [new GraphQLFileLoader()],
    });
  } catch (e) {
    if (
      // https://www.graphql-tools.com/docs/documents-loading#no-files-found
      (e.message || '').includes(
        'Unable to find any GraphQL type definitions for the following pointers:'
      )
    ) {
      // don't blow up if folder doesn't exist
    } else {
      throw e;
    }
  }
  return result;
};
