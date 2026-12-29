# `@tinacms/tinacms` (v4) — architecture

This document tells you how a collection schema and its plugins become an
editing form. It also tells you how TinaCMS writes the changes back to the
document. For a description of a plugin, refer to [plugins.md](./plugins.md).

The sequence is: schema and plugins → registry → form → `<Field>` → component ⇄
hooks → validation → digest.

## 1. Resolve the plugins into a registry

`<TinaAdmin config>` (`admin/admin.tsx`) mounts `<TinaProvider>` itself, so an
app renders one component and does not compose the provider by hand.
`<TinaProvider plugins={[...]}>` (`editor/provider.tsx`) calls
`resolveFieldPlugins` (`core/field/registry.ts`). `resolveFieldPlugins` awaits
the `client()` import of each manifest. Then it builds the `FieldRegistry`, a
`Map<type, FieldDescriptor>`. If two plugins have the same `type`, the function
throws an error. To prevent the error, one plugin must declare `overrides`.
The same pass builds the `ValidatorRegistry`, a `Map<name, ValidatorFactory>`,
from each plugin's `validators` (`core/validator/registry.ts`); the same
conflict and `overrides` rules apply, keyed by name.
`TinaRuntimeContext` supplies both registries to the components below it.

## 2. Seed a form from the document

`<FormProvider collection document>` builds the form. `collection` is the
shape of one document (`DocumentShape`): the collection itself when it lists
`fields`, or the named template of a collection that lists `templates`.
`documentShapeOf(collection, document._template)` (`core/schema/children.ts`)
picks it, and `DocumentScope` passes it in. A template shape keeps `_template`
in the form values, put first by `ingestShape` and `digestShape`
(`core/form/ingest.ts`).

The form then:

- `ingestShape(document, shape, context)` (`core/form/ingest.ts`) calls `ingestDocument` per field and makes the
  `defaultValues` object for react-hook-form. For each field, it calls the
  `parse(stored, node, context)` function of the descriptor. If the document
  does not contain that key, it uses `defaultValue`, else `null`. A stored
  value that `parse` turns into `undefined` is also `null`. An unset field is `null` and never `undefined`,
  because react-hook-form fills an `undefined` field from its default at that
  path, and those defaults do not move when a list item is removed or moved.
- `buildFormResolver(collection, registry)` (`editor/resolver.ts`) is the
  resolver for react-hook-form.
- `useForm({ defaultValues, resolver, mode: 'onChange' })` holds the values. If
  you open a different document, `reset` seeds the form again.

The text in the fields and the document behind it always come from the same
document. The store keeps the last document from the page (`receiveDocument` in
`editor/provider.tsx`, `registerForm` in `form/form-store.ts`).

- A document is newer when it differs from the last document from the page, and
  from the document that the form is on. The typed text does not count.
- A form with no unsaved edits takes a newer document.
- A form with unsaved edits keeps them. The newer document waits, also while the
  page passes no document. The form takes it when the editor undoes or discards
  the edits.
- While the write of a save runs, the form also keeps its values. While only
  `afterSave` runs, it does not.
- A form on screen keeps its text while its page passes no document.
- A form that opens before its page has a document takes the first one, also
  over typed text.

A page that uses `FormProvider` must do these things:

- Pass `undefined`, not an empty object, until the page has its document.
- After a save, pass the saved document, or do not change `document`.
- If `onSave` returns nothing and the server can change the document, pass the
  stored document while the write runs. The save then uses it as the stored
  document.
- When the page opens a form, pass the current document. A form with no unsaved
  edits opens on it.

The context supplies the document shape and the active-field state to the
components below it. React-hook-form supplies its own `FormProvider`.

## 3. Render a field

`<Field address="title" />` (`editor/field.tsx`) finds the schema node with the
`name` property, then it renders `<FieldNode address node>` with that node.
`<FieldNode>` gets the `descriptor` from the registry, then it renders
`descriptor.Component` in two contexts. `FieldAddressContext` contains the
address. `FieldSchemaContext` contains the resolved node. The component has no
props.

