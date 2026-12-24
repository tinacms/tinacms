# The `rich-text` field

The `rich-text` field is one of the field plugins that v4 supplies. It is the
Plate editor from v3, and an author sees the formatted text during the edit. The
document stores markdown, and the editor holds the MDX abstract syntax tree
(AST). `@tinacms/mdx` converts between the two formats. It is the same parser as
v3, thus v3 content opens without a change. With `isBody: true`, the field
controls the markdown body of the file, and not a frontmatter key. The source
code is in `plugins/fields/rich-text/`.

## Authoring

`t.richText({...})` adds `type: 'rich-text'` (`RICH_TEXT_FIELD_TYPE`) to the
config:

```ts
import { t } from '@tinacms/tinacms';

const collection = {
  name: 'post',
  format: 'mdx',
  fields: [
    t.string({ name: 'title', validators: [required()] }),
    t.richText({ name: 'body', label: 'Body', isBody: true }),
  ],
};
```

The config (`RichTextFieldSchema`, which extends `BaseFieldSchema`):

| Key | Type | Effect |
|---|---|---|
| `name` | `string` (necessary) | The field key in the document. It is also the alternative label. |
| `label` | `string` | The label on the screen. The validation messages use it. |
| `isBody` | `boolean` | This field is the markdown body of the file, and not a frontmatter key. |
| `templates` | `MdxTemplate[]` | The MDX components that an author can embed in the text. |
| `overrides` | `ToolbarOverrides` | The toolbar buttons and the heading levels that the editor shows. |

