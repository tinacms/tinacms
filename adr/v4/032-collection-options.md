# ADR-032: Collection Options Live at the Top Level, Not Under `ui`

## Status
**Proposed** (2026-11-12). Decided by Ivan, Josh and Matt, except the property names in Decision 1, which are open (see Open questions). Josh added Decision 3 (`hidden`) on 2026-11-26 and Decision 4 (`help`) on 2026-12-03. Decision 4 is **Accepted** (2026-12-03, approved by Josh Berman); the rest stays Proposed while Decision 1's property names are open. Completes the carve-out in [ADR-029](./029-field-ui-options.md), which left collection options to their own ADR. Builds on [ADR-015](./015-execution-boundary.md), [ADR-016](./016-schema-compiled-artifact.md) and [ADR-017](./017-content-model.md).

## Context
v3 configures a collection through a `ui` object (`UICollection`, `packages/@tinacms/schema-tools/src/types/index.ts:1265`). It holds `filename`, `allowedActions`, `global`, `router` and `beforeSubmit`. v4 collections have no `ui` object (`CollectionSchema`, `core/schema/types.ts:83`).

ADR-029 §1 removed the `ui` wrapper for fields. It left collection options out of scope. A collection needs the same rule, or authors look in two places.

[#8042](https://github.com/tinacms/tinacms/issues/8042) (browsing a collection's documents) adds Rename, Duplicate and Delete to the document list. v3's `allowedActions` has `create`, `delete`, `createFolder` and `createNestedFolder` (`types/index.ts:1311`). It has no switch for Duplicate. A developer who wants to stop editors deleting documents needs one place to say so.

This ADR decides where the first three collection options live. It decides nothing about the rest.

## Decision

### 1. `allowedActions` moves to the top level of the collection
There is no `ui` wrapper, as in ADR-029 §1. Each action is a boolean. Every action defaults to `true`, as in v3.

| Option | Controls |
|---|---|
| `canCreate` | Creating a document |
| `canDelete` | Deleting a document |
| `canDuplicate` | Duplicating a document |
| `canCreateFolder` | Creating a folder |
| `canCreateNestedFolder` | Creating a folder inside a folder |

Rename has no switch.

An action set to `false` is not shown in the Admin UI, and the server refuses a request for it. The options are plain booleans, so they serialize into `tina-lock.json` and run everywhere, including inside TinaCloud (ADR-015, ADR-016 §1). The Data Layer does not rely on the browser to hide them (ADR-015: the client is UX only).

v3's `createFolder` and `createNestedFolder` keep their meaning under new names.

```ts
export const authorCollection = {
  name: 'author',
  path: 'content/authors',
  format: 'md',
  canDelete: false,
  fields: [t.string({ name: 'name' })],
} satisfies CollectionSchema;
```

### 2. `description: string` is a top-level collection option
A collection gets a `description`, as a field does (ADR-029 §2). It is plain text that says what the collection is for. This ADR does not decide where the Admin UI shows it.

### 3. `hidden: boolean` is a top-level collection option
Asked for in [#7460](https://github.com/tinacms/tinacms/issues/7460). A collection takes `hidden: true` at the top level. It defaults to `false`.

The Admin UI leaves a hidden collection out of the Collections navigator, the Collections view and the home panels. The navigator keeps it while a route to it is open, and home Recent documents keeps its unsaved documents. Its documents still open by URL, save and resolve as references. Search still finds them.

`hidden` is not access control. The server does not read it. The collection still compiles into `tina-lock.json`.

```ts
export const seoDefaults = {
  name: 'seoDefaults',
  path: 'content/seo',
  format: 'json',
  hidden: true,
  fields: [t.string({ name: 'title' })],
} satisfies CollectionSchema;
```

### 4. `help: { url, label? }` is a top-level collection option
Asked for in [#7461](https://github.com/tinacms/tinacms/issues/7461). A collection takes a link to the team's own documentation. The scope is a link out only: no embedded help content and no help authoring.

`url` must start with `https://` or `http://`. The build fails on any other value, which surfaces the mistake to the developer. The Admin UI renders straight from `config.schema`, and the build-time check runs only where codegen runs (the dev server and the CLI codegen command; a plain `vite build` never runs it), so the (?) link guards at render time with the same scheme rule: a `help` that is not an object, or a `url` that is not a string matching it, renders no link at all. The runtime guard keeps a scheme-less or `javascript:` url out of the rendered link. An unknown key inside `help` fails the build too.

The Admin UI shows a (?) icon in the collection's header bar, beside the breadcrumb, on the collection screen and inside its folders. It opens `url` in a new tab. `label` names the link for its tooltip and its accessible name. The Admin UI shows "Open help" when `label` is unset or blank.

`help` on a `hidden: true` collection compiles into `tina-lock.json`. Its link appears only in the collection's own header, which a hidden collection reaches only by URL. That is knowingly inert, not a bug.

```ts
export const postCollection = {
  name: 'post',
  path: 'content/posts',
  format: 'mdx',
  help: { url: 'https://wiki.example.com/posts', label: 'How to write posts' },
  fields: [t.string({ name: 'title' })],
} satisfies CollectionSchema;
```

## Deferred
These options stay undecided. Each needs its own decision.

- `filename` (`parse`, `slugify`, `readonly`, `showFirst`, `description`). It belongs with the work that creates documents.
- `global`, `router` and `beforeSubmit`. ADR-014 and ADR-028 already cover save hooks.

## Consequences

### Positive
- A collection option sits in the same place as a field option.
- Duplicate has a switch, and the server enforces all of them.
- The options are declarative, so TinaCloud enforces them without running plugin code.

### Negative
- v3 users get a migration note: `ui.allowedActions.create` becomes `canCreate`, and so on for each option.
- The server needs a check per action. Today only `content:save` exists as a permission (ADR-008), so the check is new code.

## Open questions
- **Property names.** After approval, Matt asked for verbs: `canCreate` and `canDelete`, or `createAllowed` and `deleteAllowed`. This draft uses the `can` form. Ivan, Josh and Matt confirm one before the ADR becomes **Accepted**.

## Alternatives Considered

### 1. Where `allowedActions` lives
- **Keep a `ui` wrapper on collections.** This keeps the v3 shape. Rejected: ADR-029 removed the wrapper for fields, and one rule is easier to learn than two.

### 2. Names
- **Keep v3's `create`, `delete`, `createFolder` and `createNestedFolder`.** No change for v3 users. Rejected: a bare noun at the top of a collection reads as data, not as a switch.

## References
- [#8042](https://github.com/tinacms/tinacms/issues/8042): UI | Browsing a collection's documents
- [#7461](https://github.com/tinacms/tinacms/issues/7461): A (?) help link on a collection
- [ADR-015](./015-execution-boundary.md), [ADR-016](./016-schema-compiled-artifact.md), [ADR-017](./017-content-model.md), [ADR-029](./029-field-ui-options.md)