A compound field, such as `array`, does not read its item nodes from the
collection schema. It reads them from its own config (`ArrayFieldSchema.fields`),
and it renders `<FieldNode>` directly, with a nested address such as
`items.0.title`. Thus an item field renders through the same descriptor
resolution as a top-level field. Refer to
[`array-field.md`](./array-field.md#the-component).

## 4. Read the value and write the value with hooks

The component gets all its data from hooks that use the address
(`editor/hooks.ts`):

| Hook | Source |
|---|---|
| `useFieldAddress()` | `FieldAddressContext` |
| `useFieldSchema()` | `FieldSchemaContext`, which holds the resolved node of the field |
| `useFieldValue(address)` | `useController` from react-hook-form, which gives `[value, setValue]` |
| `useFieldErrors(address)` | `useFormState` from react-hook-form, then `collectFieldErrorMessages` walks everything react-hook-form kept under `address` |
| `useFieldActivation(handler)` | Operates when the address of the active field is the same as this address |

Each field has its own react-hook-form subscription. Thus a keystroke renders
that field again, but does not render the other fields again.

## 5. Validate

At each change, react-hook-form runs the resolver. For each field, the resolver
calls `validateFieldTree(node, descriptor, value, address, registry, scope)`
(`core/validation.ts`), with `address` set to that field's own top-level name.
That function calls `validateField(node, descriptor, value, { ...scope,
address })`, which runs the Zod schema of the descriptor, `schema(node)`, then
the optional plugin-level `validate(value, context)`, then each field-level
validator the node lists. It joins the sets of messages under `address`.
`schema(node)` gives the shape of the value and its coercion, not the rules:
`required`, `min`, `max` and `pattern` are validators a core plugin registers.
Refer to [Validation in two layers](./field-plugins.md#validation-in-two-layers).

Then, if the descriptor is a compound field, `validateFieldTree` calls its
optional `validateChildren(value, node, address, registry, scope)` function —
`address`
lets a nested compound field key its own children off where it actually sits,
not off `node.name` alone. `validateChildren` calls `validateFieldTree` again,
once for each item field, at that item's own nested address, such as
`items.0.title`. If an item field is itself compound — an array nested inside
an array, or a future reference embedding one — that recursive call reaches
its `validateChildren` too, at whatever depth it sits. The resolver merges
every message this produces in beside the field's own. Thus an item field at
any depth gets its errors from `useFieldErrors` the same way a top-level field
does — see [`array-field.md`](./array-field.md#validation).

A message also reaches every ancestor address, not only its own — an item
collapsed inside a closed array, or scrolled out of view, still needs to be
visible from outside it. `useFieldErrors` (`editor/hooks.ts`) does this by
reading, not writing: `collectFieldErrorMessages` (`editor/field-errors.ts`)
walks every node under `address` in the tree react-hook-form actually kept,
and collects every message it finds. This is a read, not something the
resolver bakes into the tree ahead of time, because react-hook-form does not
let it be: a registered `useFieldArray` address always ends up holding a real
array of its items' errors, and drops any `type`/`message` of its own sitting
alongside that array. So the array's own address is never itself an entry
once it has a child error — `useFieldErrors` on that address only ever sees
something because it went looking underneath it.

## 6. Validate, then digest at save

`useFormSave` (`editor/hooks.ts`) first calls react-hook-form's `trigger()`
with no arguments, so every field validates, including a field the editor
never touched. If any field has a message, save throws `FormValidationError`
and the form stays dirty (ADR-018 §2). The admin `SaveButton` catches that
error and reads the failing fields from the form store. A blocked Save turns
into "Resolve N errors" and opens the error summary pane. The button is never
disabled while blocked. Each row of the pane goes to its field through the
same activation that preview click-to-edit uses. The list is a snapshot, so a
fix removes a row and a new failure adds none until the next Save.

`digestDocument(values, fields, registry)` (`core/form/ingest.ts`) does the
opposite operation to `ingestDocument`. For each field, it calls the
`serialize(value, node, context)` function of the descriptor. If the
descriptor has no `serialize` function, the value does not change. The
function leaves out the `null` and `undefined` values, so an unset field is
absent from the saved document.

`context` (`FieldTransformContext`, `core/field/contract.ts`) carries the
registry alongside `documentPath`. A compound field's `parse`/`serialize`
reads `context.registry` to call `ingestDocument`/`digestDocument` again, once
for each item, with its own `fields` config. Thus it reuses the same
conversion path for its items as the top-level form uses for its fields.

`runBeforeSave` then threads the digested document through every `beforeSave`
hook the collection lists. After `markSaved`, `runAfterSave` runs. Refer to
[Form hook plugins](./plugins.md#form-hook-plugins).

## Form status

React-hook-form renders the field values. The form-state store
(`form/form-store.ts`) holds the status of the form: clean, dirty, or pristine.
The read-only hooks `useFormStatus`, `useIsFormDirty`, and `useIsFieldDirty`
give the status.

## Visual editing

The preview page and the admin talk through `postMessage`. The page side is
`useTina` and `tinaField` from `@tinacms/tinacms/adapters/react`. The admin side
is `usePreviewConnection`. The protocol is in `src/preview/protocol.ts`. Every
field a message adds is optional, so an old page works with a new admin and the
other way round.

The admin shows a string `preview` as an iframe outside the document scope, so the
frame stays mounted. A `preview` node renders inside the document scope on a
document route, once the form exists. It can call `useFormId()` and read form
values. On other routes it shows "Select a document to edit."

`useTina({ data, document?, shared?, allowedOrigin? })` returns
`{ data, isEditing, tinaField }`. Pass `document` to say which document `data`
comes from. Pass `shared: true` for a document that many pages draw, such as the
site nav. The `tinaField` that the hook returns knows its `document`, so each
mark it makes carries `data-tina-field` and `data-tina-document`. The standalone
`tinaField(address, document?)` takes the document as a second argument.

The page keeps the last values the admin sent for each document. A `useTina` that
mounts later for the same document, such as a tab or a re-mounted section, shows
those values from its first registration. When no hook declares a document any
more, the page drops its values.

A document is named by its path, as the admin route and a reference field hold
it. The path is relative to the repository and has the collection folder and
the file extension: `content/posts/hello-world.mdx`. The site passes this
string. The playground builds it from the page URL.

The messages are:

- `tina:ready` and `tina:documents` (page to admin). They list the documents
  that the page declares, and the page `url`. `tina:documents` is sent again
  when the declared set or the URL changes.
- `tina:activate` (page to admin). The editor clicked a marked element. It
  carries the address and, if the mark has one, the `document`.
- `tina:values` (admin to page). It carries the values of one document. The
  optional `document` says which. The hook takes only the values for its own
  document.
- `tina:outline` (admin to page). It carries the field that the editor hovers
  or has active in the form. The page draws the outline, so the form and the
  page show the same field.

The admin follows the page. When the editor follows a link to a page that
declares another post, the admin opens that post. A page that declares only
shared documents counts as drawing no document. The admin shows "Nothing to
edit on this page", and the page body gets no live edits until it declares a
document of its own.
