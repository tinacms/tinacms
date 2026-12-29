# The `reference` field

The `reference` field is one of the field plugins that v4 supplies. It points
one document at another document. The document stores the path of the document
it points at, and the editor shows a combobox of the documents an author can
choose.

The `select` field also picks one value, but it reads a fixed `options` list.
The `reference` field has no fixed list. It asks the content capability for the
documents of each collection it names, so its options come from the content at
the time an author opens the field.

## Files

The files are in `plugins/fields/reference/`:

| File | Role |
|---|---|
| `reference-field.schema.ts` | The `t.reference()` helper function, and the `referenceSchema` validator |
| `reference-field.client.tsx` | The descriptor, which takes the `reference` key |
| `reference-field.ui.tsx` | The `ReferenceField` component. It reads the form and the content lists, then feeds the view |
| `reference-field.view.tsx` | `ReferenceFieldView`, the search box, list and Open button, with no editor state |
| `reference-field.states.ts` | The state catalogue: every look of the view, for design sign-off and the render test |
| `reference-field.plugin.ts` | The manifest, `tina:field:reference` |

## Authoring

A reference field has `type: 'reference'` (`REFERENCE_FIELD_TYPE`). `t.reference({...})` is a
helper that returns the same object:

```ts
import { type CollectionSchema, required } from '@tinacms/tinacms';

const collection = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  fields: [
    {
      type: 'reference',
      name: 'author',
      label: 'Author',
      validators: [required()],
      collections: ['author'],
    },
  ],
} satisfies CollectionSchema;
```

`ReferenceFieldSchema` extends `BaseFieldSchema`. It adds one property:

| Key | Type | Effect |
|---|---|---|
| `collections` | `string[]` (required) | the names of the collections an author can choose a document from |

