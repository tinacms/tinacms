# tina-graphql

## 4.2.1

### Patch Changes

- [#8223](https://github.com/tinacms/tinacms/pull/8223) [`7f1ac72`](https://github.com/tinacms/tinacms/commit/7f1ac723c6e2c6c46187a45dde6cbeae1fc66e8b) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Sorting a collection's folder view by a date now orders folders and documents together by date.

## 4.2.0

### Minor Changes

- [#8202](https://github.com/tinacms/tinacms/pull/8202) [`9f2e501`](https://github.com/tinacms/tinacms/commit/9f2e501feec20c195e7f54fe746d406a714c5249) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Add `loadTinaLock` to read v3 and v4 locks and `buildV4GraphQL` to build an indexable schema from v4 collections.

  Use the new `needsSchemaBuild` export to detect locks that require schema generation before calling `loadTinaLock`.

  For both v3 and v4 projects, omit empty filter types and unsupported rich-text list filters. Read and save datetime and rich-text lists item by item, preserve cleared optional lists as `null`, and reject explicit `null` for required datetime lists. Normalize datetime list entries to UTC and skip null entries when filtering.

  Reference lists can target templated collections. Partial updates to templated documents preserve omitted rich-text lists.

  V4 lists keep their stored values when omitted from an update. Required lists reject empty arrays, and scalar and reference lists respect required item validators.

  GraphQL mutations validate submitted v4 select values against the configured options. Omitting a select field on update preserves its stored value.

  Number and boolean list filters ignore null entries. Filtering a list by an item may scan the sorted index to find matches beyond the first entry. These queries can be slower on large v3 and v4 collections.

  Existing datetime sort keys and scalar comparisons stay compatible with previously indexed documents. Reindex existing documents with empty strings or empty or all-null string lists to include them in sorted results.

  V4 schemas omit rich-text filters, including filters on component properties. Queries can still read rich-text fields and their components. Required rich-text list entries reject empty documents, blank paragraphs without content and blank raw Markdown.

  String lists retain null entries in documents and skip them when building sort keys. Reference lists resolve typed documents in the stored order, including repeated and nested references. Generated GraphQL fragments select reference list items through `edges.node`.

  New v4 reference connections preserve stored order and omit the unsupported `sort` argument. Reference lists now return page information and a cursor for each entry. Use `first` and `after` or `last` and `before` to page through the stored order. Cursors represent positions and can change when entries move.

  Reference filters now use the submitted target collections. Reference lists count and paginate matching entries in stored order, including repeated references. Template filters match only documents of the requested template. Single scalar filters use a matching field index when the key preserves the comparison. Numeric filters compare stored values to avoid rounding errors and may scan the target collection.

  Image filters compare stored paths, including entries in image lists. Sorted queries compare stored values at the 100-character scalar index limit. Reverse-reference lookups use the full indexed path for renames and deletes. The `in` filter requires a list of non-null values. The `exists` filter checks whether a field has a non-null value.

  Explicit null clears an optional datetime and is rejected for a required datetime. Date comparisons exclude cleared dates. V4 creates reject missing required datetimes and partial updates preserve omitted fields, including the document body. V4 treats dates without a time zone as UTC. V3 editors can still clear optional dates by omitting them.

  V4 saves validate required fields before writing. Explicit null clears an optional object. Collection filters apply each template's conditions only to documents of that template.

  V4 deletes remove matching list entries and stop before deleting a target if a required reference would be lost. Sorted queries skip missing records. Datetime comparisons reject null operands. Use `exists` to check for missing dates.

  V4 document fields cannot reuse the built-in GraphQL names `id`, `_sys` or `_values`. Image comparisons skip null entries. Filters for missing fields now work with custom sort indexes.

  V4 schema generation rejects conflicting GraphQL names before indexing. Nested block filters check the selected template, and list filters treat a stored scalar as a single entry. Identical reference filters share target results within a query.

  V4 documents cannot declare storage metadata as content fields. Partial updates preserve existing JSON key order. Markdown and MDX body filters use the stored body, and `exists` requires a boolean.

  V4 rejects conflicting generated object names and reserved block discriminators. Partial updates preserve nested key order. Reindex existing v4 YAML documents before editing so the index can distinguish timestamps from quoted strings.

  V4 Markdown and MDX partial updates preserve YAML timestamps and body spacing. Reindex existing v4 Markdown and MDX collections to retain timestamp types. Lock loading checks generated reference and connection names for conflicts.

  V4 rejects collection filters that conflict with generated scalar filters. Fully rebuild indexes for collections with unquoted timestamps in datetime lists before editing to replace old sort keys.

  V4 checks generated document names against built-in GraphQL types. String fields and list entries expose YAML timestamps as ISO strings while partial edits preserve omitted timestamps.

  V4 lock loading checks generated mutation input names against generic document inputs and other generated types.

  V4 Markdown and MDX string bodies clear on explicit null. V3 scalar boolean and number filters retain their previous behavior for blank YAML values.

  V4 partial edits retain undeclared Markdown and MDX bodies and retired nested keys. Datetime filters compare compact offsets and ISO timestamps without changing stored sort keys.

  V4 Markdown saves preserve raw rich-text source. Optional rich-text front matter fields can be cleared with null.

  On a shared v4 database instance, overlapping edits to the same document and writes during a delete or rename return a conflict. Refresh before retrying the edit. Separate processes need coordination at the storage layer.

  Block filters check missing fields on each selected block. V3 scalar string equality distinguishes an explicit null from a missing field.

  Object list filters apply sibling conditions to the same entry. Numeric membership filters accept nullable input lists.

  Legacy locks are checked for a valid GraphQL schema and matching query lookup entries before indexing.

  V4 collections can explicitly select the repository root with `path: ""`. Legacy connection lookups must include every filter target.

  V4 rich-text templates preserve Markdown shortcode delimiters and aliases locally and when indexing a lock.

  Reindex Markdown and MDX collections to sort by a string body. Sorted numeric filters compare stored values and may scan the index. V4 reads missing required lists as empty arrays and preserves body spacing on partial edits.

  Generated collection unions distinguish creates from updates. Markdown and MDX edits retain body separators and use a blank line for replacement bodies with front matter. Only string bodies use the stored body sort key. V4 datetime list filters parse year strings consistently with saves.

### Patch Changes

- [#8257](https://github.com/tinacms/tinacms/pull/8257) [`03c2e6e`](https://github.com/tinacms/tinacms/commit/03c2e6e8d1868da4db4462307e09b8d1a13cc06c) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - V3 date filters read numeric strings as milliseconds. Sorting by a string body ignores line breaks at the start and end of the body. Sorted lists now include documents whose sort value starts with an emoji.

- Updated dependencies [[`08a287d`](https://github.com/tinacms/tinacms/commit/08a287d63b011edd4bc63675af13542ea455fbd8), [`9f2e501`](https://github.com/tinacms/tinacms/commit/9f2e501feec20c195e7f54fe746d406a714c5249)]:
  - @tinacms/mdx@2.4.3
  - @tinacms/schema-tools@2.11.1

## 4.1.2

### Patch Changes

- [#8170](https://github.com/tinacms/tinacms/pull/8170) [`922845a`](https://github.com/tinacms/tinacms/commit/922845aeaea4d2318ee893736107816863f22ff5) Thanks [@kulesy](https://github.com/kulesy)! - Bump `isomorphic-git` to ^1.38.8 in `@tinacms/graphql` and `minimatch` to ^11.0.10 in `@tinacms/cli`.

- Updated dependencies []:
  - @tinacms/mdx@2.4.2
  - @tinacms/schema-tools@2.11.0

## 4.1.1

### Patch Changes

- [#8023](https://github.com/tinacms/tinacms/pull/8023) [`f4e222a`](https://github.com/tinacms/tinacms/commit/f4e222ad0ef301ac83342e5096d7f53e701a3472) Thanks [@officialasishkumar](https://github.com/officialasishkumar)! - Index an unquoted date or timestamp in a `string` field as its ISO string. YAML and TOML parse these values into a `Date`, which stopped indexing with "Unable to seed" and `resolvedValue.substring is not a function`.

- [#7924](https://github.com/tinacms/tinacms/pull/7924) [`f5a5746`](https://github.com/tinacms/tinacms/commit/f5a5746094071ed46d6865fba9a92d05fc92b697) Thanks [@PranjalGoyal06](https://github.com/PranjalGoyal06)! - Build index key range in makeFilterSuffixes when EQ filters cover the leading fields of an index, avoiding full-scan iteration in hasReferences and prefix queries.

## 4.1.0

### Minor Changes

- [#7145](https://github.com/tinacms/tinacms/pull/7145) [`46f5bab`](https://github.com/tinacms/tinacms/commit/46f5babc3bcb23a0390247dfd8b715661e8c814a) Thanks [@kulesy](https://github.com/kulesy)! - Add `Database.deleteIndexEntriesForPaths(paths)`. It removes every sort-index and reference entry for the given paths, including entries left over from an earlier value of a field. Left in place, those entries make a sorted collection list fail with "Error querying file" once the document is deleted, and make deleting or renaming a document it once referenced fail. Call it after `deleteContentByPaths` with the same paths.

### Patch Changes

- [#7863](https://github.com/tinacms/tinacms/pull/7863) [`2811d2c`](https://github.com/tinacms/tinacms/commit/2811d2c4d353a5ff45a12862b3cd4170d7119fd3) Thanks [@Apu-Emdad](https://github.com/Apu-Emdad)! - An optional image field left empty is no longer written to frontmatter as an empty string. Clearing an existing optional image now removes the key.

- Updated dependencies [[`40cf662`](https://github.com/tinacms/tinacms/commit/40cf6628da02f81bd0cb5994a3ed78b71cba699a), [`33bb5f3`](https://github.com/tinacms/tinacms/commit/33bb5f3a1e0c178fac0d9b8c8547fd0a2e4cee9d)]:
  - @tinacms/mdx@2.4.1

## 4.0.1

### Patch Changes

- [#7782](https://github.com/tinacms/tinacms/pull/7782) [`dc74885`](https://github.com/tinacms/tinacms/commit/dc7488576604c019bb3284401a7088777dcfbe90) Thanks [@kulesy](https://github.com/kulesy)! - Bump `js-yaml` to `^4.3.2` in `@tinacms/cli` and `^3.15.2` in `@tinacms/graphql`, which fixes a high-severity advisory in each.

- [#7851](https://github.com/tinacms/tinacms/pull/7851) [`e627dc9`](https://github.com/tinacms/tinacms/commit/e627dc9c20b59d851b59a36c015f8232359448c0) Thanks [@sarahanntolsma-ff](https://github.com/sarahanntolsma-ff)! - Find a document's references by walking it against its schema rather than by evaluating schema-derived JSONPath over it. The expressions could not describe a templated list item, which is tagged `_template` rather than nested under a key of that name, and could not reach inside a `rich-text` field, which is stored as text. References in either shape were missing from the index, so `_sys.hasReferences` reported false for them and renaming or deleting such a document left those references pointing at a path that no longer existed. `findReferences` also took the default page of 50, which silently capped how many a rename or delete went on to fix.

  Existing indexes keep answering lookups, but entries the old build wrote are not replaced on a single document write — reindex to pick up the references it missed and to clear stale entries.

- [#7133](https://github.com/tinacms/tinacms/pull/7133) [`d828a9e`](https://github.com/tinacms/tinacms/commit/d828a9efdd40c0c554df5adc4d635e5818f96598) Thanks [@kulesy](https://github.com/kulesy)! - A collection list sorted by a field now loads when that field's sort index still lists a deleted document. The query skips the missing document instead of failing the whole list with "Error querying file ... from collection". A full reindex removes the stale entry.

- [#7295](https://github.com/tinacms/tinacms/pull/7295) [`5750d3b`](https://github.com/tinacms/tinacms/commit/5750d3bc84c18d4fb6332aa5a499d33fca973b0f) Thanks [@shininglegend](https://github.com/shininglegend)! - Fix an intermittent, silent hang at "Indexing local files" in `tinacms dev`/`build`/`audit`. `TinaLevelClient.openConnection` connected to the in-process datalayer server without waiting for the server's `listen()` to complete; when the connection lost that race, `many-level` queued every database operation forever with no error. The connection is now retried (100 ms × 50), and if it ultimately fails the RPC stream is destroyed so queued operations reject with `LEVEL_CONNECTION_LOST` instead of hanging. The race is timing-sensitive: on Node 25 it was lost almost every run, on Node 22 occasionally.

- Updated dependencies [[`034e88f`](https://github.com/tinacms/tinacms/commit/034e88ff9fb8035b1443397b5d981313a44fa30f)]:
  - @tinacms/mdx@2.4.0
  - @tinacms/schema-tools@2.11.0

## 4.0.0

### Major Changes

- [#7722](https://github.com/tinacms/tinacms/pull/7722) [`f3cf692`](https://github.com/tinacms/tinacms/commit/f3cf6922cfa178e0e301547df88d6565d8a305a8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Add the `authCollection` option to `createDatabase`. On self-hosted sites with an auth collection, only users listed in `authCollection.admins` can add, edit, or remove users from the admin. Every user can still change their own password. To keep managing users from the admin, add your username: `createDatabase({ ..., authCollection: { admins: ['your-username'] } })`.

  Breaking: `authenticate` now answers only sign-in requests from a database client generated by this version of `@tinacms/cli`. A client generated by an older CLI can't sign in. Update `@tinacms/cli`, then run `tinacms build` or `tinacms dev` to regenerate `tina/__generated__/databaseClient` before you deploy.

## 3.0.0

### Major Changes

- [#7229](https://github.com/tinacms/tinacms/pull/7229) [`2a70b77`](https://github.com/tinacms/tinacms/commit/2a70b77f023f9c6f042de4ae4dcada565c7b9be8) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Rich-text fields use a new `RichText` GraphQL scalar, and the generated TypeScript types map it to `TinaMarkdownContent` instead of `any`.

  Rich-text fields used the generic `JSON` scalar, which `_values`, `templates` and `fields` also use. A scalar maps to one TypeScript type, and `any` was the only type that fit both a rich-text document and arbitrary JSON. So `data.post._body` came out as `any`, and TypeScript did not check code that read it.

  ```
  RichText -> TinaMarkdownContent   (new)
  JSON     -> any                   (unchanged, so `_values` still indexes freely)
  ```

  GraphQL query documents do not change, and the server needs no resolver for the new scalar. `buildASTSchema` passes custom scalars through, so the server indexes and resolves rich text as before. In `schema.gql`, rich-text fields change from `JSON` to `RichText`.

  This breaks TypeScript code that relied on `any`. TypeScript now reports reads of properties that `TinaMarkdownContent` does not declare, such as `.text` on a text node or `.slice` on the body. To read node properties such as `text`, add them to your own node type.

  Update `tinacms` at the same time. `<TinaMarkdown>` in the latest `tinacms` accepts a `null` or `undefined` `content`, so you can pass an optional rich-text field to it without a guard.

### Patch Changes

- [#7516](https://github.com/tinacms/tinacms/pull/7516) [`96d6efe`](https://github.com/tinacms/tinacms/commit/96d6efe03e7fc9515d2caa7fe81f54f41abcd2e6) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Normalize document IDs and `_sys.path` on Windows to prevent the same document from creating separate Visual Editing forms across query paths.

  Mutation resolvers now also work from a POSIX path, so `_sys.hasReferences` is reported correctly and deleting or renaming a referenced document updates the referring documents instead of silently leaving them pointing at the old path.

- Updated dependencies [[`df35183`](https://github.com/tinacms/tinacms/commit/df351832c37fd0efaf5a06cb6cde9a5ec404201e)]:
  - @tinacms/mdx@2.2.3

## 2.4.11

### Patch Changes

- [#7501](https://github.com/tinacms/tinacms/pull/7501) [`9a7092d`](https://github.com/tinacms/tinacms/commit/9a7092db53193e0d9942a061b35860fbc00e83a1) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Preserve underlying storage bridge error messages when document writes fail so actionable save errors are returned to the CMS.

- Updated dependencies [[`d340dab`](https://github.com/tinacms/tinacms/commit/d340dab38c0356a9aa86f1531e317924b25c68fa), [`d0593a3`](https://github.com/tinacms/tinacms/commit/d0593a37a42c9f393bbafea252cf0c1fd6a2f03a), [`dbd9234`](https://github.com/tinacms/tinacms/commit/dbd9234de2c8976e986faaeefd161e3f42520200), [`f48009e`](https://github.com/tinacms/tinacms/commit/f48009ec6cabe28427a430b80299fe92ede5da0d), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`fd6aaaf`](https://github.com/tinacms/tinacms/commit/fd6aaaf5b85a907c0803bbd20dd1d4f972677589), [`16b9ca1`](https://github.com/tinacms/tinacms/commit/16b9ca173a8f26e885d8a924a6ff89f0eb062f18)]:
  - @tinacms/schema-tools@2.10.0
  - @tinacms/mdx@2.2.2

## 2.4.10

### Patch Changes

- [#7456](https://github.com/tinacms/tinacms/pull/7456) [`195087d`](https://github.com/tinacms/tinacms/commit/195087de7e617d9d91b06709db869787ac0c800f) Thanks [@kulesy](https://github.com/kulesy)! - Bump `js-yaml` to 3.15.1, picking up an upstream security fix (GHSA-5p4m-2wfm-xmqj)

- [#7468](https://github.com/tinacms/tinacms/pull/7468) [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Remove the dead typedoc docs tooling

  Both packages declared a `docs` script running `pnpm typedoc` without ever declaring `typedoc` as a dependency, so the script could not resolve its binary under pnpm's isolated `node_modules`. Their `typedoc.json` files were also written against the pre-0.20 option schema (`inputFiles`, `mode`, `excludeNotExported`), which the catalog's typedoc 0.26 no longer accepts. Nothing in `turbo.json` or any workflow invoked them, so the scripts and configs are removed along with the generated `spec.md` in `@tinacms/mdx`.

- Updated dependencies [[`4f90806`](https://github.com/tinacms/tinacms/commit/4f9080666308063332e16d96d00a75ff7348c011), [`00a8b82`](https://github.com/tinacms/tinacms/commit/00a8b826d0f7bd663f5d9069e487606f71b98cfe), [`de5c7d7`](https://github.com/tinacms/tinacms/commit/de5c7d72b67f589f1f5c4bccc5f5677e70cd7e2d)]:
  - @tinacms/mdx@2.2.1
  - @tinacms/schema-tools@2.9.0

## 2.4.9

### Patch Changes

- [#7213](https://github.com/tinacms/tinacms/pull/7213) [`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Publish internal package references as ranges instead of exact versions.

  Internal dependencies were declared as `workspace:*`, which pnpm expands to an **exact version** when publishing (`"tinacms": "3.10.0"`), not a range. An exact pin cannot deduplicate against the version a consumer has already installed, so npm nests a second — and third — complete copy of `tinacms` and its dependency tree. In a stock Astro + TinaCMS blog this produced three copies of `tinacms`, three of `mermaid` (186 MB), five of `date-fns` (151 MB), and four of `typescript` (88 MB): about **320 MB of duplication**.

  The same expansion applied to `peerDependencies`, so packages such as `next-tinacms-cloudinary` and `tinacms-authjs` published `"tinacms": "3.10.0"` as a _peer_ — requiring consumers to have that exact version or hit an `ERESOLVE` conflict, and forcing a republish of every dependent on each `tinacms` release.

  Switching these to `workspace:^` publishes them as caret ranges (`^3.10.0`), which deduplicate normally and let `onlyUpdatePeerDependentsWhenOutOfRange` do its job.

- Updated dependencies [[`056ffc2`](https://github.com/tinacms/tinacms/commit/056ffc22dc87b0040281054f4140c6260c22ea1f)]:
  - @tinacms/mdx@2.1.11

## 2.4.8

### Patch Changes

- Updated dependencies [[`4b4e139`](https://github.com/tinacms/tinacms/commit/4b4e1395c8c2a1a4a9d95daad397dbcfff64e47d)]:
  - @tinacms/mdx@2.1.10

## 2.4.7

### Patch Changes

- [#7123](https://github.com/tinacms/tinacms/pull/7123) [`5148d67`](https://github.com/tinacms/tinacms/commit/5148d679049bc53e34b287a586bc721db7cb7710) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - refactor: replace hardcoded error-message string checks with shared error-identifier constants in `@tinacms/schema-tools`, so producers and consumers reference one source of truth instead of fragile `error.message.includes('...')` matching (#6777)

- [#7143](https://github.com/tinacms/tinacms/pull/7143) [`ff10e65`](https://github.com/tinacms/tinacms/commit/ff10e657e48f1acc67cafd3e1a99bef23c8ac419) Thanks [@kulesy](https://github.com/kulesy)! - Unify folder-name validation with the document-filename and backend `relativePath` allowlist. The Create Folder modal now rejects names with disallowed characters (e.g. spaces) inline instead of letting the request fail on the backend, and a project-level `folderNameRegex` is layered on top of that baseline. The allowlist lives in a single shared constant in `@tinacms/schema-tools`.

- Updated dependencies [[`5148d67`](https://github.com/tinacms/tinacms/commit/5148d679049bc53e34b287a586bc721db7cb7710), [`ff10e65`](https://github.com/tinacms/tinacms/commit/ff10e657e48f1acc67cafd3e1a99bef23c8ac419)]:
  - @tinacms/schema-tools@2.8.3
  - @tinacms/mdx@2.1.9

## 2.4.6

### Patch Changes

- [#7088](https://github.com/tinacms/tinacms/pull/7088) [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Fix media upload/delete paths to prevent access to storage keys outside mediaRoot.

- [#7107](https://github.com/tinacms/tinacms/pull/7107) [`4801b21`](https://github.com/tinacms/tinacms/commit/4801b21f31455d3ce6cb33e6233148caba9921c6) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Standardize date handling on date-fns and remove the moment stack. `@tinacms/graphql` moves to date-fns v4 (collapsing the previous v2/v4 split), and `tinacms` drops `moment`, `moment-timezone`, and `react-datetime`. The date-field display label now formats with date-fns via a non-breaking moment→date-fns token converter, so existing `dateFormat`/`timeFormat` schemas (moment token syntax) keep working unchanged. Also removes the orphaned vendored react-datetime views. Net effect: the admin bundle no longer ships moment (~18.6 KB gzip smaller first load).

- Updated dependencies [[`e74a7d6`](https://github.com/tinacms/tinacms/commit/e74a7d62ee1dce7386b5aaf5ebaf569d3adcd247), [`5ba482b`](https://github.com/tinacms/tinacms/commit/5ba482b9c10d76ea7f7bea2a442a8999824736a8), [`d44558e`](https://github.com/tinacms/tinacms/commit/d44558e9b4502d4f4fc2c970d22985339fe2b6ce)]:
  - @tinacms/schema-tools@2.8.2
  - @tinacms/mdx@2.1.8

## 2.4.5

### Patch Changes

- Updated dependencies [[`c491fc5`](https://github.com/tinacms/tinacms/commit/c491fc55e612725f5d775eeb1fdf3f8ba82314fa)]:
  - @tinacms/mdx@2.1.7

## 2.4.4

### Patch Changes

- [#7032](https://github.com/tinacms/tinacms/pull/7032) [`c931f18`](https://github.com/tinacms/tinacms/commit/c931f18a19c292cd89530e41b71da8fcd90c8415) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - fix(@tinacms/graphql): normalize numbers to fixed decimal precision before padding index keys

  Numeric index keys are now formatted with fixed decimal precision (e.g. `9` → `"0009.000"`, `8.5` → `"0008.500"`) before zero-padding. This fixes incorrect lexicographic sorting when mixing whole numbers and decimals.

  **Index rebuild required:** Self-hosted setups with persistent storage should run a full `tinacms build` to rebuild indices.

## 2.4.3

### Patch Changes

- [#6941](https://github.com/tinacms/tinacms/pull/6941) [`5c216dd`](https://github.com/tinacms/tinacms/commit/5c216dd117ec5dd206c4efc68027f83cb6d2a932) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - fix(@tinacms/graphql): use ISO 8601 strings for datetime index keys to fix sorting for all dates

  Datetime fields are now stored as ISO 8601 strings in index keys instead of Unix timestamps. This fixes incorrect sorting for dates before September 10, 2001 (digit-length boundary) and before 1970 (negative timestamps).

  **Index rebuild required:** This changes the index key format. Local dev/build users are unaffected (indices rebuild automatically). Self-hosted setups with persistent storage should run a full `tinacms build` to rebuild indices.

- [#6943](https://github.com/tinacms/tinacms/pull/6943) [`f7a2e5a`](https://github.com/tinacms/tinacms/commit/f7a2e5a4b90c8bb5890d62953907cb939b341918) Thanks [@Aibono1225](https://github.com/Aibono1225)! - Adds schema-level validation for `ui.component: "checkbox-group"` fields. Fields using `checkbox-group` without `list: true`, including nested object/template fields, now fail schema validation with a clear error to catch configurations that can cause runtime GraphQL mismatches.

- Updated dependencies [[`c7b366c`](https://github.com/tinacms/tinacms/commit/c7b366c5de66b1a3f086c1f11954225e55430324)]:
  - @tinacms/schema-tools@2.8.1
  - @tinacms/mdx@2.1.6

## 2.4.2

### Patch Changes

- Updated dependencies [[`542c781`](https://github.com/tinacms/tinacms/commit/542c781b4f7a6ff5b5481bd88329f60c9bf3b57d), [`df50cbf`](https://github.com/tinacms/tinacms/commit/df50cbf35536bf2028a742832aebd57701dc3bb6)]:
  - @tinacms/schema-tools@2.8.0
  - @tinacms/mdx@2.1.5

## 2.4.1

### Patch Changes

- [#6853](https://github.com/tinacms/tinacms/pull/6853) [`890108d`](https://github.com/tinacms/tinacms/commit/890108dd6c1a88a1c5531cf397514c34712d13bd) Thanks [@kulesy](https://github.com/kulesy)! - fix(graphql): preserve absolute external URLs in image-type resolvers

## 2.4.0

### Minor Changes

- [#6738](https://github.com/tinacms/tinacms/pull/6738) [`4d0c37a`](https://github.com/tinacms/tinacms/commit/4d0c37a8a50b211b7c5070c370faa369ee5d260d) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Stop writing generated files (`_schema.json`, `_graphql.json`, `_lookup.json`, `tina-lock.json`) to the content repo when `localContentPath` is set. Generated files now live only in the generator repo's `tina/__generated__/`. The content repo is no longer required to contain a `tina/` folder. `FilesystemBridge.get` / `put` / `delete` now route `tina/__generated__/` and `.tina/__generated__/` paths to `rootPath` (the generator) instead of `outputPath` (the content root). Closes [tinacms/tinacloud#3295](https://github.com/tinacms/tinacloud/issues/3295).

  ### ⚠️ Rollout gate

  **This release must not be promoted to the `@latest` dist-tag until TinaCloud prod has deployed [tinacms/tinacloud#3403](https://github.com/tinacms/tinacloud/issues/3403).** Pre-#3403 TinaCloud reads `tina-lock.json` from the content repo on generator pushes; shipping this change before the server-side fix breaks every existing multi-repo user's indexing.

  ### Migration notes for existing multi-repo projects

  After upgrading (and once TinaCloud prod is on #3403):
  - **Stale `tina/` folder in your content repo.** Pre-upgrade builds committed `tina/__generated__/*` and `tina/tina-lock.json` to the content repo. Nothing updates or reads those files any more. They are safe — and recommended — to delete from the content repo in a single cleanup commit.
  - **`ConfigManager.generatedFolderPathContentRepo` is removed.** If any custom CLI code, plugins, or scripts referenced this field, they will fail at type-check or runtime. Use `generatedFolderPath` — it has always been the generator-relative path.
  - **`ConfigManager.getTinaFolderPath` no longer accepts an `isContentRoot` option.** The content root never needs a `tina/` folder now, so the option was removed. If any custom code called `getTinaFolderPath(path, { isContentRoot: true })`, drop the second argument.
  - **`FilesystemBridge` behavior change for `tina/__generated__/` paths.** In multi-repo setups, bridge reads/writes of paths under `tina/__generated__/` or `.tina/__generated__/` now resolve against the generator (`rootPath`) rather than the content repo (`outputPath`). If you have custom bridge subclasses or code that relied on these paths resolving to the content repo, update it.
  - **Generated `client.ts` / `database-client.ts` now import `./types` extensionless** (was `./types.ts`) for TypeScript projects. Avoids requiring `allowImportingTsExtensions: true` in consumer tsconfigs, which broke the build under Next.js 15.5+ defaults. JS projects still import `./types.js` (Node ESM requires the extension).

- [#6765](https://github.com/tinacms/tinacms/pull/6765) [`9e7eba9`](https://github.com/tinacms/tinacms/commit/9e7eba9f290c935cd56569421de88b5adfac65d8) Thanks [@kulesy](https://github.com/kulesy)! - Forward the editor's current branch to the TinaCloud assets-api on every cloud media call, and fix staging URL handling for multi-segment branches

  `TinaMediaStore` now appends `?branch=<encodedBranch>` to its `upload_url`, `list`, and `delete` requests so that — once the assets-api opts an app into branch-aware media — uploads, listings, and deletions are scoped to the branch the editor is on, instead of always hitting the production branch. The branch is read from `Client.branch` (already URL-encoded) and decoded then re-encoded at the use site to avoid double-encoding.

  The query parameter is ignored by assets-api versions that do not parse it, so this change is safe to deploy ahead of the server-side rollout. Local mode is unaffected.

  `@tinacms/graphql`'s media URL resolver now formats staging URLs as `/__staging/<branch>/__file/<path>` instead of `/__staging/<encoded-branch>/<path>`. The previous form broke for branches containing `/` (e.g. `feat/my-branch`) because CloudFront decodes paths before downstream components see them, so the S3 write key (with a literal `%2F`) wouldn't match the decoded read path. The `__file` delimiter lets the branch contribute its natural `/` segments while still marking where the file path begins.

  Note: staging URLs produced by `@tinacms/graphql@2.3.0`–`2.3.1` use the old format and will not round-trip through this version's `resolveMediaCloudToRelative`. Branch-aware media is gated server-side and has not been enabled for any tenant yet, so no persisted data is expected to be affected — but if you turned it on for testing, regenerate the affected field values from the editor after upgrading.

  After a successful cloud upload `TinaMediaStore.persist()` now resolves its return value from the assets-api `list` endpoint instead of constructing each `Media.src` locally — the server is the source of truth for the canonical URL (including the staging-branch path and per-stage CDN host). The `MediaStore.persist()` contract is preserved, so the returned items still flow through the media manager and the image-field drop handler.

  Also reserves an optional `rename?(from, to)` hook on the `MediaStore` interface as a future extension point — no implementation yet.

### Patch Changes

- [#6828](https://github.com/tinacms/tinacms/pull/6828) [`eafb1ff`](https://github.com/tinacms/tinacms/commit/eafb1ffbd78267838f6939b3e993efc37c05cb2e) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Fix `resolveMediaCloudToRelative` so it strips any TinaCloud cloud URL on save, not only ones whose host matches `config.assetsHost`. The match condition is now host-agnostic: the `<clientId>/…` path prefix is the durable invariant; the host segment can vary across stages.

  This unblocks multi-host setups (PR / stage / personal-dev TinaCloud stages) where the dashboard's default `MediaStore` inserts upload URLs with one host while content-api returns a different one as `assetsHost`. Previously the round-trip silently failed and absolute URLs got committed to the content repo. After this fix, content saves as a relative path regardless of which host the dashboard inserted, matching pre-existing content's format.

  Also covers cross-stage content migration: an absolute URL written against one stage strips correctly when re-saved against another.

  Closes [#6827](https://github.com/tinacms/tinacms/issues/6827).

## 2.3.1

### Patch Changes

- [#6757](https://github.com/tinacms/tinacms/pull/6757) [`38cbec7`](https://github.com/tinacms/tinacms/commit/38cbec7b1b204f395f4e6e97c4bab6edc7296439) Thanks [@OfekDanny](https://github.com/OfekDanny)! - Fix folder creation failing when a collection has `match.exclude` configured.

  `TinaSchema.getCollectionByFullPath` was applying the `match.exclude` glob check to `.gitkeep.*` folder placeholder files, causing the collection lookup to return no results. This made `database.put()` throw during `resolveCreateFolder`, blocking folder creation entirely in any collection with `match.exclude` set.

  The fix skips the `match.include`/`match.exclude` check for `.gitkeep.*` placeholders in both `TinaSchema` and `Database.put`, mirroring the existing extension-check special-case that already handled these files.

- [#6770](https://github.com/tinacms/tinacms/pull/6770) [`3da4588`](https://github.com/tinacms/tinacms/commit/3da45887c23da552a4bd994154eeaaf8990065f7) Thanks [@zaidkhatri-dev](https://github.com/zaidkhatri-dev)! - - Improved error handling for file and folder operations: errors are now shown as clear notifications in the UI rather than just logging to the console.
  - Fixed an issue where renaming a document to an already existing filename would silently fail; this now correctly triggers an error alert in the UI.

- [#6764](https://github.com/tinacms/tinacms/pull/6764) [`75f69a6`](https://github.com/tinacms/tinacms/commit/75f69a6476ff98614ae8cb910bcedb5fe52331e2) Thanks [@KahaMason](https://github.com/KahaMason)! - Add direct unit test coverage for the GraphQL resolver's CRUD methods (#6466). 115 tests covering `resolveFieldData`, `build*Mutations`, `resolveLegacyValues`, and every method that took over from the deprecated `resolveDocument`. `resolveFieldData` is now exported from the resolver module to enable direct unit testing — no public API change since the package entry doesn't re-export it.

- Updated dependencies [[`38cbec7`](https://github.com/tinacms/tinacms/commit/38cbec7b1b204f395f4e6e97c4bab6edc7296439)]:
  - @tinacms/schema-tools@2.7.4
  - @tinacms/mdx@2.1.4

## 2.3.0

### Minor Changes

- [#6740](https://github.com/tinacms/tinacms/pull/6740) [`01e6e4b`](https://github.com/tinacms/tinacms/commit/01e6e4b08e52d777c0c07d4448930cfa5599a6bc) Thanks [@kulesy](https://github.com/kulesy)! - Add optional `branch` and `mediaBranch` fields to `GraphQLConfig`. When the host passes a `branch` that differs from `mediaBranch`, image field resolution prefixes the CDN path with `/__staging/{encodedBranch}/`, and `resolveMediaCloudToRelative` strips that segment back to the relative path on the write side. Self-hosted (`useRelativeMedia: true`) and main-branch behaviour are unchanged.

### Patch Changes

- Updated dependencies [[`a85b1c0`](https://github.com/tinacms/tinacms/commit/a85b1c0ff44d8c214be47f89531beaf0e9dc234c)]:
  - @tinacms/schema-tools@2.7.3
  - @tinacms/mdx@2.1.3

## 2.2.5

### Patch Changes

- [#6734](https://github.com/tinacms/tinacms/pull/6734) [`8194482`](https://github.com/tinacms/tinacms/commit/81944822373ad2d548871b880d586492efe71f3f) Thanks [@JackDevAU](https://github.com/JackDevAU)! - chore(@tinacms/graphql): remove duplicate atob/btoa from database/util.ts

- [#6720](https://github.com/tinacms/tinacms/pull/6720) [`b260b5e`](https://github.com/tinacms/tinacms/commit/b260b5ed4beb5d678b9605357b99a8667fddc8de) Thanks [@joshbermanssw](https://github.com/joshbermanssw)! - Migrate docs links in shipped package code from raw `tina.io/docs/<path>` URLs to aliased `tina.io/docs/r/<alias>` URLs so the links survive future docs restructuring.

## 2.2.4

### Patch Changes

- [#6548](https://github.com/tinacms/tinacms/pull/6548) [`cd262b3`](https://github.com/tinacms/tinacms/commit/cd262b311c218ea4e5b5bb8abbbe54fcff3b8054) Thanks [@isaaclombardssw](https://github.com/isaaclombardssw)! - Add 'displayOnly' field type for display-only form fields

- [#6663](https://github.com/tinacms/tinacms/pull/6663) [`4a8627b`](https://github.com/tinacms/tinacms/commit/4a8627b66fccf3396e790ae88fe7bb79408b4808) Thanks [@18-th](https://github.com/18-th)! - Fix relativePath validation to reject whitespace and empty strings

- [#6664](https://github.com/tinacms/tinacms/pull/6664) [`c75d871`](https://github.com/tinacms/tinacms/commit/c75d87121224f91dc4e5e2aa8af60b0881b87a5b) Thanks [@18-th](https://github.com/18-th)! - Validate relativePath to reject whitespace and invalid characters

- Updated dependencies [[`cd262b3`](https://github.com/tinacms/tinacms/commit/cd262b311c218ea4e5b5bb8abbbe54fcff3b8054), [`55dae8e`](https://github.com/tinacms/tinacms/commit/55dae8eef898f49f827c00bc72297863d0d69be1)]:
  - @tinacms/schema-tools@2.7.2
  - @tinacms/mdx@2.1.2

## 2.2.3

### Patch Changes

- Updated dependencies [[`4315d73`](https://github.com/tinacms/tinacms/commit/4315d731e729857713d5f3fc6cdef2b30abd9384)]:
  - @tinacms/schema-tools@2.7.1
  - @tinacms/mdx@2.1.1

## 2.2.2

### Patch Changes

- [#6552](https://github.com/tinacms/tinacms/pull/6552) [`f124eab`](https://github.com/tinacms/tinacms/commit/f124eabaca10dac9a4d765c9e4135813c4830955) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Fix symlink/junction path traversal bypass (GHSA-g87c-r2jp-293w, GHSA-g9c2-gf25-3x67)

- [#6545](https://github.com/tinacms/tinacms/pull/6545) [`71bb5c2`](https://github.com/tinacms/tinacms/commit/71bb5c2944245195397e84a6314278cb40de0e66) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Fix path traversal bypass via backslash sequences

  On POSIX systems, path.normalize() treats backslashes as literal characters, not directory separators. This allowed attackers to bypass the existing path traversal checks using paths like x\..\..\package.json — the validation saw no traversal, but downstream path.join()/fs operations could resolve the backslashes as separators.

  Fixes GHSA-v9p7-gf3q-h779

## 2.2.1

### Patch Changes

- Updated dependencies [[`059f480`](https://github.com/tinacms/tinacms/commit/059f480697ae1af813c165df3cc8954443737488)]:
  - @tinacms/mdx@2.1.0
  - @tinacms/schema-tools@2.7.0

## 2.2.0

### Minor Changes

- [#6478](https://github.com/tinacms/tinacms/pull/6478) [`0712649`](https://github.com/tinacms/tinacms/commit/0712649d48881f928f3399aaca88782a0a5a8f32) Thanks [@Ben0189](https://github.com/Ben0189)! - Add `levelBatchSize` option to `DatabaseArgs` to allow consumers to override the default Level batch size of 25

## 2.1.4

### Patch Changes

- Updated dependencies [[`56d533e`](https://github.com/tinacms/tinacms/commit/56d533e610a520ba66b3e58f3a0dc03487d5d5d7), [`60510bb`](https://github.com/tinacms/tinacms/commit/60510bbf8d1b78cad901722d4f9003665412d71e)]:
  - @tinacms/schema-tools@2.7.0
  - @tinacms/mdx@2.0.7

## 2.1.3

### Patch Changes

- [#6440](https://github.com/tinacms/tinacms/pull/6440) [`c2517c2`](https://github.com/tinacms/tinacms/commit/c2517c295fb7b1d2b05923e5176be7f3131b4381) Thanks [@18-th](https://github.com/18-th)! - \* Add path traversal protection and tests for [GHSA-5hxf-c7j4-279c](https://github.com/tinacms/tinacms/security/advisories/GHSA-5hxf-c7j4-279c) path traversal vulnerability
  - Add path traversal protection and tests for [GHSA-2f24-mg4x-534q](https://github.com/tinacms/tinacms/security/advisories/GHSA-2f24-mg4x-534q) path traversal vulnerability

## 2.1.2

### Patch Changes

- [#6375](https://github.com/tinacms/tinacms/pull/6375) [`39fa13a`](https://github.com/tinacms/tinacms/commit/39fa13aae6af31c0f0b505e841e28d8d5a3886b9) Thanks [@TihomirIvanov](https://github.com/TihomirIvanov)! - - Updated dependency jsonpath-plus
  - Fixes security vulnerabilities

- [#6368](https://github.com/tinacms/tinacms/pull/6368) [`6988450`](https://github.com/tinacms/tinacms/commit/6988450c7ae64c569e0340515f3105ee5eb305b7) Thanks [@wicksipedia](https://github.com/wicksipedia)! - GraphQL - Security improvement to the GraphQL resolver to ensure that path traversal sequences (e.g., `../`) in document and folder operations are correctly validated and restricted to the collection's root directory. This prevents unauthorized file operations outside of a collection's configured path.

- Updated dependencies [[`f90d47b`](https://github.com/tinacms/tinacms/commit/f90d47b746b000e65324da430aacc8fd623f5065)]:
  - @tinacms/schema-tools@2.6.0
  - @tinacms/mdx@2.0.6

## 2.1.1

### Patch Changes

- Updated dependencies [[`4eb9252`](https://github.com/tinacms/tinacms/commit/4eb92520249696007556b52f3c48333bdf8ebf4d)]:
  - @tinacms/schema-tools@2.5.0
  - @tinacms/mdx@2.0.5

## 2.1.0

### Minor Changes

- [#6353](https://github.com/tinacms/tinacms/pull/6353) [`1d4fb88`](https://github.com/tinacms/tinacms/commit/1d4fb88f5dded126cf3c3796e42d26ffb4b62a3a) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Collections - added ability to make yaml max line width configurable.
  This was previously hard coded to 80 but now defaults to being disabled `-1`.
  This is configurable though the collection's `yamlMaxLineWidth` prop.

### Patch Changes

- [#6309](https://github.com/tinacms/tinacms/pull/6309) [`cc9c8bd`](https://github.com/tinacms/tinacms/commit/cc9c8bd96545bd3be20a3d13c0f463e1f71391b2) Thanks [@n-crrn](https://github.com/n-crrn)! - Fixes bug where field resolvers could continue executing after the resolver had returned an error.

- Updated dependencies [[`1d4fb88`](https://github.com/tinacms/tinacms/commit/1d4fb88f5dded126cf3c3796e42d26ffb4b62a3a)]:
  - @tinacms/schema-tools@2.4.0
  - @tinacms/mdx@2.0.4

## 2.0.6

### Patch Changes

- Updated dependencies [[`6c2c48a`](https://github.com/tinacms/tinacms/commit/6c2c48a9d869cb98e78fc656b986ecc244a5dafd)]:
  - @tinacms/schema-tools@2.3.0
  - @tinacms/mdx@2.0.3

## 2.0.5

### Patch Changes

- Updated dependencies [[`a63401a`](https://github.com/tinacms/tinacms/commit/a63401a3dd8271258bc6bfb4cc22593c19e94c7d)]:
  - @tinacms/schema-tools@2.2.0
  - @tinacms/mdx@2.0.2

## 2.0.4

### Patch Changes

- [#6084](https://github.com/tinacms/tinacms/pull/6084) [`d9ccf29`](https://github.com/tinacms/tinacms/commit/d9ccf29684e9889bcfee892b982c119e5bde2ef7) Thanks [@n-crrn](https://github.com/n-crrn)! - Refactors Resolver to improve clarity, fixes bug preventing most 'create{{ COLLECTION-NAME }}' queries from succeeding."

## 2.0.3

### Patch Changes

- [#6268](https://github.com/tinacms/tinacms/pull/6268) [`fa7c27a`](https://github.com/tinacms/tinacms/commit/fa7c27abef968e3f3a3e7d564f282bc566087569) Thanks [@wicksipedia](https://github.com/wicksipedia)! - fix: Security patch to prevent arbitrary code execution in markdown frontmatter

  This fixes a security vulnerability where the `gray-matter` package executes JavaScript code by default when processing markdown files with `---js`, `---javascript`, or `---coffee` frontmatter delimiters. Attackers who could control markdown file content could exploit this to execute arbitrary code on the server.

  The fix disables JavaScript and CoffeeScript engines in frontmatter parsing. Valid frontmatter formats (YAML, TOML, JSON) continue to work normally, including storing JSX/HTML as string data.

  **Breaking Change:** If your content files use `---js`, `---javascript`, or `---coffee` frontmatter delimiters, they will now throw an error. You should migrate these files to use YAML, TOML, or JSON frontmatter instead

## 2.0.2

### Patch Changes

- Updated dependencies [[`a125472`](https://github.com/tinacms/tinacms/commit/a125472d3278c140cb416dba5cd1478fb5dfe320)]:
  - @tinacms/schema-tools@2.1.0
  - @tinacms/mdx@2.0.1

## 2.0.1

### Patch Changes

- [#6216](https://github.com/tinacms/tinacms/pull/6216) [`5c1e891`](https://github.com/tinacms/tinacms/commit/5c1e89181f595d392ad6cb56ca5fc0b6d9e60a23) Thanks [@JackDevAU](https://github.com/JackDevAU)! - - `@tinacms/graphql`: remove scmp dependency, replaced with modern code (now inbuilt)
  - `@tinacms/metrics`: remove isomorphic-fetch dependency, now relies on global fetch
  - `@tinacms/cli`: remove log4js dependency, replaced with custom logger implementation; update chalk to v5 (ESM-only)
  - `@tinacms/scripts`, `create-tina-app`: update chalk to v5 (ESM-only)
  - `next-tinacms-azure`: Buffer to Uint8Array conversion
  - `tinacms`: TypeScript style prop typing
- Updated dependencies []:
  - @tinacms/mdx@2.0.0
  - @tinacms/schema-tools@2.0.0

## 2.0.0

### Major Changes

- [#5982](https://github.com/tinacms/tinacms/pull/5982) [`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: migrate from commonjs to esm

### Patch Changes

- Updated dependencies [[`2e1535d`](https://github.com/tinacms/tinacms/commit/2e1535dd5495dc390902f2db6ef1f26afb072396), [`ed6025e`](https://github.com/tinacms/tinacms/commit/ed6025ee87ebe051957fc93e987ba8de8b003995)]:
  - @tinacms/mdx@2.0.0
  - @tinacms/schema-tools@2.0.0

## 1.6.3

### Patch Changes

- [#6187](https://github.com/tinacms/tinacms/pull/6187) [`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76) Thanks [@18-th](https://github.com/18-th)! - Updated yup to v1 to remove transitive lodash dependency

- Updated dependencies [[`a76fdb6`](https://github.com/tinacms/tinacms/commit/a76fdb639b94cfefa169ebbd184f55d62e4a8a76), [`a736baf`](https://github.com/tinacms/tinacms/commit/a736bafe1b20bc1465f8e4a4c0c2281f40dcbf2f)]:
  - @tinacms/schema-tools@1.10.1
  - @tinacms/mdx@1.8.3

## 1.6.2

### Patch Changes

- [#6145](https://github.com/tinacms/tinacms/pull/6145) [`d1bd1a1`](https://github.com/tinacms/tinacms/commit/d1bd1a1312fa910e237ec06608e7c11830c78346) Thanks [@18-th](https://github.com/18-th)! - Remove Lodash and replace usages with either native functions or es-toolkit equivalents
  Removed the following lodash usages:
  - debounce - was not used, removed the reference
  - camelcase - unused, removed the reference
  - upperfirst - unused, removed the reference
  - flatten - replaced by native .flat()
  - get - replaced with an existing implementation from the GraphQL package
  - cloneDeep - replaced with cloneDeep from es-toolkit
  - set - replaced with es-toolkit compat version. That implementation is identical to the one used by lodash
  - uniqBy - replace with es-toolkit version. That implementation is identical to the one used by lodash

- [#5822](https://github.com/tinacms/tinacms/pull/5822) [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6) Thanks [@copilot-swe-agent](https://github.com/apps/copilot-swe-agent)! - Migrate from react-beautiful-dnd to dnd-kit to fix deprecation error.

- Updated dependencies [[`f2577b9`](https://github.com/tinacms/tinacms/commit/f2577b911a97ecc1c3f53a98ae8218cc33bc9867), [`38920ce`](https://github.com/tinacms/tinacms/commit/38920ce29a9b63c54b04f39537f19beab62d2c86), [`d1bd1a1`](https://github.com/tinacms/tinacms/commit/d1bd1a1312fa910e237ec06608e7c11830c78346), [`4b824be`](https://github.com/tinacms/tinacms/commit/4b824be53572f9231753ebd3b5f14fd778fd73d6)]:
  - @tinacms/schema-tools@1.10.0
  - @tinacms/mdx@1.8.2

## 1.6.1

### Patch Changes

- Updated dependencies [[`eaa6ed5`](https://github.com/tinacms/tinacms/commit/eaa6ed551c76349c5849cd1e19a8066ecbbe205c)]:
  - @tinacms/schema-tools@1.9.1
  - @tinacms/mdx@1.8.1

## 1.6.0

### Minor Changes

- [#5744](https://github.com/tinacms/tinacms/pull/5744) [`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be) Thanks [@Ben0189](https://github.com/Ben0189)! - Upgrade Plate editor to v48 beta, integrating latest features and improvements.

### Patch Changes

- Updated dependencies [[`98a61e2`](https://github.com/tinacms/tinacms/commit/98a61e2d263978a7096cc23ac7e94aa0039981be)]:
  - @tinacms/schema-tools@1.9.0
  - @tinacms/mdx@1.8.0

## 1.5.19

### Patch Changes

- [#5786](https://github.com/tinacms/tinacms/pull/5786) [`e27c017`](https://github.com/tinacms/tinacms/commit/e27c0172005797af93b908152d51b2966c0cf059) Thanks [@wicksipedia](https://github.com/wicksipedia)! - Modifies SlateJson rich text parser to store non-stringified json objects of the rich text content

- Updated dependencies [[`e27c017`](https://github.com/tinacms/tinacms/commit/e27c0172005797af93b908152d51b2966c0cf059), [`dbef36f`](https://github.com/tinacms/tinacms/commit/dbef36f594b949024d5525184b6a9e1b9085b759)]:
  - @tinacms/mdx@1.7.0
  - @tinacms/schema-tools@1.8.0

## 1.5.18

### Patch Changes

- [#5679](https://github.com/tinacms/tinacms/pull/5679) [`d689189`](https://github.com/tinacms/tinacms/commit/d68918973d39aabbb9e5e4672a913771f8841734) Thanks [@brookjeynes-ssw](https://github.com/brookjeynes-ssw)! - feat: dedupe format types by moving them into schema-tools

- [#5653](https://github.com/tinacms/tinacms/pull/5653) [`4c2c724`](https://github.com/tinacms/tinacms/commit/4c2c7240fdc1d0f177cc71eddd006e73389fe7c8) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - fix: spurious error messages by FilesystemBridge on some relative paths

- Updated dependencies [[`d689189`](https://github.com/tinacms/tinacms/commit/d68918973d39aabbb9e5e4672a913771f8841734)]:
  - @tinacms/schema-tools@1.7.4
  - @tinacms/mdx@1.6.3

## 1.5.17

### Patch Changes

- [#5640](https://github.com/tinacms/tinacms/pull/5640) [`450d5cd`](https://github.com/tinacms/tinacms/commit/450d5cda6b200c03de0a91fa58d48177531d44fe) Thanks [@kldavis4](https://github.com/kldavis4)! - Only delete existing items when partial indexing

- [#5652](https://github.com/tinacms/tinacms/pull/5652) [`515f2a4`](https://github.com/tinacms/tinacms/commit/515f2a427cb51b050af25910eeae5ca97ce04e92) Thanks [@ncn-ssw](https://github.com/ncn-ssw)! - 📝 Docs - Improve @tinacms/graphql README

## 1.5.16

### Patch Changes

- [#5602](https://github.com/tinacms/tinacms/pull/5602) [`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd) Thanks [@wicksipedia](https://github.com/wicksipedia)! - fix naming of TinaCloud

- [#5560](https://github.com/tinacms/tinacms/pull/5560) [`ea204c9`](https://github.com/tinacms/tinacms/commit/ea204c9045451f3ebea04f503e6158d2016613e4) Thanks [@kldavis4](https://github.com/kldavis4)! - Sorting on fields within templates

- Updated dependencies [[`ab43169`](https://github.com/tinacms/tinacms/commit/ab43169af5a95f31fa27bb0236623a031883a1fd)]:
  - @tinacms/schema-tools@1.7.3
  - @tinacms/mdx@1.6.2

## 1.5.14

### Patch Changes

- [#5538](https://github.com/tinacms/tinacms/pull/5538) [`22669e8`](https://github.com/tinacms/tinacms/commit/22669e8e226d14a73387407b3af134925ac356d6) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix bugs in reference logic related to using the wrong correction when updating documents with references

- [#5497](https://github.com/tinacms/tinacms/pull/5497) [`602b4d0`](https://github.com/tinacms/tinacms/commit/602b4d07f94de4c10d5bb059a5edc49546a2031c) Thanks [@kldavis4](https://github.com/kldavis4)! - This reimplements references to more thoroughly find deeply nested references and add a reference index to the collection in order to query these deep references. The rename modal is updated to remove the warning about breaking references as well.

- Updated dependencies [[`602b4d0`](https://github.com/tinacms/tinacms/commit/602b4d07f94de4c10d5bb059a5edc49546a2031c)]:
  - @tinacms/schema-tools@1.7.2
  - @tinacms/mdx@1.6.1

## 1.5.13

### Patch Changes

- [#5498](https://github.com/tinacms/tinacms/pull/5498) [`3974aa7`](https://github.com/tinacms/tinacms/commit/3974aa759192713140733b99ee0254a1a056e124) Thanks [@kldavis4](https://github.com/kldavis4)! - fix: correctly handle noop renames

- [#5486](https://github.com/tinacms/tinacms/pull/5486) [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571) Thanks [@JackDevAU](https://github.com/JackDevAU)! - Update dependencies across packages

- Updated dependencies [[`7541614`](https://github.com/tinacms/tinacms/commit/7541614527a02268ea453b23ce84637f978dcf2d), [`d7c5ec1`](https://github.com/tinacms/tinacms/commit/d7c5ec1b174419dcc6ddba3cfb3684dd469da571)]:
  - @tinacms/mdx@1.6.0
  - @tinacms/schema-tools@1.7.1

## 1.5.12

### Patch Changes

- [#5481](https://github.com/tinacms/tinacms/pull/5481) [`1d93305`](https://github.com/tinacms/tinacms/commit/1d93305e76c0dd0eee745a7770e01796b166a846) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix indexContentByPaths to delete existing indexes if they exist

## 1.5.11

### Patch Changes

- [#5439](https://github.com/tinacms/tinacms/pull/5439) [`47cfaf6`](https://github.com/tinacms/tinacms/commit/47cfaf63cee139309458fccc49670e3b5cbf430c) Thanks [@kldavis4](https://github.com/kldavis4)! - Test improvements for @tinacms/graphql including switching to vitest and additional tests

## 1.5.10

### Patch Changes

- [#5396](https://github.com/tinacms/tinacms/pull/5396) [`7994046`](https://github.com/tinacms/tinacms/commit/79940467f97355651d86daace044717179a47734) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix issue with deleting files on windows in dev mode

- [#5393](https://github.com/tinacms/tinacms/pull/5393) [`8d24f89`](https://github.com/tinacms/tinacms/commit/8d24f899838b9d5384782f699febd26be65902fd) Thanks [@kldavis4](https://github.com/kldavis4)! - Fix issue with addNamespaceToSchema which caused https://github.com/tinacms/tinacms/issues/5364

- [#5408](https://github.com/tinacms/tinacms/pull/5408) [`877699d`](https://github.com/tinacms/tinacms/commit/877699d08b3e2c2470742a3acf25d02a95e440b3) Thanks [@Ben0189](https://github.com/Ben0189)! - Fixes for React 19 support
  - Change react-use import statements to default import method
  - Fixed deprecated API from headless UI in the experimental example
- Updated dependencies [[`92b683b`](https://github.com/tinacms/tinacms/commit/92b683bd3d73b47271eee5b8ff648ed4dcde51e3), [`82b0039`](https://github.com/tinacms/tinacms/commit/82b00393da8bbcc2cf357fbbb546904f07e8d89c)]:
  - @tinacms/schema-tools@1.7.0
  - @tinacms/mdx@1.5.4

## 1.5.9

### Patch Changes

- Updated dependencies [[`c45ac5d`](https://github.com/tinacms/tinacms/commit/c45ac5d9c7219593cde63e0cc6fbf945480884f7)]:
  - @tinacms/schema-tools@1.6.9
  - @tinacms/mdx@1.5.3

## 1.5.8

### Patch Changes

- [#5276](https://github.com/tinacms/tinacms/pull/5276) [`f90ef4d`](https://github.com/tinacms/tinacms/commit/f90ef4d92ae7b21c8c610d14af9510354a3969c6) Thanks [@Ben0189](https://github.com/Ben0189)! - Updates minor and patch dependencies

- [#5218](https://github.com/tinacms/tinacms/pull/5218) [`03bb823`](https://github.com/tinacms/tinacms/commit/03bb8237df87dab9da503818b839d44209263a48) Thanks [@kldavis4](https://github.com/kldavis4)! - Adds referential integrity for renaming and deleting referenced documents.

  When a document is renamed, any documents which reference the document will be updated with the new document name. When a document is deleted, the user will be warned and any references to the document will be deleted.

- Updated dependencies [[`f90ef4d`](https://github.com/tinacms/tinacms/commit/f90ef4d92ae7b21c8c610d14af9510354a3969c6), [`ac2003f`](https://github.com/tinacms/tinacms/commit/ac2003f87381de36c417d69fdb59485dc96f334a), [`03bb823`](https://github.com/tinacms/tinacms/commit/03bb8237df87dab9da503818b839d44209263a48)]:
  - @tinacms/mdx@1.5.2
  - @tinacms/schema-tools@1.6.8

## 1.5.7

### Patch Changes

- [#5225](https://github.com/tinacms/tinacms/pull/5225) [`0daf0b6`](https://github.com/tinacms/tinacms/commit/0daf0b687b36614a1fdf904b1d5125e4c63e81a9) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ⬆️ Addresses peer dependency issues and applies necessary updates

- Updated dependencies [[`0daf0b6`](https://github.com/tinacms/tinacms/commit/0daf0b687b36614a1fdf904b1d5125e4c63e81a9)]:
  - @tinacms/schema-tools@1.6.7
  - @tinacms/mdx@1.5.1

## 1.5.6

### Patch Changes

- Updated dependencies [[`c5dad82`](https://github.com/tinacms/tinacms/commit/c5dad82a3f1fc4f7686f1503a7894dfacffa8c36), [`ecea7ac`](https://github.com/tinacms/tinacms/commit/ecea7ac5e1c087954eaaf873df3a563ca08f3e47)]:
  - @tinacms/mdx@1.5.0
  - @tinacms/schema-tools@1.6.6

## 1.5.5

### Patch Changes

- Updated dependencies [[`31513bb`](https://github.com/tinacms/tinacms/commit/31513bb473cd1d349a3711ef7c5075cf9d03f121)]:
  - @tinacms/schema-tools@1.6.5
  - @tinacms/mdx@1.4.5

## 1.5.4

### Patch Changes

- [#4843](https://github.com/tinacms/tinacms/pull/4843) [`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a) Thanks [@JackDevAU](https://github.com/JackDevAU)! - ⬆️ Update Minor & Patch Dependencies Versions

- Updated dependencies [[`4753c9b`](https://github.com/tinacms/tinacms/commit/4753c9b53854d19212229f985bc445b2794fad9a)]:
  - @tinacms/mdx@1.4.4
  - @tinacms/schema-tools@1.6.4

## 1.5.3

### Patch Changes

- [#4804](https://github.com/tinacms/tinacms/pull/4804) [`d08053e`](https://github.com/tinacms/tinacms/commit/d08053e758b6910afa8ab8952a40984921cccbc4) Thanks [@dependabot](https://github.com/apps/dependabot)! - ⬆️ Updates Typescript to v5.5, @types/node to v22.x, next.js to latest version 14.x, and removes node-fetch

- Updated dependencies [[`6cd3596`](https://github.com/tinacms/tinacms/commit/6cd35967ab0d34851be44199bc9821b128fcfc75), [`d08053e`](https://github.com/tinacms/tinacms/commit/d08053e758b6910afa8ab8952a40984921cccbc4)]:
  - @tinacms/schema-tools@1.6.3
  - @tinacms/mdx@1.4.3

## 1.5.2

### Patch Changes

- f088b97: Fix vulnerable packages - Update Nodemon from version `2.0.19` to `3.1.4`
- Updated dependencies [6ccda6c]
- Updated dependencies [33eaa81]
  - @tinacms/schema-tools@1.6.2
  - @tinacms/mdx@1.4.2

## 1.5.1

### Patch Changes

- Updated dependencies [ae03e8e]
  - @tinacms/schema-tools@1.6.1
  - @tinacms/mdx@1.4.1

## 1.5.0

### Minor Changes

- 324950a: Updates Plate Editor to latest version 36.
  - Upgrades all remaining packages `Typescript` to version `^5`
  - Adds Shadcn/ui styles/colours to our `tinatailwind` config (`packages/@tinacms/cli/src/next/vite/tailwind.ts`)
  - Replaces some `lodash` deps with either the specific function i.e. `lodash.set` or implements them in a utility file
  - Updates and removes old version of plate (`plate-headless`) for latest version `^36`
  - Starts removing and cleaning up some of the old Plate code.

### Patch Changes

- Updated dependencies [324950a]
  - @tinacms/schema-tools@1.6.0
  - @tinacms/mdx@1.4.0

## 1.4.40

### Patch Changes

- d9b23fc: Improve reference field selector
- 613e9c5: Filter .gitkeep.\* files during indexing

## 1.4.39

### Patch Changes

- Updated dependencies [cb83dc2]
  - @tinacms/schema-tools@1.5.0
  - @tinacms/mdx@1.3.29

## 1.4.38

### Patch Changes

- f567fc8: More React 18 upgrades and fixes
- e58b951: update vulnerable packages so npm audit does not complain
- 9076d09: update next js version from 12 to 14 in tinacms packages
- Updated dependencies [f567fc8]
- Updated dependencies [e58b951]
- Updated dependencies [957fa26]
- Updated dependencies [9076d09]
  - @tinacms/mdx@1.3.28
  - @tinacms/schema-tools@1.4.19

## 1.4.37

### Patch Changes

- Updated dependencies [f26b40d]
  - @tinacms/schema-tools@1.4.18
  - @tinacms/mdx@1.3.27

## 1.4.36

### Patch Changes

- 76c1a2e: Fix issue where empty folders were not visible #4566
- 0503072: update ts, remove rimraf, fix types
- dffa355: Remove yarn for pnpm
- Updated dependencies [0503072]
- Updated dependencies [dffa355]
  - @tinacms/mdx@1.3.26
  - @tinacms/schema-tools@1.4.17

## 1.4.35

### Patch Changes

- 2e3393ef5: Implement Create folder feature for tinacms.
- Updated dependencies [2e3393ef5]
  - @tinacms/schema-tools@1.4.16
  - @tinacms/mdx@1.3.25

## 1.4.34

### Patch Changes

- Updated dependencies [b3ad50a62]
  - @tinacms/mdx@1.3.24

## 1.4.33

### Patch Changes

- 67e7a2d82: Make return type optional on getLookup to allow entire file to be retrieved

## 1.4.32

### Patch Changes

- 1e5c94f05: Fix issue where items after an empty list would not be saved.

## 1.4.31

### Patch Changes

- 7779cdbf6: Fix resolveLegacyValues Logic
- 031ce05c2: Clear collectionIndexDefinitions on server restart
- Updated dependencies [64f8fa038]
  - @tinacms/schema-tools@1.4.15
  - @tinacms/mdx@1.3.23

## 1.4.30

### Patch Changes

- 476b9dfbe: Fixes https://github.com/tinacms/tinacms/issues/4355

## 1.4.29

### Patch Changes

- a65ca13f2: ## TinaCMS Self hosted Updates

  ### Changes in the database file

  #### Deprecations and Additions
  - **Deprecated**: `onPut`, `onDelete`, and `level` arguments in `createDatabase`.
  - **Added**: `databaseAdapter` to replace `level`.
  - **Added**: `gitProvider` to substitute `onPut` and `onDelete`.
  - **New Package**: `tinacms-gitprovider-github`, exporting the `GitHubProvider` class.
  - **Interface Addition**: `gitProvider` added to `@tinacms/graphql`.
  - **Addition**: Generated database client.

  #### Updated `database.ts` Example

  ```typescript
  import { createDatabase, createLocalDatabase } from "@tinacms/datalayer";
  import { MongodbLevel } from "mongodb-level";
  import { GitHubProvider } from "tinacms-gitprovider-github";

  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === "true";

  export default isLocal
    ? createLocalDatabase()
    : createDatabase({
        gitProvider: new GitHubProvider({
          branch: process.env.GITHUB_BRANCH,
          owner: process.env.GITHUB_OWNER,
          repo: process.env.GITHUB_REPO,
          token: process.env.GITHUB_PERSONAL_ACCESS_TOKEN,
        }),
        databaseAdapter: new MongodbLevel<string, Record<string, any>>({
          collectionName: "tinacms",
          dbName: "tinacms",
          mongoUri: process.env.MONGODB_URI,
        }),
        namespace: process.env.GITHUB_BRANCH,
      });
  ```

  ### Migrating `database.ts`

  #### a. Replacing `onPut` and `onDelete` with `gitProvider`
  - **GitHubProvider Usage**: Replace `onPut` and `onDelete` with `gitProvider`, using the provided `GitHubProvider` for GitHub.

  ```typescript
  const gitProvider = new GitHubProvider({
    branch: process.env.GITHUB_BRANCH,
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
    token: process.env.GITHUB_PERSONAL_ACCESS_TOKEN,
  });
  ```

  - **Custom Git Provider**: Implement the `GitProvider` interface for different git providers.

  If you are not using Github as your git provider, you can implement the `GitProvider` interface to use your own git provider.

  ```typescript
  class CustomGitProvider implements GitProvider
      async onPut(key: string, value: string)
          // ...

      async onDelete(key: string)
          // ...


  const gitProvider = new CustomGitProvider();
  ```

  #### b. Renaming `level` to `databaseAdapter`
  - **Renaming in Code**: Change `level` to `databaseAdapter` for clarity.

  ```diff
  createDatabase({
  -    level: new MongodbLevel<string, Record<string, any>>(...),
  +    databaseAdapter: new MongodbLevel<string, Record<string, any>>(...),
  })
  ```

  #### c. `createLocalDatabase` Function
  - **Usage**: Implement a local database with the `createLocalDatabase` function.

  ```typescript
  import { createLocalDatabase } from "@tinacms/datalayer";
  createLocalDatabase(port);
  ```

  #### d. Consolidated Example
  - **Updated `database.{ts,js}` File**:

  ```typescript
  import { createDatabase, createLocalDatabase, GitHubProvider } from '@tinacms/datalayer';
  import { MongodbLevel } from 'mongodb-level';
  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === 'true';
  export default isLocal
    ? createLocalDatabase()
    : createDatabase({
        gitProvider: new GitHubProvider(...),
        databaseAdapter: new MongodbLevel<string, Record<string, any>>(...),
      });
  ```

  ### Summary of Authentication Updates in Config

  #### a. AuthProvider and AbstractAuthProvider
  - **New**: `authProvider` in `defineConfig`.
  - **Class**: `AbstractAuthProvider` for extending new auth providers.
  - **Clerk Auth Provider**: New provider added.
  - **Renaming**: `admin.auth` to `admin.authHooks`.
  - **Deprecation**: `admin.auth`.

  #### b. Auth Provider in Internal Client and Config
  - **Transition**: From auth functions to `authProvider` class.

  #### c. Migration for Authentication
  - **Previous API**:

  ```javascript
  defineConfig({
    admin: {
      auth: {
        login() {},
        logout() {},
        //...
      },
    },
    //...
  });
  ```

  - **New API**:

  ```javascript
  import { AbstractAuthProvider } from "tinacms";
  class CustomAuthProvider extends AbstractAuthProvider {
    login() {}
    logout() {}
    //...
  }
  defineConfig({
    authProvider: new CustomAuthProvider(),
    //...
  });
  ```

  ### TinaCMS Self Hosted backend updates
  - **New:** TinaNodeBackend is exported from `@tinacms/datalayer`. This is used to host the TinaCMS backend in a single function.
  - **New:** `LocalBackendAuthProvider` is exported from `@tinacms/datalayer`. This is used to host the TinaCMS backend locally.

  - **New:** `AuthJsBackendAuthProvider` is exported from `tinacms-authjs`. This is used to host the TinaCMS backend with AuthJS.

  ### Migrating the TinaCMS backend

  Now, instead of hosting the in /tina/api/gql.ts file, the entire TinaCMS backend (including auth) will be hosted in a single backend function.

  `/api/tina/[...routes].{ts,js}`

  ```typescript
  import {
    TinaNodeBackend,
    LocalBackendAuthProvider,
  } from "@tinacms/datalayer";

  import { TinaAuthJSOptions, AuthJsBackendAuthProvider } from "tinacms-authjs";

  import databaseClient from "../../../tina/__generated__/databaseClient";

  const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === "true";

  const handler = TinaNodeBackend({
    authProvider: isLocal
      ? LocalBackendAuthProvider()
      : AuthJsBackendAuthProvider({
          authOptions: TinaAuthJSOptions({
            databaseClient: databaseClient,
            secret: process.env.NEXTAUTH_SECRET,
          }),
        }),
    databaseClient,
  });

  export default (req, res) => {
    // Modify the request here if you need to
    return handler(req, res);
  };
  ```

  These changes are put in place to make self hosted TinaCMS easier to use and more flexible.

  Please [check out the docs](https://tina.io/docs/self-hosted/overview) for more information on self hosted TinaCMS.

- Updated dependencies [a65ca13f2]
  - @tinacms/schema-tools@1.4.14
  - @tinacms/mdx@1.3.22

## 1.4.28

### Patch Changes

- 8b8a6c96b: add error link
- Updated dependencies [693cf5bd6]
  - @tinacms/mdx@1.3.21

## 1.4.27

### Patch Changes

- 857414612: Don't log "not found" errors to the console from the GraphQL server
- a58c5b12f: Change content parsing logic to unconditionally log parse errors
- aec44a7dc: Allow backend/client to include partial queries
- Updated dependencies [b6fbab887]
- Updated dependencies [6861b5e01]
- Updated dependencies [aec44a7dc]
  - @tinacms/mdx@1.3.20
  - @tinacms/schema-tools@1.4.13

## 1.4.26

### Patch Changes

- c244d963a: Update mutation logic so that existing markdown values aren't overwritten by the Tina form, only if the schema has not defined that field
- 3b214ec6b: Fixes issue when an existing database contains sha metadata for partial reindexing and the sha is missing from the repository
- 8bd85b15e: Add "\_\_typename" to autogenerated fragments for template collections
- Updated dependencies [5040fc7cb]
  - @tinacms/mdx@1.3.19

## 1.4.25

### Patch Changes

- 1144af060: Improve error messaging when onPut / onDelete hooks throw errors
- Updated dependencies [7e4de0b2a]
- Updated dependencies [099bf5646]
- Updated dependencies [c92de7b1d]
  - @tinacms/schema-tools@1.4.12
  - @tinacms/mdx@1.3.18

## 1.4.24

### Patch Changes

- Updated dependencies [1563ce5b2]
- Updated dependencies [0e94b2725]
  - @tinacms/schema-tools@1.4.11
  - @tinacms/mdx@1.3.17

## 1.4.23

### Patch Changes

- Updated dependencies [133e97d5b]
- Updated dependencies [f02b4368b]
- Updated dependencies [8aae69436]
- Updated dependencies [a78c81f14]
- Updated dependencies [7991e097e]
  - @tinacms/schema-tools@1.4.10
  - @tinacms/mdx@1.3.16

## 1.4.22

### Patch Changes

- 0d8a19632: import isValid from 'date-fns/isValid/index.js' instead of date-fns/isValid
- bc812441b: Use .mjs extension for ES modules
- Updated dependencies [bc812441b]
  - @tinacms/schema-tools@1.4.9
  - @tinacms/mdx@1.3.15

## 1.4.21

### Patch Changes

- 94f353822: Fix to not index content where we are unable to load it due to template issues

## 1.4.20

### Patch Changes

- Updated dependencies [019920a35]
  - @tinacms/schema-tools@1.4.8
  - @tinacms/mdx@1.3.14

## 1.4.19

### Patch Changes

- 495108725: Add optional partialReindex flag to build command

## 1.4.18

### Patch Changes

- e5e29ed58: Adds \_sys property to reference fragments in autogenerated SDK
- Updated dependencies [fe13b4ed9]
  - @tinacms/schema-tools@1.4.7
  - @tinacms/mdx@1.3.13

## 1.4.17

### Patch Changes

- Updated dependencies [a94e123b6]
  - @tinacms/schema-tools@1.4.6
  - @tinacms/mdx@1.3.12

## 1.4.16

### Patch Changes

- c385b5615: Initial implementation of search functionality
- 1c78bafc2: Fix scanContentByPaths to not invoke callback when there are no nonCollectionPaths
- Updated dependencies [c385b5615]
  - @tinacms/schema-tools@1.4.5
  - @tinacms/mdx@1.3.11

## 1.4.15

### Patch Changes

- a94bf721b: Catch condition where remote schema does not exist to avoid "Invalid or incomplete introspection error" being thrown during build checks
- 52b1762e2: Prevent unhandled promise rejection when not able to determine collection for file

## 1.4.14

### Patch Changes

- e731ab0c5: Fix error "Cannot return null for non-nullable field" on boolean required fields

## 1.4.13

### Patch Changes

- ca74add40: Fix issue where an empty reference would cause an error in a list query
- 0f5557d23: Fix windows bug in folder support
- ff4c1e0f4: tina folder is default in createDatabase function. If the .tina folder is still being used then `tinaDirectory: '.tina'`, must be added to the createDatabase function.
- 6fefa56b0: Feat: Update database query to support filtering on list fields

## 1.4.12

### Patch Changes

- Updated dependencies [beb179279]
  - @tinacms/schema-tools@1.4.4
  - @tinacms/mdx@1.3.10

## 1.4.11

### Patch Changes

- 83b19fb8d: Update the bridge interface to remove properties that are no longer needed.
- 1c7998b7e: fix hasTinaMediaConfig function

## 1.4.10

### Patch Changes

- a402c8010: Fix root level collection issues including a folder related bug

## 1.4.9

### Patch Changes

- 89dcad9d9: Fix Database.get on folders within collections that have templates
- a0eb72ce0: Fix issue where collection lookup fails with folder having match property

## 1.4.8

### Patch Changes

- f14f59a96: Handle `path: "/"` in a collection
- eeedcfd30: Adds folder support in the admin. See [this PR](https://github.com/tinacms/tinacms/pull/3750) for more info and a demo.
- 7d4be0e51: Fix cyrillic characters in indexes were being incorrectly filtered out
- Updated dependencies [f14f59a96]
- Updated dependencies [eeedcfd30]
  - @tinacms/schema-tools@1.4.3
  - @tinacms/mdx@1.3.9

## 1.4.7

### Patch Changes

- 65d53d5b9: Handle frontmatter format in forestry migration
- 40d15644f: Update indexAllContent to use the passed in schema instead of fetching it from level after writing
- a6786cc73: Export dates as date format in md/mdx

## 1.4.6

### Patch Changes

- 75d5ed359: Add html tag back into rich-text response
- Updated dependencies [75d5ed359]
  - @tinacms/mdx@1.3.8

## 1.4.5

### Patch Changes

- 67c7a48b8: Improve full reindexing to update status to complete as soon as the new version of the index is ready

## 1.4.4

### Patch Changes

- ae3abe927: handle image array in TinaCloud media transformation

## 1.4.3

### Patch Changes

- 40d908a79: Update error messages in Forestry migration
- 02a555c39: Handle block aliases on forestry migration

## 1.4.2

### Patch Changes

- af5c32eae: Fix issue where datalayer-port option wasn't being used
- 1f9f83718: Handle ambiguous templates from indexing
- a70204500: feat: Configurable template key on blocks
- Updated dependencies [a70204500]
  - @tinacms/schema-tools@1.4.2
  - @tinacms/mdx@1.3.7

## 1.4.1

### Patch Changes

- e9514656c: Don't log warning for image list
- 9a8074889: Consolidate payload transform logic
- 13b809ff5: Improve error message when a \_template property isn't one of the templates in the collection
- Updated dependencies [5fcef561d]
- Updated dependencies [9a8074889]
- Updated dependencies [c48326846]
  - @tinacms/mdx@1.3.6
  - @tinacms/schema-tools@1.4.1

## 1.4.0

### Minor Changes

- 76c984bcc: Use new API endpoint in content api reqests
- 202cd714d: Internal updates to the CLI

### Patch Changes

- 5809796cf: Adds match property to collection
- e3b58c03e: Fix error "input.replace is not a function"
- 0553035f5: Fix regression from Tina client not having referenceDepth provided
- Updated dependencies [9e86312d6]
- Updated dependencies [76c984bcc]
- Updated dependencies [5809796cf]
- Updated dependencies [54aac9017]
- Updated dependencies [5d1e0e406]
- Updated dependencies [cbc1fb919]
  - @tinacms/mdx@1.3.5
  - @tinacms/schema-tools@1.4.0

## 1.3.5

### Patch Changes

- Updated dependencies [973e83f1f]
- Updated dependencies [d1cf65999]
  - @tinacms/mdx@1.3.4
  - @tinacms/schema-tools@1.3.4

## 1.3.4

### Patch Changes

- b095d06a9: Bump esbuild versions in graphql/scripts
- Updated dependencies [290520682]
  - @tinacms/mdx@1.3.3
  - @tinacms/schema-tools@1.3.3

## 1.3.3

### Patch Changes

- 0a5297800: feat: Allow adding aliases in field configs, to export special characters like names with dashes, or fields named "id"
- 5427d03c6: Fix issue where getTemplatesForCollectable was being called with a nullable value
- Updated dependencies [3e97d978c]
- Updated dependencies [0a5297800]
- Updated dependencies [7a3e86ba1]
- Updated dependencies [f831dcf4f]
- Updated dependencies [353899de1]
- Updated dependencies [01b858e41]
  - @tinacms/mdx@1.3.2
  - @tinacms/schema-tools@1.3.3

## 1.3.2

### Patch Changes

- aa0250979: Fix issue where shortcode closing tags were backwards
- Updated dependencies [aa0250979]
- Updated dependencies [892b4e39e]
- Updated dependencies [c97ffc20d]
  - @tinacms/mdx@1.3.1
  - @tinacms/schema-tools@1.3.2

## 1.3.1

### Patch Changes

- 3bbb621cd: Fix handling of level not found to centralize it

## 1.3.0

### Minor Changes

- e15d82c2e: Minor bump MDX package for new parser

### Patch Changes

- a8457798a: Fix LevelDB initialization to throw a GraphQL error that can be handled correctly in TinaCloud
- 94b8bb6e0: Fix update Database.get to properly handle LEVEL_NOT_FOUND errors
- e732906b6: Support .yml file extension for yaml files
- Updated dependencies [169147490]
- Updated dependencies [e732906b6]
  - @tinacms/mdx@1.3.0
  - @tinacms/schema-tools@1.3.1

## 1.2.0

### Minor Changes

- efd56e769: Replace Store with AbstractLevel in Database. Update CLI to allow user to configure Database.

### Patch Changes

- efd56e769: Remove license headers
- 50f86caed: Adds filtering to the admin IU
- Updated dependencies [efd56e769]
- Updated dependencies [efd56e769]
  - @tinacms/mdx@1.2.0
  - @tinacms/schema-tools@1.3.0

## 1.1.0

### Minor Changes

- e8776aa59: Add new GraphQL endpoint for updating a documents name

### Patch Changes

- e7c404bcf: Support remote path configuration for separate content repos

  Tina now supports serving content from a separate Git repo.

  ### Local development workflow

  To enable this during local development, point
  this config at the root of the content repo.

  > NOTE: Relative paths are fine to use here, but make sure it's relative to the `.tina/config` file

  ```ts
  localContentPath: process.env.REMOTE_ROOT_PATH; // eg. '../../my-content-repo'
  ```

  ### Production workflow

  For production, your config should use the `clientId`, `branch`, and `token` values that are associated with your _content repo_.

- b7b05d03f: Add tinaDirectory property to the database, allowing it to be configured
- 4533d5d66: Fix usse where user could not save top level empty array
- Updated dependencies [84fe97ca7]
- Updated dependencies [e7c404bcf]
  - @tinacms/schema-tools@1.2.1
  - @tinacms/datalayer@1.0.1
  - @tinacms/mdx@1.1.1

## 1.0.5

### Patch Changes

- 7d41435df: added ability to use toml in markdown frontmatter
- Updated dependencies [7d41435df]
- Updated dependencies [3165f397d]
- Updated dependencies [a68f1ac27]
- Updated dependencies [7ff63fdd9]
- Updated dependencies [b2952a298]
  - @tinacms/schema-tools@1.2.0
  - @tinacms/mdx@1.1.0
  - @tinacms/datalayer@1.0.0

## 1.0.4

### Patch Changes

- Updated dependencies [7554ea362]
- Updated dependencies [4ebc44068]
  - @tinacms/schema-tools@1.1.0
  - @tinacms/mdx@1.0.4

## 1.0.3

### Patch Changes

- de37c9eff: Content is now merged with existing content. This means if you have a field that is not defined in the schema it will not be overridden.
- Updated dependencies [7495f032b]
- Updated dependencies [de37c9eff]
  - @tinacms/schema-tools@1.0.3
  - @tinacms/mdx@1.0.3

## 1.0.2

### Patch Changes

- Updated dependencies [c91bc0fc9]
- Updated dependencies [c1ac4bf10]
  - @tinacms/schema-tools@1.0.2
  - @tinacms/mdx@1.0.2

## 1.0.1

### Patch Changes

- 94a5da311: Fix generated frags.gql missing body issue
- Updated dependencies [08e02ec21]
  - @tinacms/schema-tools@1.0.1
  - @tinacms/mdx@1.0.1

## 1.0.0

### Major Changes

- 958d10c82: Tina 1.0 Release

  Make sure you have updated to th "iframe" path: https://tina.io/blog/upgrading-to-iframe/

### Patch Changes

- Updated dependencies [958d10c82]
  - @tinacms/datalayer@1.0.0
  - @tinacms/mdx@1.0.0
  - @tinacms/schema-tools@1.0.0

## 0.63.20

### Patch Changes

- Updated dependencies [a5d6722c7]
- Updated dependencies [14c5cdffe]
  - @tinacms/schema-tools@0.2.2
  - @tinacms/mdx@0.61.17

## 0.63.19

### Patch Changes

- Updated dependencies [6c93834a2]
- Updated dependencies [4b174e14b]
  - @tinacms/schema-tools@0.2.1
  - @tinacms/mdx@0.61.16

## 0.63.18

### Patch Changes

- Updated dependencies [774abcf9c]
- Updated dependencies [245a65dfe]
  - @tinacms/schema-tools@0.2.0
  - @tinacms/mdx@0.61.15

## 0.63.17

### Patch Changes

- Updated dependencies [97f0b6472]
  - @tinacms/mdx@0.61.14

## 0.63.16

### Patch Changes

- Updated dependencies [c4f9607ce]
  - @tinacms/schema-tools@0.1.9
  - @tinacms/mdx@0.61.13

## 0.63.15

### Patch Changes

- 2422e505d: Removed styled-components as a dependency in tinacms.
  Removed deprecated react-toolbar in @tinacms/toolkit.
  - @tinacms/datalayer@0.2.4
  - @tinacms/mdx@0.61.12
  - @tinacms/schema-tools@0.1.8

## 0.63.14

### Patch Changes

- ce6c1ccfb: Fix for "callback is not a function" when running tinacms dev
- Updated dependencies [005e1d699]
  - @tinacms/schema-tools@0.1.8
  - @tinacms/mdx@0.61.12

## 0.63.13

### Patch Changes

- Updated dependencies [b1a357f60]
  - @tinacms/schema-tools@0.1.7
  - @tinacms/mdx@0.61.11

## 0.63.12

### Patch Changes

- Updated dependencies [c6e3bd321]
  - @tinacms/schema-tools@0.1.6
  - @tinacms/mdx@0.61.10

## 0.63.11

### Patch Changes

- Updated dependencies [183249b11]
- Updated dependencies [8060d0949]
  - @tinacms/schema-tools@0.1.5
  - @tinacms/mdx@0.61.9

## 0.63.10

### Patch Changes

- 0513ae416: Increase defualt file limit from 10 to 50
- 7ae1b0697: Remove duplicate TinaSchema class
- 6e137ea85: Adds cursor definition to generated queries in the client
- Updated dependencies [f581f263d]
- Updated dependencies [0513ae416]
- Updated dependencies [7ae1b0697]
- Updated dependencies [f3439ea35]
- Updated dependencies [48032e2ba]
- Updated dependencies [112b7271d]
  - @tinacms/schema-tools@0.1.4
  - @tinacms/datalayer@0.2.4
  - @tinacms/mdx@0.61.8

## 0.63.9

### Patch Changes

- f8b89379c: Fixed an issue with windows paths not working.
- Updated dependencies [9183157c4]
- Updated dependencies [4adf12619]
- Updated dependencies [f8b89379c]
  - @tinacms/schema-tools@0.1.3
  - @tinacms/mdx@0.61.7

## 0.63.8

### Patch Changes

- 87369d34c: export functions needed for indexing

## 0.63.7

### Patch Changes

- Updated dependencies [777b1e08a]
  - @tinacms/schema-tools@0.1.2
  - @tinacms/mdx@0.61.6

## 0.63.6

### Patch Changes

- 75b9a1b56: enhancement: Don't build client on tinacms audit
- 59ff1bb10: fix: fix collection fetching when paths overlap
- Updated dependencies [59ff1bb10]
- Updated dependencies [232ae6d52]
- Updated dependencies [fd4d8c8ff]
- Updated dependencies [9e5da3103]
  - @tinacms/schema-tools@0.1.1
  - @tinacms/mdx@0.61.5

## 0.63.5

### Patch Changes

- 2b60a7bd8: Improve audit so that it doesn't throw errors during the file list process. Also adds support for `--verbose` argument during `audit`.
- Updated dependencies [2b60a7bd8]
  - @tinacms/mdx@0.61.4

## 0.63.4

### Patch Changes

- Updated dependencies [1fc0e339e]
  - @tinacms/datalayer@0.2.3

## 0.63.3

### Patch Changes

- b369d7238: Update dependencies to fix vulnerabilities in external packages.
- Updated dependencies [7506a46b9]
- Updated dependencies [5fbdd05be]
  - @tinacms/mdx@0.61.3

## 0.63.2

### Patch Changes

- Updated dependencies [c6726c65b]
  - @tinacms/mdx@0.61.2

## 0.63.1

### Patch Changes

- 067c49efd: Updated generated queries to use pageInfo
- 9ba09bd0c: Fix issue where `rich-text` fields with an empty templates array generated an invalid GraphQL filter
- Updated dependencies [3d36a0e42]
  - @tinacms/mdx@0.61.1

## 0.63.0

### Minor Changes

- 7b0dda55e: Updates to the `rich-text` component as well the shape of the `rich-text` field response from the API
  - Adds support for isTitle on MDX elements
  - Fixes issues related to nested marks
  - Uses monaco editor for code blocks
  - Improves styling of nested list items
  - Improves handling of rich-text during reset
  - No longer errors on unrecognized JSX/html, instead falls back to print `No component provided for <compnonent name>`
  - No longer errors on markdown parsing errors, instead falls back to rendering markdown as a string, customizable via the TinaMarkdown component (invalid_markdown prop)
  - Prepares rich-text component for raw mode - where you can edit the raw markdown directly in the Tina form. This will be available in future release.

### Patch Changes

- Updated dependencies [7b0dda55e]
- Updated dependencies [8183b638c]
  - @tinacms/mdx@0.61.0
  - @tinacms/schema-tools@0.1.0
  - @tinacms/datalayer@0.2.2

## 0.62.1

### Patch Changes

- 028e10686: Adding sorting in the CMS
- e27f5cce7: Update default reference depth to 2 and give warning when a large file is produced.

## 0.62.0

### Minor Changes

- 870a32f18: This PR adds the new generated client, a new build command and introduces a new path of working with tina.

  # How to upgrade

  ## Updates to schema.ts

  Instead of passing an ApiURL, now the clientId, branch and read only token (NEW) will all be configured in the schema. The local url will be used if the --local flag is passed.

  This will require a change to the schema and the scripts.

  ```diff
  // .tina/schema.ts

  + import { client } from "./__generated__/client";

  // ...

  const schema = defineSchema({
  +    config: {
  +        branch: "main",
  +        clientId: "***",
  +        token: "***",
      },
      collections: [
          // ...
      ]
  })

  // ...
  - const branch = process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF
  - const clientId = 'YOUR-CLIENT-ID-HERE'
  - const apiURL =
  -   process.env.NODE_ENV == 'development'
  -     ? 'http://localhost:4001/graphql'
  -    : `https://content.tinajs.io/content/${clientId}/github/${branch}`
  export const tinaConfig = defineConfig({
  +  client,
  -  apiURl,
    schema,
    // ...
  })

  export default schema
  ```

  The token must be a wildcard token (`*`) and can be generated from the tina dashboard. [Read more hear](https://tina.io/docs/graphql/read-only-tokens/)

  ## Updates to scripts in package.json

  We now recommend separating the graphQL server into two separate processes (two separate terminals in development). The scripts should look like this:

  ```json
  {
    "scripts": {
      "dev": "tinacms build --local && next dev",
      "dev-server": "tinacms server:start",
      "build": "tinacms build && next build"
      // ... Other Scripts
    }
  }
  ```

  When developing, in the first terminal run `yarn dev-server` and then `yarn dev` in the second.

  The old `-c` subcommand can still be used. This will start the dev server and next dev process in the same terminal.

  ```json
  {
    "scripts": {
      "dev": "tinacms server:start \"tinacms build --local && next dev\"",
      "dev-server": "tinacms server:start",
      "build": "tinacms build && next build"
      // ... Other Scripts
    }
  }
  ```

  ## Updates to generated files

  We now recommend ignoring most of the generated files. This is because `client.ts` and `types.ts` will be generated in CI with `tinacms build`

  To remove them from your repository, run `git rm --cached .tina/__generated__/*` and then `yarn tinacms build` to update the generated files that need to stay.

### Patch Changes

- a7dcb8d44: Generated client now resolves references. The default depth is 5 and can be modified in the `config` section of `defineSchema`.

  EX

  ```ts
  const schema = defineSchema({
    config: {
      client: {
        referenceDepth: 3,
      },
    },
    // ...
  });
  ```

  To get the old behavior set referenceDepth to `1`.

  ```ts
  const schema = defineSchema({
    config: {
      client: {
        referenceDepth: 1,
      },
    },
    // ...
  });
  ```

- Updated dependencies [870a32f18]
- Updated dependencies [dcbc57c86]
- Updated dependencies [ae06f4a96]
- Updated dependencies [660247b6b]
  - @tinacms/schema-tools@0.0.9
  - @tinacms/datalayer@0.2.2

## 0.61.3

### Patch Changes

- 0b5a8e6e7: Whitespace change to bump package

## 0.61.2

### Patch Changes

- Updated dependencies [cf0f531a1]
- Updated dependencies [b0dfc6205]
  - @tinacms/datalayer@0.2.1
  - @tinacms/schema-tools@0.0.8

## 0.61.1

### Patch Changes

- b5b0dfd66: chore: migrate from fs.rmdir -> fs.rm
- Updated dependencies [7d87eb6b7]
- Updated dependencies [67e291e56]
- Updated dependencies [ae23e9ad6]
  - @tinacms/schema-tools@0.0.7

## 0.61.0

### Minor Changes

- 4daf15b36: Updated matching logic to only return the correct extension.

  This means if you are using any other files besides `.md` the format must be provided in the schema.

  ```ts
  // .tina/schema.ts

  import { defineSchema } from "tinacms";

  const schema = defineSchema({
    collections: [
      {
        name: "page",
        path: "content/page",
        label: "Page",
        // Need to provide the format if the file being used (default is `.md`)
        format: "mdx",
        fields: [
          //...
        ],
      },
    ],
  });
  //...

  export default schema;
  ```

### Patch Changes

- 2ef5a1f33: Use media config from the schema in the local media server
- 2ef5a1f33: Uses new `schema.config` when resolving media/asset urls
- b348f8b6b: Experimental isomorphic git bridge implementation
- fb73fb355: Renames syncFolder to a mediaRoot when configuring Repo-Based Media
- Updated dependencies [b348f8b6b]
- Updated dependencies [fb73fb355]
- Updated dependencies [4daf15b36]
  - @tinacms/datalayer@0.2.0
  - @tinacms/schema-tools@0.0.6

## 0.60.8

### Patch Changes

- 3325cd226: Make @tinacms/schema-tools a regular dependency of @tinacms/graphql

## 0.60.7

### Patch Changes

- f6cb634c2: Added an optional config key to the schema that will be used for TinaCloud media store
- b1a4290e6: Use media config from the schema in the local media server
- 1955b8842: Uses new `schema.config` when resolving media/asset urls
- 8b81c3cf3: Added more context to error messages to help to user debug issues
  - @tinacms/datalayer@0.1.1

## 0.60.6

### Patch Changes

- e2aafcd93: Add more GraphQL variables to the generated queries.
- a20fed8b7: Resolve Cloud URLs to Relative URLs when saving TinaCloud's media

  Introduces a pair of functions (inside `media-utils.ts`) for handling URLs provided by TinaCloud (`resolveMediaCloudToRelative` and `resolveMediaRelativeToCloud`).

  These are used in conjuction with two pairs of functions:
  - When providing data to the preview: `resolveFieldData` and `parseMDX`
  - When saving data to the document: `buildFieldMutations` and `stringifyMDX`

  I also introduced tests around `media-utils.ts` (`media-utils.test.ts`).

## 0.60.5

### Patch Changes

- 57f09bdd7: Always use the query function when the dataLayer in enabled

## 0.60.4

### Patch Changes

- d103b27ad: Fix issue where new collections would not be added when CLI restarts

## 0.60.3

### Patch Changes

- 79d112d79: Update cli to accept tinaCloudMediaStore flag and add to metadata during schema compilation
- 3f46c6706: Fixed issue where generated SDK would not work with templates
- db9168578: Adds support for an `assetsHost` when resolving `image` fields with `useRelativeMedia`
- 91d6e6758: Fix issues with experimentalData on windows related to path separator inconsistency and interference with the .tina/**generated** folder

## 0.60.2

### Patch Changes

- 08cdb672a: Adds `useRelativeMedia` support to local graphql client
- fdbfe9a16: Fixes issue where on windows documents could not be deleted localy
- 6e2ed31a2: Added `isTitle` property to the schema that allows the title to be displayed in the CMS

## 0.60.1

### Patch Changes

- 3b11ff6ad: Add optional indexing status callback to Database

## 0.60.0

### Minor Changes

- 6a6f137ae: # Simplify GraphQL API

  ## `schema` must be supplied to the `<TinaCMS>` component

  Previously the `.tina/schema.ts` was only used by the Tina CLI to generate the GraphQL API. However it's now required as a prop to `<TinaCMS>`. This allows you to provide runtime logic in the `ui` property of field definitions. See the documentation on "Extending Tina" for examples.

  ## The GraphQL API has been simplified

  ### `get<collection name>` is now just the collection name

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) { ... }
  }

  # new
  {
    post(relativePath: $relativePath) { ... }
  }
  ```

  ### `get<collection name>List` is now `<collection name>Connection`

  The use of the term `connection` is due to our adherence the the [relay cursor spec](https://relay.dev/graphql/connections.htm). We may offer a simplified list field in a future release

  ```graphql
  # old
  {
    getPostList { ... }
  }

  # new
  {
    postConnection { ... }
  }
  ```

  ### `getCollection` and `getCollections` are now `collection` and `collections`

  ```graphql
  # old
  {
    getCollection(collection: "post") {...}
  }
  {
    getCollections {...}
  }

  # new
  {
    collection(collection: "post") {...}
  }
  {
    collections {...}
  }
  ```

  ### No more `data` property

  The `data` property was previously where all field definitions could be found. This has been moved on level up:

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      data {
        title
      }
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      title
    }
  }
  ```

  #### The type for documents no longer includes "Document" at the end

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      data {
        author {
          ... on AuthorDocument {
            data {
              name
            }
          }
        }
      }
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      author {
        ... on Author {
          name
        }
      }
    }
  }
  ```

  ### Meta fields are now underscored

  Aside from `id`, other metadata is now underscored:

  ```graphql
  # old
  {
    getPostDocument(relativePath: $relativePath) {
      sys {
        relativePath
      }
      values
    }
  }

  # new
  {
    post(relativePath: $relativePath) {
      _sys {
        relativePath
      }
      _values
    }
  }
  ```

  ### `dataJSON` is gone

  This is identical to `_values`

  ### `form` is gone

  `form` was used internally to generate forms for the given document, however that's now handled by providing your `schema` to `<TinaCMS>`.

  ### `getDocumentList` is gone

  It's no longer possible to query all documents at once, you can query for collection documents via the `collection` query:

  ```graphql
  {
    collection {
      documents {
        edges {
          node {...}
        }
      }
    }
  }
  ```

## 0.59.11

### Patch Changes

- 4da32454b: Modify database to write config json files without whitespace to reduce file sizes
- 921709a7e: Adds validation to the schema instead of only using typescript types
- 558cc4368: Make schema init platform-aware and refactor database put requests
- 06666d39f: Link to MDX documentation when unregistered component error occurs
- 3e2d9e43a: Adds new GraphQL `deleteDocument` mutation and logic
- Updated dependencies [a2906d6fe]
- Updated dependencies [3e2d9e43a]
  - @tinacms/datalayer@0.1.1

## 0.59.10

### Patch Changes

- cf33bcec1: Fix issue where store.clear() was not being awaited causing an invalid state after reindex

## 0.59.9

### Patch Changes

- 82174ff50: Modify Database.indexContentByPaths to not require collection parameter
- a87e1e6fa: Enable query filtering, pagination, sorting
- abf25c673: The schema can now to used on the frontend (optional for now but will be the main path moving forward).

  ### How to migrate.

  If you gone though the `tinacms init` process there should be a file called `.tina/components/TinaProvider`. In that file you can import the schema from `schema.ts` and add it to the TinaCMS wrapper component.

  ```tsx
  import TinaCMS from "tinacms";
  import schema, { tinaConfig } from "../schema.ts";

  // Importing the TinaProvider directly into your page will cause Tina to be added to the production bundle.
  // Instead, import the tina/provider/index default export to have it dynamially imported in edit-moode
  /**
   *
   * @private Do not import this directly, please import the dynamic provider instead
   */
  const TinaProvider = ({ children }) => {
    return (
      <TinaCMS {...tinaConfig} schema={schema}>
        {children}
      </TinaCMS>
    );
  };

  export default TinaProvider;
  ```

- 591640db0: Fixes a bug with `breadcrumbs` to account for subfolders (instead of just the `filename`) and allows Documents to be created and updated within subfolders.

  Before this fix, `breadcrumbs` was only the `basename` of the file minus the `extension`. So `my-folder-a/my-folder-b/my-file.md` would have `breadcrumbs` of `['my-file']`. With this change, `breadcrumbs` will be `['my-folder-a','my-folder-b','my-file']` (leaving out the `content/<collection>`).

- e8b0de1f7: Add `parentTypename` to fields to allow us to disambiguate between fields which have the same field names but different types. Example, an event from field name of `blocks.0.title` could belong to a `Cta` block or a `Hero` block, both of which have a `title` field.
- Updated dependencies [8b3be903f]
- Updated dependencies [a87e1e6fa]
- Updated dependencies [b01f2e382]
  - @tinacms/datalayer@0.1.0

## 0.59.8

### Patch Changes

- e7b27ba3b: Fix issue where un-normalized rich-text fields which send `null` values to the server on save would cause a parsing error
- 11d55f441: Add experimental useGraphQLForms hook

## 0.59.7

### Patch Changes

- c730fa1dd: fix: #1452: update indexDocument to handle adding new docs
- cd0f6f022: Do not resolve all documents in `getCollection` if it is not needed

## 0.59.6

### Patch Changes

- b399c734c: Fixes support for collection.templates in graphql

## 0.59.5

### Patch Changes

- 8ad8f03fd: Select field now validates when required is true.
- 04b7988d5: Some updates to the data layer POC work
  - Don't attempt to put config files on to bridge if it's not supported
  - Split logic for indexing all content vs a subset of files
- e3c41f69d: Fixed type for `required: true` on `type: "object"`
- f5390e841: Don't attempt to put config files on to bridge if it's not supported
- 32082e0b3: GraphQL number type is changed from "Int" to "Float"

## 0.59.4

### Patch Changes

- b66aefde1: Fixed issue where one could not add a title and then a bold text
- 35884152b: Adds and audit command that checks files for errors.
- 4948beec6: Fix issues with mdx code blocks and inline code nodes

## 0.59.3

### Patch Changes

- 34cd3a44a: Fix issue where frontmatter parser would return a Date object which would be cast to epoch format
- b006a5ab9: Added delete button to image field
- a324b9c37: Export utilities for working with the data layer
- 80732bd97: Create a @tinacms/datalayer package which houses the logic for data management for the GraphQL API. This simplifies the @tinacms/graphql package and allows for a clearer separation.
- 0bec208e2: validate the schema for `path` and `matches`
- 5c070a83f: feat: Add UI banner for when in localMode

## 0.59.2

### Patch Changes

- 212685fc3: Allow indexDB to skip building the query and fragment generation files

## 0.59.1

### Patch Changes

- f46c6f987: Fix type definitions for schema metadata so they're optional

## 0.59.0

### Minor Changes

- 62bea7019: #2323: fix saving bold and italic text in rich-text editor

### Patch Changes

- bd4e1f802: Pin version number from @tinacms/graphql during schema compilation. This can be used to ensure the proper version is provided when working with TinaCloud

## 0.58.2

### Patch Changes

- fffce3af8: Don't cache graphql schema during resolution, this was causing the schema to go stale, while updating the schema.gql, so GraphQL tooling thought the value was updated, but the server was still holding on to the cached version

## 0.58.1

### Patch Changes

- 4700d7ae4: Patch fix to ensure builds include latest dependencies

## 0.58.0

### Minor Changes

- fa7a0419f: Adds experimental support for a data layer between file-based content and the GraphQL API. This allows documents to be indexed so the CMS can behave more like a traditional CMS, with the ability enforce foreign reference constraints and filtering/pagination capabilities.

### Patch Changes

- eb5fbfac7: Ensure GraphQL resolve doesn't access "bridge" documents
- 47d126029: Fix support of objects in a list for MDX templates

## 0.57.2

### Patch Changes

- edb2f4011: Trim path property on collections during compilation

## 0.57.1

### Patch Changes

- 60729f60c: Adds a `reference` field

## 0.57.0

### Minor Changes

- ed277e3bd: Remove aws dependency and cache logic from GithubBridge
- d1ed404ba: Add support for auto-generated SDK for type-safe data fetching

### Patch Changes

- 138ceb8c4: Clean up dependencies
- 577d6a5ad: Adds collection arg back for generic queries as optional

## 0.56.1

### Patch Changes

- 4b7795612: Adds support for collection.templates to TinaAdmin

## 0.56.0

### Minor Changes

- b99baebf1: Add rich-text editor based on mdx, bump React dependency requirement to 16.14

### Patch Changes

- 891623c7c: Adds support for List and Update to TinaAdmin

## 0.55.2

### Patch Changes

- 9ecb392ca: Fix bug which would set markdown body to undefined when the payload was emptry"

## 0.55.1

### Patch Changes

- ff4446c8e: Adds `getDocumentFields()` query for use with Tina Admin
- 667c33e2a: Add support for rich-text field, update build script to work with unified packages, which are ESM-only

## 0.55.0

### Minor Changes

- f3bddeb4a: Added new warning messages for list UI that we do not support by default

### Patch Changes

- 2908f8176: Fixes an issue where nested reference fields weren't updated properly when their values changed.
- 5d83643b2: Adds create document mutations

## 0.54.3

### Patch Changes

- 9b27192fe: Build packages with new scripting, which includes preliminary support for ES modules.

## 0.54.2

### Patch Changes

- d94fec611: Improve exported types for defineSchema

## 0.54.1

### Patch Changes

- 4de977f63: Makes `DateFieldPlugin` timezone-friendly

## 0.54.0

### Minor Changes

- 7663e0f7f: Fixed windows issue where you could not save a file

## 0.53.0

### Minor Changes

- b4f5e973f: Update datetime field to expect and receive ISO string

## 0.52.2

### Patch Changes

- b4bbdda86: Better error messaging when no tina schema files are found

## 0.52.1

### Patch Changes

- b05c91c6: Remove console.log

## 0.52.0

### Minor Changes

- aa4507697: When working with a new document that queries for a reference, we were not properly building the path information required to update that reference, resulting in an error until the page was refreshed.

## 0.51.1

### Patch Changes

- 589c7806: Fix issue where the `isBody` field wasn't properly removing that value from frontmatter. Ensure that the field is not treating any differently for JSON format

## 0.51.0

### Minor Changes

- 5a934f6b: Fixed windows path issues

### Patch Changes

- 271a72d7: Use collection label (defined in schema.ts) as form label

## 0.50.2

### Patch Changes

- 0970961f: addPendingDocument was expecting params, which are not supported for new doc creation at this time

## 0.50.1

### Patch Changes

- 65b3e3a3: Uses checkbox-group field

## 0.50.0

### Minor Changes

- 7f3c8c1a: # 🔧 Changes coming to TinaCMS ⚙️

  👋 You may have noticed we've been hard at-work lately building out a more opinionated approach to TinaCMS. To that end, we've settled around a few key points we'd like to announce. To see the work in progress, check out the [main](https://github.com/tinacms/tinacms/tree/main) branch, which will become the primary branch soon.

  ## Consolidating @tinacms packages in to @tinacms/toolkit

  By nature, Tina relies heavily on React context, and the dependency mismatches from over-modularizing our toolkit has led to many bugs related to missing context. To fix this, we'll be consolidating nearly every package in the @tinacms scope to a single package called `@tinacms/toolkit`

  We'll also be rolling out esm support as it's now much easier to address build improvements

  ## A more focused tinacms package

  The `tinacms` package now comes baked-in with APIs for working with the TinaCMS GraphQL API. Because `@tinacms/toolkit` now encompasses everything you'd need to build your own CMS integration, we're repurposing the `tinacms` package to more accurately reflect the "batteries-included" approach.

  If you haven't been introduced, the GraphQL API is a Git-backed CMS which we'll be leaning into more in the future. With a generous free tier and direct syncing with Github its something we're really excited to push forward. Sign up for free here
  Note: tinacms still exports the same APIs, but we'll gradually start moving the backend-agnostic tools to @tinacms/toolkit.

  ## Consolidating the tina-graphql-gateway repo

  The tina-graphql-gateway repo will be absorbed into this one. If you've been working with our GraphQL APIs you'll need to follow our migration guide.

  ## Moving from Lerna to Yarn PNP

  We've had success with Yarn 2 and PNP in other monorepos, if you're a contributor you'll notice some updates to the DX, which should hopefully result in a smoother experience.

  ## FAQ

  ### What about other backends?

  The `@tinacms/toolkit` isn't going anywhere. And if you're using packages like `react-tinacms-strapi` or r`eact-tinacms-github` with success, that won't change much, they'll just be powered by `@tinacms/toolkit` under the hood.

  ### Do I need to do anything?

  We'll be bumping all packages to `0.50.0` to reflect the changes. If you're using @tincams scoped packages those won't receive the upgrade. Unscoped packages like `react-tinacms-editor` will be upgraded, and should be bumped to 0.50.0 as well.
  When we move to `1.0.0` we'll be pushing internal APIs to `@tinacms/toolkit`, so that's the long-term location of

  ### Will you continue to patch older versions?

  We'll continue to make security patches, however major bug fixes will likely not see any updates. Keep in mind that `@tinacms/toolkit` will continue to be developed.

## 0.2.0

### Minor Changes

- 7351d92f: # Define schema changes

  We're going to be leaning on a more _primitive_ concept of how types are defined with Tina, and in doing so will be introducing some breaking changes to the way schemas are defined. Read the detailed [RFC discussion](https://github.com/tinacms/rfcs/pull/18) for more on this topic, specifically the [latter portions](https://github.com/tinacms/rfcs/pull/18#issuecomment-805400313) of the discussion.

  ## Collections now accept a `fields` _or_ `templates` property

  You can now provide `fields` instead of `templates` for your collection, doing so will result in a more straightforward schema definition:

  ```js
  {
    collections: [
      {
        name: "post",
        label: "Post",
        path: "content/posts",
        fields: [
          {
            name: "title",
            label: "Title",
            type: "string", // read on below to learn more about _type_ changes
          },
        ],
        // defining `fields` and `templates` would result in a compilation error
      },
    ];
  }
  ```

  **Why?**

  Previously, a collection could define multiple templates, the ambiguity introduced with this feature meant that your documents needed a `_template` field on them so we'd know which one they belonged to. It also mean having to disambiguate your queries in graphql:

  ```graphql
  getPostDocument(relativePage: $relativePath) {
    data {
      ...on Article_Doc_Data {
        title
      }
    }
  }
  ```

  Going forward, if you use `fields` on a collection, you can omit the `_template` key and simplify your query:

  ```graphql
  getPostDocument(relativePage: $relativePath) {
    data {
      title
    }
  }
  ```

  ## `type` changes

  Types will look a little bit different, and are meant to reflect the lowest form of the shape they can represent. Moving forward, the `ui` field will represent the UI portion of what you might expect. For a blog post "description" field, you'd define it like this:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
  }
  ```

  By default `string` will use the `text` field, but you can change that by specifying the `component`:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "textarea"
    }
  }
  ```

  For the most part, the UI properties are added to the field and adhere to the existing capabilities of Tina's core [field plugins](https://tina.io/docs/fields/). But there's nothing stopping you from providing your own components -- just be sure to register those with the CMS object on the frontend:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "myMapField"
      someAdditionalMapConfig: 'some-value'
    }
  }
  ```

  [Register](https://tina.io/docs/fields/custom-fields/#registering-the-plugin) your `myMapField` with Tina:

  ```js
  cms.fields.add({
    name: "myMapField",
    Component: MapPicker,
  });
  ```

  ### One important gotcha

  Every property in the `defineSchema` API must be serlializable. Meaning functions will not work. For example, there's no way to define a `validate` or `parse` function at this level. However, you can either use the [formify](https://tina.io/docs/tina-cloud/client/#formify) API to get access to the Tina form, or provide your own logic by specifying a plugin of your choice:

  ```js
  {
    type: "string",
    label: "Description",
    name: "description",
    ui: {
      component: "myText"
    }
  }
  ```

  And then when you register the plugin, provide your custom logic here:

  ```js
  import { TextFieldPlugin } from "tinacms";

  // ...

  cms.fields.add({
    ...TextFieldPlugin, // spread existing text plugin
    name: "myText",
    validate: (value) => {
      someValidationLogic(value);
    },
  });
  ```

  **Why?**

  The reality is that under the hood this has made no difference to the backend, so we're removing it as a point of friction. Instead, `type` is the true definition of the field's _shape_, while `ui` can be used for customizing the look and behavior of the field's UI.

  ## Defensive coding in Tina

  When working with GraphQL, there are 2 reasons a property may not be present.
  1. The data is not a required property. That is to say, if I have a blog post document, and "category" is an optional field, we'll need to make sure we factor that into how we render our page:

  ```tsx
  const MyPage = (props) => {
    return (
      <>
        <h2>{props.getPostDocument.data.title}</h2>
        <MyCategoryComponent>
          {props.getPostDocument.data?.category}
        </MyCategoryComponent>
      </>
    );
  };
  ```

  2. The query did not ask for that field:

  ```graphql
  {
    getPostDocument {
      data {
        title
      }
    }
  }
  ```

  But with Tina, there's a 3rd scenario: the document may be in an invalid state. Meaning, we could mark the field as `required` _and_ query for the appropriate field, and _still_ not have the expected shape of data. Due to the contextual nature of Tina, it's very common to be in an intermediate state, where your data is incomplete simply because you're still working on it. Most APIs would throw an error when a document is in an invalid state. Or, more likely, you couldn't even request it.

  ## Undefined list fields will return `null`

  Previously an listable field which wasn't defined in the document was treated as an emptry array. So for example:

  ```md
  ---
  title: "Hello, World"
  categories:
    - sports
    - movies
  ---
  ```

  The responsee would be `categories: ['sports', 'movies']`. If you omit the items, but kept the empty array:

  ```md
  ---
  title: "Hello, World"
  categories: []
  ---
  ```

  The responsee would be `categories: []`. If you omit the field entirely:

  ```md
  ---
  title: "Hello, World"
  ---
  ```

  The response will be `categories: null`. Previously this would have been `[]`, which was incorrect.

  ## For a listable item which is `required: true` you _must_ provide a `ui.defaultItem` property

  ### Why?

  It's possible for Tina's editing capabilities to introduce an invalid state during edits to list items. Imagine the scenario where you are iterating through an array of objects, and each object has a categories array on it we'd like to render:

  ```tsx
  const MyPage = (props) => {
    return props.blocks.map((block) => {
      return (
        <>
          <h2>{block.categories.split(",")}</h2>
        </>
      );
    });
  };
  ```

  For a new item, `categories` will be null, so we'll get an error. This only happens when you're editing your page with Tina, so it's not a production-facing issue.

  ## Every `type` can be a list

  Previously, we had a `list` field, which allowed you to supply a `field` property. Instead, _every_ primitive type can be represented as a list:

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories",
    list: true
  }
  ```

  Additionally, enumerable lists and selects are inferred from the `options` property. The following example is represented by a `select` field:

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories",
    options: ["fitness", "movies", "music"]
  }
  ```

  While this, is a `checkbox` field

  ```js
  {
    type: "string",
    label: "Categories",
    name: "categories"
    list: true,
    options: ["fitness", "movies", "music"]
  }
  ```

  > Note we may introduce an `enum` type, but haven't discussed it thoroughly

  ## Introducing the `object` type

  Tina currently represents the concept of an _object_ in two ways: a `group` (and `group-list`), which is a uniform collection of fields; and `blocks`, which is a polymporphic collection. Moving forward, we'll be introducing a more comporehensive type, which envelopes the behavior of both `group` and `blocks`, and since _every_ field can be a `list`, this also makes `group-list` redundant.

  > Note: we've previously assumed that `blocks` usage would _always_ be as an array. We'll be keeping that assumption with the `blocks` type for compatibility, but `object` will allow for non-array polymorphic objects.

  ### Defining an `object` type

  An `object` type takes either a `fields` _or_ `templates` property (just like the `collections` definition). If you supply `fields`, you'll end up with what is essentially a `group` item. And if you say `list: true`, you'll have what used to be a `group-list` definition.

  Likewise, if you supply a `templates` field and `list: true`, you'll get the same API as `blocks`. However you can also say `list: false` (or omit it entirely), and you'll have a polymorphic object which is _not_ an array.

  This is identical to the current `blocks` definition:

  ```js
  {
    type: "object",
    label: "Page Sections",
    name: "pageSections",
    list: true,
    templates: [{
      label: "Hero",
      name: "hero",
      fields: [{
        label: "Title",
        name: "title",
        type: "string"
      }]
    }]
  }
  ```

  And here is one for `group`:

  ```js
  {
    type: "object",
    label: "Hero",
    name: "hero",
    fields: [{
      label: "Title",
      name: "title",
      type: "string"
    }]
  }
  ```

  ## `dataJSON` field

  You can now request `dataJSON` for the entire data object as a single query key. This is great for more tedius queries like theme files where including each item in the result is cumbersome.

  > Note there is no typescript help for this feature for now

  ```graphql
  getThemeDocument(relativePath: $relativePath) {
    dataJSON
  }
  ```

  ```json
  {
    "getThemeDocument": {
      "dataJSON": {
        "every": "field",
        "in": {
          "the": "document"
        },
        "is": "returned"
      }
    }
  }
  ```

  ## Lists queries will now adhere to the GraphQL connection spec

  [Read the spec](https://relay.dev/graphql/connections.htm)

  Previously, lists would return a simple array of items:

  ```graphql
  {
    getPostsList {
      id
    }
  }
  ```

  Which would result in:

  ```json
  {
    "data": {
      "getPostsList": [
        {
          "id": "content/posts/voteForPedro.md"
        }
      ]
    }
  }
  ```

  In the new API, you'll need to step through `edges` & `nodes`:

  ```graphql
  {
    getPostsList {
      edges {
        node {
          id
        }
      }
    }
  }
  ```

  ```json
  {
    "data": {
      "getPostsList": {
        "edges": [
          {
            "node": {
              "id": "content/posts/voteForPedro.md"
            }
          }
        ]
      }
    }
  }
  ```

  **Why?**

  The GraphQL connection spec opens up a more future-proof structure, allowing us to put more information in to the _connection_ itself like how many results have been returned, and how to request the next page of data.

  Read [a detailed explanation](https://graphql.org/learn/pagination/) of how the connection spec provides a richer set of capabilities.

  > Note: sorting and filtering is still not supported for list queries.

  ## `_body` is no longer included by default

  There is instead an `isBody` boolean which can be added to any `string` field

  **Why?**

  Since markdown files sort of have an implicit "body" to them, we were automatically populating a field which represented the body of your markdown file. This wasn't that useful, and kind of annoying. Instead, just attach `isBody` to the field which you want to represent your markdown "body":

  ```js
  {
    collections: [{
      name: "post",
      label: "Post",
      path: "content/posts",
      fields: [
        {
          name: "title",
          label: "Title",
          type: "string"
        }
        {
          name: "myBody",
          label: "My Body",
          type: "string",
          component: 'textarea',
          isBody: true
        }
      ]
    }]
  }
  ```

  This would result in a form field called `My Body` getting saved to the body of your markdown file (if you're using markdown):

  ```md
  ---
  title: Hello, World!
  ---

  This is the body of the file, it's edited through the "My Body" field in your form.
  ```

  ## References now point to more than one collection.

  Instead of a `collection` property, you must now define a `collections` field, which is an array:

  ```js
  {
    type: "reference",
    label: "Author",
    name: "author",
    collections: ["author"]
  }
  ```

  ```graphql
  {
    getPostDocument(relativePath: "hello.md") {
      data {
        title
        author {
          ...on Author_Document {
            name
          }
          ...on Post_Document {
            title
          }
        }
      }
    }
  ```

  ## Other breaking changes

  ### The `template` field on polymorphic objects (formerly _blocks_) is now `_template`

  **Old API:**

  ```md
  ---
  ---

  myBlocks:

  - template: hero
    title: Hello

  ---
  ```

  **New API:**

  ```md
  ---
  ---

  myBlocks:

  - \_template: hero
    title: Hello

  ---
  ```

  ### `data` `__typename` values have changed

  They now include the proper namespace to prevent naming collisions and no longer require `_Doc_Data` suffix. All generated `__typename` properties are going to be slightly different. We weren't fully namespacing fields so it wasn't possible to guarantee that no collisions would occur. The pain felt here will likely be most seen when querying and filtering through blocks. This ensures the stability of this type in the future

  ```graphql
  {
    getPageDocument(relativePath: "home.md") {
      data {
        title
        myBlocks {
          ...on Page_Hero_Data {  # previously this would have been Hero_Data
            # ...
          }
        }
      }
    }
  ```

### Patch Changes

- fdb7724b: Fix stringify for json extensions
- d42e2bcf: Adds number, datetime, and boolean fields back into primitive field generators
- 5cd5ce76: - Improve types for ui field
  - Marks system fields as required so the user has a guarantee that they'll be there
  - Return null for listable fields which are null or undefined
  - Handle null values for reference fields better
- 8c425440: Remmove accidental additional of dataJSON in schema
- Updated dependencies [7351d92f]
  - tina-graphql-helpers@0.1.2

## 0.1.25

### Patch Changes

- 348ef1e5: Testing version bumps go into a PR

## 0.1.24

### Patch Changes

- b36de960: lruClearCache should just be clearCache for now

## 0.1.23

### Patch Changes

- Bump packages to reflect new changest capabilities
- Updated dependencies [undefined]
  - tina-graphql-helpers@0.1.1

## 0.1.22

### Patch Changes

- Updated dependencies [undefined]
  - tina-graphql-helpers@0.1.0

## 0.1.21

### Patch Changes

- Testin

## 0.1.20

### Patch Changes

- Testing

## 0.1.13

### Patch Changes

- Testing out changesets
