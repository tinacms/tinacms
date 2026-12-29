---
'@tinacms/graphql': minor
'@tinacms/schema-tools': patch
---

Add `loadTinaLock` to read v3 and v4 locks and `buildV4GraphQL` to build an indexable schema from v4 collections.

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

Generated collection unions distinguish creates from updates. Markdown and MDX edits retain body separators and use a blank line for replacement bodies with front matter. Only string bodies use the stored body sort key. V4 datetime list filters parse year strings consistently with saves, while v3 filters read numeric strings as milliseconds. Sorting by a string body ignores line breaks at the start and end of the body.