Every field also takes `description`, `defaultValue` and `hidden`. Refer to
[Options every field takes](./field-plugins.md#options-every-field-takes).

> `required`, `min`, `max` and `pattern` are no longer config keys. They are
> validators that a core plugin registers, and a collection attaches them with
> `validators`. Refer to
> [Validation in two layers](./field-plugins.md#validation-in-two-layers).


`collections` holds collection **names**, not paths and not labels. A field can
name more than one collection. The field then shows the documents of every one
of them in a single list, and the author still chooses one document.

## The stored value

The document stores the path of the document it points at, as a plain string:

```yaml
---
title: Hello World
author: content/authors/ada.mdx
---
```

The value is one path. `collections` controls what an author can choose. It
does not make the value a list.

## The descriptor

The client segment (`reference-field.client.tsx`) takes the `reference` key:

```tsx
defineClientPlugin({
  field: {
    Component: ReferenceField,
    metadata: { layout: 'inline' },
    schema: referenceSchema,
    parse: (stored: string) => (stored == null ? undefined : stored),
    serialize: (value: string | null) => value ?? undefined,
  },
});
```

The descriptor has no `defaultValue`. An absent reference stays absent, because
the field does not pick a first document for the author.

`parse` and `serialize` convert between an absent value and a cleared value.
The editor writes `null` when an author clears the field, and `serialize` turns
that `null` into `undefined`, so a cleared reference leaves the document
instead of writing a literal `null` to it.

## Validation

`referenceSchema(node)` builds a `z.string()`. The stored value is a path, so
the validator checks that a path is present. It does not check that the path
resolves.

| Config | Rule | Message |
|---|---|---|
| (none) | an absent or empty value passes | |

An optional field wraps the string in `z.preprocess`, so `''` and `null` become
`undefined` and pass. This runs through the shared path (`validateField`); see
[`field-plugins.md`](./field-plugins.md#validation-in-two-layers).

A reference whose document no longer exists is not a validation failure. Zod
sees only the stored string, and it cannot read the content. The component
reports that case instead; see [Missing references](#missing-references).

## Ingest and digest

`ingestDocument` and `digestDocument` pass the stored path through unchanged. A
document with no stored value is `null` after ingest, because the descriptor
sets no `defaultValue`. A cleared reference digests as absent, not as `null`.

## The component

`ReferenceField` (`reference-field.ui.tsx`) has no props. It reads its address
and its resolved schema node from the context, and it gets the value and the
errors from hooks that use the address. It passes everything to
`ReferenceFieldView` (`reference-field.view.tsx`), which has no editor state.

The view derives nothing about loading or a missing document. `ReferenceField`
passes `missing`, `placeholder` and `disabled`:

- While a list loads, the field is disabled and says "Loading documents…".
- When a list fails, the field is disabled and says "Could not load documents".
  The error message shows under the field.
- `missing` is true only when every list has loaded without error and none
  lists the stored path.

### The state catalogue

`reference-field.states.ts` lists every look of the view as `{ name, props }`.
`reference-field.states.test.tsx` renders each state in one `it.each`. The
catalogue is the checklist for the design sign-off.

### The options

A field can name more than one collection, and the rules of hooks do not permit
a call to `useCollectionDocuments` for each name in a loop. The component uses
`useQueries` instead, which takes the whole set in one call:

```tsx
const useReferenceOptions = (collections: string[]): ReferenceOptions => {
  const content = useContentSlice();
  const branch = useCurrentBranch();
  return useQueries({
    queries: collections.map((collection) => ({
      queryKey: contentKeys.list(collection, branch),
      queryFn: async () => nodesOf(await content.list(collection)),
      staleTime: CONTENT_STALE_TIME,
    })),
    combine: (results) => ({
      options: results.flatMap(
        (result) =>
          result.data?.map((summary) => ({
            value: summary.path,
            label: summary.path,
          })) ?? []
      ),
      isLoading: results.some((result) => result.isLoading),
      error: results.find((result) => result.error)?.error ?? null,
    }),
  });
};
```

The queries use the same keys as `useCollectionDocuments`
(`contentKeys.list(collection, branch)`), so the field and the rest of the editor share
one cache.

`content.list` returns a `DocumentSummary`, which holds a path and no content.
Each option therefore shows its path as the label, and the label of its
collection under it (`Authors · content/authors/ada.md`). The label comes from
the schema, and the collection name is the fallback. When the field names more
than one collection, the list has a heading for each collection, in the order of
`collections`. When two collections list the same path, the first one wins.
Search matches the path only. See
[`core/content/contract.ts`](../src/core/content/contract.ts) for why `list`
carries no bodies.

### Search and clear

The field renders a combobox, not a select. A collection can hold more
documents than a list can show, so an author types to narrow the options. The
field shows "No documents match." when nothing does.

An optional field shows a clear button. A required field does not.

### Missing references

A stored path that no collection lists stays in the box, as saved. The field
shows an amber "This document no longer exists." message under the box. The
message does not block saving. The clear button shows even on a required field,
so an author can recover. The field reports a missing path only after every list
has loaded without error.

### The Open button

An icon button beside the box opens the chosen document in the same tab. Its
name is `Open <path>`. It shows only when the chosen document exists, and it
also shows on a read-only field. The slot stays reserved, so the box does not
change width.

`ReferenceField` supplies `onOpen` from `useAdminRoute()` only inside a Router
(`useInRouterContext()`). Outside a Router, the view hides the button.

### A failed lookup

When `content.list` fails, the field disables the input and reports the message
through `FieldWrapper`. Before this, the field showed an empty list and gave no
reason for it.

## In the preview

The form holds a reference as a path. A site renders the document that the path
points at. `usePreviewConnection` closes that gap: it swaps each reference path
for the document it names before it posts the values to the preview, so the
site reads the same shape whether it renders statically or through the editor.

The walk is in [`core/form/references.ts`](../src/core/form/references.ts).
`collectReferences` names the documents to fetch, and `resolveReferences`
substitutes the documents that the content cache already holds. The post stays
synchronous, so a keystroke never waits on the network. A reference that has
not arrived yet keeps its path for a frame.

A site can mark the referenced document's fields in the page. Give the marker
the address in the post, such as `author.name`. A click on it opens the author's
form as a step from the post, and the admin sends the author's live values back
to the page while the editor types. See `useTina` in the architecture notes for
the `document` option.

## The connections

- The manifest is `reference-field.plugin.ts`. Its name is
  `tina:field:reference`, and it exports `referenceFieldPlugin`.
- The registration is in `plugins/fields/index.ts`. That file adds the plugin
  to `corePlugins`, and it supplies `t.reference`.
- `FieldSchema` carries `collections`, so the GraphQL pipeline and
  `references.ts` both read it from a bare schema node.

## Tests

`reference-field.test.tsx` does these tests:

- It shows the path of the referenced document, and the placeholder when the
  field is absent.
- It narrows the options to what an author types, and reports when nothing
  matches.
- It offers every document of each collection the field names, and it asks the
  content capability once for each name.
- It stores the path of the chosen document.
- It clears an optional reference, and it shows no clear button on a required
  one.
- It keeps a missing path in the box with an amber warning, and shows no
  warning while a list loads.
- It disables the field when a list fails.
- It opens a document in the collection that listed it.
- It rejects a missing value on a required field, and passes an empty value on
  an optional field.
- It passes a stored path through ingest and digest without a change, and
  digests a cleared reference as absent.
- It examines the metadata of the descriptor.

## Not in this field

A document cannot yet name the documents that reference it. That reverse query
needs an index in the content layer, not a change to this field, and it is
tracked separately.
