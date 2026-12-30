# Index Generation and Querying Process

This document explains how a collection of folders and files can be turned into a database that can be queried using [GraphQL](https://tina.io/docs/graphql/queries)

## Requirements for a TinaCMS database

A TinaCMS content database's structure is defined by 3 documents:

- TinaCMS schema (loaded from `_schema.json`): The definition of the shape of the content. The other documents are built based on this description.
- GraphQL schema (built from `_graphql.json`): This informs the [GraphQL interpreter](https://github.com/graphql/graphql-js) how to interpret TinaCMS GraphQL requests.
- Lookup collection (loaded from `_lookup.json`): Provides additional information to the resolver regarding the types of collections.

## Lifecycle of a TinaCMS database

A TinaCMS database has 2 sub-components:

1. A `bridge`, which provides direct access to the original, canonical content. It is through the bridge that changes to the underlying content are retrieved and mutations are written.
2. A `databaseAdapter` to access the Content Index, which stores temporary information required to support querying the content in a LevelDB instance.

TinaCMS requires both to operate correctly, and they need to be kept up to date. This is managed between the `Database` and `Resolver` classes.

The typical lifecycle for a database within a program is as follows.

### First indexing

1. A `Database` instance is created with:
    - A `bridge` providing access to the content (e.g. a `FileSystemBridge` when running `tinacms dev` locally).
    - A `databaseAdapter` providing access to the Content Index, which is a [LevelDB instance](https://github.com/google/leveldb) (e.g. a [`MemoryLevel`](https://github.com/Level/memory-level) instance when running `tinacms dev` locally).
2. The `indexContent` method on the `Database` instance is called with the TinaCMS schema, GraphQL schema, and the type lookup. This populates the database with the entries required for querying the system.

Once indexing has been successfully completed:
- The `Database` can be used with a `Resolver` instance to support GraphQL queries.
    - A `Resolver` is responsible for the *partial* tranformation of data between the GraphQL data structures and the stored data structures.
    - The `Resolver` provides the image URL transformation logic used within rich text fields.
    - The `Resolver` is responsible for adding reference metadata to content.
- Further instances of `Database` may be created without a `bridge` and just a `databaseAdapter`, provided that the Content Index contains previously indexed entries. This is how TinaCloud functions.

### Mutations

Content is modified by either:
- A GraphQL mutation query, or
- By direct content changes.

When the changes are made by a mutation query, the translation of the GraphQL data structures is handled by a `Resolver` instance.

The `@tinacms/graphql` package does not have a mechanism to detect direct content changes. There needs to be separate logic for monitoring for changes. For instance:

- For `tinacms dev`, a [filesystem watcher](https://www.npmjs.com/package/chokidar) is used.
- For TinaCloud, the system listens to GitHub webhook events.

## Content transformations

### Indexing content

The following diagram illustrates how data is loaded into a TinaCMS instance. Note the following:

- A `Resolver` object is only required when responding to a GraphQL mutation request.
- The re-indexing process is handled by a `Database` instance, and no `Resolver` object is available.
- The TinaCMS schema, GraphQL schema, and Lookup collection must be build and loaded separately prior to indexing. This can be done through the `Database` instance.

```mermaid
flowchart TB
  subgraph Bridge
    rawData[Raw data from filesystem or GitHub]
  end
  rawData--When triggered by watcher or Webhook-->loadAndParseAliases{{Replaces name overrides and _template alias}}
  loadAndParseAliases-->contentDataEntry[Raw Content Entry]
  subgraph Resolver
  graphQLRequest@{ shape: stadium, label: "GraphQL mutation request passed to field resolver" }-->graphQLPayload[GraphQL request payload]
  graphQLPayload-->buildObjectMutations{{Serialize to follow raw format}}
  end
  buildObjectMutations-->contentDataEntry
  subgraph Database
  contentDataEntry-->indexEntries@{ shape: cylinder, label: "Index Entries" }
  contentDataEntry-->referenceEntries@{ shape: cylinder, label: "Reference Entries" }
  contentDataEntry-->contentEntries@{shape: cylinder, label: "Content Entries"}
  contentDataEntry-->rawData
  end
```
**Figure: The lifecycle of content in the Database - note that it starts with a load from the Bridge**

### Document Retrieval Process

The following diagram shows the flow of information for retrieving a single document.

```mermaid
flowchart TB
  subgraph Database
    contentEntries@{shape: cylinder, label: "Content Entries"}-->transformDocument{{Alias body to fieldName}}
    referenceEntries@{ shape: cylinder, label: "Reference Entries" }
  end
  subgraph Resolver
  transformDocument-->transformDocumentIntoPayload{{Transform document into payload tree - update image URLs}}
  transformDocumentIntoPayload-->addReferences{{Add references}}
  referenceEntries-->addReferences
  end
  addReferences-->payload[GraphQL Payload]
```
**Figure: Single document retrieval**

### Query Process

The following diagram shows the flow of information for retrieving data during a query, is as per `resolveCollectionConnection`:

```mermaid
flowchart TB
  subgraph Database
    indexEntries@{ shape: cylinder, label: "Index Entries" }-->query{{ Query engine }}
    contentEntries@{shape: cylinder, label: "Content Entries"}-->transformDocument{{Alias body to fieldName}}
  end
  subgraph Resolver
    transformDocument-->transformDocumentIntoPayload{{Transform document into payload tree - update image URLs}}
    transformDocumentIntoPayload-->query
  end
  query-->payload[GraphQL Payload]
```
**Figure: Query information flow - note that the query engine 'pulls' the content entries as they are filtered**

## Index Schema

The Content Index is fundamentally a key-value store, but it uses functionality from the [AbstractLevel](https://github.com/Level/abstract-level) package to impose a hierarchy upon the store through "sublevels". The levels are separated by a Group Separator (ASCII hexadecimal code 1D), which will be represented as [\\GS] throughout the remainder of this document.

That hierarchy will be ignored in the rest of this document.

### Content data entries

For a file of name *filename*:

- Key: ~[\\GS]{{ filename }}
- Value: Content as it is given in the file.

### Folder entries

For every folder that is not the root folder, there is an entry of the form:
- Key: ~[\\GS]{{ collectionPath }}/{{ ~ or shaKeyOfParentFolderPath }}.{{ collectionFormat }}
- Value: {
    \_\_collection: {{ collectionName }},
    \_\_folderBasename: {{ folderBasename }},
    \_\_folderPath: {{ folderName }}
}

For every folder within another folder, there is an entry of the following form:
- Key: {{ collectionName }}_{{ shaKeyOfFolderPath }}[\\GS]{{ collectionPath }}/{{ shaKeyOfSubFolderPath }}.{{ collectionFormat }}
- Value: { }

There is an additional entry generated for each index that the folder's collection has. It is not documented here as it does not make sense.

### Index entries

The default collection sort key, which follows the pattern for a collection with name *collectionName* and file of *filename*:
- Key: {{ collectionName }}[\\GS]\_\_filepath\_\_[\\GS]{{ filename }}
- Value: { }

For any other index defined within a collection, entries will be generated for files with values for the fields within the index. Each index line will appear as follows:
- Key {{ collectionName }}[\\GS]{{ indexName }}[\\GS]{{ field1Value }}[\\GS]{{ field2Value }}[\\GS]...{{ fieldNValue }}[\\GS]{{ filename }}
- Value: { }

For both of the index entry types above, there is a duplicate entry created that is scoped to the folder path.

For the default collection sort key:
- Key: {{ collectionName }}_{{ shaKeyOfFolderPath }}[\\GS]\_\_filepath\_\_[\\GS]{{ filename }}
- Value: { }

For the other indices:
- Key {{ collectionName }}_{{ shaKeyOfFolderPath }}[\\GS]{{ indexName }}[\\GS]{{ field1Value }}[\\GS]{{ field2Value }}[\\GS]...{{ fieldNValue }}[\\GS]{{ filename }}
- Value: { }

Folder entries in these indices hold placeholders rather than values, so a folder query sorted by a date (an index whose first field is a single datetime, with no filter, template filters included) places subfolders using the collection-wide index, under one rule: a subfolder uses the newest date that counts in the collection-wide index for that sort. Nested documents count. Blank values, text the indexer can't parse as a date and exactly 1970-01-01T00:00:00Z don't. Only indexed timestamps with a four-digit year count. A date with a compact offset (`+0200`, `+02`) counts and is compared as written, not converted to UTC. Undated folders, those with no document that counts, come before dated rows oldest first and after them newest first. Among themselves they are in name order, reversed newest first. On a shared date, subfolders come before documents oldest first and after them newest first, so oldest first is the reverse of newest first.

The date used can differ from the one in the file:

- An impossible day such as 2025-02-29 counts as the day it rolls over to (2025-03-01).
- An old date left by two saves of one document at the same moment, or by a save through another collection over the same files, counts until all content is reindexed, even after that document is deleted. Under a date sort, its folder can stay listed until all content is reindexed, even after the folder is removed.

Under a multi-field sort, a document with a missing or null field doesn't count, while an empty text value does count for placing its folder, and that document is listed.

### Reference entries

For every reference value within a field, there will be reference entries as follows:
- Key: {{ collectionName }}[\\GS]\_\_refs\_\_{{ fieldPath }}\_\_{{ filenameReferredTo }}
- Value: { }

The reference entries are important as they allow us to enforce referential integrity by querying to see if a document is referenced.
