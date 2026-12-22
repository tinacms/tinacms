---
'@tinacms/graphql': minor
---

Add `loadTinaLock` to read v3 and v4 locks and `buildV4GraphQL` to build an indexable schema from v4 collections.

For both v3 and v4 projects, omit empty filter types and unsupported rich-text list filters. Read and save datetime and rich-text lists item by item, preserve cleared lists as `null`, and skip null lists when filtering. Normalize datetime list entries to UTC and match any entry when sorting and filtering by the same list.

After upgrading, run a full content reindex before processing incremental updates. Datetimes with offsets such as `+0200` now use normalized UTC sort keys, and a partial reindex can leave duplicate entries.