Every field also takes `description`, `defaultValue` and `hidden`. Refer to
[Options every field takes](./field-plugins.md#options-every-field-takes).

> `required`, `min`, `max` and `pattern` are no longer config keys. They are
> validators that a core plugin registers, and a collection attaches them with
> `validators`. Refer to
> [Validation in two layers](./field-plugins.md#validation-in-two-layers).


v3 also took a bare list of buttons under `toolbarOverride`. v4 has no
`toolbarOverride` yet (pending a ruling in ADR-029). `overrides.toolbar` takes
the same list: `toolbarOverride: ['bold', 'italic']` is
`overrides: { toolbar: ['bold', 'italic'] }`.

`overrides.toolbar` is an allow-list. A tool that is not in the list does not
show, and the order of the list does not change the toolbar. The toolbar puts
each tool in a fixed place by kind: the text style menu (`heading`); in line
(`bold`, `italic`, `link`, `ul`, `ol`, `quote`); More formatting
(`strikethrough`, `code`, `highlight`, `textColor`); Insert (`embed` templates,
then `image`, `table`, `codeBlock`, `mermaid`, `hr`). An unknown key is
ignored. A group with no allowed tool does not draw, and an empty list draws no
toolbar. v3 ordered the toolbar by this list. v4 does not.

There is no `parser` option. Both of v3's values lose content through this
field. `slatejson` makes `serializeMDX` return the AST, and this field writes
that as an empty body. `markdown` uses a stringifier that has no
`invalid_markdown` branch, so a body that did not parse saves as blank. The
unset value — the only value — takes the path that both round-trips markdown
and returns the original source for a body it could not parse. Add the option
again, behind tests, if a real collection needs it.

A rich-text `defaultValue` is written in stored form, which is the codec's source
string. With the default codec, that is markdown:

```ts
t.richText({ name: 'body', defaultValue: 'Write something here.\n\n- First point' })
```

## The codec: what the file holds, and what the editor edits

The editor and the storage format are separate. A **codec** owns the format
entirely — how a body is read from the file and how it is written back — and the
editor knows nothing about markdown. Replace the codec and you replace the
format; nothing else in the field changes.

The contract is `rich-text-codec.ts`. It imports `FieldSchema` from the core
schema types, and it re-exports three symbols from `@tinacms/rich-text` —
`EMPTY_RICH_TEXT`, `RichTextNode`, and `RichTextValue` — but it depends on no
markdown parser. Implementing a codec does not drag the default one's parser
in behind it:

```ts
export interface RichTextCodec {
  parse(source: string, node: FieldSchema): RichTextValue;
  serialize(value: RichTextValue, node: FieldSchema): string;
}
```

`RichTextValue` is the one thing both sides must agree on: it is the **editor's**
document model, not any one format's AST. `serialize` always returns a string,
because that string is what lands in the file.

`node` is the field's own schema. The default codec reads `templates` off it to
resolve embeds — without them `<Callout />` degrades to a raw `html` node instead
of an element with props, which is the whole reason `descriptor.parse` and
`descriptor.serialize` take a second argument at all. A field whose conversion
uses only the value, like `number`, ignores it.

### Choosing a codec

The default is `mdxCodec` (`mdx.codec.ts`), markdown/MDX through `@tinacms/mdx` —
the same parser v3 used, so a v3 content folder opens unchanged. A field can
override it:

```ts
t.richText({ name: 'body', isBody: true, codec: myCodec })
```

`codecFor(node)` resolves it, and lives beside the default rather than beside the
contract, so the contract stays implementation-free and the universal entry
(`src/index.ts` reaches the schema) never pulls a parser into the main bundle.
A project-wide default belongs on `defineConfig` (ADR-024) when that lands.

One honest limit: because `codecFor` holds the default, overriding a field's codec
does not currently drop `@tinacms/mdx` from the bundle. That is a bundling
concern, not a correctness one, and the editor chunk dwarfs it either way.

`rich-text-codec.test.ts` drives the whole field with a codec that stores
upper-cased plain text — deliberately nothing like markdown, so it fails if any
markdown assumption leaks out of the codec.

### The separator line

gray-matter adds the body to the closing `---\n` line directly. Thus the empty
line between the frontmatter and the prose is a `\n` character at the start of
the body string. The AST has no concept of leading space characters, thus
`serializeMDX` removes that character. Without a correction, the CMS would
change the format of each v3 document at the first save.

`markdown.adapter.ts` writes the character again at serialization. Thus a save
with no changes writes the same bytes to the file.
`rich-text-field.test.tsx` tests this behavior.

## `isBody` and the source of the value

One field in a collection can set `isBody`, and no more than one. The local data
layer makes this check (`content-multiple-body-fields`), because a file has one
body.

`markdownAdapter` gives the body to that field as its value at read, and it
writes the body again at save. Thus `md` files and `mdx` files operate in the
same way. A `json` file has no body, thus the adapter ignores the field name. If
a save does not include the field, the body does not change.

A body can start with `---`, the same line that opens frontmatter. If the file
has no frontmatter fields, the adapter writes an empty block (`---` and `---`)
before such a body. The body keeps its ending, with or without a last newline.

At read, YAML decides what a leading block is. A block that YAML reads as a
mapping holds fields, with or without comments. An empty block is frontmatter
too. A block that YAML reads as something else, such as prose or a list, is part
of the body.

Braces are different. A block in braces with a written value, such as
`{title: Draft}` or `{title: null}`, holds fields. `{}` holds fields too. Braces
with no written value, such as `{props.title}`, are part of the body. A block
that starts with an MDX comment is part of the body, with any text in or after
the comment.

A block that YAML cannot read is part of the body, unless YAML read a field name
first. A first line with no space after its colon, such as `title:Hello`, is
text, not a field.

A save removes the comments in frontmatter, except disabled fields at the top.

A block of only disabled fields, such as `# title: My post`, is frontmatter.
Each line that is not blank starts with one `#`, and the block without the `#`
signs holds fields. A save keeps these lines at the top of the frontmatter, also
above fields. A save removes other comments in the frontmatter. A heading counts
as a disabled field if the text after `#` reads as a field, such as `# Chapter
1: Start`. `# Chapter 1:Start` and `# **Note**: hi` do not count. The editor
does not show a disabled field, and a save keeps it. The adapter reads the
comment lines at the top together, without the `#` signs. A save removes the
lines if one starts with two `#` signs, such as `##` or `# #`. It also removes
them if together they are not fields and not broken YAML that looks like fields.
If the block then holds no fields, it reads as body instead.

The adapter refuses some files, and does not read them as body:

- A leading `yaml`, `yml` or unnamed block with a merge conflict marker line
  (`<<<<<<<` or `>>>>>>>`). A block with no closing `---` runs to the end of the
  file, thus a marker line anywhere in such a file makes the adapter refuse it.
- Broken YAML with a field name at its start, such as `title: "unclosed` or
  `{title: Draft`.
- A `toml` or `cson` block that has content. An empty block, or a block with only
  comments, reads.
- A block with the name `js`, `javascript`, `coffee` or `coffeescript`.

Prose such as `Re: your mail` with more text under it is broken YAML with a
field name, thus the adapter refuses it. To keep such a block as body text, add
an empty `---` block at the top of the file.

A file with braces as a field name, such as `{user.name}: hi`, opens. A save
that loses that name is refused. Put the braces in quotes to save the file.

The form edits the body as the MDX AST. The local GraphQL pipeline
(`graphql-pipeline.ts`) gives the same body to the website in the v3 MDX AST
format. Thus one file has one shape and two consumers.
The pipeline uses the same rule to find the body of a `md` or `mdx` file, unless
`formatAdapters` replaces the adapter for that format.

The website can show less than the editor does. A leading block that is body
text can break the page. The whole body does not parse, or the block takes in
the text under it. Examples are an MDX expression in `mdx`, an HTML tag directly
above the closing `---` in `md`, and an open code fence. The website then shows
only the text after the block. This continues until you change the file. While the
website leaves out the block, the server log has a warning with the path of the
file: `Serving "<path>" from GraphQL index without the leading "---" text of its
body`.

The form cannot save an `mdx` page whose body does not parse. A save through the
API can.

A save through the API or the form puts such a block into the body. If the whole
body does not parse, the website continues to show only the text after the
block. Thus a file with fields, whose body starts with a block that does not
parse, also shows only the text under that block. A save can change the page for
an HTML tag in `md`, an open code fence, or a `---foo` closing line. The page
then shows the block too.

## Render the value

`<TinaMarkdown>` (`src/rich-text/`) renders the AST to React.
`@tinacms/tinacms/adapters/react` exports it. It comes from v3 without a change,
thus the `components` map of a site continues to operate:

```tsx
import { TinaMarkdown } from '@tinacms/tinacms/adapters/react';

<TinaMarkdown content={post.body} components={{ MyEmbed: ({ ... }) => ... }} />
```

## Validation

| Config | Rule | Message |
|---|---|---|
| — | The value must be an AST with the shape `{ type: 'root', children }` | `<label> must be rich text` |
| — | The first child must not be `invalid_markdown` | `Unable to parse rich-text` |

If `@tinacms/mdx` cannot parse the markdown, it does not throw an error. It
gives one `invalid_markdown` node, so the editor can still show the source text.

A save validates first, so a value that fails stops the save. The serializer is a
second guard: for an `invalid_markdown` node it writes the original source back,
not a blank body. `rich-text-field.test.tsx` covers that round trip.

### A stored value that is not a string

A hand-edited file can hold a value that is not markdown source. ADR-012 says a
document must never fail to open, and a save must not change a value that the
author did not edit. `parse` marks such a value, and `serialize` reads the mark
and writes the stored value back (`rich-text-kept-value.ts`).

| Stored value | In the form | On save, with no edit |
|---|---|---|
| No key | The `defaultValue`. With none in the config, an empty AST. | The default, as markdown |
| `null` | An empty AST with a `storedNull` mark. The editor opens. | `null` |
| Any other value, such as a list, or an object with the shape of an AST | `{ type: 'kept-stored-value', stored }` | The stored value |

An edit replaces the AST, thus it also removes the `storedNull` mark. The schema
rejects a kept value with `<label> must be rich text`, and the component shows
the raw value read-only (`plugins/fields/uneditable-value.tsx`). The Clear button
sets the field to `null`, and the save then drops the key.

## Embeds

An MDX component that an author can insert is a `templates` entry. The parser
needs that list to build the element: with the template, `<Callout text="hi" />`
becomes an `mdxJsxFlowElement` that carries `props`; without it, the same source
becomes a raw `html` node. The list reaches the parser through the `node`
argument of `parse`, and it reaches the embed components through
`EditorContext`, which `rich-text-field.ui.tsx` provides.

### Anchors (ADR-009 §5)

Each embed and each picture is an anchor. The tree holds a node with an
`anchor` key and no data. The data lives in the same form value, under that
key, beside `children`:

```ts
{ type: 'root', children: [/* … { type: 'mdxJsxFlowElement', name: 'Cta', anchor: 'anchor-0' } … */],
  'anchor-0': { label: 'Read the guide' } }
```

- `parse` gives each anchor a key from document order (`anchor-0`, `anchor-1`, …)
  and moves its data into the key's entry (`anchors.ts`, `splitAnchors`). Two
  parses of one source give the same keys. Rich text inside an embed splits too.
- `serialize`, `isEqual` and the preview fold each live entry back into its node
  (`foldAnchors`). They drop an orphan entry: an entry whose anchor is not in the
  tree. Keys therefore never make two equal documents differ, and an unchanged
  document writes back byte-identical.
- The editor mints a random key for an inserted or pasted anchor, in the same
  Undo step. The key avoids every key in the form value, orphans included, so a
  new anchor never takes a removed anchor's values. A paste takes the values it
  carries. Only a cut and paste inside the same field keeps its key and its
  entry.
- An MDX embed whose template the field lacks parses as an unknown embed that
  keeps its source (`unknown-embeds.ts`). A node that carries a source is an
  unknown embed in every field, even one that has the template. It does not
  open, no validation reads it, and a paste keeps it. `foldAnchors` writes the
  source back unchanged, in `.mdx` and `.md` fields, before the codec runs.
- The field is the one writer of the root (`root-writer.ts`). It keeps every
  entry, so Undo of a removal brings the anchor back with its values. A new
  embed starts from its template's `defaultItem`, then each field's
  `defaultValue`.

The descriptor declares `resolveChild`, so `<field>.<key>` opens as a form level
with the template's fields, or with the picture's Image, Caption and Alt fields.
It declares `validateChildren`, so an embed's fields block Save, and
`toDocumentValue`, so the preview reads the folded document.

The markdown codec keeps the content of a document through an open-and-save
with no edits. It keeps the checked state of a GFM task list, and it keeps the
line endings of the file. It writes a list marker as `*`, so a document that
uses `-` changes on the first save.

The editor draws a task-list item as an ordinary bullet. The checked state
stays in the file, but a user cannot see it or change it in the editor.

## The parts that the port does not include

The editor is the editor of v3 (84 files in `plate/`). The port drops two
files that nothing imports. One part is a stub, because v4 does not have the
necessary capability now:

| Stub | It waits for | Effect now |
|---|---|---|
| Raw mode | A raw markdown editor | v4 has no editor to switch to, so the toolbar button and the button on the parse-error card are hidden instead of dead. `EditorContext` keeps the `setRawMode` shape for when one exists. |

v3 selected a widget for each field with `component`. v4 finds the widget from
`type` in the field registry (ADR-009). For this reason, those field definitions
have a different shape.

The toolbar components use Radix, ariakit, and headlessui, and they do not use
base-ui from v4. A change of approximately 53 `plate-ui` components to base-ui
is a separate task. The team keeps it separate from the changes to the form
layer.

## Bundle

The editor is approximately 3.6 MB after minification. The dynamic `client()`
import of the plugin keeps the editor out of the main bundle. In the playground
build, the editor is a separate chunk, and the entry chunk is 314 kB. The split
of `.plugin.ts` and `.client.tsx` exists for this condition. `mermaid` is a
large part of the weight of the editor. The team can remove `mermaid`, or load
it only when a user needs it.

## The connections

- The manifest is `rich-text-field.plugin.ts`. Its name is
  `tina:field:rich-text`, and it exports `richTextFieldPlugin`.
- The registration is in `plugins/fields/index.ts`. That file adds the plugin to
  `corePlugins`, and it supplies `t.richText`.
- The body routing is in `markdown.adapter.ts` and `local-data-layer.ts`
  (`bodyField`).
- The renderer is in `src/rich-text/`. `adapters/react` exports it.

## A note about `@types/react`

The root of the repository supplies `@types/react` version 18, because v3 is a
React 18 package. Some dependencies, for example Plate and Radix, have types for
React 19. A compilation with those dependencies finds two React type identities.
Then each `forwardRef` component fails the `ElementType` check, and the
compilation gives approximately 94 errors. To prevent this, `tsconfig.json`
points `react` and `react-dom` to the types in this package.

## The frame and the state catalogue

`rich-text-field.view.tsx` is the props-only view: it draws the frame and renders
`RichEditor` itself. `rich-text-field.ui.tsx` feeds it from the form.
`rich-text-field.states.ts` is the state catalogue, and
`rich-text-field.states.test.tsx` renders every state in one `it.each`.

| File | Role |
|---|---|
| `rich-text-field.view.tsx` | Label, border, hover, focus ring, invalid, read-only and body layout. |
| `rich-text-field.states.ts` | Empty, filled, too long, required, invalid, disabled, read-only, embed and body states. |
| `rich-text-field.states.test.tsx` | Renders each state and checks the structure, not pixels. |

- **Framed** (a field without `isBody`): the text stops growing at `max-h-60`
  and scrolls beneath a toolbar that stays put. At the end of its scroll, the
  wheel moves the form.
- **Read-only**: the toolbar is hidden and the fill is muted. The text does
  nothing. A card opens its fields read-only, and no bar offers Remove.
- **Disabled**: read-only plus `inert` and `aria-disabled`, so the toolbar is
  still drawn but takes no focus, pointer or tooltip.
- **Body** (`isBody: true`): the same frame, visible label and messages as
  every field, at least `min-h-56` (224px) tall. The text grows with its content
  up to `min(70vh, 640px)`, then scrolls inside the box (`overflow-y: auto`).
  The toolbar is a sibling above the text, so it stays put while the text
  scrolls. At the text's top or bottom the wheel moves the form (no
  `overscroll-behavior` is set), and over a body shorter than the cap the wheel
  moves the form at once. The toolbar is flat at the top of the box, sticks 8px
  under the top of the form, and becomes a floating card (`data-stuck`) while it
  is stuck; scrolling the text leaves it where it is. On a phone, the toolbar sits on
  top of the keyboard while the body has focus.

No live field is disabled or read-only yet; the catalogue is the only source.

## Tests

`rich-text-field.test.tsx` does these tests:

- It converts markdown to the AST with ingest, then converts the AST to markdown
  with digest.
- It makes sure that a save with no changes writes the same bytes through the
  format adapter.
- It makes sure that the separator line is correct after an edit to the body.
- It makes sure that an empty body gets the default value.
- It applies the `required` rule to an empty body.
- It rejects an `invalid_markdown` node.
- It rejects a value that is not an AST.
- It examines the metadata of the descriptor in the registry.

`format-adapters.test.ts` and `local-data-layer.test.ts` test the body routing.
