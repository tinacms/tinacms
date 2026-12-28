# Loading a committed lock

Call `await loadTinaLock(JSON.parse(contents))` to validate a lock and get the serializable `schema`, `graphql` and `lookup` for indexing. The reader preserves v3 generated values and builds GraphQL from v4 format 5 collections without running plugins.

TinaCloud uses `needsSchemaBuild(input)` to apply a size limit before building. The function checks for a `version` or `primitives` key. Always validate with `loadTinaLock`, even when the check returns false.

Local v4 apps can pass `await buildV4GraphQL(collections)` to `database.indexContent()`. Both paths index the first format in a multi-format collection. The local builder warns and skips unsupported nested plugins. Committed locks must declare supported field contracts throughout. For example, the barebones rating plugin declares `storageType: 'number'` and pins contract version 1.

### Field behavior

The required validator marks a field as required. Applications handle other validators. Rich-text lists and their entries have separate required validators. Missing required lists read as empty lists. Missing or malformed required entries read as empty rich text in place. Editing another field preserves those stored values.

V4 datetime filters compare instants across offsets. Fully rebuild indexes for collections with unquoted timestamps in datetime lists before editing. Incremental indexing cannot remove old sort keys reliably. Use the stored offset for v3 scalar filters.

Reindex Markdown and MDX documents before sorting by a string body. Reindex documents with empty strings or empty or all-null string lists to include them in sorted results. Reindex v4 YAML, Markdown and MDX documents before editing to retain timestamp types.
