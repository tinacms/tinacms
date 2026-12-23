---
'@tinacms/graphql': minor
'@tinacms/schema-tools': patch
---

Add `loadTinaLock` to read v3 and v4 locks and `buildV4GraphQL` to build an indexable schema from v4 collections.

For both v3 and v4 projects, omit empty filter types and unsupported rich-text list filters. Read and save datetime and rich-text lists item by item, preserve cleared lists as `null`, and skip null lists when filtering. Normalize datetime list entries to UTC and match any entry when sorting and filtering by the same list.

Filtering a string or datetime list by an item may scan the sorted index to find matches beyond the first entry. These queries can be slower on large v3 and v4 collections.

Existing datetime sort keys and scalar comparisons stay compatible with previously indexed documents. No full reindex is required for this change.

String lists retain null entries in documents and skip them when building sort keys. Reference lists resolve typed documents in the stored order, including repeated and nested references. Generated GraphQL fragments select reference list items through `edges.node`.
